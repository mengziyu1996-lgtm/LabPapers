import fs from 'node:fs';
import path from 'node:path';
import {extractBody} from './body-source.mjs';

const labels = {
  method: ['研究方法', '研究手法'], results: ['主要结果', '主な結果'],
  discussion: ['讨论', '考察'], conclusion: ['结论', '結論'],
  limitations: ['局限性', '限界'], background: ['研究背景', '研究背景']
};
const notices = {
  missing: ['未获取正文 PDF，仅提供摘要翻译。', '本文 PDF がないため、抄録の翻訳のみを掲載します。'],
  unreadable: ['未能从 PDF 中识别出可靠的正文段落。', 'PDF から本文の段落を特定できませんでした。'],
  insufficient: ['没有找到足够完整、可核对的正文选段。', '翻訳に適した本文の段落が見つかりませんでした。'],
  failed: ['本次正文翻译未完成，已保留摘要和大纲。', '本文の翻訳が完了しなかったため、抄録と構成を表示します。']
};

// Keep model input separate from the archived paper. Only selected passages are saved.
export async function addBody(paper, {folder, ai, language='zh', log=()=>{}, extract=extractBody}) {
  if (paper.bodyTranslations?.length) return paper;
  const lang=language==='ja'?1:0;
  const skip=state=>({...paper,bodyState:state,bodyTranslations:[],bodyNotice:notices[state][lang]});
  const name=paper.pdf;
  if (typeof name!=='string' || !/^[\p{L}\p{N}_. -]+\.pdf$/iu.test(name)) return skip('missing');
  const file=path.join(folder,name);
  let stat;
  try { stat=fs.lstatSync(file,{throwIfNoEntry:false}); }
  catch { return skip('unreadable'); }
  if (!stat?.isFile() || stat.isSymbolicLink()) return skip('missing');
  if (stat.size>32*1024*1024) return skip('unreadable');
  let segments;
  try {
    segments=await extract(file,{abstract:paper.abstract,title:paper.title});
  } catch { return skip('unreadable'); }
  if (!segments?.length) return skip('unreadable');
  try {
    const selected=await ai.body(paper,segments);
    if (!selected.length) return skip('insufficient');
    const byId=new Map(segments.map(s=>[s.id,s]));
    const used=new Set();
    const bodyTranslations=selected.map(({id,section,translation})=>{
      const s=byId.get(id);
      if (!s || used.has(id) || !Object.hasOwn(labels,section) || !String(translation||'').trim() ||
          !Number.isInteger(s.page) || s.page<1 || (paper.pages && s.page>paper.pages)) {
        throw Error('Invalid passage reference');
      }
      used.add(id);
      return {id,section,label:labels[section][lang],page:s.page,original:s.text,translation};
    });
    return {...paper,bodyState:'ok',bodyTranslations,bodyNotice:''};
  } catch {
    log(notices.failed[lang]);
    return skip('failed');
  }
}

export async function addBodies(papers, options) {
  const results=[];
  for(const [i,p] of papers.entries()) {
    if(p.pdf && !p.bodyTranslations?.length) {
      const n=(i+1)+' / '+papers.length;
      options.log?.(options.language==='ja'?'本文の重要箇所を翻訳中  '+n:'正在翻译正文重点段落  '+n);
    }
    results.push(await addBody(p,options));
  }
  return results;
}
