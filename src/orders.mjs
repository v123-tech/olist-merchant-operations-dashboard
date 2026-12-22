/** Two order lists, one time limit. Results are read only after picking. */
export const METHODS = {age:'运输最久', due:'快到期'};
export const TEAMS = {logistics:'物流', merchant:'商家', care:'客服', watch:'暂时观察'};
export const num = n => n.toLocaleString('zh-CN',{maximumFractionDigits:1});
export const duration = h => h===0 ? '不足 1 小时' : h<24 ? h+' 小时' : num(h/24)+' 天';
export const dateText = iso => Number(iso.slice(5,7))+' 月 '+Number(iso.slice(8,10))+' 日';

export function decode(input) {
  const weeks = input.weeks.map(({date,n,cases,results}, index) => {
    const items = cases.map(([id,category,origin,dest,due,age,delay,scope,peers,p75,ageRank,dueRank]) =>
      ({id, code:date.slice(5).replace('-','')+'-'+String(id).padStart(3,'0'),
        category,origin,dest,due,age,delay,scope,peers,p75,ageRank,dueRank}));
    const lists = {};
    for (const key of Object.keys(METHODS)) {
      const k = key+'Rank';
      lists[key] = items.filter(r=>r[k]<=24).sort((a,b)=>a[k]-b[k]);
    }
    const outcomes = new Map(items.map((r,i)=>{
      const [low,receipt,answered,later] = results[i];
      return [r.id,{risk:low>=0,low,receipt,answered,later}];
    }));
    return {date,index,n,lists,outcomes};
  });
  return {...input,weeks};
}

// First follow-up suggestion. An operator can choose a different one.
export function suggest(x) {
  if (x.delay>0) return 'merchant';
  if (x.age>x.p75) return 'logistics';
  return x.due<=64 ? 'care' : 'watch';
}

export function select(list, extra, budget=120) {
  let minutes=0;
  const chosen=[];
  for (const order of list) {
    const cost = 5+(suggest(order)==='logistics' ? extra : 0);
    if (minutes+cost>budget) break;
    minutes+=cost;
    chosen.push(order);
  }
  return {chosen,minutes};
}

export const capacities=[6,12,18,24];
export const budgetText=cap=>cap%12===0?cap/12+' 小时':cap*5+' 分钟';
export function simulate(weeks, extra=0, cap=24) {
  if (!capacities.includes(cap)) throw new RangeError('排查时间应为 30、60、90 或 120 分钟');
  if (!Number.isInteger(extra) || extra<0 || extra>5) throw new RangeError('请选 0 到 5 分钟');
  const sums={age:{count:0,hits:0},due:{count:0,hits:0}};
  const weekly=weeks.map(w=>{
    const result={};
    for (const key of Object.keys(METHODS)) {
      const {chosen,minutes}=select(w.lists[key],extra,cap*5);
      const hits=chosen.filter(x=>w.outcomes.get(x.id).risk).length;
      result[key]={count:chosen.length,hits,minutes};
      sums[key].count+=chosen.length;
      sums[key].hits+=hits;
    }
    return result;
  });
  return {...sums,weekly,gap:sums.age.hits-sums.due.hits};
}

export function followUp(y) {
  const first=y.risk ? '从周一早上算起，约 '+y.low+' 小时后买家给了 1–2 星。'
    : y.answered ? '查到承诺送达日结束后两周，没发现签收前的低分。' : '查到承诺送达日结束后两周，没有收到有效评价。';
  const last=y.receipt>=0 ? (y.receipt===0 ? '周一早上不到 1 小时就' : '从周一早上起约 '+y.receipt+' 小时后')+'有了签收记录。'
    : y.later ? '到期两周后，才有签收记录。' : '数据里一直没有签收记录。';
  if(y.risk && y.receipt>=0) {
    return '从周一早上算起，买家约在 '+y.low+' 小时后给了 1–2 星，约在 '+y.receipt+' 小时后才有签收记录。';
  }
  return first+last;
}

export function readable(number) {
  return number===0 ? '两种方法找到的风险订单一样多。' :
    '先查运输最久的，'+(number>0?'多':'少')+'找到 '+Math.abs(number)+' 单。';
}

export function orderSheet(week, key, tasks, reveal, cap=24) {
  const header=['排查日期','排查顺序','排名','订单代号','已运输（小时）','离到期（小时）',
    '商家按时交给物流','建议先找','模拟分派'];
  if (reveal) header.push('是否发现签收前低分','后续记录');
  header.push('数据来源与改编');
  const rows = week.lists[key].slice(0,cap).map((x,i)=>{
    const row=[week.date,'先查'+METHODS[key]+'的',i+1,'单 '+x.code,x.age,x.due,
      x.delay>0?'否':'是',TEAMS[suggest(x)],TEAMS[tasks.get(x.code)]||'待处理'];
    if (reveal) {
      const y=week.outcomes.get(x.id);
      row.push(y.risk?'是':'未发现',followUp(y));
    }
    row.push('瞄店整理 · Olist / Kaggle https://www.kaggle.com/datasets/olistbr/brazilian-ecommerce · CC BY-NC-SA 4.0 https://creativecommons.org/licenses/by-nc-sa/4.0/');
    return row;
  });
  const cell = x => '"'+String(x).replace(/"/g,'""')+'"';
  return '\uFEFF'+[header,...rows].map(fields=>fields.map(cell).join(',')).join('\r\n')+'\r\n';
}
