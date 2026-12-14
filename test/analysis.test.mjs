import test from 'node:test';
import assert from 'node:assert/strict';
import { analyst, annotate, choose, notePrompt, pickPrompt } from '../analysis.mjs';

const papers = ['ro', 'ai', 'agents'].map((topic, i) => ({
  id: 'p' + (i + 1), title: 'Paper ' + i, topic, date: '2026-05-04',
  abstract: 'Water transport was simulated at three temperatures. '.repeat(5),
  type: 'article', doi: '10.1000/' + i, url: 'https://example.org/' + i,
  pdfUrls: i ? [] : ['https://example.org/test.pdf'],
  headings: i ? [] : ['Introduction', 'Molecular dynamics', 'Discussion']
}));
const note = ({ id }) => ({
  id, titleZh: '反渗透膜的传质模拟', why: '比较温度对传质的影响。',
  innovation: '模拟覆盖三种温度，但未提供实测数据。',
  translation: '作者在三个不同温度下模拟水的传输过程。'.repeat(5),
  outline: ['研究问题', '模拟方法', '温度的影响']
});
const notes = rows => JSON.stringify({ items: rows });
const available = {codex: 'fake', agy: 'fake', claude: 'fake'};

test('选择只接受 2 或 3 个唯一的已知编号，按模型顺序返回原记录', () => {
  const result = choose('```json\n{"ids":["p3","p1"],"url":"https://evil.invalid"}\n```', papers);
  assert.equal(result[0], papers[2]);
  assert.equal(result[1], papers[0]);
  for (const ids of [[], ['p1'], ['p1','p1'], ['p1','p4'], ['p1','p2','p3','p4'], [1,2]]) {
    assert.throws(() => choose(JSON.stringify({ids}), papers));
  }
  assert.throws(() => choose('输出不是 JSON', papers));
});

test('导读按原始编号绑定，禁止替换来源、伪造 ID、缺失翻译与无效大纲', () => {
  const rows = papers.map(note);
  const result = annotate(notes([{...rows[2], doi:'fake', url:'fake', title:'fake', why:'优先参考该验证方法。'}, rows[0], rows[1]]), papers);
  assert.deepEqual(result.map(p => p.id), ['p1','p2','p3']);
  assert.equal(result[2].why, '优先参考该验证方法。');
  for (const key of ['url','title','doi']) assert.equal(result[2][key], papers[2][key]);
  for (const invalid of [
    {id:'p4'}, {id:'p2'}, {translation:undefined}, {translation:'省略'}, {translation:'Not translated'.repeat(30)},
    {titleZh:''}, {why:'英'.repeat(800)}, {innovation:null}, {outline:['题名','摘要']},
    {outline:['背景','方法','Results']}, {outline:Array(9).fill('过长')}
  ]) {
    assert.throws(() => annotate(notes([{...rows[0], ...invalid}, ...rows.slice(1)]), papers));
  }
  assert.throws(() => annotate(notes(rows.slice(1)), papers));
});

test('模型输入仅包含筛选所需字段，导读保留完整摘要和已识别标题', () => {
  const paper = {...papers[0], abstract:'a'.repeat(2400), pdf:'C:/private/test.pdf'};
  const pick = pickPrompt([paper]);
  const review = notePrompt([paper]);
  assert.ok(pick.includes('a'.repeat(200)));
  assert.ok(!pick.includes(paper.abstract));
  assert.ok(review.includes(paper.abstract));
  assert.ok(review.includes('Molecular dynamics'));
  assert.ok(!pick.includes('example.org'));
  assert.ok(!review.includes('C:/private'));
});

test('自动模式依次处理调用失败和伪造编号，后续翻译只调用成功引擎', async () => {
  const calls = [];
  const ai = analyst('auto', () => {}, async ({engine}) => {
    calls.push(engine);
    if (engine === 'codex') throw Error('模拟离线');
    if (engine === 'agy') return '{"ids":["p1","伪造"]}';
    return calls.length === 3 ? '{"ids":["p1","p2"]}' : notes(papers.slice(0,2).map(note));
  }, available);
  const chosen = await ai.select(papers);
  assert.equal((await ai.review(chosen)).length, 2);
  assert.deepEqual(calls, ['codex','agy','claude','claude']);
  assert.deepEqual(ai.used, ['claude']);
  assert.equal(ai.failures.length, 2);
  assert.match(ai.failures[0], /模拟离线/);
});

test('翻译校验失败会切换引擎，指定引擎时不自行换供应商', async () => {
  const calls = [];
  const ask = async ({engine}) => {
    calls.push(engine);
    if (engine === 'agy') return notes(papers.map(note));
    return calls.length === 1 ? '{"ids":["p1","p2","p3"]}' : notes(papers.map(p => ({...note(p), translation:''})));
  };
  const ai = analyst('auto', undefined, ask, available);
  const chosen = await ai.select(papers);
  await ai.review(chosen);
  assert.deepEqual(calls, ['codex','codex','agy']);
  assert.deepEqual(ai.used, ['codex','agy']);
  const fixed = analyst('claude', undefined, ask, available);
  await assert.rejects(fixed.review(chosen), /claude/);
  assert.deepEqual(calls.slice(3), ['claude']);
  const none = analyst('auto', undefined, ask, {});
  await assert.rejects(none.select(papers), /未找到/);
  assert.equal(calls.length, 4);
});
