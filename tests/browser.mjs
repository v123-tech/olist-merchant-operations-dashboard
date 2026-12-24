import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import {checkPage,downloadText,openTarget,launch} from '../scripts/browser-utils.mjs';
import {aliases,site} from '../scripts/build.mjs';
import {base,bytes,sha,loadProject} from '../scripts/project.mjs';
import {decode,simulate,orderSheet} from '../src/orders.mjs';

import {readSheet,exportWork} from '../src/plan.mjs';

const flags=new Set(process.argv.slice(2));
const online=flags.has('--online');
const fast=flags.has('--quick');
const axe=flags.has('--axe');
const name=process.env.BROWSER_NAME||'chrome';
const {weeks}=decode(await loadProject());
const target=await openTarget(online);
const browser=await launch(name,online).catch(async e=>{await target.close();throw e;});
const errors=[],requests=new Set(),violations=[];
const widths=fast?[320,375,390,768,1024,1366]:[320,360,374,375,390,414,480,481,640,700,701,720,768,820,850,851,960,1000,1001,1024,1280,1366,1440,1920];
const report={target:online?target.url:'local',browser:name,version:browser.version(),at:new Date().toISOString(),
  interactions:[],widths,accessibilityScans:0,oldLinks:[],errors,requests:[],violations};
const axePath=createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const tap=async(p,s)=>p.locator(s).click();
const choose=async(p,s,val)=>p.locator(s).selectOption(String(val));
const shown=async(p,s)=>p.locator(s).waitFor({state:'visible'});
const txt=(p,s)=>p.locator(s).innerText();
const lines='.orderline[data-act="row"]';
const action=k=>'[data-act="'+k+'"]';

async function newPage(width,height,mobile=false,withAxe=false) {
  const context=await browser.newContext({acceptDownloads:true,locale:'zh-CN',viewport:{width,height},
    hasTouch:mobile,isMobile:mobile&&name!=='firefox',deviceScaleFactor:mobile?2:1,serviceWorkers:'block'});
  if (withAxe) await context.addInitScript({path:axePath});
  const p=await context.newPage();
  p.setDefaultTimeout(name==='webkit'?30000:12000);
  p.setDefaultNavigationTimeout(45000);
  p.on('pageerror',err=>errors.push('page: '+err.message.slice(0,175)));
  p.on('console',msg=>{if(msg.type()==='error')errors.push('console: '+msg.text().slice(0,210)+' '+msg.location().url+' while visiting '+p.url());});
  p.on('requestfailed',r=>{
    if (/^https?:/.test(r.url())) errors.push('request: '+r.url()+' '+r.failure()?.errorText);
  });
  p.on('request',req=>{
    if (!/^https?:/.test(req.url())) return;
    const path=req.url().split('#')[0];
    if (!path.startsWith(target.url)) errors.push('unexpected host '+path);
    else {
      const route=path.slice(target.url.length);
      if (!['','index.html','app/','dist/','dist/app/',...aliases].includes(route)) errors.push('unexpected request '+route);
      requests.add(route||'/');
    }
  });
  return p;
}

async function scan(p,label) {
  if (!axe) return;
  const found=await p.evaluate(async()=>{
    const r=await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}});
    return r.violations.map(v=>[v.id,v.nodes.slice(0,3).map(n=>n.target.join(' ')),v.nodes[0]?.failureSummary?.slice(0,170)]);
  });
  if (found.length) violations.push({label,found});
  report.accessibilityScans++;
}

async function layout(p,view) {
  const issues=await p.evaluate(()=>{
    const doc=document.documentElement, out=[];
    if(doc.scrollWidth>doc.clientWidth+1) out.push(['page',doc.scrollWidth,doc.clientWidth]);
    const ids=[...document.querySelectorAll('[id]')].map(el=>el.id);
    if (ids.length!==new Set(ids).size) out.push('duplicate id');
    const box=el=>el.getBoundingClientRect();
    for (const el of document.querySelectorAll('main button,main select,.bar strong,.orderline span,table,nav a,.wordmark,.pdf-link,main summary,.primary')) {
      const {x,width,height,right}=box(el);
      if(!height||!width)continue;
      if (x<-1||right>doc.clientWidth+1 || (el.tagName!=='SELECT' && el.scrollWidth>el.clientWidth+2 && el.clientWidth>0))
        out.push([el.tagName,el.className,el.textContent.slice(0,18),x,right,el.scrollWidth,el.clientWidth]);
    }
    for (const row of ['.switch button,.toolstrip .primary','.mast a','.pagination button','.orderline.selected span','.try-time label,.try-time select']) {
      const boxes=[...document.querySelectorAll(row)].map(box).filter(b=>b.width>0);
      boxes.forEach((a,i)=>boxes.slice(i+1).forEach(b=>{
        if(Math.min(a.right,b.right)>Math.max(a.left,b.left)+1&&Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top)+1)out.push(['overlap',row]);
      }));
    }
    return out;
  });
  if (issues.length) errors.push([view,p.viewportSize().width,issues.slice(0,3)]);
}

async function changed(p,which){
  await shown(p,'#'+which+':not([hidden])');
  await p.waitForFunction(v=>document.querySelector('nav [aria-current]')?.hash==='#'+v,which);
}
async function screen(p,view) {
  await p.evaluate(v=>{location.hash=v;},view);
  await changed(p,view);
}


const workButton=k=>'[data-work="'+k+'"]';
const workTab=k=>'.work-tabs [data-tab="'+k+'"]';
const myRow='.work-line[aria-pressed="true"]';
const getFile=(p,k)=>downloadText(p,p.locator(workButton(k)).first());
const uploadSheet=async(p,str)=>{
  const [dialog]=await Promise.all([p.waitForEvent('filechooser'),tap(p,workButton('choose'))]);
  await dialog.setFiles({name:'清单.csv',mimeType:'text/csv',buffer:Buffer.from(str)});
};
async function changeBudget(p){
  for (const cap of [6,12,18,24,6]){
    await choose(p,'#budget',cap);
    const result=simulate(weeks,0,cap);
    assert.equal(await txt(p,'#can-check'),cap+' 单');
    assert.equal(+(await txt(p,'#more')),result.gap);
    assert.equal(+(await txt(p,'#all-count')),cap*24);
    assert.equal(+(await txt(p,'#age-count')),result.age.hits);
    assert.equal(+(await txt(p,'#due-count')),result.due.hits);
  }
  await tap(p,'[data-preview="due"]');
  const upcoming=weeks[0].lists.due[1];
  assert((await txt(p,'[data-open="1"]')).includes(upcoming.code));
  await tap(p,'[data-open="1"]');
  await changed(p,'orders');
  assert((await txt(p,'.selected')).includes(upcoming.code));
  assert.equal(new URL(p.url()).hash,'#orders/1/due/6');
  assert(await p.locator(action('next')).isDisabled());
  const six=await downloadText(p,p.locator(action('export')));
  assert.equal(six.text,orderSheet(weeks[0],'due',new Map(),false,6));
  await tap(p,'.toolstrip .primary');
  assert.match(await txt(p,'.desk-lead'),/3[\s\S]*2/);
  await choose(p,'#desk-budget',12);
  assert.equal(await p.locator('.after').count(),0);
  assert(!(await p.locator(action('next')).isDisabled()));
  await tap(p,'nav [href="#findings"]');
  await changed(p,'findings');
  assert.equal(await p.locator('#finding-budget').inputValue(),'12');
  for (const n of [6,12,18,24]) {
    await choose(p,'#finding-budget',n);
    for(const extra of [0,1,2,3,4,5]){
      await choose(p,'#extra',extra);
      const r=simulate(weeks,extra,n);
      const data=await p.locator('#time tbody td').allTextContents();
      assert.deepEqual(data.map(x=>parseInt(x)),[r.due.count,r.due.hits,r.age.count,r.age.hits]);
    }
  }
  await tap(p,'nav [href="#home"]');
  await changed(p,'home');
}
async function reopenAfterChange(p) {
  // An already completed order continues to use one of the six slots. After
  // switching sort orders it would no longer be chosen without that slot.
  await tap(p,workButton('sample'));
  await p.fill('#minutes','30');
  const note='下午三点再问一次物流';
  const code='0319-330';
  assert.match(await txt(p,myRow),/0319-330/);
  await choose(p,'#team','客服');
  await p.fill('#remark',note);
  await tap(p,workButton('record'));
  await tap(p,workTab('done'));
  await tap(p,workButton('undo'));
  assert.match(await txt(p,myRow),/0319-330/);
  assert.doesNotMatch(await txt(p,myRow),/优先/);
  await tap(p,workButton('record'));
  await choose(p,'#work-sort','快到期');
  await tap(p,workTab('done'));
  assert.equal(await txt(p,'.saved-note'),note);
  await tap(p,workButton('undo'));
  assert.match(await txt(p,myRow),/0319-330\s*优先/);
  assert.equal(await txt(p,'#work-size'),'已查 0 / 6 单');
  assert.equal(await p.locator('#team').inputValue(),'客服');
  assert.equal(await p.locator('#remark').inputValue(),note);
  const hand=readSheet((await getFile(p,'hand')).text,'');
  assert.equal(hand.orders.length,6);
  const first=hand.orders[0];
  assert.deepEqual([first.code,first.handled,first.priority,first.team,first.note],[code,false,true,'客服',note]);
  const progress=await getFile(p,'save');
  await tap(p,workButton('replace'));
  await uploadSheet(p,progress.text);
  await shown(p,'#minutes');
  assert.match(await txt(p,myRow),/0319-330\s*优先/);
  assert.equal(await p.locator('#remark').inputValue(),note);
  await tap(p,workButton('pin'));
  assert.match(await txt(p,myRow),/0319-330/);
  assert.match(await txt(p,'.exchange'),/名额已满/);
  await tap(p,workTab('pending'));
  assert.equal(await p.locator('.work-line[data-work=row]').filter({hasText:code}).count(),0);
  assert.match(await txt(p,myRow),/0319-147/);
  await tap(p,workButton('clear'));
  await tap(p,workButton('confirmed'));
}

async function workJourney(p,label){
  await tap(p,'#use-own');
  await changed(p,'mine');
  await shown(p,'#sheet-paste');
  await scan(p,label+'/import');
  assert.equal((await getFile(p,'template')).text,exportWork({orders:[]},'template'));
  await tap(p,workButton('sample'));
  await shown(p,'#minutes');
  assert.match(await txt(p,'.work-count'),/38 单/);
  assert.match(await txt(p,myRow),/0319-330[\s\S]*37.5 天[\s\S]*64 小时/);
  assert.match(await txt(p,workTab('pending')),/24/);
  assert.match(await txt(p,workTab('rest')),/14/);
  await tap(p,'#difference summary');
  assert.match(await txt(p,'#difference'),/14 单[\s\S]*都选中 10 单/);
  await scan(p,label+'/change-order');
  const diffCodes=new Set();
  for(let group=0;group<5;group++){
    if(group)await tap(p,workButton('later'));
    for(const id of await p.locator('.diff-grid b').allTextContents())diffCodes.add(id);
  }
  assert.equal(diffCodes.size,28);
  assert(await p.locator(workButton('later')).isDisabled());
  await tap(p,workButton('earlier'));
  await tap(p,workButton('swap'));
  assert.match(await txt(p,myRow),/0319-147/);
  await choose(p,'#work-sort','运输最久');
  await tap(p,workButton('forward'));
  await tap(p,workButton('back'));
  await p.fill('#minutes','30');
  assert.match(await txt(p,'#work-size'),/0 \/ 6/);
  await p.fill('#cost','10');
  assert.match(await txt(p,'#work-size'),/0 \/ 3/);
  await tap(p,workTab('rest'));
  const inspect=await txt(p,myRow+' span:first-child');
  assert.match(await txt(p,'.exchange'),/0319-709/);
  await tap(p,workButton('pin'));
  assert((await txt(p,myRow)).includes(inspect));
  assert.match(await txt(p,myRow),/优先/);
  await choose(p,'#team','客服');
  await p.fill('#remark','明天核实');
  await tap(p,workButton('record'));
  assert.match(await txt(p,'#work-size'),/1 \/ 3/);
  await tap(p,workTab('done'));
  assert.match(await txt(p,'.saved-note'),/明天核实/);
  await tap(p,workButton('edit'));
  await p.fill('#remark','下午再核实');
  await tap(p,workButton('record'));
  await tap(p,workButton('undo'));
  assert.equal(await p.locator('#remark').inputValue(),'下午再核实');
  await tap(p,workButton('record'));
  await tap(p,workButton('record'));
  await p.fill('#minutes','10');
  assert.match(await txt(p,'#budget-error'),/已查/);
  assert(await p.locator('.files [data-work=save]').isDisabled());
  await tap(p,workButton('reset'));
  assert.equal(await p.locator('#minutes').inputValue(),'30');
  await tap(p,workButton('record'));
  assert.match(await txt(p,'.no-match'),/3 单都查完/);
  await scan(p,label+'/finished');
  const hand=await getFile(p,'hand');
  assert.equal(readSheet(hand.text,'').orders.length,3);
  assert.match(hand.text,/CC BY-NC-SA/);
  await tap(p,workButton('replace'));
  await p.fill('#sheet-paste','订单号,交运时间,承诺送达日\nA,2026-3-1,2026-3-3\nA,2026-3-1,2026-3-3');
  await tap(p,workButton('paste'));
  assert.match(await txt(p,'#import-error'),/第 3 行[\s\S]*重复/);
  await tap(p,workButton('return'));
  assert.match(await txt(p,'#work-size'),/3 \/ 3/);
  await tap(p,workButton('clear'));
  await tap(p,workButton('cancel'));
  assert.equal(await p.locator('#clear-area').isVisible(),false);
  await tap(p,workButton('clear'));
  await tap(p,workButton('confirmed'));
  assert.equal(await p.locator('#minutes').count(),0);

  const text='订单号\t交给物流时间\t承诺送达日\t签收时间\t忽略此列\n'+[
    'A0001\t2026-01-02\t2026-04-20\t\t不应导出',
    'B0002\t2026-04-05\t2026-04-10\t\t不应导出',
    'C0003\t2026-04-11\t2026-04-12\t\t不应导出',
    'D0004\t2026-04-01\t2026-04-03\t2026-04-02\t不应导出',
    '00012\t2026-04-01\t2026-04-09\t\t不应导出'
  ].join('\n');
  await p.fill('#asof','2026-04-10T08:00');
  await p.fill('#sheet-paste',text);
  await tap(p,workButton('paste'));
  assert.match(await txt(p,'.work-count'),/3 单在途[\s\S]*1 单已签收、1 单未交运/);
  assert.match(await txt(p,'#late-count'),/已过期 1 单/);
  assert.match(await txt(p,myRow),/00012/);
  await p.fill('#minutes','10');
  await p.fill('#lookup','A0001');
  assert.match(await txt(p,myRow),/A0001/);
  await p.fill('#lookup','不存在');
  assert.match(await txt(p,'.no-match'),/没找到/);
  await tap(p,'.work-search '+workButton('reset-search'));
  const note='=测试("1"),</textarea><img src=x>核实';
  await p.fill('#remark',note);
  await tap(p,workButton('record'));
  await tap(p,workTab('done'));
  assert.equal(await txt(p,'.saved-note'),note);
  assert.equal(await p.locator('#mine img').count(),0);
  await tap(p,'nav [href="#home"]');
  await changed(p,'home');
  await tap(p,'nav [href="#mine"]');
  await changed(p,'mine');
  assert.equal(await txt(p,'.saved-note'),note);
  const saved=await getFile(p,'save');
  assert.doesNotMatch(saved.text,/不应导出|CC BY-NC-SA|D0004|C0003/);
  assert.match(saved.text,/"'=测试/);
  assert.equal(readSheet(saved.text,'').orders.length,3);
  assert.equal(new URL(p.url()).hash,'#mine');
  const stores=await p.evaluate(()=>[localStorage.length,sessionStorage.length]);
  assert.deepEqual(stores,[0,0]);
  await p.reload();
  await changed(p,'mine');
  assert.equal(await p.locator('#minutes').count(),0);
  assert.equal(await p.locator('#sheet-paste').inputValue(),'');
  await uploadSheet(p,saved.text);
  await shown(p,'#minutes');
  assert.match(await txt(p,'#work-size'),/1 \/ 2/);
  assert.match(await txt(p,'.work-count'),/2026-04-10 08:00/);
  await tap(p,workTab('done'));
  assert.equal(await txt(p,'.saved-note'),note);
  await tap(p,workButton('edit'));
  assert.equal(await p.locator('#remark').inputValue(),note);
  assert.equal(await p.locator('#mine img').count(),0);
  await scan(p,label+'/restored');
  await tap(p,workButton('clear'));
  await tap(p,workButton('confirmed'));
  assert.doesNotMatch(await p.locator('#mine').innerHTML(),/不应导出|00012|测试\(|B0002/);
}

async function journey(width,height,mobile) {
  const label=mobile?'touch':'desktop';
  const p=await newPage(width,height,mobile,axe);
  report.htmlSHA256=await checkPage(p,target.url);
  assert.equal(await p.title(),'瞄店｜电商订单排查');
  const home=await txt(p,'#home');
  for (const check of ['817','24 单','99,441','24 周','1–2 星','576','227','262','35']) assert(home.includes(check),check);
  assert.equal(await p.locator('.pdf-link').getAttribute('href'),'miaodian.pdf');
  const bars=await p.locator('.bar i').evaluateAll(items=>items.map(el=>el.getBoundingClientRect().width));
  assert(Math.abs(bars[0]/bars[1]-227/262)<.003);
  await scan(p,label+'/home');
  if (mobile) await p.locator('#try').tap();
  else {
    await p.locator('#try').focus();
    await p.keyboard.press('Enter');
  }
  await changed(p,'orders');
  await scan(p,label+'/list');
  assert.equal(await p.locator(lines).count(),6);
  assert.equal(await p.locator('#week option').count(),24);
  assert.equal(await p.locator('.detail').count(),1);
  assert.match(await txt(p,'.orderline.selected'),/0319-330/);
  assert.match(await txt(p,'.detail'),/228[\s\S]*23 天[\s\S]*100[\s\S]*先问物流/);
  assert(!/140 小时|205 小时/.test(await txt(p,'#orders')));
  assert.equal(await p.locator('#owner').inputValue(),'logistics');
  await choose(p,'#owner','care');
  await tap(p,action('assign'));
  assert.match(await txt(p,'.assigned'),/客服/);
  await tap(p,action('undo'));
  assert.equal(await p.locator('#owner').inputValue(),'logistics');
  await tap(p,action('assign'));
  await tap(p,action('peek'));
  assert.match(await txt(p,'.after'),/140 小时[\s\S]*205 小时[\s\S]*物流/);
  await scan(p,label+'/single-result');
  const actions=new Map([['0319-330','logistics']]);
  const before=await downloadText(p,p.locator(action('export')));
  assert.equal(before.text,orderSheet(weeks[0],'age',actions,false));
  assert.doesNotMatch(before.text,/后续记录|签收前低分/);
  await tap(p,'[data-pos="2"]');
  assert.equal(await p.locator('.after').count(),0);
  assert.match(await txt(p,'.detail'),/26 小时[\s\S]*先问商家/);
  await tap(p,'.toolstrip .primary');
  assert.match(await txt(p,'.desk-lead'),/12[\s\S]+12/);
  await scan(p,label+'/week-result');
  const after=await downloadText(p,p.locator(action('export')));
  assert.equal(after.text,orderSheet(weeks[0],'age',actions,true));
  assert.match(after.name,/含结果/);
  await tap(p,'[data-choice="due"]');
  assert.match(await txt(p,'.orderline.selected'),/0319-147/);
  assert.equal(await p.locator('.after').count(),1);
  await tap(p,'.toolstrip .primary');
  await choose(p,'#owner','logistics');
  await tap(p,action('assign'));
  await tap(p,'[data-choice="age"]');
  await tap(p,action('next'));
  await tap(p,'[data-pos="7"]');
  assert.match(await txt(p,'.assigned'),/物流/);
  await tap(p,action('next'));
  await tap(p,action('next'));
  assert(await p.locator(action('next')).isDisabled());
  await tap(p,action('prev'));
  await tap(p,'.toolstrip .primary');
  await choose(p,'#week',23);
  assert.equal(await p.locator('.after').count(),0);
  assert.match(await txt(p,'.orderline.selected'),/0827-/);
  assert.equal(await p.locator('.selected[data-pos="0"]').count(),1);
  assert.equal(new URL(p.url()).hash,'#orders/24');
  await tap(p,'[data-choice="due"]');
  assert.equal(new URL(p.url()).hash,'#orders/24/due');
  await tap(p,'.toolstrip .primary');
  await p.reload();
  await changed(p,'orders');
  assert.equal(await p.locator('#week').inputValue(),'23');
  assert.equal(await p.locator('[data-choice="due"]').getAttribute('aria-pressed'),'true');
  assert.equal(await p.locator('.after,.assigned').count(),0);
  await tap(p,'nav [href="#findings"]');
  await changed(p,'findings');
  assert.equal(await p.locator('#extra').inputValue(),'3');
  await scan(p,label+'/cost');
  for (const e of [0,1,2,3,4,5]){
    await choose(p,'#extra',e);
    const {age,due}=simulate(weeks,e);
    const actual=await p.locator('#time tbody td').allTextContents();
    assert.deepEqual(actual.map(t=>parseInt(t)),[due.count,due.hits,age.count,age.hits]);
  }
  for(const summary of await p.locator('details summary').all()) await summary.click();
  await scan(p,label+'/expanded');
  assert.deepEqual(await p.locator('.receipts td').allTextContents(),['113','108','114','154']);
  const rows=await p.locator('.weekly tbody tr').evaluateAll(rows=>rows.map(r=>[...r.querySelectorAll('td')].map(d=>+d.textContent)));
  assert.deepEqual(rows,simulate(weeks).weekly.map((r,i)=>[weeks[i].n,r.due.hits,r.age.hits]));
  assert.match(await txt(p,'#method'),/6,781/);
  await tap(p,'[href="#orders/24"]');
  await changed(p,'orders');
  assert.equal(await p.locator('#week').inputValue(),'23');
  assert.match(await txt(p,'.orderline.selected'),/0827-/);
  await tap(p,'footer [href="#method"]');
  await shown(p,'#method[open] p:first-of-type');
  await tap(p,'p [href="#orders/1"]');
  await changed(p,'orders');
  assert.equal(await p.locator('#week').inputValue(),'0');
  await tap(p,action('assign'));
  assert.match(await txt(p,'.assigned'),/物流/);
  await p.reload();
  await changed(p,'orders');
  assert.equal(await p.locator('.assigned').count(),0);
  await tap(p,'nav [href="#home"]');
  await changed(p,'home');
  await p.goBack();
  await changed(p,'orders');
  await p.goForward();
  await changed(p,'home');
  await changeBudget(p);
  await workJourney(p,label);
  await reopenAfterChange(p);
  await p.context().close();
  report.interactions.push({label,width,height,touch:mobile,weeklyResultsCompared:rows.length,costCases:24,historyCSV:3,workCSV:5,reopenAfterChange:true,
    importAndRestore:true,privateFieldsExcluded:true,swapAndPin:true});
}

async function viewportSweep(){
  const p=await newPage(1366,800);
  await checkPage(p,target.url);
  for (const v of ['orders','findings','home','mine','personal','finished']) {
    if(v==='personal'){
      await tap(p,workButton('sample'));
      await tap(p,'#difference summary');
    }else if(v==='finished'){
      await p.fill('#minutes','5');
      await tap(p,workButton('record'));
    }else await screen(p,v);
    if(v==='mine')await tap(p,'.sheet-tips summary');
    if (v==='findings'){
      await choose(p,'#extra',0);
      for(const el of await p.locator('summary').all())await el.click();
    }
    for (const w of widths){
      await p.setViewportSize({width:w,height:w<700?760:800});
      await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
      if(v==='orders'){
        assert.equal(await p.locator('.detail').count(),1);
        assert.equal(await p.locator('li>.detail').count(),+(w<=850));
        await layout(p,v);
        await tap(p,'.toolstrip .primary');
        await layout(p,'revealed');
        await tap(p,'.toolstrip .primary');
      }else{
        if(v==='personal')assert.equal(await p.locator('li>.work-detail').count(),+(w<=850));
        await layout(p,v);
      }
    }
  }
  await p.context().close();
}

async function oldLinks(){
  const p=await newPage(1024,768);
  await p.goto(target.url+'#home');
  await changed(p,'home');
  assert.equal(await p.evaluate(()=>scrollY),0);
  for (const route of ['#tab=overview','#tab=merchant','#tab=replay','#tab=strategy','app/','dist/','dist/app/',...aliases]){
    const result=await p.goto(target.url+route);
    if(result) assert.equal(result.status(),200,route);
    await changed(p,'home');
    await shown(p,'#try');
    assert.match(await txt(p,'#answer'),/35/);
    assert([target.url,target.url+'index.html'].includes(p.url().split('#')[0]),p.url());
    report.oldLinks.push(route);
  }
  await p.context().close();
}

async function offlineFile(){
  const p=await newPage(1280,720);
  await p.context().route(/^https?:/,route=>route.abort());
  await p.goto(new URL('index.html',site).href);
  await tap(p,'#try');
  await changed(p,'orders');
  await tap(p,action('peek'));
  assert.match(await txt(p,'.after'),/140 小时/);
  await tap(p,'nav [href="#findings"]');
  await shown(p,'.takeaway');
  assert.match(await txt(p,'.takeaway'),/少找到 5/);
  await tap(p,'nav [href="#mine"]');
  await tap(p,workButton('sample'));
  await tap(p,workButton('record'));
  assert.match(await txt(p,'#work-size'),/1 \/ 24/);
  await p.context().close();
  report.fileWithoutNetwork=true;
}

try {
  await journey(1366,768,false);
  await journey(390,844,true);
  await viewportSweep();
  await oldLinks();
  if(!online) await offlineFile();
  report.requests=[...requests].sort();
  if (online||flags.has('--pdf')) {
    const pdf=await browser.newContext();
    try {
      const response=await pdf.request.get(target.url+'miaodian.pdf');
      assert.equal(response.status(),200);
      assert.match(response.headers()['content-type'],/^application\/pdf/);
      report.pdfSHA256=sha(await response.body());
      assert.equal(report.pdfSHA256,sha(await bytes('docs/miaodian.pdf')));
    } finally {await pdf.close();}
  }
  assert(!errors.length&&!violations.length,JSON.stringify({errors:errors.slice(0,4),violations:violations.slice(0,3)}));
  if (flags.has('--record')){
    const url=new URL((online?'output/online-':'evidence/browser-')+name+'.json',base);
    await mkdir(new URL('.',url),{recursive:true});
    await writeFile(url,JSON.stringify(report,null,2)+'\n');
  }
  console.log(JSON.stringify(report));
} catch(e) {
  if(errors.length||violations.length) console.error(JSON.stringify({errors:errors.slice(0,5),violations:violations.slice(0,4)}));
  throw e;
} finally {await browser.close();await target.close();}
