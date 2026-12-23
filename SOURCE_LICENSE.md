# 数据从哪里来

瞄店使用 Olist 在 Kaggle 发布的 [Brazilian E-Commerce Public Dataset by Olist](https://www.kaggle.com/datasets/olistbr/brazilian-ecommerce)。数据覆盖巴西多个电商渠道，源数据集已做匿名处理。本项目采用[第 2 版原始压缩包](https://www.kaggle.com/api/v1/datasets/download/olistbr/brazilian-ecommerce?datasetVersionNumber=2)，订单时间从 2016 年 9 月至 2018 年 10 月。

- 压缩包共 44,717,580 字节，包含 9 个 CSV 文件。SHA-256 为 `967e41e04fc306fe604e2a693f488995a8b41e5047418f8a5c8e4abd6deca784`。
- 本项目对其中 6 张表做了清洗和关联，包括 99,441 笔订单、112,650 条商品记录和 3,095 家商家。时间沿用源表。商品金额换算成巴西雷亚尔的分，不计运费。
- 改编包括合并同一订单的商品行、将品类译成中文、核对交运及签收时间、计算线路和商家参照、按周选单、比较排序方法、将时间转为整小时、用代号替换原始标识。每周 2 小时、每单 5 分钟和跟进建议等是项目假设。
- 仓库的 `src/snapshot.json` 包含 6,781 条候选订单的衍生字段和历史汇总。网页只带两份 24 单清单所需的 883 条不同记录及必要汇总。没有放入源压缩包、数据库、原订单键、原商家键、客户编号、详细地址或评论正文。使用代号仍无法保证数据不被重新对应，请不要尝试识别个人或商家。

「我的清单」的练习示例用到第一周 38 笔去重后的衍生订单，随示例导出的文件也带来源说明。使用者自行导入的订单表仅在本页处理，不会加入公开数据，也不会随代码发布。下面的 Olist 数据许可只针对该数据及其改编内容。

## 使用和署名

Olist 的公开数据沿用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) 许可。这里由数据改编的材料，包括衍生数据、统计结果、图表、导出表格以及截图和项目介绍中的数据内容，按同一许可提供。再分享时请保留来源、署名、修改说明和许可链接，遵守非商业性使用及相同方式共享要求。以[完整许可文本](https://creativecommons.org/licenses/by-nc-sa/4.0/legalcode.en)为准。

引用时可以写成下面这样。

> 数据来自 Olist 在 Kaggle 发布的 [Brazilian E-Commerce Public Dataset by Olist](https://www.kaggle.com/datasets/olistbr/brazilian-ecommerce) 第 2 版。瞄店对数据作了清洗、改编和历史模拟，沿用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)。

这是个人学习项目。历史结果无法代表今天的业务表现。Olist、Kaggle 及参考产品的提供方均未参与本项目。程序代码的许可状态见 [代码说明](CODE_LICENSE.md)。
