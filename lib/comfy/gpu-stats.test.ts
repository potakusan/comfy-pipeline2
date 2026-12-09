import { describe, expect, it } from "vitest";
import { countReasons, decodeReasons, parseGpuInfo, parseGpuSample, parseSmiNumber, SAMPLE_FIELD_SETS, summarize, type GpuSample } from "./gpu-stats";

const [FULL, BASIC] = SAMPLE_FIELD_SETS;

describe("parseSmiNumber", () => {
  it("数値・負の数・16進を読む", () => {
    expect(parseSmiNumber(" 161.24")).toBe(161.24);
    expect(parseSmiNumber("-3")).toBe(-3);
    expect(parseSmiNumber("0x0000000000000024")).toBe(0x24);
  });
  it("[N/A] などは null", () => {
    for (const s of ["[N/A]", "N/A", "[Not Supported]", "", undefined]) expect(parseSmiNumber(s)).toBeNull();
  });
});

describe("parseGpuSample", () => {
  it("1枚目の GPU の行を項目どおりに読む", () => {
    // FULL の並び: util, mem, temp, tlimit, clock, memClock, fan, power, reasons。2行目(2枚目の GPU)は使わない
    const out = "99, 10419, 57, 31, 2287, 14001, 30, 161.24, 0x0000000000000004\r\n1, 2, 3, 4, 5, 6, 7, 8, 0x0\r\n";
    expect(parseGpuSample(out, FULL, 123)).toEqual({
      t: 123, util: 99, mem: 10419, temp: 57, tlimit: 31, clock: 2287, memClock: 14001, fan: 30, power: 161.24, reasons: 4,
    });
  });
  it("古いドライバ向けの項目では、温度の余裕は null", () => {
    expect(parseGpuSample("10, 800, 40, 495, 7001, 0, 36.1, 0x1", BASIC, 1)).toMatchObject({ temp: 40, tlimit: null, fan: 0, reasons: 1 });
  });
  it("空の出力・列が足りない行は null", () => {
    expect(parseGpuSample("\r\n", FULL, 1)).toBeNull();
    expect(parseGpuSample("1, 2, 3", FULL, 1)).toBeNull();
  });
  it("読めない項目だけ null にする", () => {
    expect(parseGpuSample("[N/A], 800, 40, [N/A], 495, 7001, [N/A], 36.1, 0x0", FULL, 1)).toMatchObject({ util: null, tlimit: null, fan: null, mem: 800 });
  });
});

describe("parseGpuInfo", () => {
  it("名前・ドライバ・VRAM・電力上限・最大クロック", () => {
    expect(parseGpuInfo("NVIDIA GeForce RTX 5070 Ti, 610.88, 16303, 300.00, 3090\r\n")).toEqual({
      name: "NVIDIA GeForce RTX 5070 Ti", driver: "610.88", memTotal: 16303, powerLimit: 300, maxClock: 3090,
    });
  });
});

describe("decodeReasons / countReasons", () => {
  it("アイドルなど見なくてよい理由は出さない", () => {
    expect(decodeReasons(0x1)).toEqual([]);
    expect(decodeReasons(null)).toEqual([]);
    expect(decodeReasons(0x4 | 0x20 | 0x1)).toEqual(["電力の上限", "温度(ドライバ)"]);
  });
  it("範囲内で理由ごとの回数を数える", () => {
    const s = (reasons: number | null) => ({ reasons }) as GpuSample;
    expect([...countReasons([s(0x4), s(0x0), s(0x24), s(null)])]).toEqual([["電力の上限", 2], ["温度(ドライバ)", 1]]);
  });
});

describe("summarize", () => {
  it("読めなかった点を除いて最小・平均・最大", () => {
    const s = (temp: number | null) => ({ temp }) as GpuSample;
    expect(summarize([s(50), s(null), s(60), s(70)], (x) => x.temp)).toEqual({ min: 50, avg: 60, max: 70 });
    expect(summarize([s(null)], (x) => x.temp)).toBeNull();
  });
});
