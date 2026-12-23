import test from 'node:test';
import assert from 'node:assert/strict';
import {decode} from '../src/orders.mjs';
import {loadProject} from '../scripts/project.mjs';
import {
  MAX_ORDERS,MAX_BYTES,clockText,wallTime,readSheet,validBudget,firstContact,makePlan,exportWork,
  samplePlan,comparePlans,cleanNote
} from '../src/plan.mjs';

const time='2026-04-10 08:00';
const header='订单号,交给物流时间,承诺送达日';
const tiny='A,2026-04-01,2026-04-11';
const many=`${header},发货截止时间,通常运输天数,签收时间
A,2026-04-01,2026-04-19,2026-03-31,3,
B,2026-04-07,2026-04-10,,,
C,2026-04-02,2026-04-17,,5,
D,2026-04-09,2026-04-09,,,
E,2026-04-10 08:00,2026-04-15,,,
F,2026-04-10 08:01,2026-04-15,,,
G,,2026-04-11,,,
H,2026-04-04,2026-04-07,,,2026-04-10 08:00
I,2026-04-09,2026-04-17,,,2026-04-10 08:01`;
const codes=items=>items.map(x=>x.code);
const load=str=>readSheet(header+'\n'+str,time);

test('time is local to the sheet, not dependent on browser zone or daylight saving',()=>{
  assert.equal(wallTime('2028/2/29 9:01:02'),Date.UTC(2028,1,29,9,1,2));
  assert.equal(clockText(wallTime('2026年4月10日 08:00')),time);
  assert.equal(clockText(wallTime('2026-04-10','日期',true)),'2026-04-10 23:59:59');
  assert.equal(clockText(wallTime('2026-04-10 00:00','日期',true)),'2026-04-10 00:00');
  for(const bad of ['2026/2/29','2026-13-10','2026-01-00','2026-01-32','2020-01-01 24:00','1900-2-29',
    '2027-01-01 12:60','03/04/26','2026-03-04T08:00Z','1899-01-01','']){
    assert.throws(()=>wallTime(bad));
  }
});

test('read CSV, tabs, quotes, line breaks, BOM, Chinese punctuation, optional fields and aliases',()=>{
  const quoted='\uFEFF"未用","订单编号","发货时间","预计送达日"\r\n"忽略,""值""\r\n第二行","订单甲","2026/4/1","2026.4.10"';
  const x=readSheet(quoted,time).orders[0];
  assert.deepEqual([x.code,x.age,x.due],['订单甲',224,16]);
  assert(!JSON.stringify(x).includes('忽略'));
  for(const sep of [',','\t','，',';']){
    const t=readSheet(('order_ID,order_delivered_carrier_date,order_estimated_delivery_date\n'+tiny).replaceAll(',',sep),time);
    assert.deepEqual(codes(t.orders),['A']);
  }
  assert.equal(readSheet(header+',通常运输天数（选填）\n'+tiny+',0.5',time).orders[0].typical,0.5);
  assert.equal(readSheet(header+',未用\n'+tiny+',',time).orders.length,1);
});

test('rejects broken sheets without guessing or dropping rows',()=>{
  for(const [data,pattern] of [
    ['',/选择/],[header,/只有列名/],['1,2,3\n'+tiny,/缺少/],
    [header+',发货时间\n'+tiny+',',/两列/],[header+'\n'+tiny+'\n'+tiny,/第 3 行.*第 2 行重复/],
    [header+'\nA,2026-4-1',/列数/],[header+'\nA,2026-4-1,',/承诺送达日/],
    [header+'\n"'+tiny,/双引号/],[header+'\n"A"b,2026-4-1,2026-4-1',/引号/],
    [header+'\nA,2026-04-31,2026-4-2',/无效/],[header+'\n'+tiny.replace('A','<img>'),/订单号/],
    [header+',通常运输天数\n'+tiny+',-2',/正数/],[header+',签收时间\n'+tiny+',2025-4-1',/早于/],
    [header+'\n'+tiny.replace('A','A\u202e'),/字符/],[header+'\n'+tiny.replace('A','A'.repeat(65)),/最长/],
    [header+'\nA,,2026-4-1',/尚未交运 1/],[header+'\n'+tiny+',\0',/识别/],
    [header+','.repeat(60)+'\n'+tiny,/列数/],[header+'\n'+'A'.repeat(4100),/过长/],
    ['x'.repeat(MAX_BYTES+1),/太大/],
  ])assert.throws(()=>readSheet(data,time),pattern);
  assert.throws(()=>load(Array(5).fill('A').join('\n')),/还有 2 行/);
});

test('only orders on the road at the specified time enter the plan',()=>{
  const plan=readSheet(many,time);
  assert.deepEqual(codes(plan.orders),['A','B','C','D','E','I']);
  assert.deepEqual([plan.received,plan.unshipped],[1,2]);
  assert.deepEqual(plan.orders.map(x=>firstContact(x)[0]),['商家','客服','物流','物流','暂时观察','暂时观察']);
  assert.equal(plan.orders[4].age,0);
  assert.equal(plan.orders[3].due,-8);
  assert.equal(makePlan(plan).late,1);
  const boundary=readSheet(header+',发货截止时间,通常运输天数\nA,2026-4-10 00:00,2026-4-11,2026-4-10 00:00,1','2026-4-11');
  assert.equal(firstContact(boundary.orders[0])[0],'客服');
  assert.equal(makePlan(readSheet(header+'\n'+tiny,'2026-4-12 00:00')).late,1);
});

test('the same budget and retained work apply to both orders of inspection',()=>{
  const plan=readSheet(many,time);
  plan.minutes=14;
  assert.equal(validBudget(14,5),2);
  assert.equal(validBudget(720,1),720);
  for(const args of [[10,11],[721,5],[10,0],[1.5,1],[200,121],['120',5],[NaN,5],[2,1.2]])assert.throws(()=>validBudget(...args));
  let r=makePlan(plan);
  assert.deepEqual(codes(r.pending),['D','A']);
  let diff=comparePlans(plan);
  assert.deepEqual([diff.common,...codes(diff.leaving),...codes(diff.joining)],[1,'A','B']);
  plan.orders[1].priority=true;
  r=makePlan(plan);
  assert.deepEqual(codes(r.pending),['B','D']);
  Object.assign(plan.orders[0],{handled:true,team:'客服'});
  r=makePlan(plan);
  assert.deepEqual([r.done.length,r.pending.length,r.missed,r.rest.length],[1,1,1,4]);
  assert.equal(comparePlans(plan).common,2);
  plan.minutes=5;
  assert.throws(()=>makePlan(plan),/优先/);
  assert.throws(()=>makePlan({...plan,key:'未来评分'}),/未知/);
});

test('ties retain input order through reimport, even after swapping or pinning',()=>{
  const plan=load(['X','B','C'].map(c=>tiny.replace('A',c)).join('\n'));
  plan.minutes=10;
  plan.orders[2].priority=true;
  assert.deepEqual(codes(makePlan(plan).active),['C','X']);
  const copy=readSheet(exportWork(plan),'');
  assert.deepEqual(copy.orders,plan.orders);
  copy.orders[2].priority=false;
  assert.deepEqual(codes(makePlan(copy).active),['X','B']);
  assert.equal(comparePlans(copy).joining.length,0);
});

test('progress and handover have different scopes, preserve valid fields and reject inconsistent files',()=>{
  const plan=readSheet(many,time);
  plan.minutes=10;
  plan.key='快到期';
  Object.assign(plan.orders[2],{handled:true,team:'商家',note:'3 点再问,"核实凭证"'});
  const full=exportWork(plan);
  const copy=readSheet(full,'2026-05-01');
  assert.deepEqual(copy.orders,plan.orders);
  assert.equal(copy.key,'快到期');
  assert.equal(copy.minutes,10);
  assert.equal(copy.asOf,plan.asOf);
  assert.equal(readSheet(full,'2026-05-01',true).orders.length,5);
  const active=exportWork(plan,'active');
  assert(active.startsWith('\uFEFF"订单号","已查","跟进方","跟进备注","承诺送达日"'));
  const hand=readSheet(active,'');
  assert.deepEqual(codes(hand.orders),codes(makePlan(plan).active));
  assert.equal(hand.orders.length,2);
  assert.equal(exportWork({orders:[]},'template').trim().split('\n').length,1);
  for(const [from,to,pattern] of [
    ['"10"','"8"',/不一致/],['"快到期"','"错误"',/排查顺序/],
    ['"2026-04-10 08:00"','"2026-04-10 08:10"',/排查时间/],
    ['"瞄店进度"','"瞄店清单"',/来源标记/],['"是","商家"','"是","无人"',/跟进方/],
    ['"否","否"','"否","没有"',/已查/]
  ])assert.throws(()=>readSheet(full.replace(from,to),time),pattern);
  assert.throws(()=>exportWork(plan,'other'),/未知/);
});

test('exports neutralize spreadsheet formulas and preserve order numbers and literal notes',()=>{
  const ids=['000789','12345678901234567890','03-12','02/22','1e6','ABC_123'];
  const notes=['=SUM(1,2)','-2+3','+123','@note',"'文字",'＝计算'];
  const plan=load(ids.map(code=>tiny.replace('A',code)).join('\n'));
  plan.orders.forEach((x,i)=>{x.note=notes[i];});
  const csv=exportWork(plan);
  for(const value of [...ids.slice(0,-1),...notes])assert(csv.includes('"\''+value+'"'),value);
  assert.deepEqual(readSheet(csv,time).orders,plan.orders);
  for(const code of ['-12','+02','=9/2','@x','一\u202e'])assert.throws(()=>load(tiny.replace('A',code)));
  assert.equal(cleanNote('\t 甲\n乙 \r\n'),'甲 乙');
  assert.throws(()=>cleanNote('字'.repeat(141)));
  assert.throws(()=>cleanNote('a\u0003'));
});

test('example is the union from the first Monday with no future fields',async()=>{
  const week=decode(await loadProject()).weeks[0];
  const plan=samplePlan({...week,outcomes:null});
  assert.equal(plan.orders.length,38);
  assert.equal(plan.example,true);
  for(const [key,k] of [['运输最久','age'],['快到期','due']]){
    const r=makePlan({...plan,key});
    assert.deepEqual(codes(r.active),codes(week.lists[k]));
    assert.deepEqual(r.active.map(x=>[x.age,x.due]),week.lists[k].map(x=>[x.age,x.due]));
  }
  assert.equal(comparePlans(plan).common,10);
  const csv=exportWork(plan);
  assert.match(csv,/CC BY-NC-SA 4.0/);
  assert.doesNotMatch(csv,/风险订单|已低分|后续记录|签收前低分/);
  assert.equal(readSheet(csv,'').example,true);
});

test('largest supported sheet can be saved and reopened',()=>{
  const rows=Array.from({length:MAX_ORDERS},(_,i)=>tiny.replace('A','长'.repeat(55)+i)).join('\n');
  const plan=load(rows);
  assert.throws(()=>load(rows+'\n'+tiny),/最多处理/);
  plan.orders.forEach(x=>{x.note='记'.repeat(140);});
  const saved=exportWork(plan);
  assert(Buffer.byteLength(saved)<MAX_BYTES);
  const copy=readSheet(saved,'');
  assert.deepEqual(copy.orders,plan.orders);
  assert.deepEqual([makePlan(copy).active.length,makePlan(copy).rest.length],[24,4976]);
});
