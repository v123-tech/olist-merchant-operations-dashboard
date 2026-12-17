# 瞄店｜电商订单排查

[打开瞄店](https://v123-tech.github.io/olist-merchant-operations-dashboard/)　·　[一页项目介绍（PDF）](https://v123-tech.github.io/olist-merchant-operations-dashboard/miaodian.pdf)　·　[跟着查一单](guide/howto.md)

周一早上，有 817 单还在路上。假如你是电商运营，只有 2 小时，每单查 5 分钟，最多只能查 24 单。

**先查快到期的，还是运输最久的？**

我用巴西电商平台 Olist 的 99,441 笔历史订单模拟了 24 周。每周按两种顺序各选 24 单，再看买家后来的评价。买家在签收前给过 1–2 星，就算一笔风险订单。

| 排查顺序 | 怎么选 | 共排查 | 找到的风险订单 |
| --- | --- | ---: | ---: |
| 先查快到期的 | 离承诺送达日最近 | 576 单 | 227 单 |
| 先查运输最久的 | 交给物流后，在路上最久 | 576 单 | 262 单 |

先查运输最久的，**多找到 35 单**。这是历史模拟，无法判断实际能减少多少差评。

## 看一笔具体的订单

打开 [3 月 19 日的清单](https://v123-tech.github.io/olist-merchant-operations-dashboard/#orders/1)，第一单已经运了 37.5 天。商家按时发了货。过去同一路线约四分之三的订单在 23 天内就送到了。我会先找物流确认包裹到哪儿了。

[![排查清单和订单 0319-330 的运输情况。点图可以试着查这一单。](portfolio/orders.png)](https://v123-tech.github.io/olist-merchant-operations-dashboard/#orders/1)

这单按运输时间排第 1，按到期时间排第 100。每周只能查 24 单，换个顺序就看不到它了。点「看看这单后来怎么样了」，可以核对买家的评价和签收时间。

## 如果还要联系物流呢？

假设需要问物流的单子，每次要多花 3 分钟，仍由同一个人在 2 小时内完成。先查运输最久的找到了 173 单，先查快到期的找到了 178 单。结果反过来了。

所以我会先了解运营同事查一单、跟进一次各要多久，再定顺序。你可以在 [更多发现](https://v123-tech.github.io/olist-merchant-operations-dashboard/#findings) 里自己改时间试试。

## 数据和代码

- [怎么算出来的](guide/analysis.md) 写了 99,441 单中哪些能参加比较、为什么有些人还没签收就能评价，以及换个条件结果会怎样。
- [如何运行和复算](guide/reproduce.md) 包括数据处理、测试、截图和 PDF 的生成方式。[核验记录](evidence/) 保留了具体数字和每周结果。
- 下载仓库后，直接打开 `docs/index.html` 就能使用。页面不需要登录、后端或外部数据接口。分派只在当前页面模拟，不会联系买家、商家或物流。

这是一个由人工与 AI 协作完成的个人项目。数据来自 [Olist / Kaggle](https://www.kaggle.com/datasets/olistbr/brazilian-ecommerce)，经清洗和改编，沿用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)。详见 [数据来源与许可](SOURCE_LICENSE.md) 和 [程序代码说明](CODE_LICENSE.md)。
