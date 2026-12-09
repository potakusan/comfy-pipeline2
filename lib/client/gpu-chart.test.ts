import { describe, expect, it } from "vitest";
import type { GpuSample } from "@/lib/comfy/gpu-stats";
import { chartPaths, nearestSample, xRatio, yRatio } from "./gpu-chart";

const at = (t: number, temp: number | null) => ({ t, temp }) as GpuSample;
const d = { t0: 0, t1: 10_000, y0: 0, y1: 100 };
const temp = (s: GpuSample) => s.temp;

describe("xRatio / yRatio", () => {
  it("左端が t0、上端が y1。範囲外の値は端に寄せる", () => {
    expect(xRatio(5_000, d)).toBe(0.5);
    expect(yRatio(100, d)).toBe(0);
    expect(yRatio(25, d)).toBe(0.75);
    expect(yRatio(150, d)).toBe(0);
    expect(yRatio(-5, d)).toBe(1);
  });
});

describe("chartPaths", () => {
  it("間があいた所と、読めなかった点で線を切る", () => {
    const samples = [at(0, 10), at(2_000, 20), at(4_000, null), at(6_000, 30), at(8_000, 40), at(9_000, 50)];
    const paths = chartPaths(samples, temp, d, 3_000);
    expect(paths.map((p) => p.line)).toEqual(["M0.0,90.0L200.0,80.0", "M600.0,70.0L800.0,60.0L900.0,50.0"]);
  });
  it("面は折れ線から下端まで閉じる", () => {
    const [p] = chartPaths([at(0, 50), at(10_000, 50)], temp, d, 20_000);
    expect(p.area).toBe("M0.0,50.0L1000.0,50.0L1000.0,100L0.0,100Z");
  });
  it("左端より前は直前の1点だけ使い、1点だけの区間は描かない", () => {
    const paths = chartPaths([at(-10_000, 1), at(-1_000, 0), at(1_000, 100)], temp, d, 3_000);
    expect(paths.map((p) => p.line)).toEqual(["M-100.0,100.0L100.0,0.0"]);
  });
});

describe("nearestSample", () => {
  const samples = [at(0, 1), at(2_000, 2), at(4_000, 3)];
  it("いちばん近い点を返す", () => {
    expect(nearestSample(samples, 2_900, 3_000)?.temp).toBe(2);
    expect(nearestSample(samples, 3_100, 3_000)?.temp).toBe(3);
    expect(nearestSample(samples, -500, 3_000)?.temp).toBe(1);
  });
  it("離れすぎていれば null", () => {
    expect(nearestSample(samples, 9_000, 3_000)).toBeNull();
    expect(nearestSample([], 0, 3_000)).toBeNull();
  });
});
