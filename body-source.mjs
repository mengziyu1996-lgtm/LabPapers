import { open } from 'node:fs/promises';
import { isMainThread, parentPort, workerData, Worker } from 'node:worker_threads';

const maxBytes = 32 * 1024 * 1024, maxPages = 60, budget = 30000;
const clean = s => s.replace(/[\s\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim();
const key = s => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const prefix = /^(?:(?:[IVX]+|\d+(?:\.\d+)*|[A-Z])[.)]?\s+|第[一二三四五六七八九十\d]+[节節章]\s*)/u;
const start = /^(?:introduction|main|background|methods?|methodology|materials and methods|results(?: and discussion)?|experiments?|experimental (?:setup|section)|引言|方法|はじめに|序論|研究方法|実験方法|実験|結果|结果)$/i;
const end = /^(?:references|bibliography|literature cited|acknowledg(?:e)?ments?|(?:data|code|data and code) availability(?: statement)?|author contributions?|conflicts? of interest|funding|参考文献|引用文献|致谢|謝辞)(?:$|[:：])/i;
const caption = /^(?:(?:fig(?:ure)?\.?|table|scheme)\s*(?:S?\d+|[IVX]+)(?:\s*[.:|]| +[A-Z(])|[图表図]\s*\d+[ .：:])/i;
const headingWeight = /method|experimental|materials and|results|discussion|conclusion|validat|evaluation|limitation|方法|实验|実験|结果|結果|考察|结论|結論/i;

// Keep the PDF's reading order. Sorting all text by Y interleaves adjacent columns.
function rowsOf(items) {
  const rows = [];
  let row;
  function flush() {
    if (row && (row.s = clean(row.s))) rows.push(row);
    row = null;
  }
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    const [a, b, , , x, y] = item.transform;
    if (Math.abs(b) > Math.abs(a)) continue; // rotated margin labels
    const size = item.height || Math.abs(a) || 10;
    if (row && (Math.abs(row.y - y) > row.size * .65 || x < row.x - row.size)) flush();
    if (!row && item.str.trim()) row = {s:'', x, y, size};
    if (row) {
      if (x > row.right + size * .2) row.s += ' ';
      row.s += item.str;
      row.size = Math.max(row.size, size);
      row.right = x + item.width;
    }
    if (item.hasEOL) flush();
  }
  flush();
  return rows;
}

function joinLine(a, b) {
  if (!a) return b;
  if (a.endsWith('\u00ad')) return a.slice(0, -1) + b;
  if (a.endsWith('-')) {
    // Retain explicit compound terms and signed quantities.
    if (/[a-z]{2}-$/.test(a) && /^[a-z]/.test(b) &&
        !/\b(?:high|low|long|short|cross|self|non|multi|pre|post|in|out|end|state|two|three|first|well|real|closed|open|one|single|zero|data|machine|physics|water|large|small)-$/i.test(a))
      return a.slice(0, -1) + b;
    return a + b;
  }
  return a + (cjk.test(a.at(-1)) && cjk.test(b[0]) ? '' : ' ') + b;
}

// Reject apparent fragments, including broken equations and cross-page clauses.
function sentences(text) {
  const out = [];
  let pos = 0;
  for (const match of text.matchAll(/[。！？][」』”]?|[.!?](?:\d{1,3}(?:[–,-]\d{1,3})*)?["’”)]?(?=\s|$)/gu)) {
    const past = match.index + match[0].length;
    const s = text.slice(pos, past).trim();
    if (/\b(?:figs?|eqs?|refs?|sec|dr|mr|prof|vs|al|e\.g|i\.e)\.\d*$/i.test(s)) continue;
    if (/^\.\d/.test(match[0]) && /\d/.test(text[match.index - 1])) continue;
    pos = past;
    if (s.length < 25 || /^[A-Z][\w/-]*\s+(?:while |whenever |where |\((?:Fig\.|\d))/.test(s) ||
        (s.match(/\(/g)?.length || 0) !== (s.match(/\)/g)?.length || 0)) out.push('');
    else if (/^[\p{Lu}“"‘]/u.test(s) || cjk.test(s.slice(0, 5))) out.push(s);
    else out.push('');
  }
  return out;
}

function passages(pages, abstract, title) {
  const lengths = new Map(), margins = new Map(), seen = new Set(), choices = [];
  const original = key(abstract), originalTitle = key(title);
  for (const {rows, height} of pages) {
    for (const {s, size, y} of rows) {
      if (s.length > 35 && /\p{L}{3}/u.test(s)) {
        const font = Math.round(size * 2);
        lengths.set(font, (lengths.get(font) || 0) + s.length);
      }
      if (y < .1 * height || y > .9 * height) margins.set(s, (margins.get(s) || 0) + 1);
    }
  }
  const bodySize = [...lengths].sort((a, b) => b[1] - a[1])[0]?.[0] / 2 || 10;
  let weight = 0;
  pagesLoop: for (const {page, rows, height} of pages) {
    let text = '', prev, skip = false, front = page === 1 && rows.some(r => start.test(r.s.replace(prefix, '')));
    function flush() {
      let group = '';
      const submit = () => {
        const s = group;
        group = '';
        if (s.length < 120 || s.length > 850 || seen.has(s)) return;
        if ((s.match(/\p{L}/gu)?.length || 0) < s.length * .42 || /https?:\/\/|doi\.org|@|©|(?:\b\d+\.\d+ ){4}/i.test(s)) return;
        if (!cjk.test(s) && (s.match(/[a-z]{3,}/gi)?.length || 0) < 10) return;
        const evidence = /\d\s*(?:%|±|°|nm|mm|MPa|s\b)|\b(?:compared|validated|measured|simulat\w+|accuracy|baseline|experiment\w*|achieved|observed|outperform\w*)\b/i.test(s);
        choices.push({page, text:s, score:weight + Number(evidence) + Math.min(1, s.length / 450)});
        seen.add(s);
      };
      for (const sentence of sentences(text)) {
        const k = key(sentence);
        if (!sentence || sentence.length > 850 || (k.length > 24 && original.includes(k)) || caption.test(sentence)) {
          submit();
          continue;
        }
        if (group.length + sentence.length + 1 > 850) submit();
        group += (group ? ' ' : '') + sentence;
      }
      submit();
      text = '';
      prev = undefined;
    }
    for (const row of rows) {
      const {s, x, y, size} = row;
      if (/^(?:page\s*)?\d+(?:\s*(?:of|\/)\s*\d+)?$/i.test(s) || /^(?:https?:\/\/|arXiv:|doi:)/i.test(s) ||
          ((y < .1 * height || y > .9 * height) && margins.get(s) > 1) || (originalTitle && key(s) === originalTitle)) continue;
      const heading = s.replace(prefix, '').replace(/[:：]$/, '');
      if (end.test(heading)) { flush(); break pagesLoop; }
      if (/^(?:abstract|keywords?|摘要|抄録|要旨|关键词)(?:\s|[:：—]|$)/i.test(heading)) { flush(); front = true; continue; }
      if (start.test(heading) || (s.length < 115 && !/[.,。;]$/.test(s) && (size > bodySize * 1.08 || prefix.test(s) || headingWeight.test(heading) && s.length < 25))) {
        flush();
        if (start.test(heading) || headingWeight.test(heading)) front = false;
        if (headingWeight.test(heading)) weight = 2;
        else if (start.test(heading)) weight = 0;
        skip = false;
        continue;
      }
      if (front) continue;
      const gap = prev && (prev.y - y > prev.size * 1.98 || y > prev.y + size || Math.abs(x - prev.x) > 5 * size);
      if (gap || (prev && size > prev.size * 1.055)) { flush(); skip = false; }
      if (caption.test(s)) { flush(); skip = true; }
      if (/^\[\d+\]\s+[A-Z]\.|^\d+\.\s+[A-Z][\p{L}-]+,\s+[A-Z]\./u.test(s)) { flush(); skip = true; }
      if (!skip && (size < bodySize * .925 || size > bodySize * 1.08 || (!/\p{L}{2}/u.test(s) && !(text && /[.。]$/.test(s))) ||
          /^(?:[\d.−+-]+\s+){4}/.test(s))) { flush(); continue; }
      if (!skip) {
        if (prev && x - prev.x > size * .8 && /[.!?。]$/.test(prev.s)) flush();
        text = joinLine(text, s);
      }
      prev = row;
    }
    flush();
  }
  // Interleave ranked samples from equally sized portions, then restore source order.
  const bins = Array.from({length:12}, () => []);
  choices.forEach((p, i) => bins[Math.floor(i * bins.length / choices.length)].push(p));
  for (const bin of bins) bin.sort((a,b) => b.score - a.score);
  const keep = new Set();
  let remaining = budget;
  for (let i = 0; i < Math.max(...bins.map(bin => bin.length)); i++) {
    for (const bin of bins) if (bin[i]?.text.length <= remaining) {
      keep.add(bin[i]);
      remaining -= bin[i].text.length;
    }
  }
  return choices.filter(row => keep.has(row)).map(({page, text}, i) => ({id:'s' + (i + 1), page, text}));
}

async function parse({bytes, abstract, title}) {
  const {getDocumentProxy} = await import('unpdf');
  const pdf = await getDocumentProxy({data:new Uint8Array(bytes), isEvalSupported:false,
    disableFontFace:true, useSystemFonts:false, useWasm:false, verbosity:0});
  try {
    const pages = [];
    for (let n = 1; n <= Math.min(maxPages, pdf.numPages); n++) {
      let page;
      try {
        page = await pdf.getPage(n);
        pages.push({page:n, rows:rowsOf((await page.getTextContent()).items), height:page.getViewport({scale:1}).height});
      } catch { /* Retain original page numbers when an individual page is unreadable. */ }
      finally { page?.cleanup(); }
    }
    return passages(pages, abstract, title);
  } finally { await pdf.loadingTask.destroy(); }
}

if (!isMainThread && workerData?.job === 'paper-body') {
  parentPort.postMessage(await parse(workerData).catch(() => []));
}

export async function extractBody(file, {abstract = '', title = ''} = {}) {
  let handle, worker, timer;
  try {
    handle = await open(file, 'r');
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxBytes) return [];
    const bytes = await handle.readFile();
    if (bytes.length > maxBytes || !/^%PDF-[12]\.\d/.test(bytes.toString('latin1', 0, 8))) return [];
    worker = new Worker(new URL(import.meta.url), {
      workerData:{job:'paper-body', bytes, abstract:String(abstract).slice(0, 32000), title:String(title).slice(0, 2000)},
      execArgv:[], resourceLimits:{maxOldGenerationSizeMb:256}, stdout:true, stderr:true
    });
    worker.stdout.resume();
    worker.stderr.resume();
    return await new Promise(resolve => {
      timer = setTimeout(() => resolve([]), 20000);
      worker.once('message', resolve);
      worker.once('error', () => resolve([]));
      worker.once('exit', () => resolve([]));
    });
  } catch { return []; }
  finally {
    clearTimeout(timer);
    await worker?.terminate().catch(() => {});
    await handle?.close().catch(() => {});
  }
}
