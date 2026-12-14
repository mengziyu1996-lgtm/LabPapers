import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import dns from 'node:dns';
import { downloadPaper, extractPdf } from '../pdf.mjs';

// Real one-page PDF with a font, optional bookmarks and a cross-reference table.
function fixture(bookmark = false, blank = false) {
  const stream = blank ? '' : 'BT /F1 16 Tf 55 745 Td (1 Introduction) Tj 0 -28 Td (Sample text.) Tj 0 -30 Td (Methods) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R ' + (bookmark ? '/Outlines 6 0 R' : '') + ' >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream'
  ];
  if (bookmark) objects.push('<< /Type /Outlines /First 7 0 R /Last 7 0 R /Count 1 >>',
    '<< /Title (Overview) /Parent 6 0 R /Dest [3 0 R /Fit] >>');
  let pdf = '%PDF-1.4\n', xref = '0000000000 65535 f \n';
  objects.forEach((text, i) => {
    xref += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += (i + 1) + ' 0 obj\n' + text + '\nendobj\n';
  });
  const count = objects.length + 1;
  return Buffer.from(pdf + 'xref\n0 ' + count + '\n' + xref + 'trailer\n<< /Size ' + count +
    ' /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF\n');
}

async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'materials-pdf-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  return join(dir, '示例.pdf');
}

test('prefers PDF bookmarks and extracts actual page text as fallback', async t => {
  const path = await temporary(t);
  await writeFile(path, fixture(true));
  const outline = await extractPdf(path);
  assert.deepEqual(outline.headings, ['Overview']);
  assert.equal(outline.headingSource, 'outline');
  assert.equal(outline.pages, 1);
  assert.match(outline.excerpt, /Sample text\./);
  await writeFile(path, fixture());
  const text = await extractPdf(path);
  assert.equal(text.headingSource, 'text');
  assert.deepEqual(text.headings, ['1 Introduction', 'Methods']);
  await writeFile(path, fixture(false, true));
  const blank = await extractPdf(path);
  assert.equal(blank.headingSource, 'none');
  assert.match(blank.warning, /OCR/);
  await writeFile(path, '<html>Sign in</html>');
  await assert.rejects(extractPdf(path), /文件头/);
});

test('Japanese PDF warnings are local to each request and preserve original headings', async t => {
  const path = await temporary(t);
  await assert.rejects(extractPdf(path, 'ja'), e => e.code === 'ENOENT' && /見つかりません/.test(e.message));
  await writeFile(path, fixture(true));
  const original = await extractPdf(path, 'ja');
  assert.deepEqual(original.headings, ['Overview']);
  assert.match(original.excerpt, /Sample text/);
  await writeFile(path, fixture(false, true));
  const [ja, zh] = await Promise.all([extractPdf(path, 'ja'), extractPdf(path)]);
  assert.match(ja.warning, /抽出できませんでした/);
  assert.match(zh.warning, /无可提取/);
  assert.equal(ja.headingSource, 'none');
  await writeFile(path, '<html>');
  await assert.rejects(extractPdf(path, 'ja'), /ヘッダー/);
  const absent = await downloadPaper({}, path, 'ja');
  assert.equal(absent.ok, false);
  assert.match(absent.warning, /オープンアクセス/);
  assert.match((await downloadPaper({}, path)).warning, /未找到/);
  assert.match((await downloadPaper({}, 'test.txt', 'ja')).warning, /拡張子/);
  assert.match((await downloadPaper({pdfUrls:['http://localhost/test']}, path, 'ja')).warning, /取得できません/);
});

test('never follows fallback landing pages, private addresses or unsafe redirects', async t => {
  const path = await temporary(t);
  const tried = [];
  t.mock.method(dns, 'lookup', (host, options, cb) => cb(null, [{
    address: host === 'private.example' ? '192.168.5.6' : '1.1.1.1', family: 4
  }]));
  t.mock.method(https, 'get', (url, options, cb) => {
    const req = new EventEmitter();
    process.nextTick(() => options.lookup(url.hostname, {all: true}, err => {
      if (err) return req.emit('error', err);
      tried.push(url.pathname);
      const res = Readable.from([url.pathname === '/html' ? Buffer.from('<html>') : fixture()]);
      res.statusCode = url.pathname === '/redirect' ? 302 : 200;
      res.headers = {location: 'https://127.0.0.1/test'};
      cb(res);
    }));
    return req;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  async function attempt(...pdfUrls) {
    return downloadPaper({url: 'https://example.org/landing', pdfUrls}, path);
  }
  assert.equal((await attempt()).ok, false);
  assert.equal((await attempt('http://example.org/test', 'https://[::1]/test', 'https://private.example/test')).ok, false);
  assert.equal((await attempt('https://example.org/redirect', 'https://example.org/html')).ok, false);
  assert.deepEqual(tried, ['/redirect', '/html']);
  assert.deepEqual(await readdir(join(path, '..')), []);
  const source = 'https://example.org/open.pdf';
  const result = await attempt(source);
  assert.equal(result.ok, true);
  assert.equal(result.sourceUrl, source);
  assert.equal(result.pages, 1);
  assert.deepEqual(await readFile(path), fixture());
  assert.equal((await attempt(source)).ok, false);
  const duplicate = await downloadPaper({pdfUrls:[source]}, path, 'ja');
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.warning, /上書きしませんでした/);
  const ja = await downloadPaper({pdfUrls:[source]}, path + '.ja.pdf', 'ja');
  assert.deepEqual(ja, result);
});
