function budgetOptions(){
  return capacities.map(n=>`<option value="${n}"${n===demo.cap?' selected':''}>${budgetText(n)}</option>`).join('');
}
function setDemo(cap,key=demo.key) {
  if(!capacities.includes(cap)||!Object.hasOwn(METHODS,key))return;
  Object.assign(demo,{cap,key});
  totals=simulate(db.weeks,0,cap);
}
function drawHome() {
  const {cap,key}=demo;
  $('#budget').innerHTML=budgetOptions();
  $('#budget').disabled=false;
  $('.home-actions').hidden=$('.preview').hidden=false;
  $('#can-check').textContent=cap+' 单';
  $('#per-week').textContent=cap;
  $('#all-count').textContent=totals.age.count;
  $('#more').textContent=totals.gap;
  for (const k of Object.keys(METHODS)) {
    const count=$('#'+k+'-count');
    count.textContent=totals[k].hits;
    count.closest('.bar').querySelector('i').style.width=100*totals[k].hits/Math.max(totals.age.hits,totals.due.hits)+'%';
    $('[data-preview="'+k+'"]').setAttribute('aria-pressed',String(k===key));
  }
  const open='#orders/1'+(key==='due'?'/due':'')+(cap===24?'':'/'+cap);
  $('#try').href=open;
  $('#sample-rows').innerHTML=db.weeks[0].lists[key].slice(0,3).map((x,i)=>
    `<a href="${open}/p${i+1}" class="preview-row" data-open="${i}" aria-label="查看第 ${i+1} 单 ${x.code}，已运输 ${duration(x.age)}，离到期 ${x.due} 小时">
      <b>${x.code}</b><span>${duration(x.age)}</span><span>${x.due} 小时</span><span aria-hidden="true">›</span>
    </a>`).join('');
}
function saveCSV(content,name) {
  const url=URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');
  a.download=name;
  a.href=url;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
