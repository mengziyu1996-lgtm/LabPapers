import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {defaultTopics} from './sources.mjs';
import {validateModel} from './engines.mjs';
const app=path.dirname(fileURLToPath(import.meta.url));
const personal=fs.existsSync(path.join(app,'personal.mode'));

const languages=['ja','zh'];
export const engines=['auto','codex','agy','claude'];
export function readPreferences(root) {
  const f=path.join(root,'settings.json');
  let cfg={};
  try{if(fs.existsSync(f))cfg=JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));}
  catch {throw Error('設定ファイルを読み込めません。設定を保存し直してください。 / 请重新保存设置。');}
  const language=cfg.language??(personal?'zh':'ja');
  const jp=language==='ja';
  const fail=()=>{throw Error(jp?'設定を確認してください。研究テーマ、期間または件数が無効です。':'请检查研究主题、日期和推荐篇数设置。');};
  const months=cfg.months??12, count=cfg.count??3;
  const fromDate=cfg.fromDate||'', toDate=cfg.toDate||'';
  const includeReviews=cfg.includeReviews??true, includePreprints=cfg.includePreprints??true;
  const profile=cfg.profile||'';
  const oldEngine=path.join(root,'engine.txt');
  const engine=cfg.engine??(personal&&fs.existsSync(oldEngine)?fs.readFileSync(oldEngine,'utf8').trim():'auto');
  const models=Object.fromEntries(engines.slice(1).map(k=>[k,validateModel(cfg.models?.[k]??'',language)]));
  const all=['OpenAlex','Europe PMC','Crossref'];
  const databases=cfg.databases??all;
  if(!Array.isArray(databases)||!databases.length||databases.some(x=>!all.includes(x)))fail();
  if(!languages.includes(language)||![1,3,6,12,24,36,60].includes(months)||![2,3].includes(count)||
     !engines.includes(engine)||![includeReviews,includePreprints].every(x=>typeof x==='boolean')||
     (profile&&!/^[0-9a-f]{12}$/.test(profile)))fail();
  if((fromDate&&!/^\d{4}-\d\d-\d\d$/.test(fromDate))|| (toDate&&(!fromDate||!/^\d{4}-\d\d-\d\d$/.test(toDate)||toDate<fromDate)))fail();
  const names={ro:jp?'逆浸透膜シミュレーション':'RO 膜模拟',ai:'AI for Materials',agents:'Agent for Materials'};
  const raw=cfg.topics??defaultTopics.map(t=>({...t,name:names[t.id]}));
  if(!Array.isArray(raw)||raw.length<1||raw.length>6)fail();
  const topics=raw.map(t=>{
    const name=String(t?.name||'').trim(),query=String(t?.query||'').trim();
    if(!/^(?:ro|ai|agents|t[1-6])$/.test(t?.id)||!name||name.length>45||!query||query.length>450)fail();
    return {id:t.id,name,query};
  });
  if(new Set(topics.map(t=>t.id)).size!==topics.length||new Set(topics.map(t=>t.query.toLowerCase())).size!==topics.length)fail();
  // 两种界面均优先正式版，预印本只在用户允许时补位。
  return {language,months,count,fromDate,toDate,includeReviews,includePreprints,topics,profile,engine,databases,models,
    preferPublished:true};
}
export function dataPath() {
  const custom=process.env.LABPAPERS_DATA_DIR;
  if(custom&&path.isAbsolute(custom))return custom;
  if(personal)return path.join(app,'data');
  if(!process.env.LOCALAPPDATA)throw Error('Windows のユーザーフォルダーが見つかりません。');
  return path.join(process.env.LOCALAPPDATA,'LabPapers');
}
