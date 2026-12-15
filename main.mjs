import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {analyst} from './analysis.mjs';
import {askEngine,detectEngines} from './engines.mjs';
import {downloadPaper,extractPdf} from './pdf.mjs';
import {resolvedCopies} from './oa.mjs';
import {searchMaterials,publicationTier} from './sources.mjs';
import {shortlist} from './ranking.mjs';
import {reportMarkdown} from './report.mjs';
import {addBodies} from './body.mjs';
import {readPreferences,dataPath} from './preferences.mjs';

const json=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
export const dayOf=now=>[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
export function previous(root,day,warnings=[],language='zh'){
  return fs.readdirSync(root).filter(d=>/^\d{4}-\d\d-\d\d(?:_[a-f0-9]{12})?$/.test(d)&&d.slice(0,10)<day).flatMap(d=>{
    const file=path.join(root,d,'issue.json');
    if(!fs.existsSync(file))return [];
    try {
      const rows=json(file).items;
      if(!Array.isArray(rows))throw Error('invalid record');
      return rows.filter(x=>x?.title);
    }catch{warnings.push(language==='ja'?'履歴を読み込めませんでした。重複の可能性があります。 '+d:'无法读取历史记录 '+d+'，去重可能不完整。');return [];}
  });
}
const filename=issue=>issue.language==='ja'?'レポート.md':'日报.md';
export function writeIssue(folder,issue) {
  fs.mkdirSync(folder,{recursive:true});
  for(const [name,body] of [[filename(issue),reportMarkdown(issue)],['issue.json',JSON.stringify(issue,null,2)]]) {
    const file=path.join(folder,name);
    fs.writeFileSync(file+'.part',body,'utf8');
    fs.renameSync(file+'.part',file);
  }
}
export function pdfEntry(p,info,filename,lang='zh') {
  const copyNote= info.ok && info.sourceUrl?.includes('arxiv.org/') && p.type!=='preprint' ?
    (lang==='ja'?'保存した PDF は arXiv 版です。掲載誌の最終版とは異なる場合があります。':'本地 PDF 为 arXiv 版本，与期刊版可能有差异。'):'';
  return {...p,pdf:info.ok?filename:'',pdfSource:info.sourceUrl||'',pdfWarning:info.warning||'',
    pages:info.pages||0,headings:info.headings||[],headingSource:info.headingSource||'none',copyNote};
}
async function addPdf(p,folder,download,lang) {
  const key=createHash('sha256').update(p.doi||p.title).digest('hex').slice(0,12);
  const filename=p.topic+'-'+key+'.pdf';
  const target=path.join(folder,filename),meta=target+'.json';
  if(fs.existsSync(target)&&fs.existsSync(meta)){
    try{return pdfEntry(p,json(meta),filename,lang);}catch{}
  }
  if(fs.existsSync(target)) {
    try{
      const info=await extractPdf(target,lang);
      return pdfEntry(p,{...info,ok:true,sourceUrl:''},filename,lang);
    }catch{return pdfEntry(p,{ok:false,warning:lang==='ja'?'保存済み PDF を開けないため、抄録を使いました。':'上次保存的 PDF 无法打开，已改用摘要。'},filename,lang);}
  }
  const {excerpt,...info}=await download({...p,pdfUrls:await resolvedCopies(p)},target,lang);
  if(info.ok)fs.writeFileSync(meta,JSON.stringify(info));
  return pdfEntry(p,info,filename,lang);
}
function releaseLock(file,owner) {
  try {
    if(fs.readFileSync(file,'utf8')===owner)fs.unlinkSync(file);
  }catch(e){if(e.code!=='ENOENT')throw e;}
}
function recoverLock(file) {
  try {
    const raw=fs.readFileSync(file,'utf8');
    let record;
    try{record=JSON.parse(raw);}catch{/* 旧锁或写入中断 */}
    const modern=typeof record?.token==='string'&&record.token.length>0;
    // 旧版只写 PID。保留原有宽限期，写入中的空文件也不立即回收。
    if(!modern&&Date.now()-fs.statSync(file).mtimeMs<=30*60*1000)return;
    const pid=record?.pid??record;
    if(Number.isInteger(pid)&&pid>0&&pid<=0x7fffffff){
      try{process.kill(pid,0);return;}
      catch(e){if(e.code!=='ESRCH')return;} // 权限不足不能判定进程已退出。
    }else if(modern)return;
    releaseLock(file,raw);
  }catch(e){if(e.code!=='ENOENT')throw e;}
}
export async function run({root=dataPath(),now=new Date(),daily=false,fetchPapers=searchMaterials,
                           download=downloadPaper,makeAI=analyst,log=console.log,extractBody}={}) {
  const cfg=readPreferences(root);
  const {language,profile,topics}=cfg;
  const msg=(ja,zh)=>language==='ja'?ja:zh;
  if(daily&&[0,6].includes(now.getDay())){log(msg('土日は自動実行しません。','周末暂停推送。'));return;}
  const day=dayOf(now),folder=path.join(root,day+(profile?'_'+profile:'')),file=path.join(folder,'issue.json');
  if(fs.existsSync(file)){
    const today=json(file), md=path.join(folder,filename(today));
    if(!fs.existsSync(md))fs.writeFileSync(md,reportMarkdown(today));
    log(msg('本日のレポートを開きました。','今日清单已就绪。'));return today;
  }
  fs.mkdirSync(folder,{recursive:true});
  const lock=path.join(root,'run.lock'),owner=JSON.stringify({pid:process.pid,token:randomUUID()});
  recoverLock(lock);
  try{fs.writeFileSync(lock,owner,{flag:'wx'});}
  catch(e){if(e.code==='EEXIST')throw Error(msg('別の処理が進行中です。しばらくお待ちください。','已有任务在运行，请稍后再试。'));throw e;}
  try{
    if(fs.existsSync(file))return json(file);
    const historyWarnings=[];
    const history=previous(root,day,historyWarnings,language);
    const available=detectEngines();
    if(makeAI===analyst&&!(cfg.engine==='auto'?Object.values(available).some(Boolean):available[cfg.engine]))
       throw Error(msg('利用可能な CLI が見つかりません。Codex、Antigravity、Claude Code のいずれかをインストールし、ログインしてください。','找不到可用的 CLI，请安装并登录 Codex、Antigravity 或 Claude Code。'));
    const search={...cfg,now,history,onProgress:log,perTopic:topics.length>3?24:40};
    const firstPassPreprints=cfg.includePreprints && !cfg.preferPublished;
    // 先限制检索类型，避免最新的 arXiv 记录挤占 OpenAlex 的首批结果。
    const result=await fetchPapers({...search,includePreprints:firstPassPreprints});
    const end=result.to||day;
    const eligible=(p,preprints)=>p.date>=result.from&&p.date<=end&&p.date<=day&&p.abstract&&p.title&&
      (cfg.includeReviews||p.type!=='review')&&(preprints||!publicationTier(p));
    const pool=result.papers.filter(p=>eligible(p,firstPassPreprints));
    const rank=()=>shortlist(pool,history,Math.min(12,Math.floor(24/topics.length)),cfg);
    let choices=rank();
    const warnings=[...result.warnings];
    if(cfg.preferPublished && cfg.includePreprints && choices.length<2){
      log(msg('出版版が2件未満のため、プレプリントも確認しています。','正式版不足两篇，正在补查预印本，arXiv 仅作最后补充。'));
      const backup=await fetchPapers(search);
      // 补查时数据库可能恢复连接，也要保留新出现的正式记录。
      const key=p=>JSON.stringify([p.topic,p.doi||p.title,publicationTier(p)]);
      const seen=new Set(pool.map(key));
      pool.push(...backup.papers.filter(p=>eligible(p,true)&&!seen.has(key(p))));
      choices=rank();
      warnings.push(...backup.warnings.filter(w=>!warnings.includes(w)));
    }
    const matchNames=Object.fromEntries(topics.map(t=>[t.id,t.name]));
    const candidates=choices.map((p,i)=>({...p,id:'p'+(i+1),topicName:matchNames[p.topic]||p.topic}));
    if(candidates.length<2)throw Error(msg('抄録付きの未紹介論文が2件に届きません。期間を広げるか、検索語を見直してください。','未找到两篇带摘要、未推荐过的论文，请放宽日期或调整检索词。')+warnings.join(' '));
    log(msg(pool.length+' 件から '+candidates.length+' 件に絞り、関連性と新規性を比較しています。','检索到 '+pool.length+' 条记录，正在对比 '+candidates.length+' 篇的相关性和创新依据。'));
    const ai=makeAI(cfg.engine,log,opts=>askEngine({...opts,language}),available,cfg);
    const picked=await ai.select(candidates);
    log(msg('公開 PDF を取得し、見出しを抽出しています…','正在下载开放 PDF 并提取章节 …'));
    const papers=await Promise.all(picked.map(p=>addPdf(p,folder,download,language)));
    log(msg('抄録を翻訳し、論文の構成と新規性を整理しています…','正在翻译摘要，整理研究贡献和论文大纲 …'));
    const reviewed=await ai.review(papers);
    const items=await addBodies(reviewed,{folder,ai,language,log,extract:extractBody});
    const issue={day,from:result.from,to:end,language,createdAt:new Date().toISOString(),count:pool.length,
      engines:ai.used,models:Object.fromEntries(ai.used.map(k=>[k,cfg.models[k]||''])),topics,warnings:[...warnings,...historyWarnings,...ai.failures],items};
    writeIssue(folder,issue);
    log(msg(items.length+' 件の解説を作成し、PDF を '+items.filter(x=>x.pdf).length+' 件保存しました。','已生成 '+items.length+' 篇导读，下载 '+items.filter(x=>x.pdf).length+' 份 PDF。'));
    return issue;
  }finally{releaseLock(lock,owner);}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  run({daily:process.argv[2]==='daily'}).catch(e=>{console.error(e.message);process.exitCode=1;});
}
