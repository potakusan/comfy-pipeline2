import type { Size } from "./comfy-types";

export interface SizePreset extends Size {
  label: string;
}

/** 一覧のファイル(size-presets.json)が無いときの初期値。v1 の SIZE_PRESETS と揃える。 */
export const DEFAULT_SIZE_PRESETS: SizePreset[] = [
  { label: "横長", width: 1536, height: 1136 },
  { label: "正方形", width: 1024, height: 1024 },
  { label: "4:3", width: 1536, height: 1152 },
  { label: "3:4", width: 1152, height: 1536 },
  { label: "縦長", width: 960, height: 1600 },
];

export const sameSize = (a: Size, b: Size) => a.width === b.width && a.height === b.height;

export const sizeKey = (s: Size) => `${s.width}x${s.height}`;

const validSide = (n: unknown) => Number.isInteger(n) && (n as number) >= 256 && (n as number) <= 4096 && (n as number) % 8 === 0;

export const isValidSize = (s: unknown): s is Size => !!s && validSide((s as Size).width) && validSide((s as Size).height);

/** 枚数が候補の数で割り切れるときの、等分した解像度の並び(順番は混ぜる)。割り切れなければ undefined(1枚ごとに抽選)。 */
export function planSizes(settings: { randomSize?: boolean; sizePool?: Size[] }, count: number, rng: () => number = Math.random): Size[] | undefined {
  const pool = settings.randomSize ? (settings.sizePool ?? []) : [];
  if (!pool.length || count % pool.length !== 0) return undefined;
  const plan = Array.from({ length: count }, (_, i) => pool[i % pool.length]);
  for (let i = plan.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [plan[i], plan[j]] = [plan[j], plan[i]];
  }
  return plan;
}

/** 1枚分の解像度。keep はやり直しで引き継ぐ値。ランダムがオフ・候補が空なら設定の幅と高さ。 */
export function pickSize(settings: Size & { randomSize?: boolean; sizePool?: Size[] }, keep?: Size, rng: () => number = Math.random): Size {
  const pool = settings.randomSize ? (settings.sizePool ?? []) : [];
  const s = keep ?? (pool.length ? pool[Math.floor(rng() * pool.length)] : settings);
  return { width: s.width, height: s.height };
}

/** 解像度(sizeKey)ごとの枚数 */
export type SizeCounts = Record<string, number>;

/** sizes のうち、まだ1枚も無い解像度 */
export const missingSizes = (counts: SizeCounts, sizes: Size[]): Size[] => sizes.filter((s) => !counts[sizeKey(s)]);
