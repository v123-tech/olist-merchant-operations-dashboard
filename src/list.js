const places = {
  AC:'阿克里', AL:'阿拉戈斯', AM:'亚马孙', AP:'阿马帕', BA:'巴伊亚', CE:'塞阿拉',
  DF:'联邦区', ES:'圣埃斯皮里图', GO:'戈亚斯', MA:'马拉尼昂', MG:'米纳斯吉拉斯',
  MS:'南马托格罗索', MT:'马托格罗索', PA:'帕拉', PB:'帕拉伊巴', PE:'伯南布哥',
  PI:'皮奥伊', PR:'巴拉那', RJ:'里约热内卢', RN:'北里奥格兰德', RO:'朗多尼亚',
  RR:'罗赖马', RS:'南里奥格兰德', SC:'圣卡塔琳娜', SE:'塞尔希培', SP:'圣保罗', TO:'托坎廷斯'
};
const advice = {
  logistics:['先问物流','查一下最近一次物流记录，确认包裹到哪了，有没有漏记签收。'],
  merchant:['先问商家','请商家核对发货凭证，再看物流是不是晚录了揽收时间。'],
  care:['请客服跟进','快到承诺送达日了。请客服核实预计送达时间，再决定要不要提醒买家。'],
  watch:['暂时观察','还没超过同类订单的常见运输时间。可以在到期前一天再查。']
};
const pageSize=6;
const desk={week:0,key:'age',position:0,show:false,peek:false};
const demo={key:'age',cap:24};
const tasks=new Map();
const mobile=matchMedia('(max-width: 850px)');
function resetDesk(week=0,key='age',cap=demo.cap) {
  setDemo(cap,key);
  Object.assign(desk,{week,key,position:0,show:false,peek:false});
}
function selectedOrder() {
  return db.weeks[desk.week].lists[desk.key][desk.position];
}
function refText(x) {
  const group=['同一路线','送往同一地区','各条路线'][x.scope];
  const more=x.age<=x.p75?'这单还没超过这个时间。':
    duration(x.age)===duration(x.p75)?'细看小时数，这单已超出 '+(x.age-x.p75)+' 小时。':'';
  return `过去${group}的 ${num(x.peers)} 单中，约四分之三在 ${duration(x.p75)}内送到。${more}`;
}
function task(x) {
  const team=tasks.get(x.code);
  if (team) return `<p class="assigned">${team==='watch'?'已标为暂时观察':'已模拟分派给'+TEAMS[team]}<button type="button" class="subtle" data-act="undo">撤销</button></p>`;
  return `<div class="assign">
    <label for="owner" class="sr-only">跟进人</label>
    <select id="owner">${Object.entries(TEAMS).map(([k,v])=>`<option value="${k}"${k===suggest(x)?' selected':''}>${v}</option>`).join('')}</select>
    <button class="secondary" data-act="assign">模拟分派</button>
  </div>`;
}
function detail(w,x) {
  const [title,reason]=advice[suggest(x)];
  const outcome=w.outcomes.get(x.id);
  const route=places[db.states[x.origin]]+' → '+places[db.states[x.dest]];
  const when=x.delay>1?'商家晚了约 '+x.delay+' 小时才交给物流。':
    x.delay>0?'商家交给物流时，刚过发货期限。':'商家按时把货交给了物流。';
  const team=tasks.get(x.code);
  return `<section class="detail" aria-label="订单详情" tabindex="-1">
    <h2>订单 ${x.code}</h2>
    <p class="route">${db.categories[x.category]} · ${route}</p>
    <div class="facts"><div>已运输<b>${duration(x.age)}</b></div><div>离到期还有<b>${x.due} 小时</b></div></div>
    <p>${when}${refText(x)}</p>
    <p class="ranks">按运输时长排第 <b>${x.ageRank}</b>，按到期时间排第 <b>${x.dueRank}</b>。</p>
    ${desk.show||desk.peek ? `<div class="after"><h3>${outcome.risk?'签收前给了低分':'没发现签收前低分'}</h3>
      <p>${followUp(outcome)}</p>
      ${team?`<p class="quiet">之前的选择 · ${TEAMS[team]}</p>`:''}</div>
      <button class="subtle see" data-act="${desk.show?'reveal':'peek'}">隐藏结果，继续排查</button>` :
      `<h3>${title}</h3><p>${reason}</p>${task(x)}
      <button class="subtle see" data-act="peek">看看这单后来怎么样了 <span aria-hidden="true">→</span></button>`}
  </section>`;
}

function currentTable(w) {
  const {position,key,show}=desk, list=w.lists[key].slice(0,demo.cap);
  const active=list[position], offset=position-position%pageSize;
  const page=offset/pageSize;
  const rows=list.slice(offset,offset+pageSize).map((x,i)=>{
    const chosen=x.id===active.id;
    const team=tasks.get(x.code);
    const risk=show && w.outcomes.get(x.id).risk;
    const status=show?(risk?'有低分':'未发现'):(team?TEAMS[team]:'待分派');
    return `<li><button class="orderline${chosen?' selected':''}" data-act="row" data-pos="${offset+i}" aria-pressed="${chosen}" aria-label="订单 ${x.code}，已运输 ${duration(x.age)}，离到期 ${x.due} 小时，${status}">
      <span>${x.code}</span><span>${duration(x.age)}</span><span>${x.due} 小时</span>
      <span class="${risk?'risk':!show&&team?'handled':'quiet'}">${status}</span>
    </button>${chosen&&mobile.matches?detail(w,x):''}</li>`;
  }).join('');
  return `<section class="order-list" aria-label="本周选出的 ${demo.cap} 单">
    <div class="orderline heading"><span>订单号</span><span>已运输</span><span>离到期</span><span>${show?'签收前低分':'交给谁'}</span></div>
    <ol start="${offset+1}">${rows}</ol>
    <div class="pagination">
      <span>第 ${offset+1}–${offset+pageSize} 单，共 ${list.length} 单</span>
      <div><button class="subtle" data-act="prev" ${page===0?'disabled':''}>上一页</button>
      <button class="subtle" data-act="next" ${offset+pageSize>=list.length?'disabled':''}>下一页</button></div>
    </div>
    <button class="subtle export" data-act="export">导出这 ${demo.cap} 单${show?'及结果':''}（CSV）</button>
  </section>${mobile.matches?'':detail(w,active)}`;
}

function drawDesk() {
  const {key,week,show}=desk, w=db.weeks[week], both=totals.weekly[week];
  const picked=w.lists[key].slice(0,demo.cap);
  const handled=picked.filter(x=>tasks.has(x.code)).length;
  const options=db.weeks.map(o=>`<option value="${o.index}"${o.index===week?' selected':''}>2018 年 ${dateText(o.date)}</option>`).join('');
  $('#orders').innerHTML=`
    <div class="heading-row">
      <h1>排查历史订单</h1>
      <div class="date-tools">
        <label class="dates">周一 <select id="week">${options}</select></label>
        <label class="dates">可用时间 <select id="desk-budget">${budgetOptions()}</select></label>
      </div>
    </div>
    <p class="desk-lead">${show?`这周先查运输最久的，找到了 <b>${both.age.hits}</b> 笔风险订单。先查快到期的，找到了 <b>${both.due.hits}</b> 笔。`:
      `早上 8 点，每单查 5 分钟，从 ${w.n} 单里选出 ${demo.cap} 单。点开订单，看看该找谁跟进。`}</p>
    <div class="toolstrip">
      <div class="switch" role="group" aria-label="排查顺序">
        ${Object.entries(METHODS).map(([k,label])=>`<button data-act="order" data-choice="${k}" aria-pressed="${k===key}">先查${label}的</button>`).join('')}
      </div>
      <button class="primary" data-act="reveal">${show?'隐藏本周结果':'查看本周结果'}</button>
    </div>
    <div class="list-layout">${currentTable(w)}</div>
    <div class="list-note"><span>已标记 ${handled} 单。模拟分派不会联系任何人，刷新后清空。</span><a href="#findings">比较不同的跟进时间 →</a></div>`;
}

function refreshList(focus,mode='') {
  drawDesk();
  const next=$('#orders '+focus);
  if (next) next.focus({preventScroll:true});
  if (mode==='top') window.scrollTo(0,0);
  if (mode==='row') {
    const target=mobile.matches?$('.orderline.selected'):$('.list-layout');
    const rect=target.getBoundingClientRect();
    if (mobile.matches || rect.top<0 || rect.top>innerHeight*.4) target.scrollIntoView({block:'start'});
  }
}
function deskAction(action,el) {
  if (action==='peek') {
    desk.peek=!desk.peek;
    refreshList('.detail .see','row');
    announce(desk.peek ? $('.after').textContent : '已隐藏这单的结果');
    return;
  }
  if (action!=='export') desk.peek=false;
  if (action==='order') {
    desk.key=demo.key=el.dataset.choice;
    desk.position=0;
    syncDesk();
    refreshList('.switch [aria-pressed="true"]');
  } else if (action==='row') {
    desk.position=Number(el.dataset.pos);
    refreshList('.orderline.selected','row');
  } else if (action==='prev'||action==='next') {
    const first=desk.position-desk.position%pageSize;
    desk.position=first+(action==='prev'?-pageSize:pageSize);
    refreshList('.orderline.selected','row');
  } else if (action==='reveal') {
    const fromRow=!!el.closest('.detail');
    desk.show=!desk.show;
    refreshList(fromRow?'.detail .see':'.toolstrip .primary',fromRow?'row':'top');
    announce(desk.show ? $('.desk-lead').textContent+' '+$('.after').textContent : '已隐藏结果');
  } else if (action==='assign'&&!desk.show) {
    const x=selectedOrder(), team=$('#owner').value;
    if (!Object.hasOwn(TEAMS,team)) return;
    tasks.set(x.code,team);
    refreshList('[data-act="undo"]');
    announce(x.code+' 已记录，'+TEAMS[team]);
  } else if (action==='undo'&&!desk.show) {
    tasks.delete(selectedOrder().code);
    refreshList('[data-act="assign"]');
    announce('已撤销');
  } else if (action==='export') {
    const w=db.weeks[desk.week];
    const csv=orderSheet(w,desk.key,tasks,desk.show,demo.cap);
    saveCSV(csv,'瞄店-'+w.date+'-'+METHODS[desk.key]+'-'+demo.cap+'单'+(desk.show?'-含结果':'')+'.csv');
  }
}
