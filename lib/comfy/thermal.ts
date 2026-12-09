/** GPU の温度を見て、キューの送り出しに休憩を入れる設定 */
export interface ThermalSettings {
  enabled: boolean;
  /** この温度(°C)以上になったら、次の1枚を送らずに休む */
  pauseAt: number;
  /** 休んでいる間、この温度(°C)以下まで下がったら再開する */
  resumeAt: number;
}

/** いまの GPU 温度と、休憩中かどうか(キュー画面・設定画面に出す) */
export interface ThermalStatus extends ThermalSettings {
  /** 取得できなければ null(nvidia-smi が無いなど。そのときは休憩しない) */
  temp: number | null;
  cooling: boolean;
  /** 休憩を始めた時刻(休憩中でなければ null) */
  coolingSince: number | null;
}

export const DEFAULT_THERMAL: ThermalSettings = { enabled: true, pauseAt: 68, resumeAt: 63 };

const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi);

/** 範囲外・数値でない値を直す。再開の温度は、休憩する温度より 1°C 以上低くする */
export function normalizeThermal(t: Partial<ThermalSettings>): ThermalSettings {
  const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : fallback);
  const pauseAt = clamp(num(t.pauseAt, DEFAULT_THERMAL.pauseAt), 45, 90);
  const resumeAt = clamp(num(t.resumeAt, DEFAULT_THERMAL.resumeAt), 35, pauseAt - 1);
  return { enabled: typeof t.enabled === "boolean" ? t.enabled : DEFAULT_THERMAL.enabled, pauseAt, resumeAt };
}

/**
 * 休憩中かどうかの次の状態。休憩する温度で止め、再開の温度まで下がるまでは止めたまま(行ったり来たりしない)。
 * 温度が取れないときは止めない。
 */
export function nextCooling(cooling: boolean, temp: number | null, s: ThermalSettings): boolean {
  if (!s.enabled || temp == null) return false;
  return cooling ? temp > s.resumeAt : temp >= s.pauseAt;
}

/** nvidia-smi の出力(1行に1枚の GPU の温度)から、いちばん高い温度。読めなければ null */
export function parseGpuTemps(out: string): number | null {
  const temps = out
    .split(/\r?\n/)
    .map((l) => Number.parseInt(l.trim(), 10))
    .filter((n) => Number.isFinite(n));
  return temps.length ? Math.max(...temps) : null;
}
