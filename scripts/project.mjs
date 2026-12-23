/** Keep the full, independently reproducible history in the repository.
 * The two on-screen lists can never exceed 24 rows each (120 / 5).
 * The site only needs their union and the original two ranks.
 */
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

export const base = new URL('../', import.meta.url);
export const bytes = path => readFile(new URL(path, base));
export const read = async path => (await bytes(path)).toString('utf8');
export const json = async path => JSON.parse(await read(path));
export const sha = blob => createHash('sha256').update(blob).digest('hex');
export const methods = ['due', 'age', 'ratio', 'pressure'];

function score(x, model) {
  const variables = {
    urgency: Math.log(184 / x.due),
    days: Math.log1p(x.age / 24),
    long: Math.max(0, Math.min(4, (x.age / 24 - 14) / 7)),
    over: Math.max(0, Math.min(10, x.delay / 24)),
    preparation: Math.log1p(Math.min(x.prep, 720) / 24),
    same: +(x.origin === x.dest),
    typical: Math.log1p(x.p75 / 24),
    beyond: x.longShare / 1000,
    short: Math.max(0, Math.min(3, (x.p75 - x.age - x.due) / 168)),
    pressure: x.pressure / 1000
  };
  const parts = model.columns.map((name,i) =>
    model.weights[i] * (variables[name] - model.means[i]) / model.scales[i]);
  return +(model.intercept + parts.reduce((a,b) => a+b,0)).toFixed(8);
}

const byDue = (a,b) => a.due-b.due || b.age-a.age || a.id-b.id;
const byAge = (a,b) => b.age-a.age || byDue(a,b);
const byRatio = (a,b) => (b.age+24)*(a.due+24) - (a.age+24)*(b.due+24) || byDue(a,b);
const byModel = (a,b) => b.score-a.score || byDue(a,b);
const comparisons = {due:byDue, age:byAge, ratio:byRatio, pressure:byModel};

// No results or final status are passed into ranking.
export function rank(rows, fields, model) {
  const visible = ['category','origin','dest','due','age','delay','scope','peers','p75','prep','longShare','pressure'];
  const index = visible.map(k => fields.indexOf(k));
  assert.ok(index.every(i => i>=0 && i<fields.indexOf('eventHour')));
  const orders = rows.map((row,i) => {
    const x = Object.fromEntries(visible.map((k,j) => [k,row[index[j]]]));
    return {id:i+1, ...x, score:score(x,model)};
  });
  for (const name of methods) {
    const sorted = [...orders].sort(comparisons[name]);
    sorted.forEach((r,i) => { r[name+'Rank'] = i+1; });
  }
  return orders;
}

export function project(raw, reference) {
  assert.deepEqual(raw.fields.slice(-3), ['eventHour','receiptHour','answered']);
  assert.equal(raw.weeks.length,24);
  const weeks = raw.weeks.map(({date,rows,later}, w) => {
    assert.equal(reference[w].date,date);
    const orders = rank(rows,raw.fields,raw.model);
    for (const key of methods) {
      const ids = [...orders].sort((a,b)=>a[key+'Rank']-b[key+'Rank']).map(r=>r.id);
      assert.equal(sha(ids.join(',')),reference[w][key],date+' / '+key);
    }
    const selected = orders.filter(x => x.ageRank<=24 || x.dueRank<=24);
    const cases = selected.map(x => [x.id,x.category,x.origin,x.dest,x.due,x.age,
      x.delay,x.scope,x.peers,x.p75,x.ageRank,x.dueRank]);
    const beyond = new Set(later);
    const results = selected.map(x => [...rows[x.id-1].slice(-3),+beyond.has(x.id)]);
    return {date,n:rows.length,cases,results};
  });
  const {counts,stages,bands} = raw.history;
  const late = bands.slice(1);
  const column = i => late.reduce((n,x) => n+x[i],0);
  return {weeks, categories:raw.categories, states:raw.states,
    source:counts.sourceOrders, onTime:stages.on[1], comparable:stages.on[1]+stages.over[1],
    low:column(2), before:column(4)};
}

export async function loadProject() {
  const digest = (await json('evidence/audit.json')).snapshot.sha256;
  assert.equal(sha(await bytes('src/snapshot.json')),digest);
  return project(await json('src/snapshot.json'), await json('evidence/ranking-sha256.json'));
}
