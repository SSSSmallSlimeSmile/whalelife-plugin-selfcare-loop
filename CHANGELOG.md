# 更新日志

## 0.1.7 — 2026-12-30

- 边界档「谨」做成真约束：`careful` 的循环，定时推进排进会话的那一轮带 `permission: "ask"`——宿主只放行 safe 工具，写文件 / 执行命令 / 派无头 agent 会被挡下，不靠自觉。只对定时推来的那一轮生效；你自己发消息那一轮照常。
- `loop_round` / `loop_close` 权限改 `safe`（不然谨档那一轮记不了账）。
- 新增「每轮报」开关 `report_every_round`（默认关）：开着时定时唤醒那句话多一句「这轮完事有结论就报一句」。
- 页面自适应（设置区网格、表格横向滚动、留白 clamp）。

## 0.1.6 — 2026-12-28

- 失败路径：loops.json 读不出来（坏了 / 被截断）时不再静默当空表 —— 先把原文件备份成 loops.json.bad-<时间>，记一句日志，再返回空表（免得下次 saveLoops 把旧账冲掉）。
- 失败路径：老数据缺 history / round 字段时读进来就补齐，nudgeText、loop_round、loop_close 不会在 undefined 上崩。
## 0.1.5 — 2026-12-28

- 自动推进不再写死 permission: full —— 不传 permission，走宿主默认（人格权限 ?? off）。
- 页面：容器撑满居中，循环账挪到页面最下方，表格列不折行。
- 去掉个人称呼，文案改成你我。

## 0.1.4 — 2026-12-28

- 独立建库（`whalelife-plugin-selfcare-loop`）：与父插件 `selfcare` 分包发行。
- 定时推进加 in-flight 守卫：上一轮还排在会话里没跑完时，不再到点又推一条。

## 0.1.3

- 自动推进（定时往会话排一轮）、自批。

## 0.1.0

- loop_status / loop_start / loop_round / loop_close；停的档三档、边界档三档。
