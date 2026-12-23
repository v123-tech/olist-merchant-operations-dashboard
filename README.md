# 瞄店｜电商订单排查

[打开瞄店](https://v123-tech.github.io/olist-merchant-operations-dashboard/)　·　[用自己的订单排一遍](https://v123-tech.github.io/olist-merchant-operations-dashboard/#mine)　·　[一页项目介绍（PDF）](https://v123-tech.github.io/olist-merchant-operations-dashboard/miaodian.pdf)

周一早上，有 817 单还在路上。假如你是电商运营，只有 2 小时，每单查 5 分钟，最多只能查 24 单。**先查快到期的，还是运输最久的？**

我做了一个小工具。想知道哪种顺序更合适，可以用历史订单试。手里已经有一张订单表，也可以直接排出今天要查的单子。

## 手上有半小时，能做什么？

打开[我的清单](https://v123-tech.github.io/olist-merchant-operations-dashboard/#mine)，点「用示例试一次」。把 120 分钟改成 30 分钟，每单用 5 分钟，今天就先查 6 单。

- 先看换一种顺序会换掉哪几单。如果有一单需要马上跟进，点「优先查这单」。页面会告诉你谁得往后排。
- 选跟进人，记下问到的情况，接着查下一单。中途离开先「下载进度」，下次导入继续查。要把这批订单交给同事，选「导出交接表」。
- 换成自己的表，只要订单号、交给物流时间、承诺送达日三列。可以粘贴 Excel 内容，也可以选择 CSV。请先去掉个人信息。表格只在浏览器里处理，刷新后清空。

[![用 30 分钟安排 6 笔订单，查看订单情况、选择跟进人、填写备注](portfolio/work.png)](https://v123-tech.github.io/olist-merchant-operations-dashboard/#mine)

## 我为什么想试两种顺序？

看[第一周的订单](https://v123-tech.github.io/olist-merchant-operations-dashboard/#orders/1)。0319-330 已经运了 37.5 天。商家按时发了货，同一路线过去约四分之三的订单在 23 天内就送到了。我会先问物流，包裹现在在哪儿。

这单按运输时间排第 1，按到期时间排第 100。每周只能查 24 单，换个顺序就选不到它了。点「看看这单后来怎么样了」，可以核对买家评价和签收的时间。

[![第一周排查清单和订单 0319-330 的运输情况](portfolio/orders.png)](https://v123-tech.github.io/olist-merchant-operations-dashboard/#orders/1)

## 哪种顺序找到了更多风险订单？

我从 Olist 的 99,441 笔公开历史订单中，选出 6,781 笔符合条件的在途订单，按周一早上能看到的信息模拟了 24 周。先选单，再看后来的评价。买家给 1–2 星时还没有签收记录，就算一笔风险订单。

| 每周各查 24 单 | 怎么选 | 24 周共排查 | 找到的风险订单 |
| --- | --- | ---: | ---: |
| 先查快到期的 | 离承诺送达日最近 | 576 单 | 227 单 |
| 先查运输最久的 | 交给物流后，在路上最久 | 576 单 | 262 单 |

同样查 576 单，先查运输最久的，**多找到 35 单**。这是历史模拟，无法判断实际能减少多少差评。

时间换一下，结果也会变。每周只有半小时，两种方法各查 6 单，24 周只差 2 单。如果每周有 2 小时，还得由同一个人联系物流，每次多用 3 分钟，先查运输最久的找到 173 单，先查快到期的找到 178 单。结果反过来了。

所以我会先了解查一单、跟进一次各要多久，再定顺序。你可以在[更多发现](https://v123-tech.github.io/olist-merchant-operations-dashboard/#findings)里自己改时间。

## 怎么使用和核对？

- [使用说明](guide/howto.md) 有可以直接粘贴的示例，也解释了两种导出的区别。
- [计算过程](guide/analysis.md) 写了各周怎么选、低分怎么认定、结果在什么条件下会变。
- [运行与复算](guide/reproduce.md) 包括数据处理、SQL 复算、浏览器检查、截图和 PDF 的生成方式。[核验记录](evidence/) 保留了具体数字。
- 下载仓库后，双击 `docs/index.html` 就能用。页面不需要登录、后端或外部数据接口。工具不连接物流系统，也不会联系买家或商家。

这是一个由人工与 AI 协作完成的个人项目。历史数据来自 [Olist / Kaggle](https://www.kaggle.com/datasets/olistbr/brazilian-ecommerce)，经清洗和改编，沿用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)。详见[数据来源与许可](SOURCE_LICENSE.md)和[程序代码说明](CODE_LICENSE.md)。
