import test from 'node:test';
import assert from 'node:assert/strict';
import { searchMaterials } from '../sources.mjs';

const options = {
  now: new Date(2026, 11, 15, 12), perTopic: 2, preferPublished: true, includePreprints: true,
  topics: [{ id: 't1', name: '材料设计', query: 'materials design' }], databases: ['OpenAlex'],
};
const arxivCopy = 'https://arxiv.org/pdf/2605.99999';
const journal = {
  title: 'Materials design for catalysts', type: 'article', publication_date: '2026-06-10',
  doi: '10.1234/catalysts', primary_location: { source: { display_name: 'Example Journal' } },
  abstract_inverted_index: { Materials: [0], design: [1], study: [2] },
  best_oa_location: { is_oa: true, pdf_url: arxivCopy },
};
const drafts = Array.from({ length: 4 }, (_, index) => ({
  ...journal, title: 'Materials design preprint ' + index, type: 'preprint',
  doi: 'https://doi.org/10.48550/arXiv.2604.0000' + index,
  primary_location: { source: { display_name: 'arXiv' } },
  best_oa_location: { is_oa: true, pdf_url: 'https://arxiv.org/pdf/2604.0000' + index },
}));

// 仅让限流计时器读到递增的毫秒数，各测试的检索日期由 options.now 固定。
let tick = Date.now();
function mockSources(t, results, extra = {}) {
  const hosts = [];
  t.mock.method(Date, 'now', () => (tick += 2000));
  t.mock.method(globalThis, 'fetch', async url => {
    hosts.push(url.host);
    if (url.host === 'api.openalex.org') return Response.json({ results });
    return Response.json(extra[url.host] ?? {}, { status: extra[url.host] ? 200 : 404 });
  });
  return hosts;
}

test('OpenAlex 先返回足量 arXiv 仍继续从选中的数据库补足正式版', async t => {
  // 有些预印本的类型被索引为 article，仍可通过 arXiv DOI 或主发表来源识别。
  const hosts = mockSources(t, [
    { ...drafts[0], type: 'article', primary_location: null },
    { ...drafts[1], type: 'article', doi: '', id: 'https://openalex.org/W456' },
    ...drafts.slice(2),
  ], {
    'www.ebi.ac.uk': { resultList: { result: [{
      id: '123', source: 'MED', title: 'Materials design for membranes', doi: '10.1234/membranes',
      firstPublicationDate: '2026-07-04', abstractText: 'A membrane study.',
      pubTypeList: { pubType: ['Journal Article'] }, journalInfo: { journal: { title: 'Example Journal' } },
    }] } },
    'api.crossref.org': { message: { items: [{
      type: 'journal-article', title: ['Materials design for alloys'], DOI: '10.1234/alloys',
      'container-title': ['Example Journal'], published: { 'date-parts': [[2026, 7, 9]] }, abstract: 'An alloy study.',
    }] } },
  });
  const result = await searchMaterials({ ...options, databases: ['OpenAlex', 'Europe PMC', 'Crossref'] });
  assert.deepEqual(new Set(hosts), new Set(['api.openalex.org', 'www.ebi.ac.uk', 'api.crossref.org']));
  assert.deepEqual(result.papers.map(p => p.doi).sort(), ['10.1234/alloys', '10.1234/membranes']);
});

test('同一来源中，排在 arXiv 之后且无 PDF 的期刊论文仍优先入选', async t => {
  mockSources(t, [...drafts.slice(0, 2), journal, {
    ...journal, title: 'Materials design for ceramics', doi: '10.1234/ceramics', best_oa_location: null,
  }]);
  const { papers } = await searchMaterials(options);
  assert.deepEqual(papers.map(p => p.doi).sort(), [journal.doi, '10.1234/ceramics']);
});

test('正式版不足时保留 arXiv 作为后备，不访问未选中的来源', async t => {
  const hosts = mockSources(t, [...drafts.slice(0, 3), journal]);
  const { papers } = await searchMaterials(options);
  assert.deepEqual(new Set(hosts), new Set(['api.openalex.org']));
  assert.equal(papers.length, 2);
  assert.equal(papers[0].doi, journal.doi);
  assert.match(papers[1].doi, /^10\.48550\/arxiv\./);
});

test('所有已选库均无正式版时仍保留可用的 arXiv 候选', async t => {
  const hosts = mockSources(t, drafts, { 'www.ebi.ac.uk': { hitCount: 0 } });
  const { papers } = await searchMaterials({ ...options, databases: ['OpenAlex', 'Europe PMC'] });
  assert.deepEqual(new Set(hosts), new Set(['api.openalex.org', 'www.ebi.ac.uk']));
  assert.ok(papers.length > 0 && papers.length <= options.perTopic);
  assert.ok(papers.every(p => p.doi.startsWith('10.48550/arxiv.')));
});

test('关闭预印本后按类型、DOI 和刊名排除 arXiv，保留附有 arXiv PDF 的正式期刊记录', async t => {
  mockSources(t, [
    { ...drafts[0], doi: '10.1234/preprint', primary_location: null },
    { ...drafts[1], type: 'article', primary_location: null },
    { ...drafts[2], type: 'article', doi: '', id: 'https://openalex.org/W123' },
    journal,
  ]);
  const { papers } = await searchMaterials({ ...options, includePreprints: false, perTopic: 4 });
  assert.deepEqual(papers.map(p => p.doi), [journal.doi]);
  assert.equal(papers[0].type, 'article');
  assert.deepEqual(papers[0].pdfUrls, [arxivCopy]);
});
