import type { GpuSample } from "@/lib/comfy/gpu-stats";

/** グラフの範囲。t は時刻(ms)、y は値の下端と上端 */
export interface Domain {
  t0: number;
  t1: number;
  y0: number;
  y1: number;
}

/** SVG の座標系(viewBox)。preserveAspectRatio="none" で枠いっぱいに伸ばす */
export const VIEW_W = 1000;
export const VIEW_H = 100;

const clamp01 = (n: number) => Math.min(Math.max(n, 0), 1);

/** 左端からの位置(0〜1) */
export const xRatio = (t: number, d: Domain) => (t - d.t0) / (d.t1 - d.t0);
/** 上端からの位置(0〜1)。範囲外は端に寄せる */
export const yRatio = (v: number, d: Domain) => 1 - clamp01((v - d.y0) / (d.y1 - d.y0));

/**
 * 折れ線と、その下を塗る面の path。読めなかった点や、間があいた所(サーバーの停止など)で線を切る。
 * 左端の外にある直前の1点も含め、線が左端まで届くようにする(はみ出した分は SVG が切り取る)。
 */
export function chartPaths(samples: GpuSample[], get: (s: GpuSample) => number | null, d: Domain, gapMs: number): { line: string; area: string }[] {
  const out: { line: string; area: string }[] = [];
  let seg: [number, number][] = [];
  const flush = () => {
    if (seg.length >= 2) {
      const line = seg.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
      out.push({ line, area: `${line}L${seg[seg.length - 1][0].toFixed(1)},${VIEW_H}L${seg[0][0].toFixed(1)},${VIEW_H}Z` });
    }
    seg = [];
  };
  let prevT = -Infinity;
  for (const s of samples) {
    if (s.t < d.t0 - gapMs) continue;
    const v = get(s);
    if (v == null || s.t - prevT > gapMs) flush();
    if (v != null) seg.push([xRatio(s.t, d) * VIEW_W, yRatio(v, d) * VIEW_H]);
    prevT = s.t;
  }
  flush();
  return out;
}

/** t にいちばん近いサンプル(時刻順に並んでいること)。maxDist より離れていれば null */
export function nearestSample(samples: GpuSample[], t: number, maxDist: number): GpuSample | null {
  if (!samples.length) return null;
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  const near = [samples[lo - 1], samples[lo]].filter((s): s is GpuSample => s != null).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
  return Math.abs(near.t - t) <= maxDist ? near : null;
}
