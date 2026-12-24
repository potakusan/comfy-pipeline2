import { describe, expect, it } from "vitest";
import type { Preset, PresetType } from "./comfy-types";
import { renderItem, type ItemTemplate } from "./item";
import { applyEdits, groupParts, listParts, setPart } from "./template-parts";

const p = (type: PresetType, name: string, prompt: string, random = false): Preset => ({ id: name, name, type, prompt, promptMode: random ? "random" : "all" });
const base: ItemTemplate = {
  label: "A",
  loraName: "x",
  variableLora: { name: "x", strength: 1, clipStrength: 1, triggerWords: "x girl" },
  fixedLoras: [],
  fixedTags: "masterpiece",
  presets: { physical: [], count: null, pose: p("pose", "座る", "sitting"), scene: null, other: [p("other", "ランダム表情", "smile\nangry", true)] },
  additionalLines: ["%%cloth%%", "%%mood%%"],
  additionalMode: "all",
  variationTags: [],
  negativePrompt: "bad",
  settings: { checkpoint: "c", upscaleModel: "", upscaleSteps: 0, width: 1, height: 1, randomizeSeed: true, seed: 0, steps: 1, cfg: 1, sampler: "", scheduler: "", denoise: 1 },
  variableDefs: { cloth: { name: "cloth", mode: "input", value: "dress" }, mood: { name: "mood", mode: "random", candidates: ["calm", "tense"] } },
  variableValues: { cloth: "black swimsuit" },
};

describe("setPart", () => {
  it("どの項目も、書き換えた内容がそのまま読め、元の雛形は変わらない", () => {
    const before = JSON.stringify(base);
    for (const part of listParts(base)) {
      const next = listParts(setPart(base, part.key, "zzz")).find((x) => x.key === part.key);
      expect(next?.text, part.key).toBe("zzz");
    }
    expect(JSON.stringify(base)).toBe(before);
  });
  it("ランダム表情・変数の変更が、生成されるプロンプトに反映される", () => {
    const t = setPart(setPart(setPart(base, "preset:other:0", "crying"), "var:cloth", ""), "var:mood", "happy\n\n");
    const { positive } = renderItem(t);
    expect(positive).toContain("crying");
    expect(positive).toContain("happy");
    expect(positive).not.toMatch(/smile|angry|swimsuit|dress/);
  });
});

describe("groupParts / applyEdits", () => {
  const other: ItemTemplate = { ...base, label: "B", presets: { ...base.presets, pose: p("pose", "立つ", "standing") } };
  const items = [{ id: "a", template: base }, { id: "b", template: other }];

  it("同じ内容の項目は1つにまとまり、違うものは分かれる", () => {
    const g = groupParts(items);
    expect(g.find((x) => x.name === "ランダム表情")?.refs.map((r) => r.id)).toEqual(["a", "b"]);
    expect(g.filter((x) => x.slot === "ポーズ").map((x) => x.labels)).toEqual([["A"], ["B"]]);
  });
  it("対象のアイテムだけを変え、開いたあとに変わった項目は上書きしない", () => {
    const refs = [{ id: "a", key: "preset:other:0" }];
    expect(applyEdits("a", base, [{ refs, from: "smile\nangry", text: "crying" }])).toMatchObject({ applied: 1, template: { presets: { other: [{ prompt: "crying" }] } } });
    expect(applyEdits("b", other, [{ refs, from: "smile\nangry", text: "crying" }])).toEqual({ applied: 0, template: other });
    expect(applyEdits("a", base, [{ refs, from: "old", text: "crying" }])).toEqual({ applied: 0, template: base });
  });
});
