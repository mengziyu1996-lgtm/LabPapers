import { defaultTopics, publicationTier } from './sources.mjs';

// 用标题和摘要做可复现的候选排序。以下信号只表示值得进一步核读，不判定论文是否首创。
const words = value => String(value ?? '').normalize('NFKC').toLowerCase()
  .replace(/[^\p{L}\p{N}%]+/gu, ' ').trim();
const compact = value => words(value).replaceAll(' ', '');
const doiOf = p => String(p.doi || (/^https?:\/\/(?:dx\.)?doi\.org\//i.test(p.url) ? p.url : ''))
  .toLowerCase().trim().replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/, '');
const pdfs = p => Array.isArray(p.pdfUrls) ? p.pdfUrls.filter(Boolean) : [];

function descriptor(p) {
  const doi = doiOf(p);
  const tier = publicationTier(p);
  const title = words(p.title).replace(/^preprint\s+|(?:\s+preprint|\s+version \d+|\s+v\d+)$/g, '');
  const tokens = new Set(title.split(' ').filter(w => !/^(?:the|a|an|and|for|in|of|to|on|with|by|from|via)$/.test(w)));
  const authors = words(p.authors?.[0]).split(' ').filter(w => w.length > 1);
  const arxiv = /(?:10\.48550\/arxiv\.|arxiv\.org\/(?:abs|pdf)\/)(\d{4}\.\d{4,5})/i.exec(doi || p.url)?.[1];
  return {
    p, doi, arxiv, authors, tokens, title, canonical: compact(title),
    tier, preprint: tier > 0,
    time: Date.parse(p.date) || 0
  };
}

function duplicate(a, b) {
  if ((a.doi && a.doi === b.doi) || (a.arxiv && a.arxiv === b.arxiv) ||
      (a.p.url && a.p.url === b.p.url) || (a.canonical && a.canonical === b.canonical)) return true;
  // 预印本改题只在作者有交集、标题足够长且极为相似时合并。
  if (!(a.preprint || b.preprint) || !a.authors.some(name => b.authors.includes(name))) return false;
  const [short, long] = a.tokens.size <= b.tokens.size ? [a.tokens, b.tokens] : [b.tokens, a.tokens];
  if (short.size < 5 || short.size < long.size * 0.7) return false;
  let overlap = 0;
  for (const token of short) if (long.has(token)) overlap++;
  return overlap === short.size || overlap / long.size >= 0.9;
}

// 每组特征只计一次，避免长摘要或反复出现的关键词主导排名。
function domainFit(topic, title, corpus) {
  const signal = (weight, pattern) => !pattern.test(corpus) ? 0 : weight * (pattern.test(title) ? 1.3 : 1);
  if (topic === 'ro') {
    return signal(1.5, /\b(reverse osmosis|[a-z]*ro membranes?)\b/)
      + signal(2.5, /molecular dynamics|molecular simulations?|atomistic|coarse grained|non equilibrium md|computational fluid dynamics|\bcfd\b|lattice boltzmann|finite element/)
      + signal(1.4, /simulation|simulat[ei]|modelling|modeling|numerical|transport model/)
      + signal(2.0, /membrane transport|permeab|permeation|rejection|salt passage|water (?:flux|transport)|diffus|concentration polarization|fouling|feed spacer/)
      + signal(1.2, /polyamide|nanopore|nanoporous|pore size|channels?|thin film composite|active layer/)
      - signal(2.2, /techno economic|reverse osmosis brine|wave energy|pressure pump|hydraulic energy recovery/);
  }
  const materials = signal(2.1, /\bmaterials? (?:science|informatics|research|discovery|design|exploration|screening|propert\w*)\b|inverse (?:materials? )?design|property prediction/)
    + signal(1.4, /crystal|alloy|electrode|catalys|ceramic|polymer|perovskite|inorganic|electrolyte|metal organic|nanomaterial|band ?gap|density functional|\bdft\b|molecular dynamics|solid state|synthesis/);
  if (topic === 'agents') {
    return materials
      + signal(2.2, /\bagentic\b|\b(?:ai|autonomous|multi|llm|language model) ?agents?\b/)
      + signal(1.7, /end to end|closed loop|self driving|autonomous|tool use|tool calling|orchestrat|(?:execut|automat)\w* (?:the |an? )?(?:entire |multi step )?(?:screening|tasks?|experiments?|workflow|simulation)/)
      + signal(1.4, /screening|screened|simulations?|experiments?|data extraction|literature mining|laborator|synthesis/)
      + signal(1.0, /pipeline|workflow|tool[s ]|reasoning|planning|feedback|iterative/);
  }
  return materials
    + signal(1.5, /machine learning|deep learning|graph neural|\bgnn\b|generative ai|foundation model|neural network/)
    + signal(1.7, /inverse design|equivariant|physics (?:informed|guided)|active learning|transformer|generative|diffusion model|bayesian|uncertainty|multimodal|contrastive learning|graph neural/)
    + signal(1.0, /predict|screen|generat|optimi[sz]|discovery/);
}

// 自定义检索沿用用户自己的关键词。OR 取匹配较好的一支，AND 和并列词看覆盖率，
// NOT 只扣分。布尔表达式作为排序提示，数据源的词形还原差异不导致本地剔除。
function queryFit(query, title, corpus) {
  if (!query) return 0;
  const tokens = (query.match(/"[^"]*"|[()]|[^\s()"]+/gu) || []).slice(0, 200);
  const heading = ' ' + title + ' ', full = ' ' + corpus + ' ';
  let i = 0;
  function group() {
    let best = -Infinity, matches = 0, count = 0, negate = false;
    const value = () => matches / Math.max(1, count);
    while (i < tokens.length) {
      const token = tokens[i++];
      if (token === ')') break;
      if (token === 'OR') {
        best = Math.max(best, value());
        matches = count = 0;
        negate = false;
        continue;
      }
      if (token === 'AND') continue;
      if (token === 'NOT') { negate = !negate; continue; }
      let hit;
      if (token === '(') {
        hit = group();
      } else {
        const term = words(token);
        if (!term || /^(?:a|an|the|by|on|and|of|for|in|to|with|or|from|via|at)$/.test(term)) continue;
        const form = ' ' + term + ' ';
        hit = heading.includes(form) ? 1 : full.includes(form) ? 0.7 : 0;
      }
      if (negate) matches -= Math.max(0, hit);
      else { matches += hit; count++; }
      negate = false;
    }
    return Math.max(best, value());
  }
  return 9 * group();
}

function score(row, latest) {
  const { p, title, time } = row;
  const abstract = words(p.abstract);
  const text = title + ' ' + abstract;
  const proposed = /\b(?:propos|introduc|develop|present|implement|construct|design|deriv|establish|demonstrat)(?:e|ed|es|ing|d|s)?\b/.test(abstract);
  const checked = /\b(?:validat\w*|evaluat\w*|benchmark\w*|tested|verif\w*|experiments?|experimental validation|measured|simulations? were performed)\b/.test(abstract);
  const comparison = /baseline|compar(?:ed|ison|able|ing)|outperform|relative to|exceeds?|higher than|lower than|versus|ablation|state of the art/.test(abstract);
  const quantitative = /\d+\s*%|\b(?:rmse|mae|r2|f1|accuracy|precision|recall|error)\b.{0,24}\d/.test(abstract);
  const query = String(p.query ?? p.topicQuery ?? '').trim();
  const standard = defaultTopics.some(t => t.id === p.topic && (!query || query === t.query));
  const relevance = standard ? domainFit(p.topic, title, text) : queryFit(query, title, text);
  const independent = (standard && /ab initio|first principles/.test(abstract)) ||
    /cross validation|hold out|out of distribution|independent (?:studies|data)|experimental (?:data|results|measurements)|validated (?:against|by|using)/.test(abstract);
  const review = p.type === 'review' || /\b(?:review|survey|perspective|overview)\b/.test(title)
    || /\b(?:we review|this (?:review|survey)|this paper reviews)\b/.test(abstract);
  const evidence = 0.7 * proposed + 0.9 * checked + 0.7 * comparison + 0.5 * quantitative
    + 0.8 * independent + (proposed && (checked || independent) ? 0.6 : 0);
  const freshness = Math.max(0, 1 - (latest - time) / (365 * 86400000));
  return relevance + evidence + 1.4 * freshness + (pdfs(p).length ? 1.7 : 0)
    - (review ? 4 : 0) - (abstract.length < 150 ? 1.5 : 0);
}

export function shortlist(papers, history = [], perTopic = 6, { preferPublished = false } = {}) {
  if (!Number.isInteger(perTopic) || perTopic < 1) throw new RangeError('每个主题的候选数应为正整数。');
  const seen = history.map(descriptor);
  const candidates = papers.filter(p => p?.title && p.topic).map(descriptor);
  const latest = Math.max(0, ...candidates.map(c => c.time));
  const groups = [];
  for (const item of candidates) {
    // A 与 B 同 DOI、B 与 C 同题时，三个版本都属于同一组。
    const group = [item];
    for (let i = groups.length - 1; i >= 0; i--) {
      if (groups[i].some(other => duplicate(item, other))) group.push(...groups.splice(i, 1)[0]);
    }
    groups.push(group);
  }
  const topics = new Map(candidates.map(c => [c.p.topic, []]));
  const byVersion = (a, b) => preferPublished ? a.tier - b.tier : 0;
  const byScore = (a, b) => b.score - a.score || b.time - a.time;
  for (const group of groups) {
    if (group.some(row => seen.some(old => duplicate(row, old)))) continue;
    for (const row of group) {
      // 只合并同 DOI 的 PDF，不把不同版本的文件串接到正式版记录上。
      const sources = row.doi ? group.filter(other => row.doi === other.doi) : [row];
      row.p = { ...row.p, pdfUrls: [...new Set(sources.flatMap(s => pdfs(s.p)))] };
      row.score = score(row, latest);
    }
    const best = group.sort((a, b) => byVersion(a, b) || Number(!!b.p.pdfUrls.length) - Number(!!a.p.pdfUrls.length)
      || Number(a.preprint) - Number(b.preprint) || b.score - a.score || b.time - a.time)[0];
    topics.get(best.p.topic).push(best);
  }
  const rows = [...topics.values()].flatMap(group => group.sort((a, b) => byVersion(a, b) || byScore(a, b))
    .slice(0, perTopic));
  if (!preferPublished) return rows.map(row => row.p);
  // 先去重、排除历史，再按整期的最低篇数补位。已有两篇就不为凑第三篇引入预印本。
  const selected = rows.filter(row => row.tier === 0);
  for (const tier of [1, 2]) {
    if (selected.length >= 2) break;
    selected.push(...rows.filter(row => row.tier === tier).sort(byScore).slice(0, 2 - selected.length));
  }
  return selected.map(row => row.tier ? { ...row.p, type: 'preprint' } : row.p);
}
