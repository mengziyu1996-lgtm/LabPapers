import test from 'node:test';
import assert from 'node:assert/strict';
import { reportMarkdown, sourceName } from '../report.mjs';

const paper = {
  topic: 't1', titleZh: '公園の野鳥', title: 'Birds in city parks', url: 'https://example.org/article',
  type: 'preprint', venue: 'Repository', date: '2026-02-10',
  why: '生息環境を比較できます。', innovation: '市内での比較に限られます。',
  translation: '四つの公園を調査した。', outline: ['背景', '手法', '結果'],
  headingSource: 'text', pdf: 't1-abcd.pdf', pdfSource: 'https://example.org/open.pdf', pages: 3
};
const issue = {
  language: 'ja', day: '2026-05-01', from: '2026-01-01', to: '2026-03-30',
  topics: [{ id: 't1', name: '生態学' }], items: [paper], count: 15, engines: ['agy']
};
test('日文报告区分生成日、检索日期、题名、版本和章节证据', () => {
  const md = reportMarkdown(issue);
  for (const value of ['本日の論文 · 2026-05-01', '2026-01-01 ～ 2026-03-30', '生態学', 'プレプリント', '査読',
    'PDF 本文の見出し', paper.translation, paper.title, paper.titleZh, paper.pdf, paper.pdfSource]) assert.ok(md.includes(value), value);
  assert.match(sourceName({ headingSource: 'outline' }, 'ja'), /しおり/);
  assert.match(sourceName({}, 'ja'), /抄録/);
  const noPdf = reportMarkdown({ ...issue, items: [{ ...paper, pdf: '', headingSource: 'none',
    pdfWarning: '未找到开放获取的 PDF 链接。' }] });
  assert.match(noPdf, /公開 PDF/);
  assert.doesNotMatch(noPdf, /未找到|t1-abcd/);
});
test('legacy reports use Chinese, preserve original links and handle unsafe link values', () => {
  const md = reportMarkdown({ ...issue, language: undefined, to: undefined, items: [
    { ...paper, topic: 'ro', headingSource: 'outline' },
    { ...paper, pdf: '', url: 'javascript:alert(1)', headingSource: 'none' }
  ] });
  for (const value of ['RO 膜模拟', '2026-01-01 至 2026-05-01', '预印本', 'PDF 书签', '摘要推断', paper.url])
    assert.ok(md.includes(value), value);
  assert.doesNotMatch(md, /javascript:/);
});

test('模型设置仅显示成功使用的引擎，区分请求名与 CLI 默认值', () => {
  const models = { codex: 'unused-model', agy: 'requested-model', claude: '' };
  const data = { ...issue, models, engines: ['agy', 'claude'] };
  const md = reportMarkdown(data);
  assert.match(md, /リクエスト時のモデル設定/);
  assert.match(md, /agy（requested-model）/);
  assert.match(md, /claude（CLI の既定値）/);
  assert.doesNotMatch(md, /unused-model|codex/);
  assert.match(reportMarkdown({ ...data, language: 'zh' }), /请求的模型设置.*claude（CLI 默认）/);
  assert.match(reportMarkdown(issue), /agy（CLI の既定値）/);
  assert.doesNotMatch(reportMarkdown({ ...data, engines: [] }), /モデル設定|requested-model/);
});
