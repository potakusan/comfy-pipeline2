/** 状態タブの GPU グラフ: nvidia-smi で読む値と、その解釈 */

/** nvidia-smi で1回読んだ GPU の状態(グラフの1点)。読めなかった項目は null */
export interface GpuSample {
  /** 読んだ時刻(サーバーの ms) */
  t: number;
  /** 3D(GPU コア)の使用率 % */
  util: number | null;
  /** VRAM の使用量 MiB(ComfyUI 以外のアプリの分も含む) */
  mem: number | null;
  temp: number | null;
  /** 温度で速度が落ちるまでの余裕 °C。対応していない GPU・ドライバでは null */
  tlimit: number | null;
  clock: number | null;
  memClock: number | null;
  /** ファンの回転の割合 %(ドライバの指示値。回転数は nvidia-smi では読めない) */
  fan: number | null;
  power: number | null;
  /** クロックを下げている理由のビット(clocks_event_reasons.active) */
  reasons: number | null;
}

/** ほとんど変わらない値。起動時と、ときどき読み直す */
export interface GpuInfo {
  name: string;
  driver: string;
  memTotal: number | null;
  powerLimit: number | null;
  maxClock: number | null;
}

/** サーバーがためておく長さ(状態タブで選べるいちばん長い範囲) */
export const GPU_HISTORY_MS = 60 * 60_000;

type SampleKey = Exclude<keyof GpuSample, "t">;

/** nvidia-smi の項目名と GpuSample の対応。新しい項目が使えないドライバでは BASIC に切り替える */
const FULL: [string, SampleKey][] = [
  ["utilization.gpu", "util"],
  ["memory.used", "mem"],
  ["temperature.gpu", "temp"],
  ["temperature.gpu.tlimit", "tlimit"],
  ["clocks.gr", "clock"],
  ["clocks.mem", "memClock"],
  ["fan.speed", "fan"],
  ["power.draw", "power"],
  ["clocks_event_reasons.active", "reasons"],
];
const BASIC: [string, SampleKey][] = [
  ...FULL.filter(([, k]) => k !== "tlimit" && k !== "reasons"),
  ["clocks_throttle_reasons.active", "reasons"],
];
export const SAMPLE_FIELD_SETS = [FULL, BASIC] as const;
export type SampleFieldSet = (typeof SAMPLE_FIELD_SETS)[number];

export const INFO_FIELDS = "name,driver_version,memory.total,power.limit,clocks.max.gr";

/** "[N/A]" "[Not Supported]" などは null。16進(0x...)も読む */
export function parseSmiNumber(raw: string | undefined): number | null {
  const s = (raw ?? "").trim();
  if (/^0x[0-9a-f]+$/i.test(s)) return Number.parseInt(s, 16);
  const n = Number.parseFloat(s);
  return /^-?\d/.test(s) && Number.isFinite(n) ? n : null;
}

/** --format=csv,noheader,nounits の出力から、1枚目の GPU の値を読む。読めなければ null */
export function parseGpuSample(out: string, fields: SampleFieldSet, t: number): GpuSample | null {
  const line = out.split(/\r?\n/).find((l) => l.trim() !== "");
  if (!line) return null;
  const cells = line.split(",");
  if (cells.length < fields.length) return null;
  const sample: GpuSample = { t, util: null, mem: null, temp: null, tlimit: null, clock: null, memClock: null, fan: null, power: null, reasons: null };
  fields.forEach(([, key], i) => (sample[key] = parseSmiNumber(cells[i])));
  return sample;
}

export function parseGpuInfo(out: string): GpuInfo | null {
  const line = out.split(/\r?\n/).find((l) => l.trim() !== "");
  if (!line) return null;
  const [name = "", driver = "", memTotal, powerLimit, maxClock] = line.split(",").map((c) => c.trim());
  return { name, driver, memTotal: parseSmiNumber(memTotal), powerLimit: parseSmiNumber(powerLimit), maxClock: parseSmiNumber(maxClock) };
}

/** 速度を下げている理由のうち、見る価値のあるもの(アイドル・同期ブーストなどは出さない) */
const REASONS: [number, string][] = [
  [0x4, "電力の上限"],
  [0x20, "温度(ドライバ)"],
  [0x40, "温度(ハードウェア)"],
  [0x8, "ハードウェアによる減速"],
  [0x80, "電源からの減速信号"],
];

export function decodeReasons(bits: number | null): string[] {
  if (!bits) return [];
  return REASONS.filter(([bit]) => (bits & bit) !== 0).map(([, label]) => label);
}

/** 範囲内で、各理由で速度が落ちていた回数(サンプル数) */
export function countReasons(samples: GpuSample[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const s of samples) for (const label of decodeReasons(s.reasons)) counts.set(label, (counts.get(label) ?? 0) + 1);
  return counts;
}

export interface Summary {
  min: number;
  avg: number;
  max: number;
}

/** 範囲内の最小・平均・最大。値が1つも無ければ null */
export function summarize(samples: GpuSample[], get: (s: GpuSample) => number | null): Summary | null {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let n = 0;
  for (const s of samples) {
    const v = get(s);
    if (v == null) continue;
    min = Math.min(min, v);
    max = Math.max(max, v);
    sum += v;
    n++;
  }
  return n ? { min, avg: sum / n, max } : null;
}
