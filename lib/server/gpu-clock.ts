import { execFile } from "child_process";
import { clockCapTarget, parseClockTasks, type ClockCapStatus } from "@/lib/comfy/thermal";
import { readThermal } from "./store";

/**
 * 生成している間だけ GPU クロックに上限をかける。クロックの変更には管理者権限が要るので、
 * scripts/gpu-clock/register.ps1 で登録したタスク(SYSTEM で nvidia-smi を実行)を schtasks /run で起動する。
 */
const CAP_TASK = (mhz: number) => `ComfyPipeline GPU Clock Cap ${mhz}`;
const RESET_TASK = "ComfyPipeline GPU Clock Reset";
/** 生成が止まってから解除するまで(一括キューの合間・温度の休憩で外さない) */
const IDLE_GRACE_MS = 60_000;
const LIST_MAX_AGE_MS = 60_000;
/** 失敗したら、しばらく試さない(毎回 schtasks を起動しないため) */
const RETRY_MS = 60_000;

interface State {
  applied?: number | null;
  idleSince: number | null;
  error: string | null;
  failedAt: number;
  busy: boolean;
  list?: { at: number; caps: number[]; reset: boolean };
}

const g = globalThis as unknown as { __cpClock?: State };
const state = (): State => (g.__cpClock ??= { idleSince: null, error: null, failedAt: 0, busy: false });

function schtasks(args: string[]): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) =>
    execFile("schtasks", args, { timeout: 15_000, windowsHide: true, encoding: "latin1" }, (err, stdout) => resolve({ ok: !err, out: stdout ?? "" })),
  );
}

async function listTasks(fresh = false): Promise<{ caps: number[]; reset: boolean }> {
  const s = state();
  if (!fresh && s.list && Date.now() - s.list.at < LIST_MAX_AGE_MS) return s.list;
  const r = await schtasks(["/query", "/fo", "csv", "/nh"]);
  s.list = { at: Date.now(), ...(r.ok ? parseClockTasks(r.out) : { caps: [], reset: false }) };
  return s.list;
}

/** 設定画面・キュー画面に出す状態。fresh: 登録済みの上限の一覧を読み直す(ふだんは1分ごと) */
export async function clockCapStatus(fresh = false): Promise<ClockCapStatus> {
  const s = state();
  return { available: (await listTasks(fresh)).caps, applied: s.applied, error: s.error };
}

/** いまかけている上限(MHz)。schtasks は起動しない。null は解除済み、undefined は不明 */
export function appliedClockCap(): number | null | undefined {
  return state().applied;
}

/** 設定を変えたら、前の失敗を待たずにすぐ切り替える */
export function retryClockCapNow(): void {
  const s = state();
  s.error = null;
  s.list = undefined;
}

/** 送り出しの定期処理から呼ぶ。active: ComfyUI のキューか、これから送る分に生成がある */
export async function syncClockCap(active: boolean): Promise<void> {
  const s = state();
  if (s.busy) return;
  const now = Date.now();
  s.idleSince = active ? null : (s.idleSince ?? now);
  const target = clockCapTarget(active, s.idleSince == null ? 0 : now - s.idleSince, readThermal().clockCapMhz, IDLE_GRACE_MS);
  if (target === "keep" || target === s.applied) return;
  if (s.error && now - s.failedAt < RETRY_MS) return;

  s.busy = true;
  try {
    const tasks = await listTasks();
    if (target == null && !tasks.reset) {
      // 一度も登録していなければ、解除するものもない
      s.applied = null;
      return;
    }
    if (target != null && !tasks.caps.includes(target)) throw new Error(`${target}MHz の上限タスクが登録されていません(scripts/gpu-clock/register.ps1)`);
    const r = await schtasks(["/run", "/tn", target == null ? RESET_TASK : CAP_TASK(target)]);
    if (!r.ok) throw new Error("クロック上限のタスクを起動できませんでした");
    s.applied = target;
    s.error = null;
  } catch (e) {
    s.error = e instanceof Error ? e.message : String(e);
    s.failedAt = now;
  } finally {
    s.busy = false;
  }
}
