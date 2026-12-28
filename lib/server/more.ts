import fs from "fs";
import path from "path";
import { getOutputDir, IMAGE_EXT, safePath } from "./env";
import { getPoseGroup } from "@/lib/comfy/group";
import type { ImageMetadata } from "@/lib/comfy/comfy-types";
import type { ItemTemplate } from "@/lib/comfy/item";
import { sizeKey, type SizeCounts } from "@/lib/comfy/size";

/**
 * 「このプリセットをあと n 枚」: 同じ接頭辞(プリセット名)の画像から、元の構成を探す。
 * v2 の画像は雛形(template)を、v1 の画像は生成レシピ(recipe)を持つ。どちらも無い画像は、
 * 同じプロンプトで別シードにするしかない(ランダム部分は引き直せない)。
 */
export interface MoreSource {
  meta: ImageMetadata;
  filename: string;
  /** null = 雛形を作れない(同じプロンプト・別シードで作る) */
  template: ItemTemplate | null;
}

const natural = (a: string, b: string) => a.localeCompare(b, "ja", { numeric: true });

export function templateFromMeta(meta: ImageMetadata, label: string): ItemTemplate | null {
  if (!meta.settings) return null;
  if (meta.template) {
    // meta.settings の幅と高さは「この1枚」の解像度(抽選・解像度の追加で変わる)なので、元の設定の値に戻す
    const { width, height } = meta.template.settings;
    return { ...meta.template, label, settings: { ...meta.settings, width, height, randomizeSeed: true } };
  }
  const r = meta.recipe;
  if (!r) return null;
  return {
    label,
    loraName: meta.loraName,
    variableLora: r.variableLora,
    fixedLoras: r.fixedLoras,
    fixedTags: r.fixedTags,
    presets: {
      physical: r.presets.selectedPhysicals,
      count: r.presets.selectedCount,
      pose: r.presets.selectedPose,
      scene: r.presets.selectedScene,
      other: r.presets.selectedOthers,
    },
    additionalLines: r.additionalPrompt.lines,
    additionalMode: r.additionalPrompt.mode,
    variationTags: r.variationTags,
    negativePrompt: r.negativePrompt ?? meta.negativePrompt ?? "",
    settings: { ...meta.settings, randomizeSeed: true },
    variableDefs: r.variableDefs,
    // 入力モードの変数は前回の値を引き継ぐ(ランダム・固定の変数は定義どおり)
    variableValues: meta.bindings ?? r.variableInputValues ?? {},
  };
}

export function findMoreSource(folder: string, group: string): MoreSource | null {
  const dir = safePath(getOutputDir(), folder);
  if (!dir || !fs.existsSync(dir)) return null;
  const files = fs
    .readdirSync(dir)
    .filter((f) => IMAGE_EXT.test(f) && getPoseGroup(f) === group)
    .sort(natural)
    .reverse(); // いちばん新しい画像から探す
  let fallback: MoreSource | null = null;
  for (const filename of files) {
    let meta: ImageMetadata;
    try {
      meta = JSON.parse(fs.readFileSync(path.join(dir, `${filename}.json`), "utf8")) as ImageMetadata;
    } catch {
      continue;
    }
    if (!meta.settings || meta.mode !== "normal") continue; // カップルモードは対象外
    const template = templateFromMeta(meta, group);
    if (template) return { meta, filename, template };
    fallback ??= { meta, filename, template: null };
  }
  return fallback;
}

/** 構成が残っていない画像の雛形: 確定済みのプロンプトと LoRA をそのまま使う(変わるのは seed だけ) */
export function frozenTemplate(meta: ImageMetadata, label: string): ItemTemplate {
  return {
    label,
    loraName: meta.loraName,
    variableLora: null,
    // トリガーワードは確定済みのプロンプトに入っているので、二重に足さない
    fixedLoras: (meta.loras ?? []).map((l) => ({ ...l, triggerWords: "" })),
    fixedTags: meta.positivePrompt,
    presets: { physical: [], count: null, pose: null, scene: null, other: [] },
    additionalLines: [],
    additionalMode: "all",
    variationTags: [],
    negativePrompt: meta.negativePrompt ?? "",
    settings: { ...meta.settings!, randomizeSeed: true },
    variableDefs: {},
    variableValues: {},
  };
}

export interface GroupSizes {
  group: string;
  /** 解像度ごとの枚数(メタデータが残っている画像だけ) */
  counts: SizeCounts;
  /** 追加で生成できる(生成設定が残っている通常モードの画像がある) */
  available: boolean;
}

/** フォルダの中を、プリセット(ファイル名の接頭辞)ごと・解像度ごとに数える。フォルダが無ければ null */
export function scanFolderSizes(folder: string): GroupSizes[] | null {
  const outputDir = getOutputDir();
  const dir = folder ? safePath(outputDir, folder) : null;
  if (!dir || dir === path.resolve(outputDir) || !fs.existsSync(dir)) return null;
  const groups = new Map<string, GroupSizes>();
  for (const f of fs.readdirSync(dir).sort(natural)) {
    if (!IMAGE_EXT.test(f) || f.startsWith("__regen_")) continue;
    const group = getPoseGroup(f);
    const g = groups.get(group) ?? { group, counts: {}, available: false };
    groups.set(group, g);
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, `${f}.json`), "utf8")) as ImageMetadata;
      if (!meta.settings) continue;
      const key = sizeKey(meta.settings);
      g.counts[key] = (g.counts[key] ?? 0) + 1;
      if (meta.mode === "normal") g.available = true;
    } catch {
      // メタデータの無い画像は数えられない
    }
  }
  return [...groups.values()];
}
