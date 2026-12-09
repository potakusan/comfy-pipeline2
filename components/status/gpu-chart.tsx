"use client";

import type { KeyboardEvent, PointerEvent, ReactNode } from "react";
import type { GpuSample } from "@/lib/comfy/gpu-stats";
import { chartPaths, nearestSample, VIEW_H, VIEW_W, xRatio, yRatio, type Domain } from "@/lib/client/gpu-chart";

export interface GpuChartProps {
  label: string;
  unit: string;
  samples: GpuSample[];
  get: (s: GpuSample) => number | null;
  domain: Domain;
  /** これより間があいた点は線でつながない */
  gapMs: number;
  format: (v: number) => string;
  /** 目盛り(上端・中央・下端)の書き方 */
  tickFormat: (v: number) => string;
  /** 数値の下に出す補足。shown は表示中の点(なぞっている点か最新) */
  sub?: (shown: GpuSample | null) => ReactNode;
  /** 横線で示す基準(休憩する温度・クロックの上限など) */
  refValue?: number | null;
  /** なぞっている時刻(全グラフで共有)。null は最新を表示 */
  hoverT: number | null;
  onHover: (t: number | null) => void;
  /** 左右キーで動かす幅(ms) */
  step: number;
  xLabels: [string, string];
}

export const timeOf = (t: number) => new Date(t).toLocaleTimeString("ja-JP", { hour12: false });

const pct = (r: number) => `${(r * 100).toFixed(3)}%`;

/** 1指標の推移。指でなぞる(マウスを乗せる)と、その時刻の値を全グラフに出す */
export function GpuChart(p: GpuChartProps) {
  const { domain: d } = p;
  const latest = p.samples.length ? p.samples[p.samples.length - 1] : null;
  const shown = p.hoverT != null ? nearestSample(p.samples, p.hoverT, p.gapMs) : latest && d.t1 - latest.t <= p.gapMs ? latest : null;
  const value = shown ? p.get(shown) : null;
  const paths = chartPaths(p.samples, p.get, d, p.gapMs);
  const ref = p.refValue;
  const refShown = ref != null && ref >= d.y0 && ref <= d.y1;

  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const f = Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1);
    p.onHover(d.t0 + f * (d.t1 - d.t0));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const from = p.hoverT ?? d.t1;
    const to = { ArrowLeft: from - p.step, ArrowRight: from + p.step, Home: d.t0, End: d.t1 }[e.key];
    if (to != null) {
      e.preventDefault();
      p.onHover(Math.min(Math.max(to, d.t0), d.t1));
    } else if (e.key === "Escape") p.onHover(null);
  };
  const reading = value == null ? "—" : p.format(value);

  return (
    <section className="panel gpu-card" aria-label={p.label}>
      <div className="gpu-card-head">
        <span className="label">{p.label}</span>
        <span className="label measured">{p.hoverT != null && shown ? timeOf(shown.t) : "今"}</span>
      </div>
      <div className="gpu-reading">
        <span className="reading">{reading}</span>
        <span className="label">{p.unit}</span>
      </div>
      <div className="label gpu-sub">{p.sub?.(shown) ?? " "}</div>
      <div className="gpu-plot-wrap">
        <div
          className="gpu-plot"
          role="slider"
          tabIndex={0}
          aria-label={`${p.label}の推移(左右キーで時刻を選ぶ)`}
          aria-valuemin={d.t0}
          aria-valuemax={d.t1}
          aria-valuenow={shown?.t ?? d.t1}
          aria-valuetext={`${shown ? timeOf(shown.t) : "今"} ${reading}${value == null ? "" : p.unit}`}
          onPointerDown={pick}
          onPointerMove={pick}
          onPointerLeave={(e) => e.pointerType === "mouse" && p.onHover(null)}
          onKeyDown={onKeyDown}
          // 別のグラフへ移ったときは消さない(なぞった時刻はグラフ間で共有している)
          onBlur={(e) => !(e.relatedTarget instanceof Element && e.relatedTarget.closest(".gpu-plot")) && p.onHover(null)}
        >
          {[0, 0.5, 1].map((r) => (
            <i key={r} className="gpu-grid-line" style={{ top: pct(r) }} />
          ))}
          {refShown && <i className="gpu-ref" style={{ top: pct(yRatio(ref, d)) }} />}
          <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} preserveAspectRatio="none" aria-hidden>
            {paths.map((path, i) => (
              <g key={i}>
                <path className="gpu-area" d={path.area} />
                <path className="gpu-line" d={path.line} />
              </g>
            ))}
          </svg>
          {p.hoverT != null && shown && <i className="gpu-cross" style={{ left: pct(xRatio(shown.t, d)) }} />}
          {shown && value != null && <i className="gpu-dot" style={{ left: pct(xRatio(shown.t, d)), top: pct(yRatio(value, d)) }} />}
        </div>
        <div className="gpu-yaxis" aria-hidden>
          <span style={{ top: "0%" }}>{p.tickFormat(d.y1)}</span>
          <span style={{ top: "50%" }}>{p.tickFormat((d.y0 + d.y1) / 2)}</span>
          <span style={{ top: "100%" }}>{p.tickFormat(d.y0)}</span>
        </div>
        <div className="gpu-xaxis" aria-hidden>
          <span>{p.xLabels[0]}</span>
          <span>{p.xLabels[1]}</span>
          <span>今</span>
        </div>
      </div>
    </section>
  );
}
