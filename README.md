# <img src="./kan.png" width="64" height="64" align="middle" alt="勘"> 自我迭代 · selfcare/loop

「自诊」（`selfcare`）的子插件：**循环长任务的账本**。一轮一行，状态落盘，断了能续。

> 单独建库：父插件在 [whalelife-plugin-selfcare](https://github.com/SSSSmallSlimeSmile/whalelife-plugin-selfcare)。
> 先装「自诊」，再装这个（解压到 `<宿主>/plugins/selfcare/sub/loop/`），重启或 reload。

## 三分钟上手

1. **装**：先装父插件「自诊」，再把这份解压到 `<宿主>/plugins/selfcare/sub/loop/`，reload。
2. **打开** `/plugins/selfcare/loop/`：上面选档位（停的档 / 定额轮数 / 边界档），下面那块是「循环账」。
3. **起一个循环**：让助手调 `loop_start`（写清要循环做什么，可以指定停的档和轮数）→ 拿回一个 loop id。
4. **每走完一轮**：让助手调 `loop_round`（谁做的 / 做了什么 / 结果），会回一句「下一轮该不该停」。
5. **自动推进**（默认开，10 分钟一次）：到点自己往会话里排一轮，不用你发消息；不想它自己推就把它关掉，或把间隔调大。
6. **收尾**：`loop_close`（`done` 做完了 / `stopped` 停手）。已结束的循环可以在页面「清掉已结束」。

> 一句话：它只是个账本——记「这轮谁做了什么、成不成、该不该继续」；具体干什么、派给谁，是醒来那一刻的事。

## 工具

| 工具 | 权限 | 干什么 |
|---|---|---|
| `loop_start` | ask | 起一个循环（任务、停的档、定额轮数、边界档）→ 返回 loop id |
| `loop_round` | safe | 记一轮（by / did / result），回一句「下一轮该不该停」的提示 |
| `loop_status` | safe | 看账：进行中的循环、轮数、最近一轮 |
| `loop_close` | safe | 收尾（done / stopped） |

## 三档

- **停的档**（`stop_mode`）：`confirm` 一问一答 / `rounds` 定额（默认，`max_rounds` 5）/ `self` 自判
- **边界档**（`boundary`）：`careful` 谨（定时推进那一轮按 `ask` 权限跑：只放 safe 只读工具，写文件/执行命令/派无头 agent 会被宿主挡）/ `normal` 常（默认）/ `loose` 放
- **每轮报**（`report_every_round`，默认关）：开着时定时唤醒多一句「这轮完事有结论就报一句」
- **自动推进**（`auto_pump`，默认开，间隔默认 10 分钟）：到点自己往会话里排一轮；上一轮还排着没跑完时不重复推

## 页面

`/plugins/selfcare/loop/`：循环账 + 三个滑块（停的档 / 定额轮数 / 边界档）+ 自批 + 自动推进。

## 状态

`data/loops.json`（循环账）、`data/config.json`（设置）。`data/` 不入库。
