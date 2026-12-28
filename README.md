# 自我迭代 · selfcare/loop

「自诊」（`selfcare`）的子插件：**循环长任务的账本**。一轮一行，状态落盘，断了能续。

> 单独建库：父插件在 [whalelife-plugin-selfcare](https://github.com/SSSSmallSlimeSmile/whalelife-plugin-selfcare)。
> 先装「自诊」，再装这个（解压到 `<宿主>/plugins/selfcare/sub/loop/`），重启或 reload。

## 工具

| 工具 | 权限 | 干什么 |
|---|---|---|
| `loop_start` | ask | 起一个循环（任务、停的档、定额轮数、边界档）→ 返回 loop id |
| `loop_round` | safe | 记一轮（by / did / result），回一句「下一轮该不该停」的提示 |
| `loop_status` | safe | 看账：进行中的循环、轮数、最近一轮 |
| `loop_close` | safe | 收尾（done / stopped） |

## 三档

- **停的档**（`stop_mode`）：`confirm` 一问一答 / `rounds` 定额（默认，`max_rounds` 5）/ `self` 自判
- **边界档**（`boundary`）：`careful` 谨 / `normal` 常（默认）/ `loose` 放
- **自动推进**（`auto_pump`，默认开，间隔默认 10 分钟）：到点自己往会话里排一轮；上一轮还排着没跑完时不重复推

## 页面

`/plugins/selfcare/loop/`：循环账 + 三个滑块（停的档 / 定额轮数 / 边界档）+ 自批 + 自动推进。

## 状态

`data/loops.json`（循环账）、`data/config.json`（设置）。`data/` 不入库。
