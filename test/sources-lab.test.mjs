import test from 'node:test';
import assert from 'node:assert/strict';
import { dateRange, searchMaterials } from '../sources.mjs';

const now = new Date(2026, 11, 14, 0, 15);
const topic = { id: 't1', name: '都市林の保全', query: 'urban forestry' };
const record = {
  title: 'Urban forestry in Tokyo', doi: 'https://doi.org/10.1234/sample',
  type: 'article', publication_date: '2026-04-20',
  abstract_inverted_index: { urban: [0], forestry: [1] },
};

test('滚动检索以截止日为基准，回溯到月底时不溢出，保留本地日历', () => {
  assert.deepEqual(dateRange({ now }), { from: '2025-12-14', to: '2026-12-14' });
  for (const [months, toDate, from] of [
    [1, '2024-03-31', '2024-02-29'], [1, '2025-03-31', '2025-02-28'],
    [3, '2026-05-31', '2026-02-28'], [6, '2026-01-31', '2025-07-31'],
    [12, '2024-02-29', '2023-02-28'], [24, '2026-01-01', '2024-01-01'],
    [36, '2026-04-30', '2023-04-30'], [60, '2024-02-29', '2019-02-28'],
  ]) assert.deepEqual(dateRange({ now, months, toDate }), { from, to: toDate });
  assert.deepEqual(dateRange({ now, fromDate: '2026-01-01', toDate: '' }), { from: '2026-01-01', to: '2026-12-14' });
});

test('失败时在联网前拒绝非法日期和重复编号，支持日本語', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected request'); });
  for (const [options, message] of [
    [{ fromDate: '2025-02-29' }, /有效日期/], [{ months: 2 }, /月份数/],
    [{ fromDate: '2026-06-15', toDate: '2026-06-14' }, /起始日期/],
    [{ toDate: '2026-12-15', language: 'ja' }, /今日以前/],
    [{ toDate: '2026-2-01', language: 'ja' }, /有効な日付/],
    [{ topics: [topic, { ...topic, query: 'climate' }] }, /编号/],
    [{ topics: Array(7).fill(topic) }, /6/],
    [{ topics: [{ ...topic, id: 't7' }] }, /编号/],
  ]) await assert.rejects(searchMaterials({ now, ...options }), message);
  assert.equal(fetch.mock.callCount(), 0);
});

test('自定义主题可脱离材料领域，合并重复检索词，排除历史、预印本、综述和日期不符的记录', async t => {
  const logs = [], urls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url);
    return Response.json({ results: [
      { ...record, type: 'review', doi: '10.1234/review' },
      { ...record, type: 'preprint', doi: '10.1234/preprint' },
      { ...record, doi: '10.48550/arxiv.2604.12345' },
      { ...record, title: 'A systematic review of urban forestry', doi: '10.1234/review2' },
      { ...record, publication_date: '2026-04-21', doi: '10.1234/late' },
      { ...record, title: 'Urban forestry in Osaka', doi: '10.1234/history' },
      record,
    ] });
  });
  const r = await searchMaterials({
    now, language: 'ja', includePreprints: false, includeReviews: false, perTopic: 1,
    fromDate: '2026-04-20', toDate: '2026-04-20', onProgress: message => logs.push(message),
    history: [{ doi: 'https://doi.org/10.1234/HISTORY' }],
    topics: [topic, { id: 't6', name: '重複', query: '  Urban  Forestry ' }],
  });
  assert.equal(urls.length, 1);
  assert.equal(urls[0].searchParams.get('search.title_and_abstract'), topic.query);
  assert.equal(urls[0].searchParams.get('filter'),
    'from_publication_date:2026-04-20,to_publication_date:2026-04-20,type:article,has_abstract:true');
  assert.match(logs[0], /都市林の保全.*検索中/);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual([r.from, r.to], ['2026-04-20', '2026-04-20']);
  assert.deepEqual(r.papers.map(p => [p.doi, p.topic, p.query, p.topicName]), [['10.1234/sample', topic.id, topic.query, topic.name]]);
});

test('代理失败、匿名访问限额和无结果提示均按配置输出日语', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.host === 'api.openalex.org') return new Response(null, { status: 429 });
    if (url.host === 'www.ebi.ac.uk') throw new TypeError('fetch failed');
    return Response.json({ message: { items: [] } });
  });
  const r = await searchMaterials({ now, topics: [{ ...topic, id: 't6' }], language: 'ja' });
  assert.deepEqual(r.papers, []);
  assert.match(r.warnings[0], /都市林の保全.*検索に失敗.*429/);
  assert.match(r.warnings[1], /ネットワーク接続/);
  assert.match(r.warnings[2], /見つかりませんでした/);
});

test('数据库白名单忽略重复，只请求选中的来源，不向未授权来源补搜', async t => {
  const hosts = [], terms = [];
  t.mock.method(globalThis, 'fetch', async url => {
    hosts.push(url.host);
    terms.push(url.searchParams.get('query.title'));
    return Response.json({ message: { items: [{
      type: 'journal-article', title: [record.title], DOI: record.doi, abstract: 'Urban forestry',
      published: { 'date-parts': [[2026, 4, 20]] },
    }] } });
  });
  await assert.rejects(searchMaterials({ databases: [] }), /数据库/);
  await assert.rejects(searchMaterials({ databases: ['other'], language: 'ja' }), /データベース/);
  await assert.rejects(searchMaterials({ databases: 'OpenAlex' }), /数据库/);
  assert.deepEqual(hosts, []);
  const r = await searchMaterials({ now, topics: [{ ...topic, query: '"urban forestry" NOT (fire OR smoke)' }],
    databases: ['Crossref', 'other', 'Crossref'] });
  assert.deepEqual(hosts, ['api.crossref.org']);
  assert.deepEqual(terms, ['urban forestry']);
  assert.equal(r.papers.length, 1);
  assert.equal(r.papers[0].source, 'Crossref');
});
