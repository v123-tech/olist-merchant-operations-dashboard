/** Private worksheet. Calendar values are taken as wall time in one shared time zone. */
export const MAX_ORDERS = 5000;
export const MAX_BYTES = 8*1024*1024;
const hour=3600000;
const day=24*hour;
const idLike=/^[\p{L}\p{N}][\p{L}\p{N}./_: ()-]{0,63}$/u;
const control=/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/;
const two=n=>String(n).padStart(2,'0');
const heads={
  id:['订单号','订单编号','订单代号','订单ID','order_id','运单号','订单号码','单号'],
  sent:['交给物流时间','交给物流的时间','交运时间','发货时间','物流揽收时间','揽收时间','发货日期','order_delivered_carrier_date'],
  promised:['承诺送达日','承诺送达日期','承诺送达时间','预计送达时间','预计送达日','预计送达日期','order_estimated_delivery_date'],
  deadline:['发货截止时间','发货期限','最晚发货时间','发货截止日期','shipping_limit_date'],
  typical:['通常运输天数','常见运输天数','参考天数','运输参考天数'],
  receipt:['签收时间','签收日期','实际签收时间','实际送达时间','order_delivered_customer_date'],
  asOf:['排查时间'], minutes:['可用分钟'], cost:['每单分钟'], method:['排查顺序'],
  assigned:['跟进方'], note:['跟进备注'], handled:['已查'], priority:['优先处理'], source:['来源标记'],example:['示例来源']
};
export const workTeams=['物流','商家','客服','暂时观察'];
const planKeys=['运输最久','快到期'];
const normalizeHeader=s=>s.trim().replace(/\s+/g,'').replace(/[(（]选填[)）]$/,'').toLowerCase();
export function clockText(value,dateOnly=false) {
  const d=new Date(value);
  const calendar=d.getUTCFullYear()+'-'+two(d.getUTCMonth()+1)+'-'+two(d.getUTCDate());
  if (dateOnly) return calendar;
  return calendar+' '+two(d.getUTCHours())+':'+two(d.getUTCMinutes())+(d.getUTCSeconds()?':'+two(d.getUTCSeconds()):'');
}
export function wallTime(text, field='时间',endDate=false) {
  const m=/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(text.trim());
  if(!m)throw Error(field+'请写成 2026-04-10 或 2026-04-10 08:30。');
  const [y,month,d,h,min,s]=m.slice(1).map(v=>Number(v||0));
  const value=Date.UTC(y,month-1,d,h,min,s);
  const result=new Date(value);
  if (y<1900||y>2200||month<1||month>12||d<1||h>23||min>59||s>59||result.getUTCDate()!==d)
    throw Error(field+'无效，请检查年月日和时分。');
  return value+(endDate&&m[4]===undefined?day-1000:0);
}

function splitSheet(text) {
  if(typeof text!=='string'||!text.trim())throw Error('先选择 CSV，或粘贴带列名的表格。');
  if (text.length>MAX_BYTES)throw Error('表格太大。请分成每份 5,000 行以内，文件不超过 8 MB。');
  text=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').replace(/^\s*\n/,'');
  if (control.test(text)||text.includes('\uFFFD'))throw Error('有无法识别的字符。请另存为 CSV UTF-8，或从 Excel 里复制粘贴。');
  const first=text.slice(0,Math.min(4096,(text+'\n').indexOf('\n')));
  const sep=first.includes('\t')?'\t':first.includes(',')?',':first.includes('，')?'，':';';
  let quoted=false,closed=false,cell='',line=1,start=1,row=[];
  const entries=[];
  for(let i=0;i<=text.length;i++){
    const c=i===text.length?'\n':text[i];
    if(cell.length>4096)throw Error('第 '+start+' 行有一格过长。请只保留排查需要的几列。');
    if(quoted){
      if(c==='"'){
        if(text[i+1]==='"'){cell+='"';i++;}
        else {quoted=false;closed=true;}
      }else{cell+=c;if(c==='\n')line++;}
      continue;
    }
    if(c===sep||c==='\n'){
      row.push(cell.trim());
      if (row.length>60)throw Error('列数超过 60，请先保留需要的列。');
      cell='';closed=false;
      if(c==='\n'){
        if(row.some(Boolean))entries.push({row,line:start});
        if(entries.length>MAX_ORDERS+1)throw Error('一次最多处理 5,000 单，请分批导入。');
        row=[];line++;start=line;
      }
    }else if(c==='"'&&!cell&&!closed)quoted=true;
    else if(closed&&c.trim())throw Error('第 '+line+' 行的引号没有配对，请从表格重新复制这一行。');
    else if(!closed)cell+=c;
  }
  if(quoted)throw Error('第 '+start+' 行起有未闭合的双引号。');
  if(!entries.length)throw Error('表格是空的。请保留第一行的列名。');
  return entries;
}

export function validBudget(minutes,cost) {
  if (!Number.isInteger(minutes)||minutes<1||minutes>720)throw Error('可用时间请填 1 至 720 之间的整数。');
  if (!Number.isInteger(cost)||cost<1||cost>120)throw Error('每单用时请填 1 至 120 之间的整数。');
  if(minutes<cost)throw Error('时间不够查一单，请增加可用时间或减少每单用时。');
  return Math.floor(minutes/cost);
}

const getValue=(row,columns,k)=>row[columns[k]]??'';
const stripQuote=s=>s.startsWith("'")?s.slice(1):s;
export function cleanNote(s){
  if(control.test(s))throw Error('备注里有无法显示的字符，请只填文字和数字。');
  const note=s.replace(/[\r\n\t]+/g,' ').trim();
  if(note.length>140)throw Error('跟进备注最多 140 字。');
  return note;
}
const isFlag=(s,k)=>{
  if(!s||s==='否')return false;
  if(s==='是')return true;
  throw Error(k+'请填“是”或“否”。');
};

export function readSheet(text, fallback,override=false) {
  const [header,...entries]=splitSheet(text);
  const columns={};
  const allowed=new Map(Object.entries(heads).flatMap(([k,fields])=>fields.map(f=>[normalizeHeader(f),k])));
  header.row.forEach((field,i)=>{
    const k=allowed.get(normalizeHeader(field));
    if(!k)return;
    if (Object.hasOwn(columns,k))throw Error('“'+heads[k][0]+'”有两列，请只保留一列。');
    columns[k]=i;
  });
  const missing=['id','sent','promised'].filter(k=>!Object.hasOwn(columns,k));
  if(missing.length)throw Error('缺少列名「'+missing.map(k=>heads[k][0]).join('」「')+'」。请带上表头一起复制。');
  if(!entries.length)throw Error('表里只有列名。请再加一行订单。');
  const read=k=>getValue(entries[0].row,columns,k);
  const asOf=wallTime(!override&&read('asOf')?read('asOf'):fallback,'排查时间');
  const minutes=Number(read('minutes')||120),cost=Number(read('cost')||5);
  validBudget(minutes,cost);
  const key=read('method')||'运输最久';
  if(!planKeys.includes(key))throw Error('排查顺序只支持“运输最久”或“快到期”。');
  const restore=read('source')==='瞄店进度'||read('source')==='瞄店清单';
  const example=restore&&!!read('example');
  const settings=['minutes','cost','method','source','example'];
  if(!override)settings.push('asOf');
  const codes=new Map(),orders=[],errors=[];
  let received=0,unshipped=0;
  for(const {row,line} of entries){
    const val=k=>getValue(row,columns,k);
    try{
      if(row.length!==header.row.length)throw Error('这一行的列数和表头不同，请检查分隔符和空单元格。');
      for(const k of settings)if(val(k)!==read(k))throw Error(heads[k][0]+'和第一笔不一致，请分批导入。');
      const code=stripQuote(val('id'));
      if(!idLike.test(code))throw Error('订单号需以文字或数字开头，最长 64 字。请用代号替换个人信息和特殊符号。');
      if(codes.has(code))throw Error('订单号与第 '+codes.get(code)+' 行重复，请先合成一笔。');
      codes.set(code,line);
      const receipt=val('receipt')?wallTime(val('receipt'),'签收时间'):null;
      const sent=val('sent')?wallTime(val('sent'),'交给物流时间'):null;
      if(receipt!==null&&sent!==null&&receipt<sent)throw Error('签收时间早于交给物流时间，请核对。');
      if(receipt!==null&&receipt<=asOf){received++;continue;}
      if(sent===null||sent>asOf){unshipped++;continue;}
      if(!val('promised'))throw Error('承诺送达日没有填。');
      const end=Math.floor(wallTime(val('promised'),'承诺送达日')/day)*day+day;
      const limit=val('deadline')?wallTime(val('deadline'),'发货截止时间',true):null;
      const typical=val('typical')?Number(val('typical')):null;
      if(typical!==null&&(!/^\d+(?:\.\d+)?$/.test(val('typical'))||typical<=0||typical>3650))
        throw Error('通常运输天数请填正数，如 3.5。没有参照可留空。');
      const handled=restore&&isFlag(val('handled'),'已查');
      const priority=restore&&isFlag(val('priority'),'优先处理');
      const team=restore?val('assigned'):'';
      const note=restore?cleanNote(stripQuote(val('note'))):'';
      if((handled&&!team)||(team&&!workTeams.includes(team)))throw Error('跟进方请选物流、商家、客服或暂时观察。');
      const age=(asOf-sent)/hour,due=(end-asOf)/hour;
      orders.push({code,sent,end,limit,receipt,typical,age,due,handled,priority,team,note,seq:orders.length});
    }catch(e){errors.push('第 '+line+' 行，'+e.message);}
  }
  if(errors.length)throw Error(errors.slice(0,3).join('\n')+(errors.length>3?'\n还有 '+(errors.length-3)+' 行，请一并检查。':''));
  if (!orders.length)throw Error('没有可查的在途订单。已签收 '+received+' 单，尚未交运 '+unshipped+' 单。请检查排查时间。');
  const plan={orders,minutes,cost,key,asOf,received,unshipped,restored:restore,example};
  if(orders.filter(x=>x.handled||x.priority).length>validBudget(minutes,cost))throw Error('已查或优先的订单超过可查数量，请核对表格里的可用分钟。');
  return plan;
}

export function firstContact(x) {
  if(x.limit!==null&&x.sent>x.limit) return ['商家','实际交运比发货期限晚。先和商家核对发货凭证和揽收时间。'];
  if(x.due<=0) return ['物流','已经过了承诺送达日，还没有签收记录。先查包裹位置，确认有没有漏记签收。'];
  if(x.typical!==null&&x.age>x.typical*24) return ['物流','已超过通常的 '+x.typical+' 天。先查最近的物流记录，确认包裹到哪儿了。'];
  if(x.due<=48)return ['客服','两天内就要到期。先核实预计送达时间，再决定是否需要提醒买家。'];
  return ['暂时观察',x.typical===null?'还没到期，也没有常见运输天数作参照。可以临近到期再看。':'还没超过通常的运输时间。可以临近到期再看。'];
}

/** Always retain completed work. A manual pin uses an existing place. */
export function makePlan(plan){
  const {orders,minutes,cost,key}=plan;
  const slots=validBudget(minutes,cost);
  if(!planKeys.includes(key))throw Error('未知排查顺序。');
  const compare=(a,b)=>{
    const fixed=x=>x.handled||x.priority;
    if(fixed(a)!==fixed(b))return Number(fixed(b))-Number(fixed(a));
    if (a.priority!==b.priority)return Number(b.priority)-Number(a.priority);
    const late=Number(b.due<=0)-Number(a.due<=0);
    const age=b.age-a.age,due=a.due-b.due;
    return late||(key==='快到期'?due||age:age||due)||a.seq-b.seq;
  };
  const ranked=[...orders].sort(compare);
  const done=orders.filter(x=>x.handled);
  if(ranked.slice(slots).some(x=>x.handled||x.priority))throw Error('已查和手动优先的订单需要更多时间。请先取消优先，或增加可用时间。');
  const active=ranked.slice(0,slots);
  const pending=active.filter(x=>!x.handled);
  const late=orders.filter(x=>x.due<=0).length;
  const missed=late-active.filter(x=>x.due<=0).length;
  return {slots,active,pending,done,rest:ranked.slice(slots),late,missed};
}

/** Compare two plans at the same budget with identical completed and pinned orders. */
export function comparePlans(plan,current=makePlan(plan)){
  const other=planKeys.find(k=>k!==plan.key);
  const alternate=makePlan({...plan,key:other});
  const stayed=new Set(current.active),next=new Set(alternate.active);
  const leaving=current.pending.filter(x=>!next.has(x));
  const joining=alternate.pending.filter(x=>!stayed.has(x));
  return {other,leaving,joining,common:current.active.length-leaving.length};
}

const csvWork=value=>'"'+String(value).replaceAll('"','""')+'"';
const escapeSheet=s=>/^(?:['=+@\-\t\r\n＝＋－＠]|0\d|\d{15}|\d+[-/.]\d+|\d+[Ee][+-]?\d+$)/.test(s)?"'"+s:s;
// Use only the values available on the first Monday. The demo has no outcomes.
export function samplePlan(week){
  const asOf=wallTime(week.date+' 08:00');
  const union=new Map([...week.lists.age,...week.lists.due].map(x=>[x.id,x]));
  const lines=[...union.values()].map(x=>{
    const sent=asOf-x.age*hour;
    return [x.code,clockText(sent),clockText(asOf+x.due*hour-day,true),clockText(sent-x.delay*hour),
      +(x.p75/24).toFixed(2)].join(',');
  });
  const data='订单号,交给物流时间,承诺送达日,发货截止时间,通常运输天数\n'+lines.join('\n');
  return {...readSheet(data,clockText(asOf)),example:true};
}

export function exportWork(plan,mode='all') {
  const active=mode==='template'?[]:makePlan(plan).active;
  const ranks=new Map(active.map((x,i)=>[x,i+1]));
  const {asOf,minutes,cost,key}=plan;
  if(!['all','active','template'].includes(mode))throw Error('未知导出选项。');
  const fields=['订单号','交给物流时间','承诺送达日','发货截止时间','通常运输天数','签收时间'];
  const template=mode==='template';
  // Put action and notes first in the file intended for the colleague.
  const columns=mode==='active'?[0,11,12,13,2,1,15,16,14,10,3,4,5,6,7,8,9,17]:null;
  const sheetLine=row=>(columns?[...columns.map(i=>row[i]),...row.slice(columns.length)]:row).map(csvWork).join(',');
  if(!template)fields.push('排查时间','可用分钟','每单分钟','排查顺序','优先处理','已查','跟进方','跟进备注','本次排位','建议先找','原因','来源标记');
  if(plan.example)fields.push('示例来源');
  const input=mode==='active'?active:plan.orders;
  const rows=input.map(x=>{
    const row=[escapeSheet(x.code),clockText(x.sent),clockText(x.end-day,true),x.limit===null?'':clockText(x.limit),x.typical??'',mode==='all'&&x.receipt!=null?clockText(x.receipt):''];
    if(!template)row.push(clockText(asOf),minutes,cost,key,x.priority?'是':'否',x.handled?'是':'否',x.team,escapeSheet(x.note),ranks.get(x)||'',...firstContact(x),mode==='all'?'瞄店进度':'瞄店清单');
    if(plan.example)row.push('瞄店按整小时还原 · Olist / Kaggle https://www.kaggle.com/datasets/olistbr/brazilian-ecommerce · CC BY-NC-SA 4.0 https://creativecommons.org/licenses/by-nc-sa/4.0/');
    return sheetLine(row);
  });
  return '\uFEFF'+[sheetLine(fields),...rows].join('\r\n')+'\r\n';
}
