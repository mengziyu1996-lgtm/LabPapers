import test from 'node:test';
import assert from 'node:assert/strict';
import { analyst, annotate, isEnglishAbstract, notePrompt } from '../analysis.mjs';
import { reportMarkdown } from '../report.mjs';

const en = 'We measured water flux through a membrane at 25 °C.';
const zh = '我们在 25 °C 下测量了通过膜的水通量。';
const ja = '25 °C で膜を透過する水の流束を測定した。';
const paper = (id, abstract) => ({
  id, abstract, topic:'ro', title:'Water flux', date:'2026-12-15', type:'article', url:'https://example.org/'
});
const note = id => ({
  id, titleZh:'膜的水通量', why:'提供实验参照。', innovation:'给出了测量温度，未提供误差范围。',
  translation:zh, outline:['研究背景','测试条件','实验结果']
});
const report = (items, language = 'zh') => reportMarkdown({
  items, language, day:'2026-12-15', from:'2026-10-01', count:items.length
});

test('识别英文技术摘要，区分多种非英语文本', () => {
  for (const text of [en, 'Inverse materials design.', 'β-Al₂O₃ and α-Fe₂O₃ were studied using XRD.',
    'A comparison to reference calculations.', 'AI-driven MOF screening for CO₂ capture.']) {
    assert.equal(isEnglishAbstract(text), true, text);
  }
  for (const text of [zh, ja, '本研究采用机器学习（ML）预测 MOF 的吸附性能。',
    'Este estudio analiza la difusión del agua en las membranas.',
    'Cette étude présente une méthode pour la filtration de l’eau.',
    'Wir untersuchen den Transport von Wasser durch eine Membran.',
    'Исследование переноса воды в мембранах.', '한국어 초록입니다.', '', undefined]) {
    assert.equal(isEnglishAbstract(text), false, text);
  }
});

test('英文摘要直接使用来源文本，拒绝模型返回的改写，不增加生成字段', () => {
  const input = paper('p1', en);
  const prompt = notePrompt([input]);
  assert.doesNotMatch(prompt, /abstractEn|needsEnglishTranslation/);
  const output = annotate(JSON.stringify({items:[{...note('p1'), abstractEn:'Changed.', abstract:'Changed.'}]}), [input]);
  assert.equal(output[0].abstract, en);
  assert.ok(!output[0].abstractEn);
  const md = report(output);
  assert.ok(md.includes('### Abstract（英文原文）\n\n' + en + '\n\n### 摘要中译\n\n' + zh));
  assert.equal(md.split(en).length, 2);
  assert.doesNotMatch(md, /Changed/);
});

test('混合语言在同一次导读中按 ID 补英文，原文和中译独立保存', async () => {
  const papers = [paper('p1', en), paper('p2', ja)];
  let calls = 0;
  const ai = analyst('codex', undefined, async ({prompt}) => {
    calls++;
    const [a,b] = JSON.parse(prompt.split('\n').at(-1));
    assert.equal(a.needsEnglishTranslation, undefined);
    assert.equal(b.needsEnglishTranslation, true);
    assert.equal(b.abstract, ja);
    return JSON.stringify({items:[{...note('p2'), abstractEn:en}, note('p1')]});
  }, {codex:'fake'});
  const result = await ai.review(papers);
  assert.equal(calls, 1);
  assert.equal(result[1].abstract, ja);
  assert.equal(result[1].abstractEn, en);
  assert.equal(result[1].translation, zh);
  const md = report([result[1]]);
  assert.ok(md.includes('### Abstract（英文译文）\n\n' + en + '\n\n### 摘要中译\n\n' + zh));
  assert.equal(md.match(/^### Abstract/gm).length, 1);
});

test('缺失、非英文或过短的新增英译无法通过校验，日文译文仍受支持', () => {
  const input = paper('p1', zh);
  for (const abstractEn of [undefined, '', zh, ja, 'No.', '...']) {
    assert.throws(() => annotate(JSON.stringify({items:[{...note('p1'), abstractEn}]}), [input]), /英译/);
  }
  const japanese = {id:'p1', titleZh:'膜の水透過流束', why:'測定条件を確認できます。',
    innovation:'温度を示していますが、誤差は不明です。', translation:ja, abstractEn:en,
    outline:['背景','条件','結果']};
  const result = annotate(JSON.stringify({items:[japanese]}), [input], {language:'ja'});
  const md = report(result,'ja');
  assert.ok(md.includes('### Abstract（英訳）\n\n' + en + '\n\n### 抄録の日本語訳\n\n' + ja));
});

test('历史非英语记录退回原文，缺少摘要时没有空标题，同文只显示一次', () => {
  const md = report([{...paper('p1',ja), ...note('p1')}]);
  assert.ok(md.includes('### Abstract（原文，暂无英译）\n\n' + ja));
  assert.ok(md.includes('### 摘要中译\n\n' + zh));
  assert.equal(report([{...paper('p1',zh), ...note('p1')}]).split(zh).length, 2);
  const missing = report([{...paper('p1',undefined), ...note('p1')}]);
  assert.doesNotMatch(missing, /^### Abstract/m);
  assert.ok(missing.includes(zh));
});

test('特殊字符以普通文本显示，摘要中的标记不能插入链接或标题', () => {
  const text = '# Study\n## Fake [x](javascript:bad) <script> α_1 * 2 &amp; CO₂. We measured flux.';
  const md = report([{...paper('p1',text), ...note('p1')}]);
  assert.doesNotMatch(md, /^# Study|^## Fake|\[x\]\(|<script>/m);
  assert.ok(md.includes('α\\_1 \\* 2 &amp;amp; CO₂'));
  assert.equal(md.match(/^### Abstract/gm).length, 1);
});
