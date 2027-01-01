import fs from "fs";
import path from "path";
import sharp from "sharp";
import { getOutputDir, safePath } from "./env";
import { UserError } from "./http";
import { averageBlocks, strokeRegion, type MosaicEdit, type MosaicStroke } from "@/lib/comfy/mosaic-path";

/** 画像の中身が変わったかを見分ける印 */
export const imageVersion = (st: fs.Stats): string => `${Math.round(st.mtimeMs)}-${st.size}`;
const versionOf = (file: string) => imageVersion(fs.statSync(file));

/** 手動保存でできた今の中身が、どの版から続いているか・どの編集を含むか。同じ画面からの続きの保存と再送を見分ける */
interface Lineage {
  version: string;
  from: Set<string>;
  applied: Set<string>;
}
const g = globalThis as unknown as { __cpMosaicLineage?: Map<string, Lineage>; __cpMosaicSaving?: Map<string, Promise<unknown>> };
const lineages = (g.__cpMosaicLineage ??= new Map());
const saving = (g.__cpMosaicSaving ??= new Map());

function mosaicFile(relPath: string): string {
  const full = safePath(getOutputDir(), relPath);
  if (!full || !fs.existsSync(full)) throw new UserError("画像が見つかりません");
  if (path.basename(path.dirname(full)) !== "mosaic") throw new UserError("mosaic/ の中の画像だけ保存できます");
  return full;
}

/** 一時ファイル経由で置き換え、今の版から続いていることを記録する */
function replaceFile(full: string, bytes: Buffer, editIds: string[], base?: string): void {
  const before = versionOf(full);
  const prev = lineages.get(full);
  const current = prev?.version === before ? prev : null;
  const tmp = `${full}.tmp-${Date.now()}`;
  fs.writeFileSync(tmp, bytes);
  fs.renameSync(tmp, full);
  lineages.set(full, {
    version: versionOf(full),
    from: new Set([...(current?.from ?? []), before, ...(base ? [base] : [])]),
    applied: new Set([...(current?.applied ?? []), ...editIds]),
  });
}

/** 画面で作った画像で、mosaic/ の既存ファイルを上書きする(保存済みの線を取り消したとき用。mosaic/ の外は不可)。 */
export function overwriteMosaicFile(relPath: string, bytes: Buffer, base?: string): void {
  replaceFile(mosaicFile(relPath), bytes, [], base);
}

async function applyStroke(data: Buffer, width: number, height: number, stroke: MosaicStroke): Promise<void> {
  const r = strokeRegion(stroke, width, height);
  if (!r) return;
  const region = Buffer.alloc(r.w * r.h * 4);
  for (let y = 0; y < r.h; y++) data.copy(region, y * r.w * 4, ((r.y + y) * width + r.x) * 4, ((r.y + y) * width + r.x + r.w) * 4);
  averageBlocks(region, r.w, r.h, stroke.block);

  // 囲んだ形のマスク(縁はなめらか)
  const pts: string[] = [];
  for (let i = 0; i < stroke.points.length; i += 2) pts.push(`${stroke.points[i] - r.x},${stroke.points[i + 1] - r.y}`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${r.w}" height="${r.h}"><polygon fill="#fff" points="${pts.join(" ")}"/></svg>`;
  const mask = await sharp(Buffer.from(svg), { unlimited: true }).ensureAlpha().extractChannel(3).raw().toBuffer();

  for (let y = 0; y < r.h; y++) {
    for (let x = 0; x < r.w; x++) {
      const a = mask[y * r.w + x] / 255;
      if (a === 0) continue;
      const to = ((r.y + y) * width + r.x + x) * 4;
      const from = (y * r.w + x) * 4;
      for (let c = 0; c < 4; c++) data[to + c] = Math.round(region[from + c] * a + data[to + c] * (1 - a));
    }
  }
}

async function applyEdits(relPath: string, base: string, edits: MosaicEdit[]): Promise<void> {
  const full = mosaicFile(relPath);
  const version = versionOf(full);
  const lineage = lineages.get(full);
  const current = lineage?.version === version ? lineage : null;
  const changed = () => new UserError("編集を始めたあとに、画像が別のものに変わっています。開き直して、なぞり直してください");
  if (base !== version && !current?.from.has(base)) throw changed();
  const rest = edits.filter((e) => !current?.applied.has(e.id));
  if (rest.length === 0) return;

  const ext = path.extname(full).slice(1).toLowerCase();
  if (!["png", "jpg", "jpeg", "webp"].includes(ext)) throw new UserError("この画像形式は手動編集の保存に対応していません");

  const { data, info } = await sharp(fs.readFileSync(full)).rotate().toColourspace("srgb").ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (const e of rest) for (const s of e.strokes) await applyStroke(data, info.width, info.height, s);
  const img = sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } });
  // リリースに入る画像なので、ファイルサイズを優先して品質95(画面側で作っていたときと同じ)にとどめる
  const out = ext === "png" ? img.png() : ext === "webp" ? img.webp({ quality: 95 }) : img.removeAlpha().jpeg({ quality: 95 });
  const bytes = await out.toBuffer();
  if (!fs.existsSync(full) || versionOf(full) !== version) throw changed(); // 作っている間に差し替わった
  replaceFile(full, bytes, rest.map((e) => e.id));
}

/**
 * なぞった線(座標)を受け取り、mosaic/ の画像にモザイクをかけて保存する。
 * base は編集を始めたときの画像の版。別の画像に差し替わっていたら、違う絵に線を当てないよう断る。
 */
export async function applyMosaicEdits(relPath: string, base: string, edits: MosaicEdit[]): Promise<void> {
  const key = mosaicFile(relPath);
  const prev = saving.get(key) ?? Promise.resolve();
  const run = prev.catch(() => {}).then(() => applyEdits(relPath, base, edits)); // 同じ画像への保存は1つずつ
  saving.set(key, run);
  try {
    await run;
  } finally {
    if (saving.get(key) === run) saving.delete(key);
  }
}
