# 小鸡下蛋 🐣

《小鸡下蛋》是一款家庭财务养成游戏。用同一笔工资过两次同一个月，保住你真正在意的一件事，再把自己愿意做的改动带回现实。现实鸡舍用有出处的本金和净收益展示你的进展。

用虚构演练数据和本人手工记账启动。模拟分支可以重生、回看和对比，带回真实工作台预览后只能生成一项待办。另一张实付草稿由本人核对后才形成账务回执。

## 本地运行

使用 Node.js 24 和 Python 3，无需安装 npm 依赖。

```bash
node src/product-server.mjs
node --test
python3 validation/ledger_cases.py
```

打开 [小鸡赶集](http://127.0.0.1:4180/) 或 [真实工作台](http://127.0.0.1:4180/finance)。本机可用合成邮箱建立测试账户，选择愿望、记一笔、查看日历及签发站内定期委托。账本数据保存在项目目录的 `.local/`，可用 `DATA_DIR` 指向自己的测试目录。关闭浏览器不会停止产品进程中的提醒检查。

首页打开就是「小鸡赶集」。每轮有 ¥150 游戏币、六件商品，点买下或换一件就继续，随时可收摊看小票。点「故事模式」可打开存档、发薪地图与原有的田埂小集。田埂小集包含试用续费、耳机分期和家庭拼单。可以先标记条款，结算后从原决定重选。两张换题材料支持立即练习与自愿参加的延时复测。新版从新开局生效，旧存档按原卡包恢复。 [消费场景演练](docs/CONSUMER-PRACTICE.md)

游戏试玩可单独运行 `node src/demo-server.mjs`，命令行可运行 `node src/cli.mjs`。试玩可以完成四章，查看分支差额、养模拟小鸡和对照留蛋／孵化。可在页顶调整动效和游戏音效。测试与演示使用虚构财务数据。

## 项目进度

| 阶段 | 交付 |
| --- | --- |
| W1–2 | 两条演练起点、固定版 Sure 契约、合成基准账例、清晰的双世界页面。 |
| W3–5 | F01 跨界四屏、真实待办与核账、记查账、14 天日历和照护直达。 |
| W6–8 | 本金、收益蛋、孵化、报告与站内回访，交付封测候选。 |
| 封测 | 两类成年家庭参与至少一个完整账期，核验真实财务行动及资金、权限与回执。 |

- [详细项目执行计划](docs/EXECUTION-PLAN.md) · [PRD 逐项交付追踪](docs/PRD-TRACEABILITY.md) · [运行和验收说明](docs/OPERATIONS.md) · [H5 插画和动效](docs/ILLUSTRATION.md)
- [产品开发索引](docs/PRODUCT.md)
- [GitHub 工单](https://github.com/geniusdapeng-collab/chicken-egg/issues) · [里程碑](https://github.com/geniusdapeng-collab/chicken-egg/milestones)
- [参与开发](CONTRIBUTING.md) · [MIT 许可证](LICENSE)
