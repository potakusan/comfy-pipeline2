import { NextRequest, NextResponse } from "next/server";
import { readSettings, readThermal, writeSettings, writeThermal } from "@/lib/server/store";
import { readGpuTemp } from "@/lib/server/thermal";
import { clockCapStatus, retryClockCapNow } from "@/lib/server/gpu-clock";
import { listNodeOptions } from "@/lib/server/comfy";
import { fail, UserError } from "@/lib/server/http";
import { readSizePresets } from "@/lib/server/library";
import { isValidSize } from "@/lib/comfy/size";
import type { GenerationSettings } from "@/lib/comfy/comfy-types";
import type { ThermalSettings } from "@/lib/comfy/thermal";

export const dynamic = "force-dynamic";

const EDITABLE: (keyof GenerationSettings)[] = [
  "checkpoint",
  "upscaleModel",
  "upscaleSteps",
  "steps",
  "cfg",
  "denoise",
  "upscaleDenoise",
  "sampler",
  "scheduler",
  "width",
  "height",
  "randomSize",
  "sizePool",
];

/** 現在の生成設定・GPU の温度で休憩する設定と、ComfyUI が持つ選択肢(モデル・サンプラー)。選択肢は取れなくても設定自体は返す。 */
export async function GET() {
  const settings = readSettings();
  const options = { checkpoints: [] as string[], upscalers: [] as string[], samplers: [] as string[], schedulers: [] as string[] };
  let warning: string | undefined;
  try {
    [options.checkpoints, options.upscalers, options.samplers, options.schedulers] = await Promise.all([
      listNodeOptions("CheckpointLoaderSimple", "ckpt_name"),
      listNodeOptions("UpscaleModelLoader", "model_name"),
      listNodeOptions("KSampler", "sampler_name"),
      listNodeOptions("KSampler", "scheduler"),
    ]);
  } catch (e) {
    warning = e instanceof Error ? e.message : "選択肢を取得できませんでした";
  }
  return NextResponse.json({ settings, sizes: readSizePresets(), thermal: readThermal(), gpuTemp: await readGpuTemp(), clock: await clockCapStatus(true), options, warning });
}

export async function PUT(req: NextRequest) {
  try {
    const body = (await req.json()) as Partial<GenerationSettings> & { thermal?: Partial<ThermalSettings> };
    const patch: Record<string, unknown> = {};
    for (const key of EDITABLE) if (key in body) patch[key] = body[key];
    for (const key of ["denoise", "upscaleDenoise"]) {
      const v = patch[key];
      if (v !== undefined && !(typeof v === "number" && v > 0 && v <= 1)) throw new UserError("ノイズ除去の強さは、0より大きく1以下にしてください");
    }
    if (patch.sizePool !== undefined && !(Array.isArray(patch.sizePool) && patch.sizePool.every(isValidSize))) throw new UserError("解像度の指定が正しくありません");
    if (patch.randomSize === true && !(patch.sizePool as unknown[] | undefined)?.length) throw new UserError("ランダムで使う解像度を1つ以上選んでください");
    const thermal = body.thermal ? writeThermal(body.thermal) : readThermal();
    if (body.thermal) retryClockCapNow();
    return NextResponse.json({ settings: writeSettings(patch as Partial<GenerationSettings>), thermal });
  } catch (e) {
    return fail(e);
  }
}
