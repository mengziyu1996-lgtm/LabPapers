import { isIP } from 'node:net';

// sources.mjs 的 pdfUrls 仅含来源明确标为开放的副本。不要从文章页、
// 标题、DOI、任意查询参数或独立的 PMCID 猜测是否有公开全文。
const ncbiPdf = /^https:\/\/(?:pmc\.ncbi\.nlm\.nih\.gov\/articles|www\.ncbi\.nlm\.nih\.gov\/pmc\/articles)\/(PMC[1-9]\d{0,9})\/pdf(?:\/(?:[a-z0-9][a-z0-9._()-]*\.pdf)?)?$/i;
const europePdf = /^https:\/\/(?:www\.)?europepmc\.org\/articles\/(PMC[1-9]\d{0,9})\/?\?pdf=render$/i;

function publicHttps(raw) {
  if (typeof raw !== 'string' || raw.length > 3000 || !/^https:\/\//i.test(raw)
      || /[\s\\\p{Cc}]/u.test(raw) || !URL.canParse(raw)) return false;
  const url = new URL(raw);
  const host = url.hostname.replace(/\.$/, '');
  return !url.port && !url.username && !url.password && host.includes('.') &&
    !isIP(host) && !host.startsWith('[') && !/(^|\.)(localhost|local|internal|home|lan|invalid|test)$/.test(host);
}

export function openCopies(paper) {
  if (!Array.isArray(paper?.pdfUrls) || paper.is_oa === false ||
      paper.isOpenAccess === false || paper.isOpenAccess === 'N') return [];
  const originals = [...new Set(paper.pdfUrls.filter(publicHttps))];
  if (originals.length >= 3) return originals.slice(0, 3);
  const ids = new Set();
  for (const link of originals) {
    // 仅匹配完整的原始路径，防止别名主机、重定向参数或路径规范化导致误认。
    if (europePdf.test(link)) return originals;
    const id = ncbiPdf.exec(link)?.[1];
    if (id) ids.add(id.toUpperCase());
  }
  if (ids.size !== 1) return originals;
  const [id] = ids;
  if (paper.pmcid != null && String(paper.pmcid).toUpperCase() !== id) return originals;
  // 仅使用同一篇文献在 Europe PMC 的公开 PDF 入口，不猜测手稿版本或文件名。
  return [...originals, 'https://europepmc.org/articles/' + id + '?pdf=render'];
}

// 只在已经标为开放获取的 PMC 论文上查询官方公开目录。
// 匹配主文的精确文件名，排除补充材料，不假定版本号。
export async function resolvedCopies(paper, request=fetch) {
  const urls=openCopies(paper);
  const ids=new Set(urls.map(u=>(ncbiPdf.exec(u)||europePdf.exec(u))?.[1]?.toUpperCase()).filter(Boolean));
  if(ids.size!==1)return urls;
  const [pmc]=ids;
  if(paper.pmcid&&String(paper.pmcid).toUpperCase()!==pmc)return urls;
  const base='https://pmc-oa-opendata.s3.amazonaws.com/';
  try {
    const r=await request(base+'?list-type=2&prefix='+pmc+'.&max-keys=200',{signal:AbortSignal.timeout(6500),redirect:'error'});
    if(!r.ok)return urls;
    const xml=await r.text();
    const matches=[...xml.matchAll(/<Key>(PMC\d+)\.(\d{1,5})\/\1\.\2\.pdf<\/Key>/g)]
      .filter(m=>m[1]===pmc).sort((a,b)=>Number(b[2])-Number(a[2]));
    if(!matches.length)return urls;
    const name=pmc+'.'+matches[0][2];
    return [...new Set([base+name+'/'+name+'.pdf',...urls])].slice(0,3);
  } catch {return urls;}
}
