"use client";

import { useEffect, useState, type ReactNode } from "react";
import { countReasons, decodeReasons, summarize, type GpuSample } from "@/lib/comfy/gpu-stats";
import { useGpuHistory } from "@/lib/client/use-gpu-history";
import { Skeleton } from "@/components/ui/skeleton";
import { GpuChart, timeOf } from "./gpu-chart";

const RANGES = [
  { ms: 60_000, label: "1分", x: ["-60秒", "-30秒"] },
  { ms: 10 * 60_000, label: "10分", x: ["-10分", "-5分"] },
  { ms: 60 * 60_000, label: "60分", x: ["-60分", "-30分"] },
] as const;

const int = (v: number) => v.toFixed(0);
const oneDecimal = (v: number) => v.toFixed(1);
const ceilTo = (v: number, step: number) => Math.ceil(v / step) * step;
const floorTo = (v: number, step: number) => Math.floor(v / step) * step;

function duration(sec: number): string {
  return sec < 60 ? `${sec}秒` : `${Math.floor(sec / 60)}分${sec % 60 ? `${sec % 60}秒` : ""}`;
}

interface Metric {
  label: string;
  unit: string;
  get: (s: GpuSample) => number | null;
  y: [number, number];
  format: (v: number) => string;
  tickFormat?: (v: number) => string;
  sub?: (shown: GpuSample | null) => ReactNode;
  refValue?: number | null;
}

/** 状態タブの GPU: タスクマネージャーのように、指標ごとの推移を並べる */
export function GpuPanel() {
  const { data, error, loading } = useGpuHistory();
  const [range, setRange] = useState<(typeof RANGES)[number]>(RANGES[1]);
  const [hoverT, setHoverT] = useState<number | null>(null);

  // 指で選んだ時刻は、グラフの外をタップしたら消す(タッチは指を離しても残す)
  useEffect(() => {
    if (hoverT == null) return;
    const clear = (e: PointerEvent) => {
      if (!(e.target instanceof Element && e.target.closest(".gpu-plot"))) setHoverT(null);
    };
    document.addEventListener("pointerdown", clear);
    return () => document.removeEventListener("pointerdown", clear);
  }, [hoverT]);

  if (loading) {
    return (
      <div className="gpu-grid" aria-busy="true" aria-label="GPU の状態を読み込み中">
        <Skeleton className="h-44 w-full" />
        <Skeleton className="h-44 w-full" />
      </div>
    );
  }
  if (!data) {
    return (
      <div className="panel panel-body" role="alert">
        <h2>GPU の状態を取得できません</h2>
        <p className="label">{error}</p>
      </div>
    );
  }

  const { info, samples, intervalMs, thermal, clockCap } = data;
  if (!samples.length) {
    return (
      <div className="panel panel-body" role="alert">
        <h2>GPU の状態を読めません</h2>
        <p className="label">{data.error ?? "まだ記録がありません。数秒待ってください。"}</p>
        <p className="label">PC の nvidia-smi(NVIDIA のドライバに付属)で読んでいます。</p>
      </div>
    );
  }

  const t1 = data.now;
  const t0 = t1 - range.ms;
  const gapMs = intervalMs * 3;
  const inRange = samples.filter((s) => s.t >= t0);
  const latest = samples[samples.length - 1];
  const memTotalGb = info?.memTotal ? info.memTotal / 1024 : null;
  const temps = summarize(inRange, (s) => s.temp);
  const tempLo = Math.min(30, floorTo(temps?.min ?? 30, 10));
  const tempHi = Math.max(90, ceilTo(temps?.max ?? 90, 10));
  const clockHi = ceilTo(Math.max(info?.maxClock ?? 0, summarize(inRange, (s) => s.clock)?.max ?? 0, 1000), 500);
  const powerHi = info?.powerLimit ?? ceilTo(Math.max(summarize(inRange, (s) => s.power)?.max ?? 0, 100), 50);

  const metrics: Metric[] = [
    { label: "3D(GPU 使用率)", unit: "%", get: (s) => s.util, y: [0, 100], format: int },
    {
      label: "VRAM",
      unit: "GB",
      get: (s) => (s.mem == null ? null : s.mem / 1024),
      y: [0, memTotalGb ? Math.ceil(memTotalGb) : ceilTo(Math.max(summarize(inRange, (s) => s.mem)?.max ?? 0, 1024) / 1024, 4)],
      format: oneDecimal,
      tickFormat: int,
      sub: () => (memTotalGb ? `/ ${memTotalGb.toFixed(1)} GB(全アプリの合計)` : null),
    },
    {
      label: "温度",
      unit: "°C",
      get: (s) => s.temp,
      y: [tempLo, tempHi],
      format: int,
      refValue: thermal.enabled ? thermal.pauseAt : null,
      sub: (shown) => (
        <>
          {thermal.enabled && (
            <span className="gpu-key-item">
              <i className="gpu-key" aria-hidden />
              休憩 {thermal.pauseAt}°C
            </span>
          )}
          {shown?.tlimit != null && <span>上限まで {shown.tlimit}°C</span>}
        </>
      ),
    },
    {
      label: "GPU クロック",
      unit: "MHz",
      get: (s) => s.clock,
      y: [0, clockHi],
      format: int,
      refValue: clockCap,
      sub: (shown) => (
        <>
          {clockCap != null && (
            <span className="gpu-key-item">
              <i className="gpu-key" aria-hidden />
              上限 {clockCap}MHz
            </span>
          )}
          {shown?.memClock != null && <span>メモリ {shown.memClock} MHz</span>}
        </>
      ),
    },
    {
      label: "ファン",
      unit: "%",
      get: (s) => s.fan,
      y: [0, 100],
      format: int,
      sub: (shown) => (shown?.fan === 0 ? "低温のあいだは止める仕様(故障ではない)" : "回転数ではなく、ドライバが指示している割合"),
    },
    {
      label: "消費電力",
      unit: "W",
      get: (s) => s.power,
      y: [0, powerHi],
      format: int,
      sub: () => (info?.powerLimit ? `/ ${int(info.powerLimit)} W(上限)` : null),
    },
  ];

  const nowReasons = decodeReasons(latest.reasons);
  const rangeReasons = [...countReasons(inRange)].map(([label, n]) => `${label} ${duration(Math.round((n * intervalMs) / 1000))}`);

  return (
    <>
      <div className="gpu-toolbar">
        <div role="group" aria-label="表示する範囲" className="gpu-ranges">
          {RANGES.map((r) => (
            <button
              key={r.ms}
              type="button"
              className="chip"
              aria-pressed={r.ms === range.ms}
              onClick={() => {
                setRange(r);
                setHoverT(null);
              }}
            >
              {r.label}
            </button>
          ))}
        </div>
        {info && (
          <span className="label">
            {info.name}・ドライバ {info.driver}
          </span>
        )}
      </div>

      {data.error && (
        <p className="label" role="status" style={{ color: "var(--color-bad)" }}>
          いま読めていません: {data.error}
        </p>
      )}

      <section className="seams" aria-label="速度制限">
        <div className="row">
          <span className="label" style={{ width: "7em", flex: "none" }}>速度制限(今)</span>
          <span className="measured">{nowReasons.length ? nowReasons.join("・") : "なし"}</span>
        </div>
        <div className="row">
          <span className="label" style={{ width: "7em", flex: "none" }}>この{range.label}</span>
          <span className="measured">{rangeReasons.length ? rangeReasons.join("・") : "なし"}</span>
        </div>
      </section>

      <div className="gpu-grid">
        {metrics.map((m) => (
          <GpuChart
            key={m.label}
            label={m.label}
            unit={m.unit}
            samples={samples}
            get={m.get}
            domain={{ t0, t1, y0: m.y[0], y1: m.y[1] }}
            gapMs={gapMs}
            format={m.format}
            tickFormat={m.tickFormat ?? m.format}
            sub={m.sub}
            refValue={m.refValue}
            hoverT={hoverT}
            onHover={setHoverT}
            step={Math.max(intervalMs, range.ms / 60)}
            xLabels={[range.x[0], range.x[1]]}
          />
        ))}
      </div>

      <section className="panel gpu-table-wrap" aria-label={`この${range.label}の最小・平均・最大`}>
        <table className="gpu-table">
          <caption className="label">
            この{range.label}の最小・平均・最大({timeOf(t0)}〜{timeOf(t1)})
          </caption>
          <thead>
            <tr>
              <th scope="col">項目</th>
              <th scope="col">今</th>
              <th scope="col">最小</th>
              <th scope="col">平均</th>
              <th scope="col">最大</th>
            </tr>
          </thead>
          <tbody>
            {metrics.map((m) => {
              const sum = summarize(inRange, m.get);
              const now = m.get(latest);
              const cell = (v: number | null | undefined) => (v == null ? "—" : m.format(v));
              return (
                <tr key={m.label}>
                  <th scope="row">
                    {m.label}
                    <span className="gpu-unit">{m.unit}</span>
                  </th>
                  <td>{cell(now)}</td>
                  <td>{cell(sum?.min)}</td>
                  <td>{cell(sum?.avg)}</td>
                  <td>{cell(sum?.max)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}
