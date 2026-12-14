import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultTopics, searchMaterials } from '../sources.mjs';

const now = new Date(2026, 11, 14, 12);
const topics = [{ id: 'ro', query: '"reverse osmosis" AND simulation' }];
const sample = {
  id: 'https://openalex.org/W123', title: 'RO &amp; water', type: 'article',
  doi: 'https://doi.org/10.1234/ABC', publication_date: '2025-12-14',
  authorships: [{ author: { display_name: 'J. Wu' } }],
  abstract_inverted_index: { water: [0, 2], and: [1], 'transport.': [3], invalid: [-1, 1e12] },
  primary_location: { source: { display_name: 'Journal' }, is_oa: false, pdf_url: 'https://site.org/closed.pdf' },
  best_oa_location: { is_oa: true, pdf_url: 'https://site.org/open.pdf' },
  locations: [
    { is_oa: true, pdf_url: 'https://site.org/open.pdf' },
    { is_oa: true, landing_page_url: 'https://site.org/article' },
    { is_oa: true, pdf_url: 'file:///secret.pdf' },
    { is_oa: true, pdf_url: 'https://user:foo@site.org/open.pdf' },
    { is_oa: false, pdf_url: 'https://site.org/closed.pdf' },
    { is_oa: true, pdf_url: 'http://arxiv.org/pdf/2512.00001' },
  ],
};

test('默认三个材料主题可分别配置，只采纳开放副本并过滤无效候选', async t => {
  assert.deepEqual(defaultTopics.map(topic => topic.id), ['ro', 'ai', 'agents']);
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    urls.push(url);
    assert.equal(options.redirect, 'error');
    return Response.json({ results: [
      ...[{ is_retracted: true }, { is_pulled: true }, { type: 'dataset' }, { publication_date: '2026-12-15' },
        { publication_date: '2026-02-31' }, { publication_date: '2025-12-13' },
        { title: 'Retraction note: RO' }, { abstract_inverted_index: null }].map(p => ({ ...sample, ...p })),
      sample, { ...sample, doi: '10.1234/abc' },
      { ...sample, id: 'https://openalex.org/W456', doi: '', title: 'A preprint', type: 'preprint', publication_date: '2026-12-14' },
    ] });
  });
  const result = await searchMaterials({ now, perTopic: 2, topics });
  assert.equal(urls.length, 1);
  assert.equal(urls[0].origin, 'https://api.openalex.org');
  assert.equal(urls[0].searchParams.get('search.title_and_abstract'), topics[0].query);
  assert.equal(result.from, '2025-12-14');
  assert.equal(result.to, '2026-12-14');
  assert.deepEqual(result.warnings, []);
  assert.equal(result.papers.length, 2);
  const [p, preprint] = result.papers;
  assert.equal(p.title, 'RO & water');
  assert.equal(p.doi, '10.1234/abc');
  assert.equal(p.url, 'https://doi.org/10.1234/abc');
  assert.equal(p.topic, 'ro');
  assert.equal(p.abstract, 'water and water transport.');
  assert.deepEqual(p.authors, ['J. Wu']);
  assert.deepEqual(p.pdfUrls, ['https://site.org/open.pdf', 'https://arxiv.org/pdf/2512.00001']);
  assert.equal(preprint.url, 'https://openalex.org/W456');
  assert.equal(preprint.type, 'preprint');
});

test('OpenAlex 限流时保留告警、转用 Europe PMC 及 Crossref，TDM 不作开放全文', async t => {
  const urls = [];
  const article = {
    id: '123', source: 'MED', title: 'Osmosis', firstPublicationDate: '2024-02-29',
    abstractText: 'A study.', pubTypeList: { pubType: ['Journal Article'] },
    fullTextUrlList: { fullTextUrl: [
      { availabilityCode: 'OA', documentStyle: 'pdf', url: 'https://site.org/read.pdf' },
      { availabilityCode: 'S', documentStyle: 'pdf', url: 'https://site.org/closed.pdf' },
    ] },
  };
  const fallback = {
    type: 'journal-article', title: ['Simulation'], DOI: '10.1234/XYZ', abstract: '<jats:p>Study</jats:p>',
    published: { 'date-parts': [[2023, 2, 28]] }, link: [{ URL: 'https://site.org/tdm.pdf' }],
  };
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url.host);
    if (url.host === 'api.openalex.org') return new Response(null, { status: 429 });
    if (url.host === 'www.ebi.ac.uk') return Response.json({ resultList: { result: [
      { ...article, title: 'Another', pubTypeList: { pubType: ['Retracted Publication'] } }, article,
    ] } });
    return Response.json({ message: { items: [
      { ...fallback, DOI: '10.1234/W', 'updated-by': [{ type: 'retraction' }] },
      { ...fallback, DOI: '10.1234/Y', type: 'book' }, fallback,
    ] } });
  });
  const result = await searchMaterials({ now: new Date(2024, 1, 29), perTopic: 2, topics });
  assert.deepEqual(urls, ['api.openalex.org', 'www.ebi.ac.uk', 'api.crossref.org']);
  assert.equal(result.from, '2023-02-28');
  assert.equal(result.to, '2024-02-29');
  assert.match(result.warnings[0], /429/);
  assert.equal(result.papers.length, 2);
  const [pmc, cr] = result.papers;
  assert.equal(pmc.url, 'https://europepmc.org/article/MED/123');
  assert.deepEqual(pmc.pdfUrls, ['https://site.org/read.pdf']);
  assert.deepEqual(cr.pdfUrls, []);
  assert.equal(cr.doi, '10.1234/xyz');
  assert.equal(cr.abstract, 'Study');
});

test('无效参数在发出请求前被拒绝', async () => {
  await assert.rejects(searchMaterials({ perTopic: 0 }), /100/);
  await assert.rejects(searchMaterials({ topics: [{ id: 'ro', query: '' }] }), /检索词/);
  await assert.rejects(searchMaterials({ topics: [{ id: 'unknown', query: 'x' }] }), /编号/);
});

test('默认检索过滤将教材误识别为材料科学的文献', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ results: [
    { ...sample, title: 'Generative AI in Primary English Material Design' },
    { ...sample, title: 'Machine learning for materials discovery', doi: '10.1234/GOOD' },
  ] }));
  const result = await searchMaterials({ now, perTopic: 1, topics: [defaultTopics[1]] });
  assert.deepEqual(result.papers.map(p => p.doi), ['10.1234/good']);
});
