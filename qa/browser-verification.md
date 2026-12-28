# 真实 Chrome 补充验收 · 2026-12-28

## 实测环境及命令

- Windows，Python 3.12.1，Node v24.15.0，Playwright 1.66.1，实际 Google Chrome 159.0.8154.113。
- 从原始项目 27 个文本文件干净解包，校验所有原始 SHA-256 后执行。HTML、CSS、JS 和 CSV 源文件字节与封版一致，未修改参考实现。
- 本地离线浏览器上下文，使用真实 Chromium/Chrome 渲染引擎、真实浏览器文件输入及 File API；自动化选择测试文件，不声称手工操作操作系统文件对话框。

```sh
python qa/browser_acceptance.py --channel chrome --output browser-evidence
```

实际退出码 0。原始输出 JSON：[browser-evidence/browser-results.json](browser-evidence/browser-results.json)；[文件 SHA-256](browser-evidence/SHA256SUMS.txt)。

| 视口 | 页面加载、筛选、重置、CSV 与边界 | 键盘 | 横向溢出 | 控制台错误 | 页面远程请求 |
|---|---|---|---|---|---|---|
| 1440×900 | PASS | PASS | 无（1440/1440/1440） | 0 | 0 |
| 390×844 | PASS | PASS | 无（390/390/390） | 0 | 0 |

## 实际截图与独立目视复核

- 桌面：[全量](browser-evidence/1440-baseline.png)、[联合筛选](browser-evidence/1440-combined.png)、[空筛选及错误提示](browser-evidence/1440-empty.png)
- 移动：[全量](browser-evidence/390-baseline.png)、[联合筛选](browser-evidence/390-combined.png)、[空筛选及错误提示](browser-evidence/390-empty.png)

逐张检查实际全页截图：两个视口的指标、过滤器、图例、单元、零参考线、A/B趋势及汇总/明细均可读，无明显重叠或横向裁切。空筛选时不残留数值 CI 或旧趋势，错误文件提示明确，移动布局逐列重排且没有水平滚动。基准 11.00%/13.00%、+2.00 pp、+18.18%，联合筛选 9.50%/12.33%、+2.83 pp、+29.82%，对应 CI 均含零，与独立数值证据一致。AI 辅助审阅六张真实截图；不是现实客户验收或真人专业履历证明。

本记录补充早期 Linux 独立程序核验；后者的真实浏览器未验说明是当时的历史状态。未声称测试其他浏览器、不同系统字体或手动操作原生 OS 对话框。最终验收以接收方按 rubric 实际运行评定为准。
