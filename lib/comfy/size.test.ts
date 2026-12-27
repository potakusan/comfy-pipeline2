import { describe, expect, it } from "vitest";
import { isValidSize, pickSize, planSizes } from "./size";

const base = { width: 960, height: 1600 };
const pool = [
  { width: 1024, height: 1024 },
  { width: 1536, height: 1136 },
];

describe("pickSize", () => {
  it("ランダムがオフなら、候補があっても設定の解像度", () => {
    expect(pickSize({ ...base, randomSize: false, sizePool: pool })).toEqual(base);
  });
  it("ランダムがオンなら、候補の中から選ぶ", () => {
    const s = { ...base, randomSize: true, sizePool: pool };
    expect(pickSize(s, undefined, () => 0)).toEqual(pool[0]);
    expect(pickSize(s, undefined, () => 0.99)).toEqual(pool[1]);
  });
  it("やり直しは、前回の解像度のまま", () => {
    expect(pickSize({ ...base, randomSize: true, sizePool: pool }, { width: 832, height: 1216 })).toEqual({ width: 832, height: 1216 });
  });
  it("候補が空なら、設定の解像度", () => {
    expect(pickSize({ ...base, randomSize: true, sizePool: [] })).toEqual(base);
  });
});

describe("planSizes", () => {
  const s = { randomSize: true, sizePool: pool };
  it("割り切れる枚数なら、等分する", () => {
    const plan = planSizes(s, 6)!;
    expect(plan).toHaveLength(6);
    for (const size of pool) expect(plan.filter((p) => p === size)).toHaveLength(3);
  });
  it("割り切れない枚数・ランダムがオフなら、並びは作らない", () => {
    expect(planSizes(s, 5)).toBeUndefined();
    expect(planSizes({ ...s, randomSize: false }, 6)).toBeUndefined();
  });
});

describe("isValidSize", () => {
  it("8の倍数で 256〜4096 の整数だけ通す", () => {
    expect(isValidSize({ width: 832, height: 1216 })).toBe(true);
    expect(isValidSize({ width: 833, height: 1216 })).toBe(false);
    expect(isValidSize({ width: 128, height: 1216 })).toBe(false);
    expect(isValidSize({ width: 8192, height: 1216 })).toBe(false);
  });
});
