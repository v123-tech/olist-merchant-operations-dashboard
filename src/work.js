/* No order is kept outside this open page. A new import replaces it only after validation. */
let work=null, fileTurn=0;
const safeHtml=value=>String(value).replace(/[&<>"']/g,c=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
})[c]);
const localClock=()=>{
  const d=new Date();
  return clockText(Date.UTC(d.getFullYear(),d.getMonth(),d.getDate(),d.getHours(),d.getMinutes()));
};
const workTag=x=>x.handled?'已查':x.priority?'优先':work.result.active.includes(x)?'待查':'未选';
const dueText=x=>x.due===0?'已到期':x.due<0?'超 '+periodLeft(-x.due):'余 '+periodLeft(x.due);
const periodLeft=h=>h>=1&&h<=216?Math.floor(h)+' 小时':spanTime(h);
function spanTime(h){
  if(h>=24)return duration(h);
  if(h>=1)return Math.floor(h)+' 小时';
  if(h<=0)return '刚交运';
  return h<1/60?'不足1分钟':Math.floor(h*60)+' 分钟';
}
function focusWork(selector,scroll='') {
  const el=$('#mine '+selector);
  if(!el)return;
  el.focus({preventScroll:true});
  if(scroll==='top'&&!$('#mine').hidden)window.scrollTo(0,0);
  if(scroll==='near'&&!$('#mine').hidden)el.scrollIntoView({block:'nearest'});
}
function drawImport(){
  fileTurn++;
  const now=localClock();
  const demoTime=wallTime(now);
  $('#mine').innerHTML=`
    <div class="intro-work">
      <div>
        <h1 tabindex="-1">把自己的订单排个先后</h1>
        <p>导入订单，按可用时间排查，记下跟进情况。</p>
        <p class="private-line">表格只在本页处理，不上传。请用订单代号，去掉姓名、地址和电话。</p>
      </div>
      ${work?'<button class="subtle" data-work="return">← 返回原清单</button>':'<button class="secondary" data-work="sample">用示例试一次 →</button>'}
    </div>
    ${work?'<p class="remind">新表导入成功后会替换当前清单。<button class="subtle" data-work="save">先下载当前进度</button></p>':''}
    <div class="import-layout">
      <section class="import-source" aria-label="导入订单">
        <label class="asof-label">排查时间 <input id="asof" type="datetime-local" autocomplete="off" value="${now.replace(' ','T')}"></label>
        <div class="pick-row">
          <button class="primary" data-work="choose">选择 CSV 文件</button>
          <input type="file" id="sheet-file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values" hidden>
          <button class="subtle" data-work="template">下载空白模板</button>
        </div>
        <label for="sheet-paste">也可以从 Excel 复制，连同第一行列名一起粘贴</label>
        <textarea id="sheet-paste" spellcheck="false" rows="5" autocomplete="off" placeholder="订单号&#9;交给物流时间&#9;承诺送达日"></textarea>
        <button class="secondary" data-work="paste">生成清单</button>
        <p id="import-error" role="alert" tabindex="-1"></p>
      </section>
      <section class="sheet-tips">
        <h2>至少需要这三列</h2>
        <table><thead><tr><th scope="col">订单号</th><th scope="col">交给物流时间</th><th scope="col">承诺送达日</th></tr></thead>
          <tbody><tr><td>A102</td><td>${clockText(demoTime-4*day)}</td><td>${clockText(demoTime+day,true)}</td></tr></tbody>
        </table>
        <p>一单一行。只排已经交给物流、还没签收的订单。表里没有签收时间，就按还没签收处理。</p>
        <details><summary>还能填什么？怎么接着上次查？</summary>
          <p>可以补充发货截止时间、通常运输天数、签收时间。时间用同一时区，承诺送达日按当天结束算。发货截止时间只填日期，也按当天结束算。</p>
          <p>进度文件直接用上面的“选择 CSV 文件”打开，沿用表内的排查时间和上次的设置。交接表只有上一次选中的订单。</p>
          <label class="override"><input type="checkbox" id="start-now"> 忽略表里的排查时间，改用本页设置</label>
        </details>
        <div class="privacy"><p>一次最多 5,000 单、8 MB。<br>只填写物流排查需要的几列即可。</p>${$('#van').innerHTML}</div>
      </section>
    </div>`;
}
function importError(message){
  $('#import-error').textContent=message;
  focusWork('#import-error','near');
}
function loadSheet(text){
  if(new TextEncoder().encode(text).length>MAX_BYTES)return importError('表格超过 8 MB，请分批导入。');
  try {
    const plan=readSheet(text,$('#asof').value,$('#start-now').checked);
    openWork(plan);
  } catch(e) {importError(e.message);}
}
async function loadFile(file){
  if(!file)return;
  const token=++fileTurn;
  $('#sheet-file').value='';
  if(file.size>MAX_BYTES)return importError('文件超过 8 MB，请分批导入。');
  if(!/\.(?:csv|tsv|txt)$/i.test(file.name))return importError('请另存为 CSV 或复制单元格粘贴。');
  $('#import-error').textContent='正在读取表格…';
  try {
    const data=await file.arrayBuffer();
    if(token!==fileTurn)return;
    let text;
    try {text=new TextDecoder('utf-8',{fatal:true}).decode(data);}
    catch {text=new TextDecoder('gb18030',{fatal:true}).decode(data);}
    loadSheet(text);
  } catch {
    if (token===fileTurn)importError('没能读取文件，请另存为 CSV UTF-8 或直接粘贴表格。');
  }
}
function openWork(plan){
  const result=makePlan(plan);
  fileTurn++;
  work={plan,result,tab:'pending',query:'',selected:null,editing:false,settingsOK:true};
  drawWork();
  focusWork('h1','top');
  announce('已排好 '+result.active.length+' 单，还有 '+result.pending.length+' 单待查。');
}
function drawWork(){
  const {plan}=work;
  const {example,asOf,minutes,cost,key,orders,received,unshipped,restored}=plan;
  $('#mine').innerHTML=`
    <div class="intro-work working">
      <h1 tabindex="-1">我的清单${example?'<small>练习示例</small>':''}</h1>
      <div class="files">
        <button class="subtle" data-work="replace">换表</button>
        <button class="subtle" data-work="clear">清空</button>
        <button class="secondary" data-work="save">下载进度</button>
        <button class="primary" data-work="hand">导出交接表</button>
      </div>
    </div>
    <div id="clear-area" class="remind" hidden>
      <span>清空后，这一页的订单和备注都找不回来了。</span>
      <button class="subtle" data-work="cancel">取消</button>
      <button class="subtle danger" data-work="confirmed">确认清空</button>
    </div>
    <p class="work-count">${restored?'已读入上次的记录 · ':''}${clockText(asOf)}　${num(orders.length)} 单在途${received||unshipped?'，已略过 '+received+' 单已签收、'+unshipped+' 单未交运':''}${example?'　取自当天两份历史清单，按整小时还原时间。':''}</p>
    <p class="save-notice">刷新会清空。要接着查，请先下载进度。</p>
    <div class="work-tools">
      <div class="time-inputs">
        <label>可用 <input type="number" id="minutes" inputmode="numeric" min="1" max="720" value="${minutes}" autocomplete="off"> 分钟</label>
        <label>每单 <input type="number" id="cost" inputmode="numeric" min="1" max="120" value="${cost}" autocomplete="off"> 分钟</label>
      </div>
      <label><span class="sr-only">排查顺序</span><select id="work-sort">${planKeys.map(k=>`<option value="${k}"${k===key?' selected':''}>先查${k}的</option>`).join('')}</select></label>
      <span id="work-size" role="status"></span>
    </div>
    <div class="problem" hidden><span role="alert" id="budget-error"></span> <button class="subtle" data-work="reset">恢复上次设置</button></div>
    <div id="work-board">
      <p id="late-count"></p>
      <div id="difference"></div>
      <div class="work-filter">
        <div class="work-tabs" role="group" aria-label="选择一组订单"></div>
        <div class="work-search">
          <label for="lookup" class="sr-only">在全部订单中查找</label>
          <input type="search" id="lookup" placeholder="搜索全部订单号" autocomplete="off" spellcheck="false" maxlength="64" value="${safeHtml(work.query)}">
          <button hidden data-work="reset-search" class="subtle">清除</button>
        </div>
      </div>
      <div id="plan-rows"></div>
    </div>
    <div class="work-note">
      <p>进度文件里有全部在途订单，下次导入可以接着查。交接表只包含本次选中的订单。</p>
      <details><summary>怎么排的？</summary>
        <p>已查和标为优先的订单都占用时间。退回待查时，如果按现在的顺序会落到未选，就自动标为优先，保留原来的名额。剩下的名额先给已过期的订单，再给其他订单。各组按你选的顺序排。运输时长相同，先查更早到期的。到期时间相同，先查运输更久的。两项都一样，按原表顺序排。</p>
        <p>超过发货期限才交运，建议先问商家。其他订单如果已过期，或超过你填的通常运输天数，建议先问物流。剩下的订单，两天内到期的先请客服核实，其他先观察。这里只给出核查方向，不判定谁负责，也不会自动联系任何人。</p>
        <p>这张表只用你提供的信息。排查时间固定，表里没填的进展需要自己核实。${plan.example?'练习示例只含第一周两份清单里的订单，没有后来的评价。':''}</p>
      </details>
    </div>`;
  renderBoard();
}


function workDetail(x){
  const [suggested,reason]=firstContact(x);
  const inQueue=work.result.active.includes(x);
  const other=work.result.pending.filter(r=>!r.priority).at(-1);
  const change=x.handled&&!work.editing;
  const title=suggested==='暂时观察'?'可以先观察':'建议先找'+suggested;
  const reminder=(x.note||x.team)&&!x.handled?'<p class="draft">还没标为已查，备注会随进度保存。</p>':'';
  const pin=`<button class="subtle" data-work="pin">${x.priority?'取消优先':'优先查这单'}</button>`;
  const entry=`
      <div class="work-owner">
        <label>交给谁 <select id="team">${workTeams.map(t=>`<option${t===(x.team||suggested)?' selected':''}>${t}</option>`).join('')}</select></label>
        ${!x.handled?pin:''}
      </div>
      <label class="note-label" for="remark">跟进备注 <span>选填</span></label>
      <textarea id="remark" autocomplete="off" spellcheck="false" rows="2" placeholder="比如：物流说下午回电，三点再查" maxlength="140">${safeHtml(x.note)}</textarea>
      <p id="draft-error" role="alert"></p>
      ${reminder}
      <button class="primary" data-work="record">${x.handled?'改好了':!work.query&&work.result.pending.length>1?'记下，查下一单 →':'记下这单'}</button>`;
  const finished=`
      <p class="recorded"><b>已查 · ${safeHtml(x.team)}</b></p>
      <p class="saved-note">${safeHtml(x.note)||'没有备注'}</p>
      <div class="work-owner">
        <button class="subtle" data-work="edit">修改记录</button>
        <button class="subtle" data-work="undo">退回待查</button>
      </div>`;
  const waiting=other?`<p>名额已满。优先查这一单，会把 <b>${safeHtml(other.code)}</b> 移到未选。</p>${pin}`:
    '<p>名额已被已查或优先的订单占满。请增加可用时间，或先取消其他订单的优先。</p>';
  return `<section class="work-detail" aria-label="这单怎么跟进">
      <h2 tabindex="-1">${safeHtml(x.code)}</h2>
      <dl><dt>交给物流</dt><dd>${clockText(x.sent)}</dd>
        ${x.limit===null?'':`<dt>发货截止</dt><dd>${clockText(x.limit)}</dd>`}
        <dt>承诺送达</dt><dd>${clockText(x.end-day,true)}${x.due<=0?' · 已过期':''}</dd></dl>
      <h3>${title}</h3><p>${reason}</p>
      ${!inQueue?`<div class="exchange">${waiting}</div>`:change?finished:entry}
    </section>`;
}
function workList(){
  if(work.query){
    const key=work.query.trim().toLowerCase();
    return [...work.result.active,...work.result.rest].filter(x=>x.code.toLowerCase().includes(key));
  }
  return work.result[work.tab];
}
function emptyList(){
  if(work.query)return '<h2>没找到这个订单号</h2><p>试试只输订单号的后几位。已签收和未交运的订单不在清单里。</p><button class="subtle" data-work="reset-search">显示本次清单</button>';
  if(work.tab==='pending'){
    const {done,rest}=work.result;
    const tip=rest.length?'还有 '+num(rest.length)+' 单未选。可以增加可用时间，或把本次记录交给同事。':'所有在途订单都已查过，可以导出交接表了。';
    return `<h2>本次 ${done.length} 单都查完了</h2><p>${tip}</p>
      <button class="secondary" data-work="hand">导出交接表</button>
      <button class="subtle" data-work="tab" data-tab="done">查看记录</button>`;
  }
  return work.tab==='rest'?'<h2>所有订单都排进来了</h2>':'<h2>还没有查过的订单</h2><button class="subtle" data-work="tab" data-tab="pending">去查第一单 →</button>';
}


function renderRows(){
  const list=workList();
  const box=$('#plan-rows');
  if(!list.length){
    work.selected=null;
    box.innerHTML='<div class="no-match" tabindex="-1">'+emptyList()+'</div>';
    return;
  }
  let pos=list.indexOf(work.selected);
  if(pos<0){
    pos=0;
    work.selected=list[0];
    work.editing=false;
  }
  const start=pos-pos%pageSize;
  const rows=list.slice(start,start+pageSize).map(x=>{
    const current=work.selected===x;
    const label=work.query?workTag(x):x.handled?x.team:firstContact(x)[0];
    return `<li><button class="work-line" data-work="row" data-seq="${x.seq}" aria-pressed="${current}">
      <span>${safeHtml(x.code)}${x.priority&&!work.query&&!x.handled?'<small class="priority-tag">优先</small>':''}</span><span>${spanTime(x.age)}</span>
      <span class="${x.due<=0?'danger':''}">${dueText(x)}</span>
      <span>${safeHtml(label)}</span>
    </button>${current&&mobile.matches?workDetail(x):''}</li>`;
  }).join('');
  box.innerHTML=`<div class="my-grid">
    <section aria-label="清单">
      <div class="work-line col-head"><span>订单号</span><span>已运输</span><span>离到期</span><span>${work.query?'状态':work.tab==='done'?'已记录':'先找谁'}</span></div>
      <ol start="${start+1}">${rows}</ol>
      <div class="pagination">
        <span>第 ${start+1}–${Math.min(start+pageSize,list.length)} 单，共 ${num(list.length)} 单</span>
        ${list.length>pageSize?`<div>
        <button class="subtle" data-work="back" ${start?'':'disabled'}>上一页</button>
        <button class="subtle" data-work="forward" ${start+pageSize>=list.length?'disabled':''}>下一页</button>
        </div>`:''}
      </div>
    </section>
    ${mobile.matches?'':workDetail(work.selected)}
  </div>`;
}
function orderDiff(){
  const {plan,result}=work;
  const {other,leaving,joining,common}=comparePlans(plan,result);
  if(!leaving.length) return '<p>换成先查'+other+'的，选中的订单相同。</p>';
  const range=(work.diffPage||0)*3;
  const rows=(label,items)=>`<section><h3>${label}</h3>
    ${items.slice(range,range+3).map(x=>`<button data-work="inspect" data-seq="${x.seq}"><b>${safeHtml(x.code)}</b><span>已运 ${spanTime(x.age)}</span><span>${dueText(x)}</span></button>`).join('')}
    </section>`;
  return `<details>
    <summary>改成先查${other}的，会换掉哪 ${leaving.length} 单？</summary>
    <p>两份清单都选中 ${common} 单。保留已查和标为优先的订单。</p>
    <div class="diff-grid">${rows('会移出',leaving)}${rows('会加入',joining)}</div>
    ${leaving.length>3?`<div class="pagination">
      <span>各看第 ${range+1}–${Math.min(range+3,leaving.length)} 单，共 ${leaving.length} 单</span>
      <div><button class="subtle" data-work="earlier" ${range===0?'disabled':''}>上一组</button>
      <button class="subtle" data-work="later" ${range+3>=leaving.length?'disabled':''}>下一组</button></div>
    </div>`:''}
    <button class="secondary" data-work="swap">改成先查${other}的</button>
  </details>`;
}
function renderBoard(){
  const {plan,result,query,tab}=work;
  const {active,pending,rest,done,late,missed,slots}=result;
  $('#work-size').textContent='已查 '+done.length+' / '+active.length+' 单'+(slots>active.length?'，还剩 '+(plan.minutes-active.length*plan.cost)+' 分钟':'');
  $('#late-count').innerHTML=late?
    `已过期 ${late} 单，除优先订单外先查这些。${missed?`<button class="subtle danger" data-work="tab" data-tab="rest">其中 ${missed} 单还没排进来 →</button>`:''}`:
    '';
  $('#late-count').hidden=!late;
  work.diffPage=0;
  $('#difference').innerHTML=orderDiff();
  const tabs=[['pending','待查',pending],['done','已查',done],['rest','未选',rest]];
  $('.work-tabs').innerHTML=tabs.map(([k,label,items])=>`<button data-work="tab" data-tab="${k}" aria-pressed="${!query&&tab===k}">${label} ${num(items.length)}</button>`).join('');
  if($('#lookup').value!==query)$('#lookup').value=query;
  $('.work-search [data-work="reset-search"]').hidden=!query;
  renderRows();
}
function adaptWork(){
  if(work&&$('#plan-rows'))renderRows();
}
function refreshWork(scroll=true){
  work.editing=false;
  work.result=makePlan(work.plan);
  renderBoard();
  if(scroll){
    focusWork(work.selected?'.work-line[aria-pressed=true]':'.no-match');
    const target=mobile.matches&&work.selected?$('.work-line[aria-pressed=true]'):$('.work-filter');
    const r=target.getBoundingClientRect();
    if(mobile.matches||r.top<0||r.top>innerHeight*.42)target.scrollIntoView({block:'start'});
  }
}
function changeSettings(reset=false){
  const {plan}=work;
  const minutes=$('#minutes'),cost=$('#cost'),sort=$('#work-sort');
  if(reset){
    minutes.value=plan.minutes;
    cost.value=plan.cost;
    sort.value=plan.key;
  }
  const next={...plan,minutes:Number(minutes.value),cost:Number(cost.value),key:sort.value};
  let error='';
  try {makePlan(next);} catch(e) {error=e.message;}
  work.settingsOK=!error;
  $('.problem').hidden=!error;
  $('#budget-error').textContent=error;
  $('#work-board').inert=!!error;
  $('#work-board').hidden=!!error;
  for(const b of document.querySelectorAll('.working [data-work="hand"],.working [data-work="save"]'))b.disabled=!!error;
  if(error){
    $('#work-size').textContent='';
    return;
  }
  work.plan=next;
  work.tab='pending';
  work.query='';
  work.selected=null;
  refreshWork(false);
}


function switchTab(tab){
  work.tab=tab;
  work.query='';
  work.selected=null;
  refreshWork(false);
  focusWork('.work-tabs [aria-pressed=true]','near');
}
function workAction(el){
  const op=el.dataset.work;
  if(op==='choose')return $('#sheet-file').click();
  if(op==='template')return saveCSV(exportWork({orders:[]},'template'),'瞄店-订单模板.csv');
  if(op==='sample')return openWork(samplePlan(db.weeks[0]));
  if(op==='paste'){fileTurn++;return loadSheet($('#sheet-paste').value);}
  if(!work)return;
  if(op==='save'||op==='hand'){
    const all=op==='save';
    saveCSV(exportWork(work.plan,all?'all':'active'),
      '瞄店-'+clockText(work.plan.asOf,true)+(all?'-全部进度':'-本次交接')+'.csv');
    announce(all?'请保存这份进度文件，下次可以导入继续查。':'交接表里有本次选中的 '+work.result.active.length+' 单。');
    return;
  }
  if(op==='replace'){drawImport();return focusWork('h1','top');}
  if(op==='return'){fileTurn++;work.settingsOK=true;drawWork();return focusWork('h1','top');}
  if(op==='clear'||op==='cancel'){
    $('#clear-area').hidden=op==='cancel';
    return focusWork(op==='clear'?'[data-work="cancel"]':'[data-work="clear"]','near');
  }
  if(op==='confirmed'){
    work=null;
    drawImport();
    focusWork('h1','top');
    announce('本页的清单和备注已清空。');
    return;
  }
  if(op==='reset') {changeSettings(true);return focusWork('#minutes');}
  if(!work.settingsOK)return;
  if(op==='earlier'||op==='later'){
    work.diffPage+=op==='later'?1:-1;
    $('#difference').innerHTML=orderDiff();
    $('#difference details').open=true;
    const k=$('#difference [data-work="'+op+'"]').disabled?(op==='later'?'earlier':'later'):op;
    focusWork('#difference [data-work="'+k+'"]','near');
    announce($('.diff-grid').textContent);
    return;
  }
  if(op==='inspect'){
    work.selected=work.plan.orders[+el.dataset.seq];
    work.query='';
    work.tab=work.result.pending.includes(work.selected)?'pending':'rest';
    return refreshWork();
  }
  if(op==='swap'){
    $('#work-sort').value=planKeys.find(k=>k!==work.plan.key);
    changeSettings();
    focusWork('#work-sort','near');
    announce('已改为先查'+work.plan.key+'的。');
    return;
  }
  if(op==='tab')return switchTab(el.dataset.tab);
  if(op==='reset-search'){switchTab(work.tab);return focusWork('#lookup');}
  const x=work.selected;
  if(!x)return;
  if(op==='row'||op==='back'||op==='forward'){
    if(op==='row')work.selected=work.plan.orders[Number(el.dataset.seq)];
    else {
      const list=workList();
      const start=Math.floor(list.indexOf(x)/pageSize)*pageSize;
      work.selected=list[start+(op==='back'?-pageSize:pageSize)];
    }
    return refreshWork();
  }
  if(op==='pin'){
    if(x.handled)return;
    const wasPinned=x.priority;
    x.priority=!x.priority;
    try {work.result=makePlan(work.plan);}
    catch(e){x.priority=wasPinned;announce(e.message);return;}
    work.tab=work.result.pending.includes(x)?'pending':'rest';
    work.query='';
    refreshWork();
    announce(x.code+(wasPinned?' 已取消优先':' 已放入待查清单'));
  }
  if(op==='edit'){
    work.editing=true;
    renderRows();
    return focusWork('#team','near');
  }
  if(op==='record'){
    if(!work.result.active.includes(x))return;
    try{x.note=cleanNote($('#remark').value);}
    catch(e){$('#draft-error').textContent=e.message;return focusWork('#remark');}
    const wasDone=x.handled;
    const pos=work.result.pending.indexOf(x);
    x.team=$('#team').value;
    x.handled=true;
    if(!wasDone&&!work.query){
      work.selected=work.result.pending[pos+1]||work.result.pending.find(r=>!r.handled)||null;
      work.tab='pending';
    }
    refreshWork();
    announce(x.code+' 已记录为'+x.team+'，还剩 '+work.result.pending.length+' 单。');
  }
  if(op==='undo'){
    // The completed order already occupied a slot. Keep it there even if
    // the operator changed the ranking or reduced the budget in the meantime.
    x.handled=false;
    const retain=!makePlan(work.plan).pending.includes(x);
    if(retain)x.priority=true;
    work.query='';
    work.tab='pending';
    refreshWork();
    announce(x.code+(retain?' 已退回待查并标为优先，保留原有备注。':' 已退回待查，保留原有备注。'));
  }
}
function bindWork(){
  const mine=$('#mine');
  mine.addEventListener('click',e=>{
    const el=e.target.closest('button[data-work]');
    if(el&&!el.disabled)workAction(el);
  });
  mine.addEventListener('change',e=>{
    const {id,files,value}=e.target;
    if(id==='sheet-file')loadFile(files?.[0]);
    if(id==='work-sort')changeSettings();
    if(id==='team'&&work?.selected)work.selected.team=value;
  });
  mine.addEventListener('input',e=>{
    const {id,value}=e.target;
    if(!work)return;
    if(id==='minutes'||id==='cost')changeSettings();
    if(id==='lookup'){
      work.query=value;
      work.selected=null;
      work.editing=false;
      renderBoard();
      announce(workList().length+' 单');
    }
    if(id==='remark'&&work.selected){
      try{
        work.selected.note=cleanNote(value);
        $('#draft-error').textContent='';
      }catch(err){$('#draft-error').textContent=err.message;}
    }
  });
}
