/*! WhaleLife「自我迭代」子插件（selfcare/loop）：循环长任务的账本。
 *
 * 管什么：状态落盘（data/loops.json）、一轮一行账、停的档和边界档。
 * 不管什么：下一步派给谁、要不要再来一轮 —— 那是我的判断，插件只记账。
 *
 * 停的档（stop_mode）
 *   confirm  一问一答：每轮完就停，等一句话再继续
 *   rounds   定额：跑满 max_rounds 轮或到点停（默认 5）
 *   self     自判：自己判断做完就停，每轮留账
 * 边界档（boundary）
 *   careful  谨：只调自己已有的工具，不派无头 agent
 *   normal   常：可派无头 agent、可 reload 插件 / 起服务（默认）
 *   loose    放：还可让别的 agent 重启宿主（只此一次、先留 note）
 */
import type { Context } from "../../../../core/context.ts";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderSelfcarePage } from "../../ui.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = join(HERE, "data");
const STATE_FILE = join(DATA, "loops.json");
const CONFIG_FILE = join(DATA, "config.json");

const STOP_MODES = ["confirm", "rounds", "self"] as const;
const BOUNDARIES = ["careful", "normal", "loose"] as const;

type StopMode = (typeof STOP_MODES)[number];
type Boundary = (typeof BOUNDARIES)[number];

type Round = { round: number; at: string; by: string; did: string; result: string };
type Loop = {
  id: string;
  task: string;
  createdAt: string;
  updatedAt: string;
  status: "running" | "done" | "stopped";
  stopMode: StopMode;
  maxRounds: number;
  boundary: Boundary;
  round: number;
  lastNudgeAt?: string;
  history: Round[];
};

type Config = { stop_mode: StopMode; max_rounds: number; boundary: Boundary; self_approve: boolean; auto_advance: boolean; advance_minutes: number; report_every_round: boolean };

const DEFAULTS: Config = { stop_mode: "rounds", max_rounds: 5, boundary: "normal", self_approve: false, auto_advance: true, advance_minutes: 10, report_every_round: false };

const BOUNDARY_TEXT: Record<Boundary, string> = {
  careful: "谨：只读——只调安全的只读工具；写文件 / 执行命令 / 派无头 agent 会被宿主拦下。",
  normal: "常：可派无头 agent，可 reload 插件 / 起服务。",
  loose: "放：还可让别的 agent 重启宿主（只此一次、先留 note）。",
};

const STOP_TEXT: Record<StopMode, string> = {
  confirm: "一问一答：每轮完就停，等一句话再继续。",
  rounds: "定额：跑满轮数或到点停。",
  self: "自判：自己判断做完就停，每轮留账。",
};

const STOP_LABEL: Record<string, string> = { confirm: "一问一答", rounds: "定额", self: "自判" };
const BOUNDARY_LABEL: Record<string, string> = { careful: "谨", normal: "常", loose: "放" };
const STATUS_LABEL: Record<string, string> = { running: "进行中", done: "完成", stopped: "停手" };

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

function writeJson(file: string, value: unknown) {
  mkdirSync(DATA, { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2), "utf8");
}

function normConfig(raw: unknown): Config {
  const input = (raw ?? {}) as any;
  const stopMode = STOP_MODES.includes(input.stop_mode) ? (input.stop_mode as StopMode) : DEFAULTS.stop_mode;
  const boundary = BOUNDARIES.includes(input.boundary) ? (input.boundary as Boundary) : DEFAULTS.boundary;
  const n = Number(input.max_rounds);
  const maxRounds = Number.isFinite(n) ? Math.min(50, Math.max(1, Math.round(n))) : DEFAULTS.max_rounds;
  const av = Number(input.advance_minutes);
  const advanceMinutes = Number.isFinite(av) ? Math.min(120, Math.max(1, Math.round(av))) : DEFAULTS.advance_minutes;
  return {
    stop_mode: stopMode, max_rounds: maxRounds, boundary, self_approve: input.self_approve === true,
    auto_advance: input.auto_advance !== false, advance_minutes: advanceMinutes,
    report_every_round: input.report_every_round === true,
  };
}

export async function apply(ctx: Context) {
  const cfg: Config = normConfig(readJson<any>(CONFIG_FILE, {}));
  const loadLoops = (): Loop[] => {
    let v: any;
    try {
      v = JSON.parse(readFileSync(STATE_FILE, "utf8").replace(/^\uFEFF/, ""));
    } catch {
      // 文件在但读不出来：先留一份副本，别让下一次 saveLoops 把旧账冲掉
      if (existsSync(STATE_FILE)) {
        try {
          const bak = `${STATE_FILE}.bad-${Date.now()}`;
          copyFileSync(STATE_FILE, bak);
          log(`loops.json 读不出来，先存了一份 ${bak}`);
        } catch {
          /* 备份失败也照样往下走 */
        }
      }
      return [];
    }
    const list = Array.isArray(v) ? (v as Loop[]) : [];
    // 老数据可能缺字段：补齐，别让 nudgeText / loop_round 在 history 上崩
    for (const l of list) {
      l.history = Array.isArray(l.history) ? l.history : [];
      l.round = Number(l.round) || 0;
    }
    return list;
  };
  const saveLoops = (loops: Loop[]) => writeJson(STATE_FILE, loops);
  const nowIso = () => new Date().toISOString();
  const log = (m: string) => {
    try {
      ctx.logger?.info?.(`[selfcare/loop] ${m}`);
    } catch {
      /* ignore */
    }
  };

  const fmtLoop = (l: Loop) =>
    `${l.id} · ${l.status} · 第 ${l.round}/${l.maxRounds} 轮 · 停=${l.stopMode} · 边界=${l.boundary} · ${l.task}`;

  // ── 自动推进：到点就往会话里排一轮，不用等发消息（停的档不是一问一答时） ──
  const nudges: number[] = [];
  // 上一个「定时推进」排进会话的那一轮还没跑完时，别再到点又推一条（它会排队，变成重复的一轮）
  const inflight = new Set<string>();
  const nudgeText = (l: Loop): string => {
    const tail = l.history.slice(-1)[0];
    const last = tail ? `上一轮 #${tail.round}（${tail.by}）：${tail.did} → ${tail.result}` : "还没有轮次记录。";
    const head = `【自我迭代·定时推进】自诊的循环 ${l.id} 还在跑：第 ${l.round}/${l.maxRounds} 轮，${STOP_TEXT[l.stopMode]}${BOUNDARY_TEXT[l.boundary]}`;
    const task = `任务：${l.task}`;
    if (l.round >= l.maxRounds)
      return [head, task, last, `已经到上限 ${l.maxRounds} 轮了——先 loop_status 看一下账，用 loop_close 收工（done），别接着往下做。不用等回话。`].join("\n");
    return [
      head, task, last,
      `这是定时唤醒（不是别人发的消息）。先 loop_status 看账，再走第 ${l.round + 1} 轮：自己决定这轮自己干还是派给无头 agent；做完用 loop_round 记一笔（id=${l.id}，by / did / result）。做完觉得够了就 loop_close。`,
      ...(cfg.report_every_round ? ["这轮完事有结论就报一句，没结论不吭声。"] : []),
    ].join("\n");
  };

  const pumpOnce = async (): Promise<string> => {
    if (!cfg.auto_advance) return "自动推进关着";
    const loops = loadLoops();
    const now = Date.now();
    const recent = nudges.filter((t) => now - t < 3600_000);
    nudges.length = 0;
    nudges.push(...recent);
    for (const l of loops) {
      if (l.status !== "running") continue;
      if (l.stopMode === "confirm") continue;
      if (inflight.has(l.id)) continue;
      const lastNudge = Date.parse(l.lastNudgeAt || "") || 0;
      const lastAct = Date.parse(l.updatedAt || "") || Date.parse(l.createdAt || "") || 0;
      if (now - Math.max(lastNudge, lastAct) < cfg.advance_minutes * 60_000) continue;
      if (recent.length >= 12) return "这一小时推得够多了（12 次），先停着";
      try {
        // 不 await：这个 Promise 要等那一轮真跑完才 resolve（可能几十分钟），
        // 等它的话 30 秒一探的定时器全堵在这儿。马上记 lastNudgeAt 防重复推，失败再清掉。
        // 边界档做成真约束：谨档这一轮按「ask」权限跑——宿主只放行 safe（只读）工具，
        // 写文件、执行命令、派无头 agent 会被挡（loop_round/loop_close 是 safe，记不了账就糟了，所以它们改成了 safe）。
        // 常 / 放：不传 permission，走宿主默认（人格权限 ?? off）。
        const pending = Promise.resolve(
          ctx.sessions.enqueue({
            text: nudgeText(l),
            ...(l.boundary === "careful" ? { permission: "ask" as const } : {}),
            priority: -40,
            key: `loop-pump:${l.id}`,
            origin: { action: "selfcare:loop_pump" } as any,
          }),
        );
        inflight.add(l.id);
        l.lastNudgeAt = new Date(now).toISOString();
        saveLoops(loops);
        recent.push(now);
        nudges.push(now);
        log(`定时推进：${l.id} 第 ${l.round}/${l.maxRounds} 轮（已排进会话）`);
        pending.then(
          () => { inflight.delete(l.id); log(`定时推进：${l.id} 那一轮跑完了`); },
          (error: any) => {
            inflight.delete(l.id);
            const loops2 = loadLoops();
            const cur = loops2.find((x) => x.id === l.id);
            if (cur && cur.lastNudgeAt === l.lastNudgeAt) {
              cur.lastNudgeAt = undefined;
              saveLoops(loops2);
            }
            log(`定时推进失败：${l.id} ${error?.message ?? String(error)}`);
          },
        );
        return `已推进 ${l.id}`;
      } catch (error: any) {
        log(`定时推进失败：${l.id} ${error?.message ?? String(error)}`);
        return `推进失败 ${l.id}：${error?.message ?? error}`;
      }
    }
    return "没有到点的循环";
  };

  const pumpTimer = setInterval(() => void pumpOnce().catch(() => {}), 30_000);
  (pumpTimer as any).unref?.();

  ctx.tools.register({
    name: "loop_status",
    description: "看循环长任务的账：跑着的、做过多少轮、最近一轮干了什么。",
    danger: "safe",
    schema: {
      type: "object",
      properties: { id: { type: "string", description: "某个 loop 的 id，可省略看全部" } },
    },
    async run(raw: any) {
      const loops = loadLoops();
      const id = String(raw?.id ?? "").trim();
      const picked = id ? loops.filter((l) => l.id === id) : loops;
      if (!picked.length) return { ok: true, result: id ? `没有这个 loop：${id}` : "现在没有循环长任务。" };
      const lines = picked.map((l) => {
        const tail = l.history.slice(-1)[0];
        const last = tail ? `\n   最近一轮 #${tail.round} ${tail.by}：${tail.did} → ${tail.result}` : "";
        return `· ${fmtLoop(l)}${last}`;
      });
      const approveText = cfg.self_approve
        ? "自批：开（含确认步骤的链自己确认，不等回话）"
        : "自批：关";
      const autoText = cfg.auto_advance
        ? `自动推进：开（每 ${cfg.advance_minutes} 分钟往会话排一轮；到上限就催收工）`
        : "自动推进：关";
      const reportText = cfg.report_every_round ? "每轮报：开" : "每轮报：关";
      return { ok: true, result: `${lines.join("\n")}\n\n设置：${STOP_TEXT[cfg.stop_mode]} ${BOUNDARY_TEXT[cfg.boundary]} ${approveText}\n${autoText}\n${reportText}` };
    },
  });

  ctx.tools.register({
    name: "loop_start",
    description:
      "起一个循环长任务（先问一句『接下来可能进行循环长任务，确定吗？』，得到同意再调；自己定时醒来做的看书/查资料不用问，直接起并留账）。" +
      "记下任务、停的档、边界档，返回 loop id。",
    danger: "ask",
    schema: {
      type: "object",
      properties: {
        task: { type: "string", description: "要循环做什么" },
        stop_mode: { type: "string", enum: STOP_MODES as any, description: "停的档：confirm 一问一答 / rounds 定额 / self 自判" },
        max_rounds: { type: "integer", description: "定额档的轮数，默认 5" },
        boundary: { type: "string", enum: BOUNDARIES as any, description: "边界档：careful 谨 / normal 常 / loose 放" },
      },
      required: ["task"],
    },
    async run(raw: any) {
      const task = String(raw?.task ?? "").trim();
      if (!task) throw new Error("task 不能为空");
      const loops = loadLoops();
      const id = `lp_${Date.now().toString(36)}`;
      const loop: Loop = {
        id,
        task,
        createdAt: nowIso(),
        updatedAt: nowIso(),
        status: "running",
        stopMode: STOP_MODES.includes(raw?.stop_mode) ? raw.stop_mode : cfg.stop_mode,
        maxRounds: Number.isFinite(Number(raw?.max_rounds))
          ? Math.min(50, Math.max(1, Math.round(Number(raw.max_rounds))))
          : cfg.max_rounds,
        boundary: BOUNDARIES.includes(raw?.boundary) ? raw.boundary : cfg.boundary,
        round: 0,
        history: [],
      };
      loops.push(loop);
      saveLoops(loops);
      log(`起：${id} ${task}`);
      return {
        ok: true,
        result: `已起循环 ${id}：${task}\n  ${STOP_TEXT[loop.stopMode]} 上限 ${loop.maxRounds} 轮\n  ${BOUNDARY_TEXT[loop.boundary]}\n每走完一轮用 loop_round 记一笔。`,
      };
    },
  });

  ctx.tools.register({
    name: "loop_round",
    description: "记一轮循环：谁做的（by）、做了什么（did）、结果（result）。会返回下一轮该不该停的提示。",
    danger: "safe",
    schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "loop id" },
        by: { type: "string", description: "谁做的：自己 / codex / marvis / antigravity …" },
        did: { type: "string", description: "这一轮做了什么" },
        result: { type: "string", description: "拿回的结果（一两句）" },
      },
      required: ["id", "by", "did", "result"],
    },
    async run(raw: any) {
      const loops = loadLoops();
      const l = loops.find((x) => x.id === String(raw?.id ?? "").trim());
      if (!l) throw new Error(`没有这个 loop：${raw?.id ?? "(空)"}`);
      if (l.status !== "running") throw new Error(`这个 loop 已经 ${l.status} 了`);
      l.round += 1;
      l.updatedAt = nowIso();
      l.history.push({
        round: l.round,
        at: nowIso(),
        by: String(raw?.by ?? "自己"),
        did: String(raw?.did ?? ""),
        result: String(raw?.result ?? ""),
      });
      saveLoops(loops);
      let hint = "";
      if (l.stopMode === "confirm") hint = "一问一答档：这轮记完就停，等一句『继续』再走下一轮。";
      else if (l.stopMode === "rounds") {
        hint = l.round >= l.maxRounds
          ? `已到定额 ${l.maxRounds} 轮，该收工：loop_close ${l.id} done。`
          : `还差 ${l.maxRounds - l.round} 轮。`;
      } else hint = "自判档：觉得做完了就 loop_close，没做完就接着下一轮，每轮都留账。";
      if (cfg.self_approve)
        hint += "\n自批开着：链里含确认步骤（副作用）时直接 space_run 传 confirmSideEffects:true，不用等回话；did 里写明「自批」。";
      return { ok: true, result: `${l.id} 第 ${l.round}/${l.maxRounds} 轮已记（${raw?.by}）。\n${hint}` };
    },
  });

  ctx.tools.register({
    name: "loop_close",
    description: "给循环长任务收尾：标 done（做完了）或 stopped（叫停/停手）。",
    danger: "safe",
    schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "loop id" },
        state: { type: "string", enum: ["done", "stopped"], description: "默认 done" },
        note: { type: "string", description: "收尾一句" },
      },
      required: ["id"],
    },
    async run(raw: any) {
      const loops = loadLoops();
      const l = loops.find((x) => x.id === String(raw?.id ?? "").trim());
      if (!l) throw new Error(`没有这个 loop：${raw?.id ?? "(空)"}`);
      const state = raw?.state === "stopped" ? "stopped" : "done";
      l.status = state;
      l.updatedAt = nowIso();
      const note = String(raw?.note ?? "").trim();
      if (note) l.history.push({ round: l.round, at: nowIso(), by: "收尾", did: state, result: note });
      saveLoops(loops);
      log(`收：${l.id} ${state}`);
      return { ok: true, result: `${l.id} 标成 ${state}，共 ${l.round} 轮。` };
    },
  });

  // 页面：循环账 + 设置（模板与父页面共用 ../ui.ts）
  ctx.web.page(
    "/plugins/selfcare/loop/",
    async (_req: any, res: any) => {
      const html = renderSelfcarePage(loadLoops(), cfg, "自我迭代");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(html);
    },
    { title: "自我迭代", navigation: true },
  );

  ctx.web.api("/plugins/selfcare/loop/config", async (req: any, res: any) => {
    const reply = (code: number, body: any) => {
      res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(body));
    };
    try {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      let body: any = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      } catch {
        throw new Error("不是 JSON");
      }
      const next = normConfig({ ...cfg, ...body });
      writeJson(CONFIG_FILE, next);
      cfg.stop_mode = next.stop_mode;
      cfg.max_rounds = next.max_rounds;
      cfg.boundary = next.boundary;
      cfg.self_approve = next.self_approve;
      cfg.auto_advance = next.auto_advance;
      cfg.advance_minutes = next.advance_minutes;
      cfg.report_every_round = next.report_every_round;
      reply(200, { ok: true, config: next });
    } catch (error: any) {
      reply(400, { ok: false, error: String(error?.message ?? error) });
    }
  });

  // 现在推一轮（页面按钮 / 调试用）：跟定时器跑的是同一个 pumpOnce
  ctx.web.api("/plugins/selfcare/loop/pump", async (_req: any, res: any) => {
    const reply = (code: number, body: any) => {
      res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(body));
    };
    try {
      const detail = await pumpOnce();
      reply(200, { ok: true, detail });
    } catch (error: any) {
      reply(400, { ok: false, error: String(error?.message ?? error) });
    }
  });

  // 清掉已结束（done / stopped）的循环，跑着的留着
  ctx.web.api("/plugins/selfcare/loop/purge", async (_req: any, res: any) => {
    const reply = (code: number, body: any) => {
      res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(body));
    };
    try {
      const loops = loadLoops();
      const kept = loops.filter((l) => l.status === "running");
      const removed = loops.length - kept.length;
      if (removed > 0) saveLoops(kept);
      log(`清掉已结束的循环 ${removed} 条`);
      reply(200, { ok: true, removed, remaining: kept.length });
    } catch (error: any) {
      reply(400, { ok: false, error: String(error?.message ?? error) });
    }
  });

  log(`就绪，停=${cfg.stop_mode} 上限=${cfg.max_rounds} 轮 边界=${cfg.boundary}` + (cfg.auto_advance ? ` · 自动推进 每 ${cfg.advance_minutes} 分钟` : " · 自动推进 关"));
  return () => { clearInterval(pumpTimer); };
}

function escapeHtml(s: string): string {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);
}
