import { execFile } from "child_process";
import { GPU_HISTORY_MS, INFO_FIELDS, parseGpuInfo, parseGpuSample, SAMPLE_FIELD_SETS, type GpuInfo, type GpuSample } from "@/lib/comfy/gpu-stats";

/**
 * 状態タブのグラフ用に、GPU の状態を一定間隔で読んで1時間分ためる。端末を閉じていた間の推移も見られるよう、サーバー側で読み続ける。
 * nvidia-smi は1回ごとに起動して終わらせる(常駐させると、サーバーが落ちたときに取り残される)。
 */
export const SAMPLE_INTERVAL_MS = 2_000;
/** nvidia-smi が無い・失敗したときは、間をあけて試し直す */
const RETRY_MS = 30_000;
const INFO_MAX_AGE_MS = 10 * 60_000;

interface State {
  started: boolean;
  samples: GpuSample[];
  info: GpuInfo | null;
  infoAt: number;
  /** SAMPLE_FIELD_SETS のどれを使うか(新しい項目が使えないドライバでは次へ) */
  fieldSet: number;
  error: string | null;
}

const g = globalThis as unknown as { __cpGpu?: State };
const state = (): State => (g.__cpGpu ??= { started: false, samples: [], info: null, infoAt: 0, fieldSet: 0, error: null });

function smi(query: string): Promise<{ ok: boolean; out: string; err: string }> {
  return new Promise((resolve) =>
    execFile("nvidia-smi", [`--query-gpu=${query}`, "--format=csv,noheader,nounits"], { timeout: 5_000, windowsHide: true }, (err, stdout, stderr) =>
      resolve({ ok: !err, out: stdout ?? "", err: err ? `${stdout ?? ""}${stderr ?? ""}`.trim() || err.message : "" }),
    ),
  );
}

async function sampleOnce(s: State): Promise<boolean> {
  if (!s.info || Date.now() - s.infoAt > INFO_MAX_AGE_MS) {
    const r = await smi(INFO_FIELDS);
    if (r.ok) s.info = parseGpuInfo(r.out) ?? s.info;
    s.infoAt = Date.now();
  }
  const fields = SAMPLE_FIELD_SETS[s.fieldSet];
  const r = await smi(fields.map(([name]) => name).join(","));
  if (!r.ok) {
    if (/valid field/i.test(r.err) && s.fieldSet < SAMPLE_FIELD_SETS.length - 1) {
      s.fieldSet++;
      return sampleOnce(s);
    }
    s.error = r.err || "nvidia-smi を実行できませんでした";
    return false;
  }
  const now = Date.now();
  const sample = parseGpuSample(r.out, fields, now);
  if (!sample) {
    s.error = "nvidia-smi の出力を読めませんでした";
    return false;
  }
  s.error = null;
  s.samples.push(sample);
  const drop = s.samples.findIndex((x) => x.t >= now - GPU_HISTORY_MS);
  if (drop > 0) s.samples.splice(0, drop);
  return true;
}

/** サーバーの起動時に呼ぶ。2回目以降は何もしない */
export function ensureGpuMonitor(): void {
  const s = state();
  if (s.started) return;
  s.started = true;
  const tick = async () => {
    const ok = await sampleOnce(s).catch(() => false);
    // 前の nvidia-smi が終わってから次を数える(重なって起動しない)。プロセスの終了は妨げない
    setTimeout(() => void tick(), ok ? SAMPLE_INTERVAL_MS : RETRY_MS).unref?.();
  };
  void tick();
}

export interface GpuHistory {
  info: GpuInfo | null;
  error: string | null;
  intervalMs: number;
  samples: GpuSample[];
}

/** since より新しい分(省略時はためている全部) */
export function gpuHistory(since?: number): GpuHistory {
  const s = state();
  return { info: s.info, error: s.error, intervalMs: SAMPLE_INTERVAL_MS, samples: since == null ? s.samples.slice() : s.samples.filter((x) => x.t > since) };
}
