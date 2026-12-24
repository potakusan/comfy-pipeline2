// キューに積んだアイテム(雛形)を、画面で編集できる「項目」に分けて読み書きする。
// 雛形はキューに入れた時点のスナップショットなので、ここでの変更はライブラリのプリセット・変数には及ばない。
import type { LoraEntry, Preset } from "./comfy-types";
import { collectTemplateVariables, SLOT_LABEL, type ItemPresets, type ItemTemplate } from "./item";
import { isCommentLine } from "./prompt";
import { getVariableDef } from "./prompt-variables";

export interface TemplatePart {
  /** 雛形の中での場所。setPart にそのまま渡す */
  key: string;
  /** 種類(身体的特徴・ポーズ・その他・変数 など) */
  slot: string;
  name: string;
  text: string;
  /** true: 1行が1候補で、1枚ごとに抽選する */
  random: boolean;
  negative?: boolean;
}

export interface PartRef {
  /** キューのアイテム */
  id: string;
  key: string;
}

/** 複数のアイテムで同じ内容の項目を1つにまとめたもの。編集すると refs のすべてに反映する */
export interface PartGroup extends Omit<TemplatePart, "key"> {
  refs: PartRef[];
  /** 使っているアイテムの表示名 */
  labels: string[];
}

export interface PartEdit {
  refs: PartRef[];
  /** 画面を開いたときの内容。いまの内容と違う項目は上書きしない */
  from: string;
  text: string;
}

const lines = (text: string) =>
  text
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s && !isCommentLine(s));

/** プリセットを差し替える。キーは physical:0 / count / pose / scene / other:1 */
function mapPreset(t: ItemTemplate, key: string, fn: (p: Preset) => Preset): ItemTemplate {
  const [slot, i] = key.split(":") as [keyof ItemPresets, string | undefined];
  const cur = t.presets[slot];
  if (!cur) return t;
  const next = Array.isArray(cur) ? cur.map((p, n) => (n === Number(i) ? fn(p) : p)) : fn(cur);
  return { ...t, presets: { ...t.presets, [slot]: next } };
}

const trigger = (key: string, lora: LoraEntry): TemplatePart => ({ key, slot: "LoRAのタグ", name: lora.name, text: lora.triggerWords ?? "", random: false });

/** 編集できる項目の一覧。空の項目は出さない(追加プロンプトだけは、タグを足せるよう空でも出す) */
export function listParts(t: ItemTemplate): TemplatePart[] {
  const presets: [string, Preset][] = [
    ...t.presets.physical.map((p, i): [string, Preset] => [`physical:${i}`, p]),
    ...(["count", "pose", "scene"] as const).flatMap((k): [string, Preset][] => (t.presets[k] ? [[k, t.presets[k]]] : [])),
    ...t.presets.other.map((p, i): [string, Preset] => [`other:${i}`, p]),
  ];
  const variables = collectTemplateVariables(t).map((name): TemplatePart => {
    const def = getVariableDef(t.variableDefs, name);
    const random = def.mode === "random";
    const text = random ? (def.candidates ?? []).join("\n") : def.mode === "input" ? t.variableValues[name] || (def.value ?? "") : (def.value ?? "");
    return { key: `var:${name}`, slot: "変数", name: `%%${name}%%`, text, random };
  });
  const optional: TemplatePart[] = [
    ...presets.flatMap(([key, p]) => [
      { key: `preset:${key}`, slot: SLOT_LABEL[p.type], name: p.name, text: p.prompt, random: p.promptMode === "random" },
      ...(p.lora ? [trigger(`presetLora:${key}`, p.lora)] : []),
    ]),
    { key: "variation", slot: "ランダム構図", name: "", text: t.variationTags.join("\n"), random: true },
    ...(t.variableLora ? [trigger("lora", t.variableLora)] : []),
    ...t.fixedLoras.map((l, i) => trigger(`fixedLora:${i}`, l)),
    { key: "fixedTags", slot: "固定プロンプト", name: "", text: t.fixedTags, random: false },
    { key: "negative", slot: "ネガティブ", name: "", text: t.negativePrompt, random: false, negative: true },
  ];
  return [
    { key: "additional", slot: "追加プロンプト", name: "", text: t.additionalLines.join("\n"), random: t.additionalMode === "random" },
    ...variables, // 変数は、値が空でも入力できるよう出す
    ...optional.filter((p) => p.text.trim()),
  ];
}

/** 項目を1つ書き換えた雛形を返す(元の雛形は変えない) */
export function setPart(t: ItemTemplate, key: string, text: string): ItemTemplate {
  const sep = key.indexOf(":");
  const kind = sep < 0 ? key : key.slice(0, sep);
  const rest = sep < 0 ? "" : key.slice(sep + 1);
  switch (kind) {
    case "preset":
      return mapPreset(t, rest, (p) => ({ ...p, prompt: text }));
    case "presetLora":
      return mapPreset(t, rest, (p) => (p.lora ? { ...p, lora: { ...p.lora, triggerWords: text } } : p));
    case "additional":
      return { ...t, additionalLines: lines(text) };
    case "variation":
      return { ...t, variationTags: lines(text) };
    case "lora":
      return t.variableLora ? { ...t, variableLora: { ...t.variableLora, triggerWords: text } } : t;
    case "fixedLora":
      return { ...t, fixedLoras: t.fixedLoras.map((l, i) => (i === Number(rest) ? { ...l, triggerWords: text } : l)) };
    case "fixedTags":
      return { ...t, fixedTags: text };
    case "negative":
      return { ...t, negativePrompt: text };
    case "var": {
      const def = getVariableDef(t.variableDefs, rest);
      if (def.mode === "random") return { ...t, variableDefs: { ...t.variableDefs, [rest]: { ...def, candidates: lines(text) } } };
      // 入力モードは、入力値が空だと既定値に戻るので、既定値もそろえて「空にする」を効かせる
      return {
        ...t,
        variableDefs: { ...t.variableDefs, [rest]: { ...def, value: text } },
        ...(def.mode === "input" ? { variableValues: { ...t.variableValues, [rest]: text } } : {}),
      };
    }
  }
  return t;
}

/** 複数のアイテムの項目を、同じ内容どうしでまとめる。多くのアイテムで共通のものほど先に出す */
export function groupParts(items: { id: string; template: ItemTemplate }[]): PartGroup[] {
  const groups = new Map<string, PartGroup>();
  for (const { id, template } of items) {
    for (const { key, ...part } of listParts(template)) {
      const k = JSON.stringify([part.slot, part.name, part.random, part.text]);
      const g = groups.get(k) ?? { ...part, refs: [], labels: [] };
      g.refs.push({ id, key });
      if (!g.labels.includes(template.label)) g.labels.push(template.label);
      groups.set(k, g);
    }
  }
  return [...groups.values()].sort((a, b) => b.refs.length - a.refs.length);
}

/** 1つのアイテムに当てはまる編集を適用する。開いたあとに内容が変わっていた項目は飛ばして数える */
export function applyEdits(id: string, template: ItemTemplate, edits: PartEdit[]): { template: ItemTemplate; applied: number } {
  const current = new Map(listParts(template).map((p) => [p.key, p.text]));
  let next = template;
  let applied = 0;
  for (const e of edits) {
    for (const ref of e.refs) {
      if (ref.id !== id || current.get(ref.key) !== e.from) continue;
      next = setPart(next, ref.key, e.text);
      applied++;
    }
  }
  return { template: next, applied };
}
