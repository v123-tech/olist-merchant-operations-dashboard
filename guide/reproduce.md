# 如何运行和核对瞄店

## 直接打开

打开 [网站](https://v123-tech.github.io/olist-merchant-operations-dashboard/) 或双击仓库里的 `docs/index.html`。本地查单、查看结果和导出表格都可以断网完成。打开项目介绍需要同目录下的 `miaodian.pdf`。外部资料链接需要联网。

| 目录 | 内容 |
| --- | --- |
| `src/` | 网页、样式、原创图标与插图、查单逻辑，以及去掉原始标识后的 `snapshot.json` |
| `engine/` | 从公开数据整理订单、核对发货、生成每周可见信息、训练模型和计算结果 |
| `scripts/` | 从原始文件复算、独立 SQL 检查、构建网页、预览、截图、生成 PDF |
| `tests/` | Python、JavaScript 和浏览器测试 |
| `portfolio/` | 网页实拍截图、单页 PDF 的排版源文件和二维码 |
| `guide/` | [使用说明](howto.md) 和 [计算过程](analysis.md) |
| `evidence/` | 数据、试算结果、排序摘要、浏览器及 PDF 核验记录 |
| `docs/` | 发布内容。只有一个交互页面、图标、PDF 和旧网址的跳转文件 |

## 不下载原始订单也能复算

以下命令在仓库根目录运行，使用 Node.js 20 及以上、Python 3.11 及以上，SQLite 3.38 及以上。此次核验使用 Node.js 24 和 Python 3.12。下面这组命令只用标准库。

```sh
node scripts/build.mjs
node scripts/verify.mjs --release
node --test tests/core.test.mjs tests/plan.test.mjs
python -B -m unittest discover -s tests -p "test_*.py"
python -B scripts/replay_sql.py
python -B scripts/replay_sql.py --extra 3 0 0 0
python -B scripts/replay_sql.py --minutes 30 --weeks
```

- 构建会校验候选数据的摘要，再将 JavaScript 算出的 24 周 × 4 种完整排序逐个与 Python 结果比较。页面只需要两种排序各自的前 24 单，合起来是 883 笔不同的订单。重新构建不会覆盖 PDF。
- 第一个 SQL 命令把候选放进内存里的 SQLite，重新排序。默认应看到 `pickedHits=262`、`baseHits=227` 和 `gap=35`。加 `--weeks` 可逐周查。
- 第二个 SQL 命令依次设置物流、商家、客服和观察的追加分钟数。物流加 3 分钟时，运输最久共查 394 单、找到 173 单，快到期共查 407 单、找到 178 单。
- `verify.mjs` 比较源码重建的文件、网页内容、脚本校验值、说明文件和数据证据。加 `--release` 还会核对本机和公网各 4 份浏览器记录是否对应当前网页与 PDF，并比对 3 张截图。它读取已有记录，不会启动浏览器。修改后在刷新记录前可先不加 `--release`。

- 第三个 SQL 命令复查每周半小时的情况。两种方法各选 144 单，先查快到期的找到 71 单，先查运输最久的找到 73 单。
- `src/plan.mjs` 负责本地订单的导入、时间检查、排序、名单比较和导出。`src/work.js` 负责界面。两者与历史试算分开，输入只留在本页内存。导出的 CSV 包含订单代号和跟进记录，和其他本地文件一样需要自行保管。
- 这次本地运行通过了 31 项 Python 检查和 19 项 JavaScript 检查。后者包括 5,000 单的保存与重读、重复行和日期报错、同分排序、人工调整、导出文字保护，以及 24 种时间组合与 SQL 的比对。

## 从原始文件开始核对

在 [Olist 数据页](https://www.kaggle.com/datasets/olistbr/brazilian-ecommerce) 获取[第 2 版 ZIP](../SOURCE_LICENSE.md)。保留压缩包原样。这里假设文件在仓库外的上一级目录，文件名为 `olist.zip`。原始文件不上传 GitHub。

```sh
python -B scripts/prepare.py --source "../olist.zip" --check
python -B scripts/asof.py --source "../olist.zip"
python -B scripts/crosscheck.py --source "../olist.zip"
```

1. `prepare.py` 用固定文件摘要确认数据版本。按订单合并商品与评价，验证订单唯一、商品行引用、金额守恒。评价要求 1 至 5 星、有创建和回答时间，回答不早于下单，创建日期不早于下单日。用各单最新有效回答描述最终评价，模拟时另查签收前的首条低分。`--check` 比较六份输出的每个字节，不改写结果。
2. `asof.py` 对每个周一单独去掉将来的审批、发货、签收和回答，并移除最终订单状态。复查 6,781 行中的 115,277 个可见字段值和 96 份完整排序，还核对了早期比较与模型参数。[核对记录](../evidence/asof-audit.json)列出每周移除了多少条信息。源表没有真正的系统录入与改期记录，能核验的范围见[计算说明](analysis.md)。
3. `crosscheck.py` 从同一 ZIP 重新读取必要列，在内存中用 [SQL](../scripts/source_tables.sql) 重新连表，核对 6,781 笔订单每笔 20 个字段、6 组评价时点统计、560 笔较晚出现的签收和 604 家商家。[公开数据复算](../evidence/source-sql-check.json)与[只读数据库的额外核对](../evidence/legacy-sql-check.json)一致。后者留作比对，复算不需要私人数据库。

如果要重新生成记录，先在干净的本地副本里去掉第一条命令的 `--check`。确认输入版本与筛选规则后，再给后两条命令增加 `--record`，用 `python -B scripts/replay_sql.py --record` 重建三份 SQL 试算。更新任何基准前都要核对差异的原因，勿直接以新数值覆盖失败的检查。

## 怎样读数据文件

`src/snapshot.json` 的 `fields` 给出每行的列名。每周按固定序号排列，序号从 1 起。前 17 列为周一可见的商家代号、品类、地区、到期时间、运输时长、备货与历史参照等。最后三列是后续结果。

- `eventHour`、`receiptHour` 是从早班起到首次符合条件的低分、签收已过的整小时。−1 表示这段时间未观测到。`answered` 表示这段时间内有有效回答。
- `later` 记录过了截止时间才出现签收的序号。要区分没有签收和晚些才签收，不能只看 `receiptHour`。
- `history` 是全期描述，`model` 是固定参数。二者用途不同。排序时只传入可见字段和固定模型，排序完成后才按序号关联后续结果。静态文件内带有答案，适合演示，不用于保密考试或真实派单。
- `evidence/out-of-time.json` 保存每周表现和各排查数量的结果。`evidence/independent-sql.json` 核对两份名单的交集与差异。`evidence/labor-sql.json` 核对不同跟进时间。`evidence/near-sql.json` 是额外试算，网页没有这个开关。

## 运行网页检查和制作 PDF

先安装锁定的开发依赖。需要本机 Chrome，其他浏览器检查需要相应的浏览器或 Playwright 引擎。依赖只供开发使用。

```sh
npm ci --ignore-scripts
node scripts/preview.mjs
```

在浏览器打开终端显示的本机地址。预览只监听本机，按 Ctrl+C 停止。下面的测试会自行启动和关闭预览服务。

```sh
node tests/browser.mjs --pdf --axe
node scripts/portfolio.mjs
node tests/browser.mjs --pdf --axe --record
```

- 浏览器测试从首页开始，核对历史订单、4 档排查时间与 6 档联系用时、分派和撤销、结果与导出。再用示例和临时测试数据检查导入、手动换单、跟进和撤销、换表失败后返回、下载、重新导入、清空、旧入口、离线文件、控制台和意外请求。分别使用桌面与触控模拟，另检查 320 至 1920 像素的 24 个宽度。
- `--axe` 在桌面和手机模拟下各检查十种页面状态。`--record` 写入本机运行结果。再将环境变量 `BROWSER_NAME` 分别设为 `msedge`、`firefox`、`webkit`，运行 `node tests/browser.mjs --pdf --record`。后两者可先用 `npx playwright install firefox webkit` 安装。手机宽度与触控模拟不能替代真机，也不能证明用户理解所需时间。
- `portfolio.mjs` 使用 1152 像素宽的 Chrome 实际打开页面、点击进入首单，截取按钮栏和清单，保存主页和订单截图，再用「我的清单」示例截取 30 分钟的排查清单。最后用 `portfolio/case.html` 生成 `docs/miaodian.pdf`。建议使用带微软雅黑或同类中文字体的环境。PDF 字节会受浏览器、字体和生成时间影响。二维码为内嵌矢量文件，网址不变时无需重做。换网址才需用安装了 ReportLab 的 Python 运行 `scripts/qr.py`。
- 可选的 PDF 检查需要 Poppler、pypdf、Pillow 和 zxing-cpp。先运行 `pdftoppm -png -scale-to 1250 -singlefile docs/miaodian.pdf output/pdf/check`，再运行 `python scripts/check_pdf.py output/pdf/check.png` 检查页数、文字、链接和解码结果。同时人工查看渲染图。

## 发布后另做一次公网验收

发布目录是 `docs/`，入口是 `index.html`。保留 `case.html` 以及 `app/`、`dist/` 等历史链接的跳转。使用同一个 GitHub Pages 项目地址，不需要服务器。

```sh
node tests/browser.mjs --online --record --axe
node scripts/portfolio.mjs --online --compare
```

第一条访问实际公网地址，检查返回的 HTML 和 PDF 是否与当前文件一致，再测试桌面和触控操作、旧入口、错误和页面宽度。第二条从公网重新截图，与 PDF 和仓库使用的截图逐字节比对。比较截图需要相同的浏览器版本与字体环境。上线的截图和 PDF 是先发布网页，再用 `node scripts/portfolio.mjs --online` 在原网址实拍并制作，最后上传和复查的。

每次正式验收先在 Chrome 上运行上面两条命令。将环境变量 `BROWSER_NAME` 分别设为 `msedge`、`firefox`、`webkit`，运行 `node tests/browser.mjs --online --record`。这些命令把原始运行记录放在本地 `output/`。确认无误后，在相同的源码和发布文件下执行下面两条命令。第一条会将结果与本地验收和截图比对，通过后才写入[公网记录](../evidence/public-check.json)。第二条可以离线检查保留下来的证据。

```sh
node scripts/verify.mjs --collect-public
node scripts/verify.mjs --release
```

[返回项目介绍](../README.md)
