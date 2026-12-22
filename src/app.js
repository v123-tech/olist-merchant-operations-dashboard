let db, pool, totals;
const $ = selector => document.querySelector(selector);
function announce(message) { $('#status').textContent=message; }

// Permalinks retain only public history, never private orders or follow-up choices.
function syncDesk() {
  const hash='#orders/'+(desk.week+1)+(desk.key==='due'?'/due':'')+(demo.cap===24?'':'/'+demo.cap);
  if (location.hash===hash) return;
  try { history.replaceState(null,'',hash); } catch { /* Some local file viewers restrict it. */ }
}

function route(first=false) {
  const hash=location.hash.slice(1);
  const toWeek=/^orders\/([1-9]|1\d|2[0-4])(\/due)?(?:\/(6|12|18))?(?:\/p([123]))?$/.exec(hash);
  const view=hash==='orders'||toWeek?'orders':hash==='mine'?'mine':
    hash==='findings'||hash==='method'?'findings':'home';
  if (toWeek) {
    resetDesk(Number(toWeek[1])-1,toWeek[2]?'due':'age',Number(toWeek[3]||24));
    desk.position=Number(toWeek[4]||1)-1;
  }
  if (view==='home') drawHome();
  if (view==='findings') drawFindings();
  if (view==='orders') { drawDesk(); syncDesk(); }
  if (view==='mine'&&!$('#mine').children.length) drawImport();
  for (const article of document.querySelectorAll('main>article')) article.hidden=article.id!==view;
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash==='#'+view) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  document.title={home:'瞄店｜电商订单排查',orders:'历史订单 · 瞄店',mine:'我的清单 · 瞄店',findings:'更多发现 · 瞄店'}[view];
  if (!first) $('#content').focus({preventScroll:true});
  if (hash==='method') {
    $('#method').open=true;
    $('#method summary').focus({preventScroll:true});
    $('#method').scrollIntoView();
  } else if (toWeek?.[4]&&mobile.matches) $('.orderline.selected').scrollIntoView({block:'start'});
  else if (!first || hash) window.scrollTo(0,0);
}

function start(payload) {
  db=decode(payload);
  pool=db.weeks.reduce((sum,w)=>sum+w.n,0);
  setDemo(24);
  bindWork();
  document.addEventListener('click',ev=>{
    if (ev.ctrlKey||ev.metaKey||ev.shiftKey||ev.altKey) return;
    const el=ev.target.closest('button[data-act]');
    if (el && !el.disabled) return deskAction(el.dataset.act,el);
    const sort=ev.target.closest('[data-preview]');
    if (sort) {
      resetDesk(0,sort.dataset.preview);
      drawHome();
      announce('先查'+METHODS[demo.key]+'的，第一单是 '+selectedOrder().code);
      return;
    }
    const link=ev.target.closest('a[href^="#"]');
    if (!link) return;
    if (link.hash==='#content') {
      ev.preventDefault();
      $('#content').focus();
      return;
    }
    if (link.hash===location.hash) {
      ev.preventDefault();
      route();
    }
  });
  document.addEventListener('change',ev=>{
    const {id,value}=ev.target;
    if (id==='week'||id==='desk-budget') {
      resetDesk(id==='week'?+value:desk.week,desk.key,id==='week'?demo.cap:+value);
      syncDesk();
      refreshList('#'+id);
      announce($('.desk-lead').textContent);
    } else if (id==='budget'||id==='finding-budget') {
      resetDesk(id==='budget'?0:desk.week,demo.key,+value);
      if (id==='budget') {
        drawHome();
        announce('每周能查 '+demo.cap+' 单。'+$('#answer').textContent);
      } else {
        drawFindings();
        $('#finding-budget').focus({preventScroll:true});
        announce($('#time').textContent);
      }
    } else if (id==='extra') {
      extra=+value;
      $('#time').innerHTML=timeTable();
    }
  });
  mobile.addEventListener('change',()=>{
    if(!$('#orders').hidden) drawDesk();
    adaptWork();
  });
  window.addEventListener('hashchange',()=>route());
  route(true);
}
