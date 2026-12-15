import { isEnglishAbstract, topicName } from './analysis.mjs';

const zh = {
  modelSettings: '所用 CLI 与请求的模型设置', defaultModel: 'CLI 默认',
  title: '文献日报', range: '检索区间', to: ' 至 ', candidates: ' 条候选', selected: ' 篇选读',
  original: '原题', preprint: '预印本', caution: '请留意预印本的同行评审状态及后续版本。',
  link: '原文与出处', local: '本地 PDF', pages: ' 页', source: '下载来源', noPdf: '未获取 PDF。',
  why: '为什么值得读', innovation: '创新与局限', abstract: '摘要中译', outline: '论文大纲',
  english: '英文原文', translated: '英文译文', untranslated: '原文，暂无英译',
  bookmark: 'PDF 书签', text: 'PDF 正文标题', inferred: '摘要推断', warning: '本次检索提示',
  evidence: '导读依据题名、摘要和可提取的章节信息。摘要推断的大纲不代表原文章节。正式引用时请核对论文版本和全文。'
};
const ja = {
  modelSettings: '使用した CLI とリクエスト時のモデル設定', defaultModel: 'CLI の既定値',
  title: '本日の論文', range: '検索対象期間', to: ' ～ ', candidates: ' 本の候補', selected: ' 本を選定',
  original: '原題', preprint: 'プレプリント', caution: '査読状況と最新版の有無をご確認ください。',
  link: '論文の掲載ページ', local: '保存した PDF', pages: ' ページ', source: 'PDF の入手先', noPdf: 'PDF を取得できませんでした。',
  why: '読む意義', innovation: '新規性と限界', abstract: '抄録の日本語訳', outline: '論文の構成',
  english: '英語原文', translated: '英訳', untranslated: '原文、英訳なし',
  bookmark: 'PDF のしおり', text: 'PDF 本文の見出し', inferred: '抄録から推定', warning: '検索時の注意点',
  evidence: '論文紹介は原題、抄録、抽出できた章見出しに基づきます。抄録から推定した構成は実際の章立てとは限りません。引用時には論文の版と本文をご確認ください。'
};
const copy = language => language === 'ja' ? ja : zh;
export function sourceName(p, language = 'zh') {
  const t = copy(language);
  return p.headingSource === 'outline' ? t.bookmark : p.headingSource === 'text' ? t.text : t.inferred;
}

const escape = s => String(s ?? '').replace(/[\r\n]+/g, ' ').replace(/([\\`*_[\]<>])/g, '\\$1');
function abstractText(value) {
  return escape(value).trim().replace(/^([#+=-])/, '\\$1').replace(/^(\d{1,9})([.)])(?=\s)/, '$1\\$2')
    .replace(/&(?=#?\w+;)/g, '&amp;').replace(/([~$])/g, '\\$1');
}

function abstracts(p, t) {
  const original = typeof p.abstract === 'string' ? p.abstract.trim() : '';
  const english = isEnglishAbstract(original);
  const translated = !english && typeof p.abstractEn === 'string' && p.abstractEn.trim();
  const first = translated || original;
  const label = english ? t.english : translated ? t.translated : t.untranslated;
  const lines = first ? ['### Abstract（' + label + '）', '', abstractText(first), ''] : [];
  if (p.translation && abstractText(p.translation) !== abstractText(first)) {
    lines.push('### ' + t.abstract, '', abstractText(p.translation), '');
  }
  return lines;
}

export function bodyMarkdown(p, language='zh') {
  const jp=language==='ja';
  const lines=[jp?'### 本文の重要箇所の翻訳':'### 正文重点翻译',''];
  if(!p.bodyTranslations?.length) {
    if (!p.bodyNotice) return [];
    return [...lines,escape(p.bodyNotice),''];
  }
  for(const part of p.bodyTranslations) {
    const page=Number(part.page);
    const location=jp?'PDF '+page+' ページ':'PDF 第 '+page+' 页';
    const ref=/^[\p{L}\p{N}_.-]+\.pdf$/iu.test(p.pdf) && Number.isInteger(page) && page>0
      ? '['+location+'](./'+p.pdf+'#page='+page+')' : location;
    lines.push('#### '+escape(part.label)+' · '+ref,'',abstractText(part.translation),'');
  }
  return lines;
}

function link(label, raw) {
  if (!URL.canParse(raw)) return '';
  const url = new URL(raw);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
  return '[' + label + '](<' + url.href + '>)';
}
function diagnostics(value, language) {
  if (!value || language !== 'ja') return value;
  // 已存档的报告或旧版 PDF 下载器可能仍提供中文状态。
  return value.replaceAll('本地 PDF 为 arXiv 版本，与期刊版可能有差异。', '保存した PDF は arXiv 版です。出版版と異なる場合があります。')
    .replaceAll('上次保存的 PDF 无法打开，已改用摘要。', '保存済みの PDF が開けないため、抄録を使用しました。')
    .replaceAll('部分页面无法提取文字。', '一部のページから文字を抽出できませんでした。')
    .replaceAll('正文标题仅检索前 60 页。', '本文の見出しの検索は最初の 60 ページに限られます。')
    .replaceAll('未识别出明确的章节标题。', '章見出しを特定できませんでした。')
    .replaceAll('无可提取的文字或书签，可能需要 OCR。', '文字やしおりを抽出できません。OCR が必要な場合があります。')
    .replaceAll('未找到开放获取的 PDF 链接。', '公開 PDF のリンクが見つかりませんでした。')
    .replaceAll('同名文件已存在，未覆盖。', '同名のファイルがあるため、上書きしませんでした。')
    .replaceAll('PDF 文件写入失败。', 'PDF を保存できませんでした。')
    .replaceAll('开放链接未能返回可解析的 PDF（仅 HTTPS，最多 32 MiB）。可通过原文链接核对。',
      '公開リンクから読み取り可能な PDF（HTTPS のみ、32 MiB 以下）を取得できませんでした。掲載ページをご確認ください。');
}

export function reportMarkdown(issue) {
  const t = copy(issue.language);
  const lines = ['# ' + t.title + ' · ' + issue.day, '',
    [t.range + ' ' + issue.from + t.to + (issue.to || issue.day), issue.count + t.candidates,
      issue.items.length + t.selected].join('　·　'), ''];
  const requested = [...new Set(issue.engines || [])].map(engine =>
    escape(engine) + '（' + escape(issue.models?.[engine] || t.defaultModel) + '）');
  if (requested.length) lines.push('**' + t.modelSettings + '**　' + requested.join(' / '), '');
  for (const [i, p] of issue.items.entries()) {
    const preprint = p.type === 'preprint';
    const links = [link(t.link, p.url)];
    if (p.pdf && /^[\p{L}\p{N}_.-]+\.pdf$/iu.test(p.pdf)) {
      links.push('[' + t.local + '](./' + p.pdf + ')' + (p.pages ? ' · ' + p.pages + t.pages : ''));
      if (p.pdfSource) links.push(link(t.source, p.pdfSource));
    }
    lines.push('## ' + (i + 1) + '. ' + escape(p.titleZh), '', '**' + t.original + '**　' + escape(p.title), '',
      [topicName(p.topic, issue), preprint ? t.preprint : '', p.venue, p.date].filter(Boolean).map(escape).join(' · '), '',
      links.filter(Boolean).join('　'), '');
    if (preprint) lines.push(t.caution, '');
    if (p.copyNote) lines.push(escape(diagnostics(p.copyNote, issue.language)), '');
    if (p.pdfWarning || !p.pdf) lines.push(escape(diagnostics(p.pdfWarning, issue.language) || t.noPdf), '');
    lines.push('**' + t.why + '**　' + escape(p.why), '', '**' + t.innovation + '**　' + escape(p.innovation), '',
      ...abstracts(p, t), ...bodyMarkdown(p,issue.language), '### ' + t.outline + ' · ' + sourceName(p, issue.language), '',
      ...p.outline.map(s => '- ' + escape(s)), '');
  }
  lines.push('---', '', t.evidence, '');
  if (issue.items.some(p=>p.bodyTranslations?.length)) {
    lines.push(issue.language==='ja'
      ? '本文の翻訳は抜粋です。ページ番号は保存した PDF の先頭から数えます。原文はアプリで確認できます。'
      : '正文重点翻译为选段节译。页码按已下载 PDF 的首页起算，桌面应用内可展开对照原文。','');
  }
  if (issue.warnings?.length) lines.push('### ' + t.warning, '', ...issue.warnings.map(w => '- ' + escape(diagnostics(w, issue.language))));
  return lines.join('\n');
}
