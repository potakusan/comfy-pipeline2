import { describe, expect, it } from "vitest";
import type { GenerationSettings } from "./comfy-types";
import { buildWorkflow } from "./workflow-builder";

const settings: GenerationSettings = { checkpoint: "c", upscaleModel: "u", upscaleSteps: 10, width: 64, height: 64, randomizeSeed: true, seed: 0, steps: 8, cfg: 3, sampler: "euler", scheduler: "karras", denoise: 0.9 };
const denoiseOf = (s: GenerationSettings) => {
  const wf = buildWorkflow({ settings: s, loras: [], positivePrompt: "", negativePrompt: "", outputPrefix: "x" }).workflow as Record<string, { inputs: { denoise?: number } }>;
  return [wf.ksamp?.inputs.denoise, wf.ksamp2?.inputs.denoise];
};

describe("denoise", () => {
  it("本体とアップスケール後で、それぞれの設定値を使う", () => {
    expect(denoiseOf({ ...settings, upscaleDenoise: 0.3 })).toEqual([0.9, 0.3]);
  });
  it("値の記録がない古い設定では、これまでどおり 0.5", () => {
    expect(denoiseOf(settings)).toEqual([0.9, 0.5]);
  });
});
