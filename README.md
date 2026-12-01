# 小鸡下蛋 🐣

《小鸡下蛋》是一款家庭财务养成游戏。用同一笔工资过两次同一个月，保住你真正在意的一件事，再把自己愿意做的改动带回现实。现实鸡舍用有出处的本金和净收益展示你的进展。

当前版本可试玩 **外套券** 和 **画画课包** 两条模拟关卡。第一次走出一个结局，从旧决定重开，比较同一组收入、义务及外部事件产生的现金差异。外套关可重演 0、900、1,360 元三种结局。画画课包关可以触发 160 元到期缺口，或在体验课、暂缓方案下结出 700、800 元。样例金额全部为虚构演练数据。

## 本地试玩

使用 Node.js 24。本地版无需安装 npm 依赖。

```bash
node src/demo-server.mjs
```

打开 [本机试玩页](http://127.0.0.1:4173)。页面用当次会话保存演练进度，刷新会回到选关。命令行可运行 `node src/cli.mjs`。

```bash
node --test
python3 validation/ledger_cases.py
```

## 项目进度

| 阶段 | 交付 |
| --- | --- |
| W1–2 | 两条演练起点、固定版 Sure 契约、合成基准账例、清晰的双世界页面。 |
| W3–5 | F01 跨界四屏、真实待办与核账、记查账、14 天日历和照护直达。 |
| W6–8 | 本金、收益蛋、孵化、报告与站内回访，交付封测候选。 |
| 封测 | 两类成年家庭参与至少一个完整账期，核验真实财务行动及资金、权限与回执。 |

- [详细项目执行计划](docs/EXECUTION-PLAN.md)
- [产品开发索引](docs/PRODUCT.md)
- [GitHub 工单](https://github.com/geniusdapeng-collab/chicken-egg/issues) · [里程碑](https://github.com/geniusdapeng-collab/chicken-egg/milestones)
- [参与开发](CONTRIBUTING.md) · [MIT 许可证](LICENSE)
