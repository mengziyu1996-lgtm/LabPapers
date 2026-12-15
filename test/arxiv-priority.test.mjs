import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { run } from '../main.mjs';
import { shortlist } from '../ranking.mjs';
import { publicationTier } from '../sources.mjs';

const date='2026-12-15';
const journal={date,topic:'ai',type:'article',doi:'10.1234/abc',title:'Crystal structure reconstruction',
  venue:'Example journal',abstract:'A comparison to reference calculations.',pdfUrls:[]};
const other={...journal,topic:'ro',doi:'10.1234/xyz',title:'Water flux in polyamide membranes'};
const draft={...journal,title:'Generative materials design',doi:'10.48550/arXiv.2612.11111',type:'preprint',
  venue:'arXiv',pdfUrls:['https://arxiv.org/pdf/2612.11111']};
const second={...draft,doi:'10.48550/arXiv.2612.22222',title:'Graph neural network for alloys'};
const chem={...draft,doi:'10.1234/xyz1',venue:'ChemRxiv',title:'Property prediction for materials',pdfUrls:[]};
const priority={preferPublished:true};

test('出版类型由论文记录决定，正式版仅有 arXiv 开放副本仍优先于同题预印本',()=>{
  const same={...draft,title:journal.title};
  assert.deepEqual(shortlist([same,journal],[],1,priority),[journal]);
  assert.equal(publicationTier({...journal,pdfUrls:draft.pdfUrls}),0);
  assert.equal(publicationTier({...journal,url:'https://arxiv.org/abs/2612.00001',doi:''}),2);
  assert.equal(publicationTier({...journal,doi:'https://doi.org/10.48550/arXiv.2612.12345'}),2);
  assert.equal(publicationTier({...journal,venue:'arXiv (Cornell University)'}),2);
});

test('跨主题去重后再补位，其他预印本优先于 arXiv',()=>{
  const picks=shortlist([journal,other,second,draft,chem],[journal],8,priority);
  assert.deepEqual(picks.map(p=>p.doi),[other.doi,chem.doi]);
  assert.equal(shortlist([draft,second,journal],[],1,priority)[0].doi,journal.doi);
});

function fixture(t,first,backup,includePreprints=true) {
  const root=fs.mkdtempSync(join(tmpdir(),'materials-pref-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(join(root,'settings.json'),JSON.stringify({language:'zh',includePreprints,count:3}));
  const calls=[];
  const options={
    root,now:new Date(2026,11,15,12),daily:true,log:()=>{},
    fetchPapers:async cfg=>{
      calls.push(cfg.includePreprints);
      return {from:'2026-01-01',papers:cfg.includePreprints?backup:first,warnings:[]};
    },
    makeAI:()=>({used:[],failures:[],select:async p=>p,review:async p=>p.map(x=>({...x,outline:['问题','方法','结果']}))}),
    download:async()=>({ok:false,warning:'示例'})
  };
  return {options,calls};
}

test('个人日报先检索正式版，有两篇时不补预印本，同日重跑复用缓存',async t=>{
  const {options,calls}=fixture(t,[journal,other,{...draft,type:'article'}],[draft]);
  const issue=await run(options);
  assert.deepEqual(issue.items.map(p=>p.doi),[journal.doi,other.doi]);
  await run(options);
  assert.deepEqual(calls,[false]);
});

test('只有一篇正式版时只补一篇 arXiv，排除同题版本',async t=>{
  const {options,calls}=fixture(t,[journal,journal],[{...draft,title:journal.title},journal,second]);
  const issue=await run(options);
  assert.deepEqual(calls,[false,true]);
  assert.deepEqual(issue.items.map(p=>p.doi),[journal.doi,second.doi]);
});

test('补查发现新正式记录时仍优先正式版',async t=>{
  const {options}=fixture(t,[journal],[journal,other,second,draft]);
  assert.deepEqual((await run(options)).items.map(p=>p.doi),[journal.doi,other.doi]);
});

test('用户明确关闭预印本时不能补查',async t=>{
  const {options,calls}=fixture(t,[journal,{...draft,type:'article'}],[second],false);
  await assert.rejects(run(options),/未找到两篇/);
  assert.deepEqual(calls,[false]);
});
