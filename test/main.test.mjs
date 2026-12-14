import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { analyst } from '../analysis.mjs';
import { run, dayOf, previous } from '../main.mjs';

const monday = new Date(2026, 4, 4, 0, 5);
const day = '2026-05-04';
function paper(topic, title, date = day) {
  const doi = '10.1234/' + topic;
  return {
    title, doi, url:'https://doi.org/' + doi, date, type:'article', topic,
    pdfUrls: topic === 'ro' ? ['https://arxiv.org/pdf/2605.99999'] : [],
    abstract:'Simulated water transport was compared to experimental results.',
    authors:['Jane Smith'], venue:'Test Journal'
  };
}
function scenario(t) {
  const root = fs.mkdtempSync(join(tmpdir(), '日报 tests-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const folder = join(root, day);
  fs.writeFileSync(join(root,'settings.json'),JSON.stringify({language:'zh'}));
  const calls = {search:0, download:0, select:0, review:0, engines:[]};
  const papers = [
    paper('ro','Reverse osmosis membrane transport'),
    paper('ai','AI for crystal design'),
    paper('agents','Agents for materials discovery'),
    paper('ai','Old paper','2023-01-01'),
    paper('ai','Future paper','2026-05-05'),
    {...paper('ai','No abstract'), abstract:''}
  ];
  const options = {
    now:monday, root, log:() => {},
    async fetchPapers() {
      calls.search++;
      return {from:'2026-04-01', papers, warnings:['有一个来源暂时不可用。']};
    },
    async download(p, path) {
      calls.download++;
      if (!p.pdfUrls.length) return {ok:false, warning:'无开放全文。', headings:[]};
      fs.writeFileSync(path, '%PDF-1.4\n%Mock bytes', {flag:'wx'});
      return {ok:true, sourceUrl:p.pdfUrls[0], pages:9, headingSource:'outline',
        headings:['Introduction', 'Methods'], excerpt:'do not cache excerpt'};
    },
    makeAI(name, log) {
      return analyst(name, log, async ({engine, prompt}) => {
        calls.engines.push(engine);
        const rows = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1));
        if ('hasOpenPDF' in rows[0]) {
          calls.select++;
          return JSON.stringify({ids:rows.slice(0,2).map(p => p.id)});
        }
        calls.review++;
        return JSON.stringify({items:rows.map(p => ({
          id:p.id, titleZh:'材料研究导读', why:'便于检验该方法。',
          innovation:'对比了模拟与实验，尚需外部验证。',
          translation:'研究将模拟所得的水传输结果与实验结果进行了比较。',
          outline:['研究问题','方法和验证','研究局限']
        }))});
      }, {codex:'fake', agy:'fake', claude:'fake'});
    }
  };
  return {root, folder, calls, options, papers};
}

test('本地日期归档，保留译文与原文，缺少全文时标明摘要推断，同日重跑不再调用服务', async t => {
  const {root, folder, options, calls} = scenario(t);
  assert.equal(dayOf(monday), day);
  fs.writeFileSync(join(root,'settings.json'),JSON.stringify({engine:'claude',language:'zh'}));
  const issue = await run(options);
  assert.equal(issue.items.length, 2);
  assert.equal(issue.day, day);
  assert.equal(issue.count, 3);
  assert.deepEqual(issue.engines, ['claude']);
  assert.deepEqual(calls.engines, ['claude','claude']);
  const [open, closed] = issue.items;
  assert.ok(fs.existsSync(join(folder,open.pdf)));
  assert.match(open.copyNote, /arXiv/);
  assert.equal(closed.pdf, '');
  assert.equal(closed.headingSource, 'none');
  const markdown = fs.readFileSync(join(folder,'日报.md'),'utf8');
  for (const text of [open.title,open.titleZh,open.translation,open.pdf,closed.url,
    'PDF 书签','摘要推断','无开放全文','有一个来源暂时不可用']) {
    assert.ok(markdown.includes(text), text);
  }
  assert.ok(!fs.readdirSync(folder).some(file => file.endsWith('.part')));
  const stored = fs.readFileSync(join(folder,'issue.json'),'utf8');
  assert.deepEqual(JSON.parse(stored), issue);
  assert.ok(!stored.includes('do not cache excerpt'));
  const before = structuredClone(calls);
  assert.deepEqual(await run({...options, daily:true}), issue);
  assert.deepEqual(calls,before);
  assert.ok(!fs.existsSync(join(root,'run.lock')));
});

test('周末定时任务跳过所有 I/O，周一正常运行', async t => {
  const {root, options, calls} = scenario(t);
  for (const d of [2,3]) {
    assert.equal(await run({...options, now:new Date(2026,4,d), daily:true}), undefined);
  }
  assert.equal(calls.search, 0);
  assert.deepEqual(fs.readdirSync(root), ['settings.json']);
  assert.ok(await run({...options, daily:true}));
});

test('仅使用更早日期的历史记录，排除已推荐论文与改题版本', async t => {
  const {root, options, papers} = scenario(t);
  function seed(date, row) {
    fs.mkdirSync(join(root,date));
    fs.writeFileSync(join(root,date,'issue.json'), JSON.stringify({day:date, items:[row]}));
  }
  const old = {...papers[0], title:'An older title'};
  seed('2026-04-30', old);
  seed('2026-05-07', papers[1]);
  seed('archive', papers[2]);
  fs.mkdirSync(join(root,'2026-05-01'));
  assert.deepEqual(previous(root,day), [old]);
  const issue = await run(options);
  assert.deepEqual(issue.items.map(p => p.doi), papers.slice(1,3).map(p => p.doi));
  assert.deepEqual(previous(root,'2026-05-05').map(p => p.doi).sort(),
    papers.slice(0,3).map(p => p.doi).sort());
});

test('候选不足不会生成残缺日报，失败后释放锁并可恢复', async t => {
  const {root, folder, calls, options, papers} = scenario(t);
  const fetchPapers = async () => ({from:'2026-04-01',papers:[papers[0],papers[0]],warnings:[]});
  await assert.rejects(run({...options, fetchPapers}), /未找到两篇/);
  assert.equal(calls.select,0);
  assert.equal(calls.download,0);
  assert.ok(!fs.existsSync(join(folder,'issue.json')));
  assert.ok(!fs.existsSync(join(root,'run.lock')));
  assert.equal((await run(options)).items.length,2);
});

test('导读失败后恢复，已经下载的 PDF 不重复下载', async t => {
  const {root, folder, calls, options} = scenario(t);
  const makeAI = (...args) => ({
    ...options.makeAI(...args), async review(){ throw Error('模拟翻译超时'); }
  });
  await assert.rejects(run({...options,makeAI}), /模拟翻译超时/);
  assert.ok(!fs.existsSync(join(folder,'issue.json')));
  assert.ok(!fs.existsSync(join(folder,'日报.md')));
  assert.ok(!fs.existsSync(join(root,'run.lock')));
  assert.equal(fs.readdirSync(folder).filter(f => f.endsWith('.pdf')).length,1);
  const loaded = await run(options);
  assert.equal(loaded.items[0].pages,9);
  assert.deepEqual(loaded.items[0].headings,['Introduction','Methods']);
  // Only the missing second PDF may be retried.
  assert.ok(calls.download <= 3);
});

test('活动锁防止并发，过期锁可恢复', async t => {
  const {root, calls, options} = scenario(t);
  const lock = join(root,'run.lock');
  fs.writeFileSync(lock,'999999999');
  await assert.rejects(run(options), /已有任务/);
  assert.equal(calls.search, 0);
  assert.equal(fs.readFileSync(lock,'utf8'),'999999999');
  const stale = new Date(Date.now() - 3600_000);
  fs.utimesSync(lock, stale, stale);
  assert.equal((await run(options)).items.length,2);
  assert.ok(!fs.existsSync(lock));
});
