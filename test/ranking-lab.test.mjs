import test from 'node:test';
import assert from 'node:assert/strict';
import { shortlist } from '../ranking.mjs';

const base = { topic: 't1', query: 'urban forestry', date: '2026-01-01', type: 'article', abstract: '', pdfUrls: [] };

test('自定义方向即使沿用内置编号，也按自己的主题选文', () => {
  for (const topic of ['ro', 'ai', 'agents', 't1', 't6']) {
    const target = { ...base, topic, title: 'Urban forestry and green corridors' };
    const other = { ...base, topic, title: 'AI agents for computational materials discovery',
      abstract: 'Molecular dynamics simulation for reverse osmosis membranes and polyamide thin film composite permeation. Machine learning, graph neural networks, closed-loop workflow, experiments and property predictions.',
      pdfUrls: ['https://example.org/open.pdf'] };
    assert.deepEqual(shortlist([other, target], [], 1), [target]);
    assert.equal(shortlist([other], [], 1).length, 1);
  }
});

test('布尔检索按短语、可选分支与排除词调整排序，弱匹配仍可进入候选池', () => {
  const p = { ...base, query: '("urban forestry" OR "street trees") AND heat NOT wildfire' };
  const full = { ...p, title: 'Street trees and urban heat' };
  const wrong = { ...p, title: 'Urban forestry for wildfire heat control' };
  const partial = { ...p, title: 'Urban forestry in cities' };
  const sorted = shortlist([wrong, partial, full]);
  assert.equal(sorted.length, 3);
  assert.deepEqual(sorted[0], full);
});

test('相同文献跨自定义方向只保留当中最匹配的一项，历史推荐不重复', () => {
  const city = { ...base, title: 'Urban forestry in Tokyo', doi: '10.1234/TREE' };
  const cityOther = { ...city, topic: 't2', query: 'traffic flow' };
  assert.deepEqual(shortlist([city, cityOther]), [city]);
  assert.deepEqual(shortlist([city, cityOther], [{ doi: 'https://doi.org/10.1234/tree' }]), []);
});

test('自定义方向在检索匹配接近时参考验证与对照证据', () => {
  const main = { ...base, title: 'Urban forestry methods', abstract: 'We propose a new method validated against independent data. Error is 20% lower than baseline.' };
  const weak = { ...base, title: 'Urban forestry applications', abstract: 'Urban forestry. '.repeat(10) };
  assert.deepEqual(shortlist([weak, main], [], 1), [main]);
});
