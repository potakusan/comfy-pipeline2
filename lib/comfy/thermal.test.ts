import { describe, expect, it } from "vitest";
import { clockCapTarget, DEFAULT_THERMAL, nextCooling, normalizeThermal, parseClockTasks, parseGpuTemps } from "./thermal";

const s = { enabled: true, pauseAt: 68, resumeAt: 63, clockCapMhz: null };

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
    expect(normalizeThermal({ pauseAt: 200, resumeAt: Number.NaN, enabled: false })).toMatchObject({ enabled: false, pauseAt: 90, resumeAt: DEFAULT_THERMAL.resumeAt });
    expect(normalizeThermal({ pauseAt: 66.6 }).pauseAt).toBe(67);
  });
  it("クロック上限は null(上限なし)を残し、数値でなければ既定値", () => {
    expect(normalizeThermal({ clockCapMhz: null }).clockCapMhz).toBeNull();
    expect(normalizeThermal({ clockCapMhz: 2100 }).clockCapMhz).toBe(2100);
    expect(normalizeThermal({}).clockCapMhz).toBe(DEFAULT_THERMAL.clockCapMhz);
  });
});

describe("clockCapTarget", () => {
  it("生成中は設定の上限、止まってすぐは今のまま、しばらくたつと解除", () => {
    expect(clockCapTarget(true, 0, 2300, 30_000)).toBe(2300);
    expect(clockCapTarget(true, 0, null, 30_000)).toBeNull();
    expect(clockCapTarget(false, 5_000, 2300, 30_000)).toBe("keep");
    expect(clockCapTarget(false, 30_000, 2300, 30_000)).toBeNull();
  });
});

describe("parseClockTasks", () => {
  it("登録済みの上限と解除タスクを拾う", () => {
    const out = [
      String.raw`"\ComfyPipeline GPU Clock Cap 2500","N/A","Ready"`,
      String.raw`"\ComfyPipeline GPU Clock Cap 1900","N/A","Ready"`,
      String.raw`"\ComfyPipeline GPU Clock Reset","N/A","Ready"`,
      String.raw`"\OneDrive Standalone Update Task","2026/12/10 1:00:00","Ready"`,
    ].join("\r\n");
    expect(parseClockTasks(out)).toEqual({ caps: [1900, 2500], reset: true });
  });
  it("未登録なら空", () => {
    expect(parseClockTasks(String.raw`"\OneDrive Standalone Update Task","N/A","Ready"`)).toEqual({ caps: [], reset: false });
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
