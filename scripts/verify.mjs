/** Local checks use only Node. --release also verifies recorded browser runs. */
import assert from 'node:assert/strict';
import {readdir,lstat,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {compile,site} from './build.mjs';
import {base,read,bytes,sha,json} from './project.mjs';

const {outputs,summary}=await compile();
const official=new Set([...outputs.keys(),'miaodian.pdf']);
async function walk(path=''){
  const entries=await readdir(new URL(path,site),{withFileTypes:true});
  for(const entry of entries) {
    const name=path+entry.name;
    assert(!entry.isSymbolicLink(),name);
    if(entry.isDirectory()) await walk(name+'/');
    else {
      assert(official.delete(name),'Unexpected published file '+name);
      if(outputs.has(name))assert.equal(sha(await bytes('docs/'+name)),sha(outputs.get(name)),name);
    }
  }
}
await walk();
assert.equal(official.size,0,'Missing '+[...official]);
for (const [name,page] of outputs) {
  if (name.endsWith('.html')) assert(page.includes('rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,'),name);
}
const app=outputs.get('index.html');
const code=app.match(/<script>([\s\S]+)<\/script>/)[1];
const digest=createHash('sha256').update(code).digest('base64');
assert(app.includes("script-src 'sha256-"+digest+"'"));
assert(app.includes("connect-src 'none'"));
assert(!/\bfetch\s*\(|XMLHttpRequest|\blocalStorage\b|\bsessionStorage\b|\beval\s*\(|<script\s+src/i.test(app));
assert(!/ShopPeek|商衡|瞄店\s*V[123]|[0-9a-f]{32,}|file:\/\/|C:\\Users\\|https?:\/\/localhost/i.test(app));
assert.equal(summary.publishedOrders,883);
assert.equal(summary.candidates,6781);
const record=await json('evidence/audit.json');
const sql=await json('evidence/source-sql-check.json');
const other=await json('evidence/legacy-sql-check.json');
assert.equal(record.input.sha256,sql.sourceSha256);
for (const key of ['snapshotSha256','populationTotals','reviewBands','candidateRowsCompared',
  'fieldsPerRow','sellersCompared','receiptsAfterWindow','includesLeaveSellerOutComparison']){
  assert.deepEqual(sql[key],other[key],key);
}
const time=await json('evidence/asof-audit.json');
assert.equal(sql.snapshotSha256,record.snapshot.sha256);
assert.equal(time.snapshotSHA256,sql.snapshotSha256);
assert.equal(time.fieldValuesCompared,115277);
assert.equal(time.rankingsCompared,96);
assert.equal(time.weeks.length,24);
assert(time.weeks.every(r=>r.allFutureLabelsAbsent&&r.matchedRankings===4));
const pdf=await bytes('docs/miaodian.pdf');
assert(pdf.subarray(0,5).equals(Buffer.from('%PDF-')));
const brief=await read('portfolio/case.html');
for (const file of ['README.md','guide/howto.md','guide/analysis.md','guide/reproduce.md','SOURCE_LICENSE.md','CODE_LICENSE.md']){
  const url=new URL(file,base);
  const md=await read(file);
  for(const m of md.matchAll(/\]\(([^)]+)\)/g)){
    if(m[1].startsWith('https://')||m[1].startsWith('#'))continue;
    const link=new URL(m[1].split('#')[0],url);
    assert(link.href.startsWith(base.href),m[1]);
    await lstat(link);
  }
  if (file==='README.md'||file==='guide/analysis.md') {
    for (const value of ['99,441','227','262','35','173','178']) assert(md.includes(value),file+' '+value);
  }
}
for (const v of ['99,441','24','817','227','262','35','0319-330','37.5','我的清单','交接表','Olist','CC BY-NC-SA','AI']){
  assert(brief.includes(v),'PDF missing '+v);
}
const report={...summary,pdfSHA256:sha(pdf),pdfBytes:pdf.length};
const browserNames=['chrome','msedge','firefox','webkit'];
const collecting=process.argv.includes('--collect-public');
const releasing=process.argv.includes('--release');
const host='https://v123-tech.github.io/olist-merchant-operations-dashboard/';
if (releasing||collecting){
  report.browsers=[];
  for(const name of browserNames){
    const r=await json('evidence/browser-'+name+'.json');
    assert.equal(r.browser,name);
    assert.equal(r.target,'local');
    assert.equal(r.htmlSHA256,summary.htmlSHA256);
    assert.equal(r.pdfSHA256,sha(pdf));
    assert(r.fileWithoutNetwork);
    assert.deepEqual(r.errors,[]);
    assert.deepEqual(r.violations,[]);
    assert(r.oldLinks.length>=12 && r.widths.length>=24);
    if(name==='chrome')assert.equal(r.accessibilityScans,20);
    assert(r.interactions.length===2 && r.interactions.every(i=>i.weeklyResultsCompared===24&&i.costCases===24&&i.historyCSV===3&&i.workCSV===5&&i.reopenAfterChange&&i.importAndRestore&&i.privateFieldsExcluded&&i.swapAndPin));
    report.browsers.push(name);
  }
}
// A public run must check the same assets and interactions as a local run.
if(releasing||collecting){
  const targetFile='evidence/public-check.json';
  const stored=collecting?null:await json(targetFile);
  const captures=collecting?await json('output/pdf/capture-online.json'):stored.captures;
  assert.equal(captures.target,host);
  assert.equal(captures.htmlSHA256,report.htmlSHA256);
  for(const img of ['orders.png','home.png','work.png']){
    const file=await bytes('portfolio/'+img);
    assert.deepEqual(captures.images[img],{sha256:sha(file),bytes:file.length},img);
  }
  const live=[];
  for(const [index,name] of browserNames.entries()){
    const browser=collecting?await json('output/online-'+name+'.json'):stored.runs[index];
    const local=await json('evidence/browser-'+name+'.json');
    assert.equal(browser.target,host);
    assert.equal(browser.browser,name);
    assert(Number.isFinite(Date.parse(browser.at)));
    for(const k of ['htmlSHA256','pdfSHA256','widths','interactions','oldLinks','errors','violations','accessibilityScans']){
      assert.deepEqual(browser[k],local[k],name+' / '+k);
    }
    assert.deepEqual(browser.requests,local.requests);
    live.push(browser);
  }
  if(collecting){
    const data=JSON.stringify({captures,runs:live},null,2)+'\n';
    assert(!/file:\/\/|C:\\\\|localhost|127\.0\.0\.1/i.test(data));
    await writeFile(new URL(targetFile,base),data);
  }
  report.publicChecks=live.map(r=>({browser:r.browser,at:r.at,widths:r.widths.length,oldLinks:r.oldLinks.length}));
}
console.log(JSON.stringify(report,null,2));
