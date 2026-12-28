# 结账漏斗 A/B 实验决策看板
Visual Coding 数据看板 · A/B 实验 · 中等难度

**一份独立、可复现的 AI 辅助原创模拟训练/评测题。** 假想结账页实验场景，输入全部是原创合成计数，无现实客户或生产数据。

## 四部分

| 部分 | 文件 | 使用方法 |
|---|---|---|
| 1 原始需求 | [requirements.md](requirements.md) | 给编程题的求解者；真实风格模拟委托、功能及统计口径。 |
| 2 输入素材 | [data/experiment.csv](data/experiment.csv)、[data-dictionary.md](data-dictionary.md) | 16 行原始合成输入、字段/公式说明；`data/test-cases/` 是可额外导入的验收边界素材。 |
| 3 参考成品 | [reference/index.html](reference/index.html)、[reference/README.md](reference/README.md) | 完整源码、离线运行与测试说明。 |
| 4 验收 | [rubric.md](rubric.md) | 视觉、功能和定量的可判定是/否评分尺，另含包及来源检查。 |

[SOURCES-LICENSE.md](SOURCES-LICENSE.md) 记录源材料、AI 辅助原创性质及权利授权范围。不得混淆与真实脱敏生产项目。

## 快速查看与复验

解压整个目录。使用现代浏览器打开 `reference/index.html` 即可运行参考成品。无需登录、购买素材或在线数据 API。默认示例随参考实现离线加载，用户也可导入 `data/experiment.csv` 或其他合法 CSV。关于测试命令、证据及环境限制见参考目录 README。

若本机有 Node.js 和 Python 3，可在包根目录执行下列真实随包提供的测试：

```sh
node --check reference/app.js
node --test reference/verify.cjs
python3 reference/independent_check.py
node --test qa/independent_ui.test.cjs
python3 qa/independent_oracle.py
```

参考实现检查与独立 QA 分开：`reference/verify.cjs`（10 项）与 `reference/independent_check.py`（8 个数学情形）来自实现检查；`qa/independent_ui.test.cjs`（7 项，含独立随机核算与页面事件的 DOM 适配器）及 `qa/independent_oracle.py`（12 个数学情形、3 份坏 CSV）提供第二套核验。本包上述命令已实际成功运行；参考实现检查的原始结果见 [reference/verification.txt](reference/verification.txt)。DOM 适配器执行了网页自己的脚本及事件处理逻辑，但**不是实际浏览器**，不能作为真实布局、原生文件 API、截图或浏览器控制台已通过的证明。

真实浏览器补充验收已执行：Windows 上真实 Google Chrome 159.0.8154.113（Playwright 1.66.1），1440×900 和 390×844 两个视口实际离线程序测试通过，控制台错误及页面远程请求均为 0、无横向溢出；原生浏览器文件输入与 File API 已实测，六张真实全页截图已逐张复核。测试命令、原始输出、截图和范围限制见 [真实浏览器验收记录](qa/browser-verification.md)。早期使用测试 DOM 的核验仍保留，二者不是同一测试。参考实现的本地输入限制和统计定义见数据字典。

## 关键可复验结果

- 全量：A = 220/2000（11.00%），B = 260/2000（13.00%），绝对 +2.00 pp；相对 +18.18%；Wald 95% CI 约 −0.01 至 +4.01 pp。
- 2026-12-02 至 2026-12-03 × mobile：A = 57/600（9.50%），B = 74/600（12.33%），绝对 +2.83 pp；相对 +29.82%；CI 约 −0.69 至 +6.36 pp。

两例CI均跨越 0，不能据此宣布已确定 B 胜出。该工具是设计与统计评审辅助，不负责实验分流、真实性验证或上线决策。
