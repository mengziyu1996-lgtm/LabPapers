import test from 'node:test';
import assert from 'node:assert/strict';
import { analyst, annotate, choose, notePrompt, pickPrompt } from '../analysis.mjs';

const settings = { language: 'ja', count: 2,
  topics: [{ id: 't5', name: '都市の緑地', query: '"urban parks" AND birds' }] };
const papers = ['p1', 'p2', 'p3'].map(id => ({
  id, topic: 't5', title: 'Urban birds', abstract: 'We observed birds in four parks. '.repeat(40),
  type: 'article', date: '2026-06-05', pdfUrls: [], headings: ['Introduction', 'Results']
}));
const note = p => ({
  id: p.id, titleZh: '都市公園の鳥類', why: '公園内の鳥類相を比較できます。',
  innovation: '四つの公園を比較しましたが、調査時期は不明です。',
  translation: '四つの公園で鳥を観察した。'.repeat(40), outline: ['背景', '調査方法', '観察結果']
});

test('custom research interests and count reach selection, annotation and ID validation', () => {
  for (const fn of [pickPrompt, notePrompt]) {
    const prompt = fn(papers, settings);
    assert.ok(!prompt.includes('材料科学'));
    const data = JSON.parse(prompt.split('\n').at(-1));
    assert.equal(data[0].topic || data[0].direction, settings.topics[0].name);
    assert.equal(data[0].query, settings.topics[0].query);
    assert.match(fn(papers, { ...settings, language: 'zh' }), /研究/);
  }
  assert.match(pickPrompt(papers, settings), /2 本選んでください/);
  assert.throws(() => choose('{"ids":["p1","p2","p3"]}', papers, settings), /件数/);
  assert.equal(choose('{"ids":["p1","p2"]}', papers, { ...settings, count: 3 }).length, 2);
});

test('Japanese text is required in the translated abstract, mixed-language and truncated results fail', () => {
  const input = extra => JSON.stringify({ items: [{ ...note(papers[0]), ...extra }] });
  const review = extra => annotate(input(extra), papers.slice(0, 1), settings);
  assert.equal(review({})[0].titleZh, note(papers[0]).titleZh);
  for (const translation of ['四つの公園で鳥を観察した。', '四个公园里的鸟类观察结果。'.repeat(80),
    'は' + '研究人员在四个公园里观察了鸟类。'.repeat(50), '日本語で' + 'Not translated. '.repeat(80)]) {
    assert.throws(() => review({ translation }), /抄録|日本語/);
  }
  assert.throws(() => annotate(input({}), papers.slice(0, 1), { language: 'zh' }), /中文/);
});

test('Japanese settings propagate through both offline requests and fallback diagnostics', async () => {
  const events = [];
  const ai = analyst('auto', s => events.push(s), async ({ prompt, engine }) => {
    if (engine === 'codex') throw Error('响应超时');
    if (prompt.includes('hasOpenPDF')) return '{"ids":["p2","p3"]}';
    assert.match(prompt, /日本語/);
    return JSON.stringify({ items: papers.slice(1).map(note) });
  }, { codex: 'fake', agy: 'fake' }, settings);
  const rows = await ai.review(await ai.select(papers));
  assert.deepEqual(rows.map(x => x.id), ['p2', 'p3']);
  assert.match(events.join(' '), /タイムアウト/);
  assert.deepEqual(ai.used, ['agy']);
});

test('自动切换时每个引擎使用各自的指定模型，跨筛选和翻译请求保留设置', async () => {
  const calls = [];
  const models = { codex: 'model-c', agy: 'model-a', claude: '' };
  const ai = analyst('auto', undefined, async ({ engine, model, language, prompt }) => {
    calls.push([engine, model, language]);
    if (engine === 'codex') throw Error('unavailable');
    if (prompt.includes('hasOpenPDF')) return '{"ids":["p1","p2"]}';
    if (engine === 'agy') throw Error('timeout');
    return JSON.stringify({ items: papers.slice(0, 2).map(note) });
  }, { codex: 'fake', agy: 'fake', claude: 'fake' }, { ...settings, models });
  await ai.review(await ai.select(papers));
  assert.deepEqual(calls, [['codex', 'model-c', 'ja'], ['agy', 'model-a', 'ja'],
    ['agy', 'model-a', 'ja'], ['claude', '', 'ja']]);
  assert.deepEqual(ai.used, ['agy', 'claude']);
});

test('固定 CLI 模型不可用时不换引擎或重试默认值，旧接口使用 CLI 默认值', async () => {
  const calls = [];
  const ask = async ({ engine, model, language }) => {
    calls.push([engine, model, language]);
    if (model) throw Error('model unavailable');
    return '{"ids":["p1","p2"]}';
  };
  const available = { codex: 'fake', agy: 'fake', claude: 'fake' };
  const fixed = analyst('claude', undefined, ask, available, { models: { claude: 'custom' } });
  await assert.rejects(fixed.select(papers), /model unavailable/);
  assert.deepEqual(calls, [['claude', 'custom', 'zh']]);
  assert.deepEqual(fixed.used, []);
  await analyst('claude', undefined, ask, available).select(papers);
  assert.deepEqual(calls.at(-1), ['claude', '', 'zh']);
});
