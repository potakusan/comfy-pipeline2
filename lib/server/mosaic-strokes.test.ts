import fs from "fs";
import os from "os";
import path from "path";
import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { toStroke } from "@/lib/comfy/mosaic-path";

const out = fs.mkdtempSync(path.join(os.tmpdir(), "cp2-strokes-"));
process.env.OUTPUT_DIR = out;
const { applyMosaicEdits, imageVersion, overwriteMosaicFile } = await import("./mosaic-strokes");

const REL = "a_release/mosaic/x_mosaic.png";
const full = path.join(out, REL);
const version = () => imageVersion(fs.statSync(full));
const W = 64;
const pixels = () => sharp(fs.readFileSync(full)).ensureAlpha().raw().toBuffer();
const at = (d: Buffer, x: number, y: number) => [...d.subarray((y * W + x) * 4, (y * W + x) * 4 + 3)];
const square = (x: number, y: number, size: number, block = 8) => toStroke([{ x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size }], block);

beforeEach(async () => {
  fs.mkdirSync(path.dirname(full), { recursive: true });
  // 1px ごとの白黒の縞。モザイクがかかった所だけ灰色になる
  const raw = Buffer.alloc(W * W * 3, 0);
  for (let i = 0; i < W * W; i++) if (i % 2) raw.fill(255, i * 3, i * 3 + 3);
  fs.writeFileSync(full, await sharp(raw, { raw: { width: W, height: W, channels: 3 } }).png().toBuffer());
});
afterAll(() => fs.rmSync(out, { recursive: true, force: true }));

describe("applyMosaicEdits", () => {
  it("囲んだ中だけにモザイクをかけ、外は1画素も変えない", async () => {
    const before = await pixels();
    await applyMosaicEdits(REL, version(), [{ id: "1", strokes: [square(16, 16, 16)] }]);
    const after = await pixels();
    expect(at(after, 20, 20)).toEqual([128, 128, 128]);
    expect(at(after, 21, 20)).toEqual([128, 128, 128]);
    for (const [x, y] of [[15, 20], [32, 20], [20, 15], [20, 32], [50, 50]]) expect(at(after, x, y)).toEqual(at(before, x, y));
  });

  it("同じ画面から続けて保存でき、再送では二重にかけない", async () => {
    const base = version();
    const first = { id: "1", strokes: [square(0, 0, 16)] };
    await applyMosaicEdits(REL, base, [first]);
    const v1 = version();
    await applyMosaicEdits(REL, base, [first]);
    expect(version()).toBe(v1);
    await Promise.all([applyMosaicEdits(REL, base, [first, { id: "2", strokes: [square(32, 32, 16)] }]), applyMosaicEdits(REL, base, [{ id: "3", strokes: [square(48, 0, 16)] }])]);
    const d = await pixels();
    for (const [x, y] of [[4, 4], [40, 40], [56, 4]]) expect(at(d, x, y)).toEqual([128, 128, 128]);
  });

  it("別の画像に差し替わっていたら断る。画面から画像ごと保存したあとは続けられる", async () => {
    const base = version();
    const other = await sharp({ create: { width: W, height: W, channels: 3, background: "red" } }).png().toBuffer();
    fs.writeFileSync(full, other);
    await expect(applyMosaicEdits(REL, base, [{ id: "1", strokes: [square(0, 0, 16)] }])).rejects.toThrow("別のもの");
    expect(fs.readFileSync(full).equals(other)).toBe(true);
    overwriteMosaicFile(REL, other, base);
    await applyMosaicEdits(REL, base, [{ id: "1", strokes: [square(0, 0, 16)] }]);
  });

  it("mosaic/ の外は断る", async () => {
    await expect(applyMosaicEdits("a_release/x.png", "v", [])).rejects.toThrow();
  });
});
