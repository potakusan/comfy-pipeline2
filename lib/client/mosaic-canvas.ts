// comfy-pipeline(v1) の lib/mosaic-canvas.ts と同じ見た目で、なぞった範囲だけをブロック平均でモザイク化する(手動調整用)。
// 範囲とブロックの計算は、PC 側の保存(lib/server/mosaic-strokes.ts)と共有する。
import { averageBlocks, strokeRegion, type MosaicStroke } from "@/lib/comfy/mosaic-path";

/** automosaic.py の自動サイズ式と同じ（長辺÷100、最小4px、長辺400px未満は4px固定）。
 *  手動編集エディタの初期モザイクサイズを一括AI処理のデフォルトと揃えるために使う。 */
export function computeAutoMosaicSize(longSide: number): number {
  if (longSide < 400) return 4;
  return Math.max(4, Math.round(longSide / 100));
}

/**
 * なぞって囲んだ閉じたパスの内側だけをブロック平均モザイクで塗りつぶす（投げ縄選択と同じ操作感）。
 * ブロック境界は画像座標(0,0)基準の絶対グリッドにスナップするため、重ねて囲んでも継ぎ目がずれない。
 *
 * ブロック単位で「中心点が内側か」を判定する方式だと、境界をまたぐブロックが丸ごと
 * 採用/棄却されるため、はみ出しと隙間が同時に発生する。そこで一旦バウンディングボックス
 * 全体を隙間なくフルにモザイク化した作業用canvasを作り、なぞったパス自体をマスクとして
 * destination-in合成することでパスの形状にピクセル単位（アンチエイリアス込み）で
 * クリップする。
 */
export function applyMosaicToPath(ctx: CanvasRenderingContext2D, stroke: MosaicStroke): void {
  const r = strokeRegion(stroke, ctx.canvas.width, ctx.canvas.height);
  if (!r) return;

  // 1. バウンディングボックス全体を隙間なくブロック平均で塗った作業用canvasを作る
  const work = document.createElement("canvas");
  work.width = r.w;
  work.height = r.h;
  const workCtx = work.getContext("2d");
  if (!workCtx) return;
  const imageData = ctx.getImageData(r.x, r.y, r.w, r.h);
  averageBlocks(imageData.data, r.w, r.h, stroke.block);
  workCtx.putImageData(imageData, 0, 0);

  // 2. なぞったパス(作業用canvasのローカル座標へ平行移動)でマスクし、パス外側を透明にする
  const { points } = stroke;
  workCtx.globalCompositeOperation = "destination-in";
  workCtx.fillStyle = "#000";
  workCtx.beginPath();
  workCtx.moveTo(points[0] - r.x, points[1] - r.y);
  for (let i = 2; i < points.length; i += 2) workCtx.lineTo(points[i] - r.x, points[i + 1] - r.y);
  workCtx.closePath();
  workCtx.fill();

  // 3. マスク済みモザイクを元のcanvasへ重ねる(パス外側は透明なので元画像がそのまま残る)
  ctx.drawImage(work, r.x, r.y);
}

/**
 * 保存時のcanvas.toBlobに渡すMIMEタイプを拡張子から決定する。
 * canvas.toBlobがネイティブに再エンコードできるのはpng/jpeg/webpのみで、
 * gif/avif等はサポート対象外のtypeを渡しても黙ってpngにフォールバックしてしまい、
 * 拡張子はgif/avifのままpngバイト列で上書きされる（拡張子と内容の不一致）。
 * それを防ぐため、対応外の拡張子はnullを返し呼び出し側で保存を止める。
 */
export function mimeFromExt(filename: string): string | null {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "png") return "image/png";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "webp") return "image/webp";
  return null;
}
