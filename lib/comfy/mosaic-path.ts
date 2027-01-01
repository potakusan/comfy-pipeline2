/**
 * なぞって囲んだ範囲のモザイクの計算。画面(canvas)と PC 側(sharp)の両方が同じものを使い、
 * 座標だけを送っても、画面で見たとおりの範囲・粗さ・マス目で保存されるようにする。
 */
export interface MosaicStroke {
  /** 囲んだ線の座標(画像のピクセル単位の整数)。[x0, y0, x1, y1, …] */
  points: number[];
  /** モザイクの粗さ(px) */
  block: number;
}

/** 1回の保存で送る分。id は、応答が届かず再送したときに二重にかけないための印 */
export interface MosaicEdit {
  id: string;
  strokes: MosaicStroke[];
}

export const MAX_BLOCK = 400;
const MAX_VALUES = 200_000;

/** 座標を整数に丸め、同じ点の繰り返しを除く */
export function toStroke(points: { x: number; y: number }[], block: number): MosaicStroke {
  const out: number[] = [];
  for (const p of points) {
    const x = Math.round(p.x);
    const y = Math.round(p.y);
    if (out.length === 0 || out[out.length - 2] !== x || out[out.length - 1] !== y) out.push(x, y);
  }
  return { points: out, block };
}

export function isStroke(v: unknown): v is MosaicStroke {
  const s = v as MosaicStroke | null;
  return (
    !!s && Number.isInteger(s.block) && s.block >= 1 && s.block <= MAX_BLOCK &&
    Array.isArray(s.points) && s.points.length >= 6 && s.points.length % 2 === 0 && s.points.length <= MAX_VALUES &&
    s.points.every((n) => Number.isInteger(n) && Math.abs(n) < 1_000_000)
  );
}

/**
 * 囲んだ線を覆う四角形。ブロック境界は画像座標(0,0)基準の絶対グリッドにスナップするため、
 * 重ねて囲んでも継ぎ目がずれない。画像の外だけなら null。
 */
export function strokeRegion({ points, block }: MosaicStroke, width: number, height: number): { x: number; y: number; w: number; h: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < points.length; i += 2) {
    minX = Math.min(minX, points[i]);
    maxX = Math.max(maxX, points[i]);
    minY = Math.min(minY, points[i + 1]);
    maxY = Math.max(maxY, points[i + 1]);
  }
  const x = Math.max(0, Math.floor(minX / block) * block);
  const y = Math.max(0, Math.floor(minY / block) * block);
  const w = Math.min(width, Math.ceil(maxX / block) * block) - x;
  const h = Math.min(height, Math.ceil(maxY / block) * block) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/** RGBA の画素列(w×h)を、隙間なくブロック平均で塗りつぶす */
export function averageBlocks(data: Uint8Array | Uint8ClampedArray, w: number, h: number, block: number): void {
  for (let by = 0; by < h; by += block) {
    for (let bx = 0; bx < w; bx += block) {
      const bw = Math.min(block, w - bx);
      const bh = Math.min(block, h - by);
      const sum = [0, 0, 0, 0];
      for (let y = by; y < by + bh; y++) {
        for (let x = bx; x < bx + bw; x++) for (let c = 0; c < 4; c++) sum[c] += data[(y * w + x) * 4 + c];
      }
      const avg = sum.map((s) => Math.round(s / (bw * bh)));
      for (let y = by; y < by + bh; y++) {
        for (let x = bx; x < bx + bw; x++) for (let c = 0; c < 4; c++) data[(y * w + x) * 4 + c] = avg[c];
      }
    }
  }
}
