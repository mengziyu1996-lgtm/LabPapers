import { setTimeout as wait } from 'node:timers/promises';
import { isIP } from 'node:net';

// 主题检索只使用题名和摘要，不让参考文献中的关键词主导结果。
export const defaultTopics = [
  { id: 'ro', query: '"reverse osmosis" AND membrane AND ("molecular dynamics" OR "molecular simulation" OR "computational fluid dynamics" OR simulation)' },
  { id: 'ai', query: '("materials discovery" OR "materials design" OR "materials property prediction" OR "materials informatics") AND ("machine learning" OR "generative AI" OR "graph neural network" OR "deep learning")' },
  { id: 'agents', query: '("materials science" OR "materials discovery" OR "materials design" OR "materials research") AND ("AI agent" OR "LLM agent" OR "multi-agent" OR "agentic" OR "autonomous agent")' },
];
const topicNames = { ro: 'RO 膜模拟', ai: 'AI for Materials', agents: 'Agent for Materials' };
const array = value => Array.isArray(value) ? value : [];
const pad = n => String(n).padStart(2, '0');
const translations = language => (zh, ja) => language === 'ja' ? ja : zh;
function validDate(s) {
  return typeof s === 'string' && /^[1-9]\d{3}-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
}

export function dateRange({ now = new Date(), months = 12, fromDate = '', toDate = '', language = 'zh' } = {}) {
  const tr = translations(language);
  const today = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-');
  const to = toDate || today;
  if (!validDate(today) || !validDate(to) || (fromDate && !validDate(fromDate))) {
    throw new Error(tr('请按 YYYY-MM-DD 填写有效日期。', '有効な日付を YYYY-MM-DD 形式で入力してください。'));
  }
  if (to > today) throw new Error(tr('截止日期不能晚于今天。', '終了日は今日以前の日付にしてください。'));
  if (fromDate) {
    if (fromDate > to) throw new Error(tr('起始日期不能晚于截止日期。', '開始日は終了日以前にしてください。'));
    return { from: fromDate, to };
  }
  if (![1, 3, 6, 12, 24, 36, 60].includes(months)) {
    throw new Error(tr('可选月份数为 1、3、6、12、24、36 或 60。', '期間は 1、3、6、12、24、36、60 か月から選んでください。'));
  }
  // 以本地日历的截止日回推，月末不足时取当月最后一天，不让 3 月 31 日回推到 3 月初。
  const [y, m, d] = to.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 - months, 1));
  const last = new Date(Date.UTC(y, m - months, 0));
  first.setUTCDate(Math.min(d, last.getUTCDate()));
  return { from: first.toISOString().slice(0, 10), to };
}

function uniqueTopics(topics, tr) {
  if (!Array.isArray(topics) || !topics.length || topics.length > 6) {
    throw new Error(tr('请设置 1 到 6 个研究方向。', '研究テーマを 1～6 件設定してください。'));
  }
  const ids = new Map(), queries = new Set(), result = [];
  for (const topic of topics) {
    const id = topic?.id, query = typeof topic?.query === 'string' ? topic.query.trim() : '';
    if (!(Object.hasOwn(topicNames, id) || /^t[1-6]$/.test(id)) || !query || typeof id !== 'string') {
      throw new Error(tr('请检查主题编号及检索词。', 'テーマの番号と検索語を確認してください。'));
    }
    const key = query.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
    if (ids.has(id) && ids.get(id) !== key) {
      throw new Error(tr('不同检索词不能使用同一主题编号。', '異なる検索式に同じテーマ番号は使えません。'));
    }
    ids.set(id, key);
    if (queries.has(key)) continue;
    queries.add(key);
    const fallback = id === 'ro' ? tr(topicNames.ro, 'RO 膜シミュレーション') : topicNames[id] || query;
    result.push({ id, query, name: text(topic.name, 160) || fallback });
  }
  return result;
}

const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', ndash: '–', mdash: '—', alpha: 'α', beta: 'β', mu: 'μ' };
function text(s, limit = 1200) {
  if (typeof s !== 'string') return '';
  return s.slice(0, 65000)
    .replace(/<\/?(?:jats:)?(?:sup|sub|em|b|i|italic|bold|strong)>/gi, '')
    .replace(/<\/?[a-z][^<>]{0,1000}>/gi, ' ')
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, key) => {
      if (!key.startsWith('#')) return Object.hasOwn(entities, key) ? entities[key] : match;
      const n = Number(key.slice(1).replace(/^x/i, '0x'));
      return n > 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : ' ';
    })
    .replace(/[\s\u0000-\u001f\u007f]+/gu, ' ').trim().slice(0, limit);
}

function abstractFrom(index) {
  const words = [];
  for (const [word, positions] of Object.entries(index ?? {})) {
    for (const pos of array(positions)) {
      if (Number.isInteger(pos) && pos >= 0 && pos < 6000) words[pos] = word;
    }
  }
  return text(words.join(' '), 16000);
}

function normalizeDoi(raw) {
  const doi = String(raw ?? '').trim().toLowerCase().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/, '');
  return /^10\.\d{4,9}\/[^\s\\?#]{1,512}$/.test(doi) ? doi : '';
}

// 仅使用来源明确标为开放的那一份副本，不能由整篇论文的 OA 状态推断每个链接都可公开访问。
function pdfLinks(values) {
  const urls = new Set();
  for (const value of values) {
    if (typeof value !== 'string' || value.length > 3000 || !URL.canParse(value)) continue;
    const url = new URL(value);
    const host = url.hostname.replace(/\.$/, '');
    if (!host.includes('.') || host.startsWith('[') || isIP(host) || /(^|\.)(localhost|local|internal|home|lan|invalid|test)$/.test(host)) continue;
    if (url.protocol === 'http:' && /^(?:www\.)?(?:arxiv\.org|europepmc\.org)$/.test(url.hostname)) url.protocol = 'https:';
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port) urls.add(url.href);
  }
  return [...urls];
}

const alexFields = 'id,title,authorships,publication_date,primary_location,doi,abstract_inverted_index,best_oa_location,locations,type,is_retracted,cited_by_count';
function openAlex(item) {
  if (item.is_retracted || item.is_pulled || !['article', 'review', 'preprint'].includes(item.type)) return;
  const locations = [item.best_oa_location, item.primary_location, ...array(item.locations)];
  return {
    title: text(item.title), date: item.publication_date,
    authors: array(item.authorships).map(a => text(a?.author?.display_name || a?.raw_author_name, 240)).filter(Boolean),
    venue: text(item.primary_location?.source?.display_name), doi: normalizeDoi(item.doi),
    url: /^https:\/\/openalex\.org\/W\d+$/i.test(item.id) ? item.id : '',
    abstract: abstractFrom(item.abstract_inverted_index),
    pdfUrls: pdfLinks(locations.filter(loc => loc?.is_oa === true).map(loc => loc.pdf_url)),
    type: item.type, source: 'OpenAlex', citations: Number(item.cited_by_count) || 0,
  };
}

function europePmc(item) {
  const types = array(item.pubTypeList?.pubType).join(' ');
  if (!['MED', 'PMC', 'PPR'].includes(item.source) || !/^[A-Z0-9]+$/i.test(item.id || '')) return;
  if (/retract|withdrawn|correction|editorial|letter|comment|erratum|news\b/i.test(types) ||
      array(item.commentCorrectionList?.commentCorrection).some(c => /retract|withdraw/i.test(c?.type))) return;
  const preprint = item.source === 'PPR' || /preprint/i.test(types);
  const links = array(item.fullTextUrlList?.fullTextUrl);
  return {
    title: text(item.title), date: item.firstPublicationDate,
    authors: array(item.authorList?.author).map(a => text(a?.fullName || a?.collectiveName, 240)).filter(Boolean),
    venue: text(item.journalInfo?.journal?.title || item.bookOrReportDetails?.publisher),
    doi: normalizeDoi(item.doi), url: 'https://europepmc.org/article/' + item.source + '/' + item.id,
    abstract: text(item.abstractText, 16000),
    pdfUrls: pdfLinks(links.filter(l => /^pdf$/i.test(l?.documentStyle) &&
      (l.availabilityCode === 'OA' || /open access/i.test(l.availability) ||
       (item.isOpenAccess === 'Y' && l.availabilityCode === 'F'))).map(l => l.url)),
    type: preprint ? 'preprint' : /review/i.test(types) ? 'review' : 'article',
    source: 'Europe PMC', citations: Number(item.citedByCount) || 0,
  };
}

function crossref(item) {
  if (!['journal-article', 'proceedings-article'].includes(item.type)) return;
  if ([...array(item['updated-by']), ...array(item['update-to'])].some(u => /retract|withdraw|removal/i.test(u?.type))) return;
  const dates = ['published', 'published-online', 'issued', 'published-print']
    .map(k => item[k]?.['date-parts']?.[0]).filter(v => v?.length === 3)
    .map(([y, m, d]) => [y, pad(m), pad(d)].join('-')).sort();
  // Crossref 的 TDM 链接未必开放，不将其作为可下载全文。
  return {
    title: text(item.title?.[0]), date: dates[0],
    authors: array(item.author).map(a => text(a?.name || [a?.given, a?.family].filter(Boolean).join(' '), 240)).filter(Boolean),
    venue: text(item['container-title']?.[0]), doi: normalizeDoi(item.DOI), url: '',
    abstract: text(item.abstract, 16000), pdfUrls: [], type: 'article',
    source: 'Crossref', citations: Number(item['is-referenced-by-count']) || 0,
  };
}

// Crossref 按题名相关性召回，不将 NOT 后的词或括号组作为正向关键词。
function crossrefTerms(query) {
  const terms = [];
  let skip = 0, negate = false;
  for (const token of query.match(/"[^"]*"|[()]|[^\s()"]+/gu) || []) {
    if (skip) {
      if (token === '(') skip++;
      if (token === ')') skip--;
      continue;
    }
    if (token === 'NOT') { negate = !negate; continue; }
    if (negate) { if (token === '(') skip = 1; negate = false; continue; }
    if (!['(', ')', 'AND', 'OR'].includes(token)) terms.push(token.replaceAll('"', ''));
  }
  return terms.join(' ');
}

const apis = [
  {
    name: 'OpenAlex', base: 'https://api.openalex.org/works',
    params: (query, from, to, n, types) => ({
      'search.title_and_abstract': query, select: alexFields, per_page: n,
      filter: 'from_publication_date:' + from + ',to_publication_date:' + to + ',type:' + types.join('|') + ',has_abstract:true',
    }),
    rows: data => data.results, parse: openAlex,
  },
  {
    name: 'Europe PMC', base: 'https://www.ebi.ac.uk/europepmc/webservices/rest/search',
    params: (query, from, to, n) => ({
      query: 'TITLE_ABS:(' + query + ') AND HAS_ABSTRACT:y AND FIRST_PDATE:[' + from + ' TO ' + to + ']',
      format: 'json', resultType: 'core', pageSize: n,
    }),
    rows: data => data.hitCount === 0 ? [] : data.resultList?.result, parse: europePmc,
  },
  {
    name: 'Crossref', base: 'https://api.crossref.org/works',
    params: (query, from, to, n) => ({
      'query.title': crossrefTerms(query),
      filter: 'from-pub-date:' + from + ',until-pub-date:' + to + ',has-abstract:true,type:journal-article,type:proceedings-article',
      rows: n,
    }),
    rows: data => data.message?.items, parse: crossref,
  },
];

// 对同一个来源串行限速，避免多个窗口连续检索时触发匿名访问限制。
const queues = new Map();
function request(api, params, tr) {
  const url = new URL(api.base);
  url.search = new URLSearchParams(params).toString();
  const state = queues.get(api.name) ?? { done: Promise.resolve(), next: 0 };
  const job = state.done.then(async () => {
    if (state.next > Date.now()) await wait(state.next - Date.now());
    state.next = Date.now() + 1100;
    const res = await fetch(url, {
      redirect: 'error', signal: AbortSignal.timeout(16000),
      headers: { Accept: 'application/json', 'User-Agent': 'MaterialsLiterature/1.0' },
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(res.status === 429 ? tr('达到匿名访问限额（429）', '匿名アクセスの上限に達しました（429）') : 'HTTP ' + res.status);
    }
    const data = await res.json();
    const rows = api.rows(data);
    if (!Array.isArray(rows)) throw new Error(tr('未收到有效的文献列表', '文献一覧を取得できませんでした'));
    return { rows, incomplete: Boolean(data.meta?.timed_out) };
  });
  state.done = job.catch(() => {});
  queues.set(api.name, state);
  return job;
}

// Crossref 对普通检索词做相关度匹配，不要求每组关键词都出现。
// 默认主题校验两组概念是否同时出现；自定义检索式完全交给用户。
function matchesDefault(paper, id) {
  const corpus = (paper.title + ' ' + paper.abstract).replace(/[‐‑–—-]/g, ' ').toLowerCase();
  if (id === 'ro') {
    return /\b(reverse osmosis|ro membranes?)\b/.test(corpus)
      && /membrane|polyamide|thin film composite/.test(corpus)
      && /simulat|modelling|modeling|molecular dynamics|computational fluid dynamics|\bcfd\b/.test(corpus)
      && /molecular|atomistic|polyamide|spacer|polarization|fouling|permea|transport|flux|rejection|selectivity|diffusiv|hydrodynamic|membrane model|\bcfd\b/.test(corpus);
  }
  if (/\b(?:educational materials?|teaching materials?|english (?:language|material)|classroom|instructional materials?)\b/.test(corpus)) return false;
  if (!/\bmaterials?\b/.test(corpus)) return false;
  return id === 'agents'
    ? /\b(?:agents?|agentic|multiagent(?:s)?)\b/.test(corpus)
    : /machine learning|deep learning|generative ai|artificial intelligence|neural network/.test(corpus);
}

function usable(paper, from, to) {
  if (!paper?.title || !(paper.doi || paper.url) || !paper.abstract) return false;
  if (/^(?:[\[(]?(?:retract(?:ed|ion)|withdrawn|withdrawal|erratum|corrigendum|correction|editorial|publisher.s note|expression of concern)\b)/i.test(paper.title)) return false;
  return validDate(paper.date) && paper.date >= from && paper.date <= to;
}

// 0 正式记录，1 其他预印本，2 arXiv。开放副本的下载地址不能决定论文的出版类型。
export function publicationTier(p) {
  const doi = normalizeDoi(p.doi) || normalizeDoi(p.url);
  if (doi.startsWith('10.48550/arxiv.') || /\barxiv\b/i.test(p.venue) ||
      (!doi && /^https?:\/\/(?:[\w-]+\.)*arxiv\.org\/(?:abs|pdf|html)\//i.test(p.url))) return 2;
  return p.type === 'preprint' || /\b(?:chemrxiv|biorxiv|medrxiv)\b/i.test(p.venue) ? 1 : 0;
}

function typeAllowed(p, includePreprints, includeReviews) {
  if (!includePreprints && publicationTier(p)) return false;
  // Crossref 没有统一的综述类型，补充高置信度的题名标记。
  if (!includeReviews && (p.type === 'review' ||
      /\b(?:review of|(?:systematic|scoping|narrative|comprehensive|a|an) review|meta[- ]analysis|literature survey)\b|\breview\.?$/i.test(p.title))) return false;
  return true;
}

const titleKey = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export async function searchMaterials({
  now = new Date(), perTopic = 24, topics = defaultTopics, onProgress = () => {}, history = [],
  months = 12, fromDate = '', toDate = '', includePreprints = true, includeReviews = true, language = 'zh', databases,
  preferPublished = false,
} = {}) {
  const tr = translations(language);
  if (!Number.isInteger(perTopic) || perTopic < 1 || perTopic > 100) {
    throw new Error(tr('每个主题请设置 1 到 100 篇。', 'テーマごとの件数を 1～100 に設定してください。'));
  }
  const { from, to } = dateRange({ now, months, fromDate, toDate, language });
  const selected = databases === undefined ? apis : apis.filter(api => array(databases).includes(api.name));
  if (!selected.length) throw new Error(tr('请至少选择一个有效的文献数据库。', '有効な文献データベースを 1 つ以上選択してください。'));
  const types = ['article', includeReviews && 'review', includePreprints && 'preprint'].filter(Boolean);
  const ids = new Set(history.map(p => normalizeDoi(p.doi || p.url)).filter(Boolean));
  const titles = new Set(history.map(p => titleKey(p.title)).filter(Boolean));
  const papers = [], warnings = [];
  for (const { id, query, name } of uniqueTopics(topics, tr)) {
    const standard = defaultTopics.some(t => t.id === id && t.query === query);
    const group = new Map();
    for (const api of selected) {
      const label = name + ' · ' + api.name;
      onProgress(tr('正在检索 ' + label, label + ' を検索中'));
      try {
        const params = api.params(query, from, to, Math.min(100, perTopic * 2), types);
        if (api.name === 'OpenAlex') {
          // 周二、四增加对新发表论文的覆盖，其余日期按主题相关性召回。
          if (history.length && [2, 4].includes(now.getDay())) params.sort = 'publication_date:desc';
        }
        const { rows, incomplete } = await request(api, params, tr);
        if (incomplete) warnings.push(label + tr(' 检索超时，仅收到部分结果。', ' の検索がタイムアウトしたため、一部の結果のみを表示します。'));
        for (const row of rows) {
          if (!row) continue;
          const p = api.parse(row);
          if (!usable(p, from, to) || !typeAllowed(p, includePreprints, includeReviews) ||
              (standard && !matchesDefault(p, id))) continue;
          if (ids.has(p.doi) || titles.has(titleKey(p.title))) continue;
          if (p.doi) p.url = 'https://doi.org/' + encodeURIComponent(p.doi).replaceAll('%2F', '/');
          const key = p.doi || p.title.toLowerCase();
          if (!group.has(key)) group.set(key, { ...p, topic: id, topicName: name, query });
        }
      } catch (error) {
        const reason = error.name === 'TimeoutError' ? tr('连接超时', '接続がタイムアウトしました')
          : error instanceof SyntaxError ? tr('返回数据格式异常', '応答の形式が正しくありません')
          : error instanceof TypeError ? tr('连接失败，请检查网络', 'ネットワーク接続を確認してください') : error.message;
        warnings.push(label + tr(' 检索失败（', ' の検索に失敗しました（') + reason + '）。');
      }
      if (group.size >= perTopic &&
          (!preferPublished || [...group.values()].filter(p => !publicationTier(p)).length >= perTopic)) break;
    }
    // 在候选池中兼顾检索相关度与可读性，保留没有公开 PDF 的高相关结果。
    const candidates = [...group.values()].map((p, rank) => ({
      p, tier: preferPublished ? publicationTier(p) : 0,
      order: rank - (p.pdfUrls.length ? perTopic * 0.65 : 0) + (p.abstract.length < 160 ? perTopic : 0),
    }));
    papers.push(...candidates.sort((a, b) => a.tier - b.tier || a.order - b.order).slice(0, perTopic).map(c => c.p));
    if (!group.size) warnings.push(name + tr(' 未找到符合条件且附有摘要的新记录。', ' に該当する抄録付きの新しい文献は見つかりませんでした。'));
  }
  return { from, to, papers, warnings };
}
