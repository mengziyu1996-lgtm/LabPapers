import test from 'node:test';
import assert from 'node:assert/strict';
import { openCopies } from '../oa.mjs';

const pmc = 'https://pmc.ncbi.nlm.nih.gov/articles/PMC13440197/pdf/';
const named = 'https://pmc.ncbi.nlm.nih.gov/articles/PMC13758400/pdf/nn6c12578.pdf';
const europe = 'https://europepmc.org/articles/PMC13440197?pdf=render';
const publisher = 'https://example.org/article.pdf';

test('开放 PMC 副本可补同一编号的 Europe PMC 链接，原始顺序不变', () => {
  const pdfUrls = Object.freeze([publisher, pmc, pmc]);
  assert.deepEqual(openCopies({ pdfUrls }), [publisher, pmc, europe]);
  assert.deepEqual(openCopies({ pdfUrls: [named], pmcid: 'PMC13758400' }), [
    named, 'https://europepmc.org/articles/PMC13758400?pdf=render'
  ]);
  const old = 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC13440197/pdf/paper-123.pdf';
  assert.deepEqual(openCopies({ pdfUrls: [old] }), [old, europe]);
});

test('仅有文章地址、编号、非开放状态时不生成备用地址', () => {
  assert.deepEqual(openCopies({ pmcid: 'PMC13440197', url: pmc, isOpenAccess: 'Y' }), []);
  assert.deepEqual(openCopies({ pdfUrls: [pmc], is_oa: false }), []);
  assert.deepEqual(openCopies({ pdfUrls: [pmc], isOpenAccess: 'N' }), []);
  assert.deepEqual(openCopies({ pdfUrls: [publisher], pmcid: 'PMC13440197' }), [publisher]);
  assert.deepEqual(openCopies({ pdfUrls: [pmc], pmcid: 'PMC13758400' }), [pmc]);
  assert.deepEqual(openCopies({ pdfUrls: [pmc, named] }), [pmc, named]);
});

test('严格检验主机、路径、编号，不能从伪造网址或补充材料生成备用链接', () => {
  for (const link of [pmc.replace('.gov', '.gov.example.org'), pmc.replace('PMC1', 'PMC0'),
    pmc.replace('/articles/', '/foo/../articles/'), pmc.replace('/pdf/', '/'),
    pmc.replace('/pdf/', '/supplementary/'), pmc + '?destination=PMC13758400',
    pmc.replace('PMC1', 'PMCID1'), publisher + '?target=' + pmc]) {
    assert.deepEqual(openCopies({ pdfUrls: [link] }), [link]);
  }
  assert.deepEqual(openCopies({ pdfUrls: [undefined, '', pmc.replace('https:', 'http:'),
    'https://127.0.0.1/p.pdf', 'https://user@example.org/a.pdf', 'https://example.org:9000/a.pdf'] }), []);
});

test('已有官方备用链接时不重复添加，最多保留 3 个原始开放链接', () => {
  const lower = europe.replace('PMC13440197', 'pmc13440197');
  assert.deepEqual(openCopies({ pdfUrls: [pmc, lower] }), [pmc, lower]);
  const links = [publisher, pmc, 'https://example.com/other.pdf', europe];
  assert.deepEqual(openCopies({ pdfUrls: links }), links.slice(0, 3));
});
