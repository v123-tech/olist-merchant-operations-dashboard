import test from 'node:test';
import assert from 'node:assert/strict';
import {json,loadProject,project,rank} from '../scripts/project.mjs';
import {decode,simulate,suggest,orderSheet,select,followUp,readable} from '../src/orders.mjs';

const payload=await loadProject();
const source=await json('src/snapshot.json');
const lists=await json('evidence/ranking-sha256.json');
const independent=await json('evidence/independent-sql.json');
const labor=await json('evidence/labor-sql.json');
const site=decode(payload);
const {weeks}=site;
const keys=['age','due'];

test('all 96 complete orders verified at build; publish only the union of the first 24',()=>{
  assert.equal(lists.length,24);
  assert.deepEqual([site.source,site.comparable,site.onTime,site.low,site.before],[99441,6458,4655,3983,3612]);
  assert.equal(weeks.reduce((s,w)=>s+w.n,0),6781);
  const seen=new Set();
  for(const w of weeks){
    assert.equal(w.n,source.weeks[w.index].rows.length);
    for(const k of keys){
      assert.equal(w.lists[k].length,24);
      w.lists[k].forEach((x,i)=>{
        assert.equal(x[k+'Rank'],i+1);
        assert(!('low' in x || 'receipt' in x || 'risk' in x));
        assert.equal(w.outcomes.get(x.id).risk,source.weeks[w.index].rows[x.id-1][17]>=0);
        assert(x.peers>=50 && x.p75>0 && x.scope<=2);
        seen.add(x.code);
      });
    }
    assert.equal(new Set([...w.lists.age,...w.lists.due]).size,w.outcomes.size);
  }
  assert.equal(seen.size,883);
});

test('erasing all future outcomes preserves both rosters and their positions',()=>{
  const altered=structuredClone(source);
  for(const w of altered.weeks){
    w.later=[];
    for(const row of w.rows)row.splice(-3,3,-1,-1,0);
  }
  const masked=project(altered,lists);
  const roster=p=>p.weeks.map(x=>x.cases);
  assert.deepEqual(roster(masked),roster(payload));
  assert.equal(simulate(decode(masked).weeks).age.hits,0);
});

test('stable ties, sorted only by then available values',()=>{
  const fields=source.fields;
  const rows=Array.from({length:4},()=>[...source.weeks[0].rows[0]]);
  rows[2][4]-=24;
  rows[3][5]+=24;
  const orders=rank(rows,fields,source.model);
  assert.deepEqual(orders.map(x=>x.dueRank),[3,4,1,2]);
  assert.deepEqual(orders.map(x=>x.ageRank),[3,4,2,1]);
});

test('trace a real order and two different follow-up decisions',()=>{
  const w=weeks[0],x=w.lists.age[0],y=w.outcomes.get(x.id);
  assert.deepEqual([w.date,w.n,x.code,x.age,x.due,x.peers,x.p75,x.ageRank,x.dueRank],
    ['2018-03-19',817,'0319-330',900,64,228,552,1,100]);
  assert.equal(suggest(x),'logistics');
  assert.equal(w.lists.age[2].code,'0319-709');
  assert.equal(suggest(w.lists.age[2]),'merchant');
  assert.match(followUp(y),/140.*205/);
  assert.deepEqual([y.risk,y.low,y.receipt],[true,140,205]);
});

test('all 24 weeks agree with complete order data before compression',()=>{
  const result=simulate(weeks);
  for(const w of weeks){
    const src=source.weeks[w.index].rows;
    for(const key of keys){
      const seq=src.map((r,i)=>({age:r[5],due:r[4],id:i+1,risk:r[17]>=0}));
      seq.sort(key==='age'?(a,b)=>b.age-a.age||a.due-b.due:(a,b)=>a.due-b.due||b.age-a.age);
      assert.deepEqual(seq.slice(0,24).map(x=>x.id),w.lists[key].map(x=>x.id));
      assert.equal(result.weekly[w.index][key].hits,seq.slice(0,24).filter(x=>x.risk).length);
    }
  }
  assert.deepEqual(result.age,{count:576,hits:262});
  assert.deepEqual(result.due,{count:576,hits:227});
  assert.equal(result.gap,35);
  assert.deepEqual(keys.map(k=>result.weekly[0][k].hits),[12,12]);
});

test('reconcile differences instead of counting every new hit as a gain',()=>{
  const a=independent.scenarios[0].totals;
  const counts=[0,0,0];
  for(const w of weeks)for(const x of new Set([...w.lists.age,...w.lists.due])){
    if(!w.outcomes.get(x.id).risk)continue;
    counts[x.ageRank>24?2:x.dueRank>24?1:0]++;
  }
  assert.deepEqual(counts,[a.common,a.gained,a.lost]);
  assert.deepEqual(counts,[129,133,98]);
  const gaps=simulate(weeks).weekly.map(r=>r.age.hits-r.due.hits);
  assert.deepEqual([0,12].map(i=>gaps.slice(i,i+12).reduce((x,y)=>x+y,0)),[a.first12,a.last12]);
  assert.equal(a.insideGap+a.laterGap+a.absentGap,35);
});

test('every displayed time option matches the independent SQL calculation',()=>{
  for(const cap of [6,12,18,24]) for(let extra=0;extra<=5;extra++){
    const all=labor.scenarios.filter(({config:c})=>c.minutes===cap*5&&c.cost===5&&c.cut==='all'
      &&c.extra.logistics===extra&&!c.extra.merchant&&!c.extra.watch&&!c.extra.care);
    assert.equal(all.length,1);
    const scenario=all[0];
    const r=simulate(weeks,extra,cap);
    for(const k of keys){
      const {checked,hits,minutes}=scenario.totals[k];
      assert.deepEqual(r[k],{count:checked,hits});
      assert.equal(r.weekly.reduce((s,w)=>s+w[k].minutes,0),minutes);
      assert(r.weekly.every(w=>w[k].minutes<=cap*5&&w[k].count<=cap));
      if (!extra)assert(r.weekly.every(w=>w[k].count===cap));
      assert.equal(orderSheet(weeks[0],k,new Map(),false,cap).trim().split('\n').length,cap+1);
    }
  }
  assert.deepEqual([6,12,18,24].map(n=>simulate(weeks,0,n).gap),[2,7,10,35]);
  for(const n of [5,0,30,13,24.5,'12',NaN,Infinity])assert.throws(()=>simulate(weeks,0,n),RangeError);
  assert.equal(simulate(weeks,3).gap,-5);
  for(const n of [-1,0.5,6,'3',NaN,Infinity])assert.throws(()=>simulate(weeks,n),RangeError);
  assert.match(readable(0),/一样多/);
  assert.match(readable(-5),/少找到 5/);
});

test('one direction per order and no skipped tasks when time runs out',()=>{
  const x=weeks[0].lists.age[0];
  const common={...x,age:x.p75};
  assert.equal(suggest({...common,due:64}),'care');
  assert.equal(suggest({...common,due:88}),'watch');
  assert.equal(suggest({...x,delay:1}),'merchant');
  const attempt=select([...Array(23).fill(common),x,common],3);
  assert.equal(attempt.minutes,115);
  assert.equal(attempt.chosen.length,23);
});

test('weekly CSV never contains results until the full week is shown',()=>{
  for(const w of weeks)for(const key of keys){
    const t=new Map([[w.lists[key][0].code,'care']]);
    const before=orderSheet(w,key,t,false);
    const after=orderSheet(w,key,t,true);
    for(const doc of [before,after]){
      assert(doc.startsWith('\uFEFF'));
      assert.equal(doc.trim().split('\r\n').length,25);
      assert(doc.includes('CC BY-NC-SA 4.0'));
      assert(doc.split('\r\n')[1].includes('客服'));
    }
    assert.doesNotMatch(before,/后续|低分|签收记录|1–2 星/);
    assert.match(after,/是否发现签收前低分/);
    assert.equal(after.trim().split('\r\n').slice(1).filter(line=>line.split('","')[9]==='是').length,w.lists[key].filter(x=>w.outcomes.get(x.id).risk).length);
  }
});
