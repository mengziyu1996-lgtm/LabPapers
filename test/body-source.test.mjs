import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, truncate, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractBody } from '../body-source.mjs';

function pdf(pages) {
  const ids = pages.map((_, i) => 4 + 2 * i);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' + ids.map(n => n+' 0 R').join(' ') + '] /Count ' + ids.length + ' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  pages.forEach((rows, i) => {
    const lines = rows.flatMap(s => s.match(/.{1,90}(?:\s|$)/g));
    const stream = 'BT /F 10 Tf 50 755 Td\n' + lines.map(s =>
      '(' + s.trim().replace(/[()\\]/g, '\\$&') + ') Tj 0 -14 Td').join('\n') + '\nET';
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F 3 0 R >> >> /Contents ' +
      (ids[i]+1) + ' 0 R >>', '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream');
  });
  let body = '%PDF-1.4\n', xref = '0000000000 65535 f \n';
  objects.forEach((s, i) => {
    xref += String(body.length).padStart(10, '0') + ' 00000 n \n';
    body += (i + 1) + ' 0 obj\n' + s + '\nendobj\n';
  });
  return body + 'xref\n0 ' + (objects.length + 1) + '\n' + xref + 'trailer\n<< /Size ' +
    (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + body.length + '\n%%EOF\n';
}

async function output(t) {
  const root = await mkdtemp(join(tmpdir(), '文献 段落-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  return join(root, '研究資料.pdf');
}
const abstract = 'Abstract-only information should be excluded from body evidence, even when the language of the introduction looks similar to the summary at first glance.';
const methods = 'During the simulations, the salt concentration was held at 0.6 mol/L. Pressure was increased from 0.1 MPa to 40.25 MPa while the model was maintained at a temperature of 298 K.';
const results = 'Compared with the baseline, the reported performance increased by 14.2% (95% confidence interval, 10.1% to 18.3%) on a dataset containing samples from independent sources.';

test('keeps original PDF page numbers, measurements and complete sentences, excluding front matter and references', async t => {
  const path = await output(t);
  const header = 'Research Letters in Applied Science';
  await writeFile(path, pdf([
    [header, 'Abstract', abstract],
    [header, '2. Methods', methods, 'An incomplete sentence continues onto'],
    [header, 'the following page.', '3. Results', results, 'Figure 1. Caption only. ' + abstract],
    [header, '4. References', 'Reference only. ' + abstract]
  ]));
  assert.deepEqual(await extractBody(path, {abstract}), [
    {id:'s1', page:2, text:methods}, {id:'s2', page:3, text:results}
  ]);
});

test('excludes unlabelled metadata and suppresses nonprose values', async t => {
  const path = await output(t);
  await writeFile(path, pdf([['Title of the study', abstract, '0.0 0.2 0.4 0.6 0.8 1.0', methods]]));
  assert.deepEqual(await extractBody(path, {title:'Title of the study', abstract}), [{id:'s1', page:1, text:methods}]);
});

test('long documents are sampled within the character budget and first 60 pages, in document order', async t => {
  const path = await output(t);
  const pages = Array.from({length:64}, (_, i) => ['Results', ...Array.from({length:9}, (_, j) =>
    'Experiment number ' + (i*9 + j) + ' measured changes in transport across membranes at varying salinities and temperatures, with independent measurements collected for every trial.')]);
  await writeFile(path, pdf(pages));
  const parts = await extractBody(path);
  assert.ok(parts.length >= 30);
  assert.ok(parts.reduce((n,x) => n + x.text.length, 0) <= 30000);
  assert.ok(parts[0].page <= 5 && parts.at(-1).page > 50);
  for (const [i,p] of parts.entries()) {
    assert.equal(p.id, 's' + (i+1));
    assert.ok(p.page >= (parts[i-1]?.page || 1) && p.page <= 60);
    assert.ok(p.text.length >= 120 && p.text.length <= 850 && p.text.endsWith('.'));
    for (const [,n] of p.text.matchAll(/Experiment number (\d+)/g)) assert.equal(Math.floor(Number(n)/9)+1, p.page);
  }
});

test('missing, invalid, damaged, blank, and oversized files return no passages', async t => {
  const path = await output(t);
  assert.deepEqual(await extractBody(path), []);
  for (const content of ['not a PDF', '%PDF-1.7\nbroken', pdf([[]])]) {
    await writeFile(path, content);
    assert.deepEqual(await extractBody(path), []);
  }
  await truncate(path, 32*1024*1024+1);
  assert.deepEqual(await extractBody(path), []);
});
