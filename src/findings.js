function weeklyTable() {
  const weeks = totals.weekly.map((r,i) => {
    const d=db.weeks[i];
    return `<tr><th scope="row"><a href="#orders/${i+1}${demo.cap===24?'':'/'+demo.cap}" aria-label="查看 ${dateText(d.date)}的订单">${dateText(d.date)}</a></th>
      <td>${d.n}</td><td>${r.due.hits}</td><td>${r.age.hits}</td></tr>`;
  }).join('');
  return `<table class="weekly">
    <caption>点日期查看当周清单。后两列是各查 ${demo.cap} 单找到的风险订单数。</caption>
    <thead><tr><th scope="col">2018 年</th><th scope="col">可选订单</th><th scope="col">快到期</th><th scope="col">运输最久</th></tr></thead>
    <tbody>${weeks}</tbody>
    <tfoot><tr><th scope="row">合计</th><td>${num(pool)}</td><td>${totals.due.hits}</td><td>${totals.age.hits}</td></tr></tfoot>
  </table>`;
}
let extra=3;
function timeTable() {
  const r=simulate(db.weeks,extra,demo.cap);
  const row = key => `<tr><th scope="row">先查${METHODS[key]}的</th><td>${r[key].count} 单</td><td>${r[key].hits} 单</td></tr>`;
  return `<table aria-label="改变联系物流的时间后，24 周累计结果">
    <thead><tr><th scope="col">排查顺序</th><th scope="col">24 周共查了</th><th scope="col">其中风险订单</th></tr></thead>
    <tbody>${row('due')}${row('age')}</tbody>
    </table>
    <p class="takeaway">${readable(r.gap)}</p>`;
}
function drawFindings() {
  const ahead=totals.weekly.slice(0,12).reduce((s,r)=>s+r.age.hits-r.due.hits,0);
  const distribution=db.weeks.reduce((n,w)=>{
    for (const x of w.lists.age.slice(0,demo.cap)) if(w.outcomes.get(x.id).risk && x.dueRank>demo.cap) n[0]++;
    for (const x of w.lists.due.slice(0,demo.cap)) if(w.outcomes.get(x.id).risk && x.ageRank>demo.cap) n[1]++;
    return n;
  },[0,0]);
  const need=Object.fromEntries(Object.keys(METHODS).map(key=>[key,
    db.weeks.flatMap(w=>w.lists[key].slice(0,demo.cap)).filter(x=>suggest(x)==='logistics').length]));
  const signed=Object.fromEntries(Object.keys(METHODS).map(key=>[key,
    db.weeks.reduce((n,w)=>n+w.lists[key].slice(0,demo.cap).filter(x=>{
      const y=w.outcomes.get(x.id);
      return y.risk&&y.receipt>=0;
    }).length,0)]));
  const share=(100*db.onTime/db.comparable).toFixed(1);
  $('#findings').innerHTML=`
    <h1>如果还要联系物流呢？</h1>
    <p class="story-start">查一单用 5 分钟。遇到运输太久的订单，还得留时间找物流核实。</p>
    <div class="try-time">
      <label for="finding-budget">每周有</label><select id="finding-budget">${budgetOptions()}</select>
      <label for="extra">每次联系物流多花</label>
      <select id="extra">${Array.from({length:6},(_,i)=>`<option value="${i}"${i===extra?' selected':''}>${i} 分钟${i===0?'（只查订单）':''}</option>`).join('')}</select>
    </div>
    <div id="time" aria-live="polite" aria-atomic="true">${timeTable()}</div>
    <p>只算查单时间，两种方法各能查 ${totals.age.count} 单。先查运输最久的，有 ${need.age} 单建议问物流，比另一份清单多 ${need.age-need.due} 单。如果同一个人还要跟进，留给查单的时间就更少了。</p>
    <details><summary>哪些订单需要联系物流？</summary>
      <p>如果商家按时发货，而这单的运输时间已经超过约四分之三的同类订单，就假设需要问物流。其他订单仍按 5 分钟算。</p>
      <p>每周按顺序查，时间不够查下一单就停。表里是 24 周的合计。用时是假设，和你在清单里的模拟分派无关。</p>
    </details>
    <section>
      <h2>送晚了，一定是商家发晚了吗？</h2>
      <p>在全部历史订单里，我找出了 ${num(db.comparable)} 笔能核对发货时间的晚到订单。<b>其中 ${num(db.onTime)} 笔（${share}%）按时交给了物流。</b></p>
      <p>比如 <a href="#orders/1${demo.cap===24?'':'/'+demo.cap}">订单 0319-330</a>，商家按时发了货，但包裹已经运了 37.5 天。我会先找物流查包裹到哪儿了。</p>
    </section>
    <section>
      <h2>多找到 ${totals.gap} 单，就该换顺序吗？</h2>
      <p>换成先查运输最久的，能找到原来没选中的 ${distribution[0]} 笔风险订单，也会漏掉原来找得到的 ${distribution[1]} 笔。两边相减，才是首页的 ${totals.gap} 单。</p>
      <p>前 12 周，${readable(ahead)}后 12 周，${readable(totals.gap-ahead)}<b>我会再拿几周的新订单试试，记下每单到底要查多久，再决定用哪一种。</b></p>
      <details><summary>多找到的主要是哪类订单？</summary>
        <p>我把两份清单选好，再看签收记录。查到承诺送达日结束后两周，找到的风险订单里，有些仍然没有签收记录。</p>
        <table class="receipts">
          <thead><tr><th scope="col">截至两周后</th><th scope="col">快到期</th><th scope="col">运输最久</th></tr></thead>
          <tbody><tr><th scope="row">有签收记录</th><td>${signed.due}</td><td>${signed.age}</td></tr>
          <tr><th scope="row">没签收记录</th><td>${totals.due.hits-signed.due}</td><td>${totals.age.hits-signed.age}</td></tr></tbody>
        </table>
        <p>差别主要出在没有签收记录的这一组。如果只看截至那时有签收记录的，先查快到期的反而多找到 ${signed.due-signed.age} 单。没记录的订单可能后来才签收，也可能一直没补录。不能据此认定包裹丢了。</p>
      </details>
      <details><summary>逐周看看两种方法的结果</summary>${weeklyTable()}</details>
      <details><summary>买家没签收，怎么就能评价了？</summary>
        <p>按 <a href="https://www.kaggle.com/datasets/olistbr/brazilian-ecommerce" target="_blank" rel="noopener noreferrer">Olist 的说明</a>，到了预计送达日，买家也可能收到问卷。我把晚到订单的评价时间和签收时间对了一遍。${num(db.low)} 单的最新有效评价是低分，其中 ${num(db.before)} 单在签收前就给了低分。</p>
        <p>所以我想看看，能不能趁货还在路上，先把这些订单找出来。数据能告诉我们给了几星，不能确定买家为什么给低分。</p>
      </details>
      <details id="method"><summary>这些订单是怎么选的？</summary>
      <p>我用了 Olist 在巴西的 ${num(db.source)} 笔历史订单。每周一早上 8 点，挑出预计在周二到下周一送达、已经交给物流、还没有签收记录和评价的订单。只看单个商家发货、时间记录能核对的订单。这里把平台预计送达的那天当作承诺送达日。</p>
      <p>2018 年 3 月 19 日这周有 ${db.weeks[0].n} 单符合条件。到 8 月 27 日，一共 24 周，合计 ${num(pool)} 单，每笔只参加一次。</p>
      <p>先按当时能看到的信息选单，再从当天早上查到承诺送达日结束后 14 天。只要买家在这段时间给过 1–2 星，当时又还没有签收记录，就算一笔风险订单。没看到低分，也不能说明买家一定满意。</p>
      <p>排查和分派都是模拟，订单号已换成代号。原始数据没有每条信息的录入时间，也没有承诺日期的修改记录，所以只能按表里的时间还原。</p>
      </details>
      <div class="links"><a href="#orders">自己查一单 →</a><a href="https://github.com/v123-tech/olist-merchant-operations-dashboard/blob/main/guide/analysis.md" target="_blank" rel="noopener noreferrer">查看详细计算过程 ↗</a></div>
    </section>`;
}
