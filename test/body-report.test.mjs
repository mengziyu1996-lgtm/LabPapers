import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {addBody,addBodies} from '../body.mjs';
import {bodyMarkdown} from '../report.mjs';
import {run} from '../main.mjs';

const paper={id:'p1',title:'Water transport in RO membranes',type:'article',doi:'10.1234/membrane',
  date:'2026-12-01',topic:'ro',abstract:'We measured water transport.',pdf:'test.pdf',pages:12};
const original='Flux increased by 12% in the test membrane.';
const translation='测试膜的通量提高了 12%。';
const seg={id:'s1',page:7,text:original};
const body=async()=>[{id:'s1',page:555,section:'results',translation,original:'forged'}];
const extract=async()=>[seg];
function folderFor(t) {
  const root=fs.mkdtempSync(join(tmpdir(),'body-report-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(join(root,'test.pdf'),'%PDF-1.7');
  return root;
}
test('正文与页码只取自本地记录，Markdown 可以定位，重读时不再翻译',async t=>{
  const folder=folderFor(t);
  const item=await addBody(paper,{folder,ai:{body},extract});
  assert.deepEqual(item.bodyTranslations,[{id:'s1',label:'主要结果',section:'results',page:7,original,translation}]);
  const md=bodyMarkdown(item).join('\n');
  assert.match(md,/正文重点翻译[\s\S]*主要结果.*PDF 第 7 页.*test\.pdf#page=7/);
  assert.ok(md.includes(translation));
  assert.ok(!md.includes('forged'));
  assert.equal(await addBody(item,{folder,ai:null,extract:null}),item);
});
test('取不到 PDF、无法解析、跨目录文件名、提取为空均不调用模型',async t=>{
  const folder=folderFor(t);
  let calls=0;
  const opts={folder,ai:{body:async()=>{calls++;return [];}},extract:async()=>[]};
  for(const pdf of ['',undefined,'../test.pdf','missing.pdf','test.pdf']){
    const p=await addBody({...paper,pdf},opts);
    assert.equal(p.bodyTranslations.length,0);
    assert.ok(p.bodyNotice);
  }
  assert.equal((await addBody(paper,{...opts,extract:async()=>{throw Error('bad PDF');}})).bodyState,'unreadable');
  assert.equal(calls,0);
});
test('单篇错误不会中止其余论文，不能引用本地不存在的页码',async t=>{
  const folder=folderFor(t);
  let calls=0;
  const ai={body:async()=>{calls++;if(calls===1)throw Error('connection');return body();}};
  const out=await addBodies([paper,paper],{folder,ai,extract});
  assert.deepEqual(out.map(x=>x.bodyState),['failed','ok']);
  assert.equal((await addBody({...paper,pages:4},{folder,ai,extract})).bodyState,'failed');
  assert.equal((await addBody(paper,{folder,ai:{body:async()=>[]},extract})).bodyState,'insufficient');
});
for (const language of ['ja','zh']) test(language+' 自动运行保留双语摘要和大纲，正文翻译只运行一次，缺全文的论文不伪造正文',async t=>{
  const root=folderFor(t);
  fs.writeFileSync(join(root,'settings.json'),JSON.stringify({language}));
  const jp=language==='ja';
  const translated=jp?'試験膜の流束は 12% 増加しました。':translation;
  let calls=0;
  const options={root,now:new Date(2026,11,15,12),daily:true,log:()=>{},
    fetchPapers:async()=>({from:'2026-01-01',warnings:[],papers:[
      {...paper,pdfUrls:['https://example.org/test.pdf']},
      {...paper,topic:'ai',doi:'10.1234/material',title:'Materials property prediction',pdfUrls:[]}
    ]}),
    download:async(p,file)=>{
      if(!p.pdfUrls.length) return {ok:false,warning:'未取得 PDF'};
      fs.writeFileSync(file,'%PDF-1.7');
      return {ok:true,pages:12};
    },
    extractBody:extract,
    makeAI:()=>({used:[],failures:[],select:async rows=>rows,
      review:async rows=>rows.map(p=>({...p,titleZh:'测试',translation:'水传输实验。',outline:['研究设计','方法','结果']})),
      body:async()=>{calls++;return (await body()).map(x=>({...x,translation:translated}));}
    })
  };
  await run(options);
  const current=await run(options);
  assert.equal(calls,1);
  assert.deepEqual(current.items.map(p=>p.bodyState).sort(),['missing','ok']);
  const md=fs.readFileSync(join(root,'2026-12-15',jp?'レポート.md':'日报.md'),'utf8');
  const expected=jp?['### 抄録の日本語訳','### 本文の重要箇所の翻訳','### 論文の構成','本文 PDF がないため']:
    ['### 摘要中译','### 正文重点翻译','### 论文大纲','仅提供摘要翻译'];
  for (const s of ['### Abstract',translated,...expected])assert.ok(md.includes(s),s);
});
