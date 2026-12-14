import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shortlist } from '../ranking.mjs';

function paper(title, extra = {}) {
  return { topic: 'ai', title, authors: ['Jane Santos'], type: 'article', date: '2026-03-01',
    abstract: 'Machine learning for materials discovery.', pdfUrls: [], ...extra };
}
const open = ['https://example.org/open.pdf'];

test('历史 DOI 与同题别名整组排除，跨主题排除，同题可忽略全角符号、连字符和大小写', () => {
  const records = [
    paper('Graph-based  materials: design', { doi: '10.1234/AbC' }),
    paper('ＧＲＡＰＨ Based MATERIALS — Design!', { doi: '10.4321/xyz', topic: 'agents' }),
    paper('Fresh result')
  ];
  const old = [paper('An earlier title', { doi: 'https://doi.org/10.4321/XYZ' })];
  assert.deepEqual(shortlist(records, old), [records[2]]);
  assert.equal(shortlist(records, [paper('graph based MATERIALS design')]).length, 1);
});

test('同 DOI 聚合 PDF，不修改输入', () => {
  const a = paper('Paper', { doi: '10.1234/abcd', pdfUrls: open });
  const b = paper('Updated title', { doi: 'DOI: 10.1234/ABCD', pdfUrls: [...open, 'https://example.org/extra.pdf'] });
  const results = shortlist([a, b]);
  assert.equal(results.length, 1);
  assert.deepEqual(new Set(results[0].pdfUrls), new Set(b.pdfUrls));
  assert.equal(a.pdfUrls.length, 1);
});

test('改题的预印本与正式版同作者且题名高度重合时合并，版本链接彼此独立', () => {
  const early = paper('Graph learning for efficient crystal property prediction', {
    type: 'preprint', doi: '10.48550/arxiv.2601.11012v1', pdfUrls: open
  });
  const article = paper('Graph learning for efficient crystal property prediction with uncertainty', {
    authors: ['Santos J'], doi: '10.1000/formal', pdfUrls: ['https://example.org/formal.pdf']
  });
  assert.deepEqual(shortlist([early, article]), [article]);
  assert.deepEqual(shortlist([early, { ...article, pdfUrls: [] }]), [early]);
  assert.deepEqual(shortlist([article], [early]), []);
  assert.equal(shortlist([early, { ...article, authors: ['Jin Liu'] }]).length, 2);
  const revision = paper('Completely new title', { doi: '10.48550/arxiv.2601.11012v2' });
  assert.deepEqual(shortlist([revision], [early]), []);
});

test('优先方法与验证证据，单纯声称新颖或重复关键词不计分', () => {
  const baseline = paper('Graph neural networks for materials property prediction', {
    abstract: 'We propose and benchmark a graph neural network using independent experimental data. Our error is 20% lower than a baseline.'
  });
  const hype = paper('Graph neural networks for materials property prediction using data', {
    abstract: 'Machine learning for materials discovery. Novel! '.repeat(8), pdfUrls: open
  });
  const review = paper('Review of graph neural networks for materials property prediction', {
    type: 'review', abstract: baseline.abstract
  });
  assert.deepEqual(shortlist([hype, review, baseline], [], 1), [baseline]);
});

test('按题独立限额，RO 偏向膜尺度，Agent 偏向可执行的材料流程', () => {
  const ro = paper('Molecular dynamics simulation of water transport through reverse osmosis membranes', { topic: 'ro' });
  const pump = paper('High pressure pump for reverse osmosis desalination', { topic: 'ro', pdfUrls: open });
  const agent = paper('Autonomous agent for end-to-end materials discovery', {
    topic: 'agents', abstract: 'The workflow executes screening and simulations of inorganic crystals.'
  });
  const off = paper('Using AI for teaching materials', { topic: 'agents', pdfUrls: open });
  assert.deepEqual(shortlist([pump, ro, off, agent], [], 1), [ro, agent]);
  assert.deepEqual(shortlist([]), []);
  assert.throws(() => shortlist([ro], [], 0), RangeError);
});

test('同等相关时倾向开放全文和较新的文章，默认每题至多六篇', () => {
  const pool = Array.from({ length: 10 }, (_, i) => paper('Material design ' + i,
    { date: '2026-04-' + String(i + 1).padStart(2, '0') }));
  pool[0].pdfUrls = open;
  assert.deepEqual(shortlist(pool).map(p => p.title), [0, 9, 8, 7, 6, 5].map(i => pool[i].title));
});
