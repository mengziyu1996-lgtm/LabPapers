import { lookup } from 'node:dns';
import { get } from 'node:https';
import { isIP } from 'node:net';
import { open, unlink } from 'node:fs/promises';
import { isMainThread, parentPort, workerData, Worker } from 'node:worker_threads';
import ipaddr from 'ipaddr.js';

const maxBytes = 32 * 1024 * 1024;
const maxPages = 60;
const locale = language => (zh, ja) => language === 'ja' ? ja : zh;
const clean = value => String(value ?? '').replace(/[\s\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim();
const failure = warning => ({ ok: false, headings: [], warning });

// Validate the actual records supplied to the TLS socket, without a second DNS lookup.
function publicLookup(host, options, done) {
  lookup(host, { all: true }, (err, records) => {
    if (err) return done(err);
    const valid = records.filter(({ address }) => {
      const ip = ipaddr.process(address);
      return ip.range() === 'unicast' &&
        (ip.kind() === 'ipv4' || ip.match(ipaddr.parse('2000::'), 3));
    });
    if (!valid.length || valid.length !== records.length) return done(new Error('非公网地址'));
    if (options.all) return done(null, valid);
    done(null, valid[0].address, valid[0].family);
  });
}

function request(url, signal) {
  return new Promise((resolve, reject) => {
    get(url, {
      signal, lookup: publicLookup, agent: false,
      headers: { Accept: 'application/pdf', 'Accept-Encoding': 'identity', 'User-Agent': 'PaperAgent/1.0' }
    }, resolve).once('error', reject);
  });
}

async function fetchPdf(raw) {
  const signal = AbortSignal.timeout(15_000);
  let url = new URL(raw);
  for (let hop = 0; hop <= 3; hop++) {
    const host = url.hostname.replace(/\.$/, '');
    // Node bypasses custom DNS lookup for IP literals, so disallow them entirely.
    if (url.protocol !== 'https:' || url.port || url.username || url.password ||
        !host.includes('.') || isIP(host) || host.startsWith('[') ||
        /(^|\.)(localhost|local|internal|home|lan|invalid|test)$/.test(host)) {
      throw new Error('不支持的下载地址');
    }
    const res = await request(url, signal);
    try {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        url = new URL(res.headers.location, url);
        continue;
      }
      if (res.statusCode !== 200 || Number(res.headers['content-length']) > maxBytes) {
        throw new Error('无可用的 PDF 响应');
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of res) {
        size += chunk.length;
        if (size > maxBytes) throw new Error('PDF 过大');
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    } finally {
      res.destroy();
    }
  }
  throw new Error('重定向过多');
}

const named = /^(?:abstract|summary|introduction|background|related work|literature review|preliminaries|methods?|materials? and methods?|methodology|experimental (?:design|setup)|experiments?|results?(?: and discussion)?|discussion|limitations?|conclusions?(?: and future work)?|future work|acknowledg(?:e)?ments?|references|bibliography|appendix(?: [A-Z])?|摘要|引言|绪论|背景|相关工作|研究方法|方法|材料与方法|实验|结果|讨论|结论|参考文献|附录)[:：]?$/iu;
const japanese = /^(?:要旨|抄録|概要|はじめに|緒言|序論|研究背景|目的|関連研究|提案手法|実験方法|材料と方法|実験|結果|考察|結果と考察|結論|まとめ|おわりに|今後の課題|謝辞|引用文献|付録)[:：]?$/u;
const numbered = /^(?:(?:[1-9]\d?(?:\.\d{1,2}){0,3}|[IVX]{1,5})[.)、]?\s+[A-Z\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|第[一二三四五六七八九十\d]+[节節章]|[一二三四五六七八九十]+、)/u;

function lines(items) {
  const result = [];
  let text = '', y;
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    const pos = item.transform[5];
    if (text && Math.abs(pos - y) > 3) {
      result.push(clean(text));
      text = '';
    }
    text += item.str;
    y = pos;
    if (item.hasEOL) {
      result.push(clean(text));
      text = '';
    }
  }
  if (text) result.push(clean(text));
  return result.filter(Boolean);
}

async function parse(bytes, language) {
  const t = locale(language);
  const { getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy({
    data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true,
    useSystemFonts: false, useWasm: false, verbosity: 0,
  });
  try {
    const titles = new Set();
    function visit(nodes, depth = 0) {
      if (depth > 6) return;
      for (const node of nodes ?? []) {
        if (titles.size >= 50) break;
        const title = clean(node.title);
        if (title && title.length <= 180 && !/^(?:page\s*)?\d+$/i.test(title)) titles.add(title);
        visit(node.items, depth + 1);
      }
    }
    visit(await pdf.getOutline().catch(() => null));
    const bookmarks = titles.size > 0;
    let excerpt = '', references = false, partial = false;
    const pages = pdf.numPages;
    for (let i = 1; i <= Math.min(pages, maxPages); i++) {
      if ((bookmarks || references) && excerpt.length >= 4000) break;
      try {
        const page = await pdf.getPage(i);
        const rows = lines((await page.getTextContent()).items);
        page.cleanup();
        if (excerpt.length < 4000) excerpt = (excerpt + '\n' + rows.join('\n')).trim().slice(0, 4000);
        if (bookmarks || references) continue;
        for (const row of rows) {
          if (row.length > 110 || titles.size >= 50) continue;
          if (named.test(row) || japanese.test(row) || (numbered.test(row) && !/[.,;。；]$/.test(row))) titles.add(row);
          if (/(^|\s)(references|bibliography|参考文献|引用文献)$/i.test(row)) { references = true; break; }
        }
      } catch { partial = true; }
    }
    const warnings = [];
    if (partial) warnings.push(t('部分页面无法提取文字。', '一部のページからテキストを抽出できませんでした。'));
    if (!bookmarks && pages > maxPages) warnings.push(t('正文标题仅检索前 60 页。', '本文の見出しは最初の 60 ページのみを対象としています。'));
    if (!titles.size) warnings.push(excerpt
      ? t('未识别出明确的章节标题。', '章や節の見出しを特定できませんでした。')
      : t('无可提取的文字或书签，可能需要 OCR。', 'テキストやしおりを抽出できませんでした。OCR が必要な場合があります。'));
    const headingSource = bookmarks ? 'outline' : titles.size ? 'text' : 'none';
    return { pages, headings: [...titles], headingSource, excerpt,
      ...(warnings.length ? {warning: warnings.join('')} : {}) };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

// Keep parsing off the MCP event loop, with limits even for malformed PDFs.
if (!isMainThread && workerData?.job === 'paper-agent-parse') {
  parentPort.postMessage(await parse(workerData.bytes, workerData.language));
}

async function inspect(bytes, language) {
  const t = locale(language);
  if (bytes.length > maxBytes || !/^%PDF-[12]\.\d/.test(bytes.toString('latin1', 0, 8))) {
    throw new Error(t('文件过大或缺少 PDF 文件头', 'ファイルが大きすぎるか、PDF のヘッダーがありません。'));
  }
  const worker = new Worker(new URL(import.meta.url), {
    workerData: { job: 'paper-agent-parse', bytes, language }, execArgv: [],
    resourceLimits: {maxOldGenerationSizeMb: 256}, stdout: true, stderr: true
  });
  worker.stdout.resume();
  worker.stderr.resume();
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(t('解析 PDF 超时', 'PDF の解析がタイムアウトしました。'))), 20_000);
      worker.once('error', () => reject(new Error(t('无法解析 PDF，请检查文件是否损坏或加密。', 'PDF を解析できませんでした。破損や暗号化の有無を確認してください。'))));
      worker.once('message', resolve);
      worker.once('exit', () => reject(new Error(t('PDF 解析进程已结束', 'PDF の解析処理が途中で終了しました。'))));
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

export async function extractPdf(path, language = 'zh') {
  const t = locale(language);
  let file;
  try {
    file = await open(path, 'r');
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > maxBytes) {
      throw new Error(t('仅支持不超过 32 MiB 的 PDF 文件', '32 MiB 以下の PDF ファイルにのみ対応しています。'));
    }
    return await inspect(await file.readFile(), language);
  } catch (error) {
    if (!error.code) throw error;
    const message = error.code === 'ENOENT'
      ? t('找不到 PDF 文件。', 'PDF ファイルが見つかりません。')
      : t('无法读取 PDF 文件。', 'PDF ファイルを読み込めませんでした。');
    throw Object.assign(new Error(message), {code: error.code});
  } finally {
    await file?.close();
  }
}

export async function downloadPaper(paper, outputPath, language = 'zh') {
  const t = locale(language);
  if (typeof outputPath !== 'string' || !/\.pdf$/i.test(outputPath)) {
    return failure(t('保存路径应以 .pdf 结尾。', '保存先のファイル名には拡張子 .pdf を付けてください。'));
  }
  const candidates = Array.isArray(paper?.pdfUrls) ? paper.pdfUrls.filter(u => typeof u === 'string' && u.trim()) : [];
  if (!candidates.length) return failure(t('未找到开放获取的 PDF 链接。', 'オープンアクセスの PDF リンクが見つかりませんでした。'));
  for (const sourceUrl of [...new Set(candidates)].slice(0, 3)) {
    let bytes, info;
    try {
      bytes = await fetchPdf(sourceUrl);
      info = await inspect(bytes, language);
    } catch { continue; }
    let file;
    try {
      file = await open(outputPath, 'wx');
      await file.writeFile(bytes);
      await file.close();
      return { ok: true, sourceUrl, ...info };
    } catch (error) {
      if (file) {
        await file.close().catch(() => {});
        await unlink(outputPath).catch(() => {});
      }
      return failure(error.code === 'EEXIST'
        ? t('同名文件已存在，未覆盖。', '同名のファイルがあるため、上書きしませんでした。')
        : t('PDF 文件写入失败。', 'PDF ファイルを保存できませんでした。'));
    }
  }
  return failure(t('开放链接未能返回可解析的 PDF（仅 HTTPS，最多 32 MiB）。可通过原文链接核对。',
    '公開リンクから読み取り可能な PDF を取得できませんでした（HTTPS のみ、32 MiB 以下）。原文のリンクをご確認ください。'));
}
