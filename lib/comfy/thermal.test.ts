import { describe, expect, it } from "vitest";
import { DEFAULT_THERMAL, nextCooling, normalizeThermal, parseGpuTemps } from "./thermal";

const s = { enabled: true, pauseAt: 68, resumeAt: 63 };

describe("nextCooling", () => {
  it("休憩する温度に達したら休み、再開の温度まで下がるまで休んだまま", () => {
    const temps = [60, 67, 68, 70, 66, 64, 63, 65, 67];
    const states: boolean[] = [];
    let cooling = false;
    for (const t of temps) states.push((cooling = nextCooling(cooling, t, s)));
    expect(states).toEqual([false, false, true, true, true, true, false, false, false]);
  });
  it("オフのとき・温度が取れないときは休まない", () => {
    expect(nextCooling(true, 80, { ...s, enabled: false })).toBe(false);
    expect(nextCooling(true, null, s)).toBe(false);
  });
});

describe("normalizeThermal", () => {
  it("足りない値は既定値で埋める", () => {
    expect(normalizeThermal({})).toEqual(DEFAULT_THERMAL);
  });
  it("再開の温度は、休憩する温度より低くする", () => {
    expect(normalizeThermal({ pauseAt: 65, resumeAt: 70 })).toMatchObject({ pauseAt: 65, resumeAt: 64 });
  });
  it("範囲外・数値でない値を直す", () => {
    expect(normalizeThermal({ pauseAt: 200, resumeAt: Number.NaN, enabled: false })).toEqual({ enabled: false, pauseAt: 90, resumeAt: DEFAULT_THERMAL.resumeAt });
    expect(normalizeThermal({ pauseAt: 66.6 }).pauseAt).toBe(67);
  });
});

describe("parseGpuTemps", () => {
  it("複数の GPU なら高いほう", () => {
    expect(parseGpuTemps("58\r\n71\r\n")).toBe(71);
  });
  it("読めなければ null", () => {
    expect(parseGpuTemps("")).toBeNull();
    expect(parseGpuTemps("[N/A]\n")).toBeNull();
  });
});
