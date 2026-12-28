import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import type { AddressInfo } from "net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ImageMetadata } from "@/lib/comfy/comfy-types";
import type { ItemTemplate } from "@/lib/comfy/item";

// 実データと ComfyUI には触れず、一時フォルダと偽の ComfyUI を使う
const out = fs.mkdtempSync(path.join(os.tmpdir(), "cp2-fill-"));
process.env.OUTPUT_DIR = out;
process.env.DATA_DIR = path.join(out, ".data");
const sent: string[] = [];
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    res.setHeader("Content-Type", "application/json");
    if (req.url?.startsWith("/prompt")) {
      sent.push(body);
      return res.end(JSON.stringify({ prompt_id: `p${sent.length}` }));
    }
    if (req.url?.startsWith("/queue")) return res.end(JSON.stringify({ queue_running: [], queue_pending: sent.map((_, i) => [i, `p${i + 1}`]) }));
    res.end("{}");
  });
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
process.env.COMFYUI_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const { startFillSizes, folderSizes } = await import("./queue-ops");
const { templateFromMeta } = await import("./more");
const { readTodo, readJobs, writeTodo, writeJobs, writeEntries, writeThermal } = await import("./store");

const F = "20261201-x";
const A = { width: 960, height: 1600 };
const B = { width: 1024, height: 1024 };
const C = { width: 832, height: 1216 };
const settings = { checkpoint: "c", upscaleModel: "u", upscaleSteps: 0, ...A, randomizeSeed: false, seed: 1, steps: 8, cfg: 3, sampler: "euler", scheduler: "karras", denoise: 1 };
const template: ItemTemplate = {
  label: "元", filePrefix: "sit", loraName: "x", variableLora: null, fixedLoras: [], fixedTags: "tag",
  presets: { physical: [], count: null, pose: null, scene: null, other: [] },
  additionalLines: [], additionalMode: "all", variationTags: [], negativePrompt: "bad", settings, variableDefs: {}, variableValues: {},
};
const base: ImageMetadata = { mode: "normal", loraName: "x", positivePrompt: "frozen prompt", settings, queueLabel: "q", createdAt: 0 };
const put = (name: string, meta?: ImageMetadata) => {
  fs.mkdirSync(path.join(out, F), { recursive: true });
  fs.writeFileSync(path.join(out, F, name), "x");
  if (meta) fs.writeFileSync(path.join(out, F, `${name}.json`), JSON.stringify(meta));
};

describe("startFillSizes", () => {
  beforeAll(() => {
    writeThermal({ enabled: false });
    put("sit_00001_.jpg", { ...base, template });
    put("stand_00001_.jpg", { ...base, template });
    put("stand_00002_.jpg", { ...base, template, settings: { ...settings, ...B } });
    put("old_00001_.jpg", { ...base, loras: [{ name: "l", strength: 1, clipStrength: 1, triggerWords: "trigger" }] });
    put("nometa_00001_.jpg");
  });
  beforeEach(() => {
    sent.length = 0;
    writeTodo([]);
    writeJobs([]);
    writeEntries({});
  });
  afterAll(() => {
    server.close();
    fs.rmSync(out, { recursive: true, force: true });
  });

  it("プリセットごとに、無い解像度だけを指定枚数ずつ、同じフォルダ・接頭辞で積む", async () => {
    const r = await startFillSizes(F, [A, B, C], 2);
    // sit: B,C / stand: C / old: B,C(nometa は設定が無いので対象外)
    expect(r).toEqual({ presets: 3, images: 10, skipped: ["nometa"] });
    const jobs = readJobs();
    expect(jobs).toHaveLength(2); // ComfyUI へは1枚ずつ(実行中+次の1枚)
    const all = [...jobs.map((j) => [j.outputPrefix, j.meta.settings!.width]), ...readTodo().flatMap((t) => t.template.sizePlan!.slice(t.nextIndex).map((s) => [t.template.outputPrefix, s.width]))];
    const count = (g: string, w: number) => all.filter(([p, x]) => p === `${F}/${g}` && x === w).length;
    expect([count("sit", 960), count("sit", 1024), count("sit", 832)]).toEqual([0, 2, 2]);
    expect([count("stand", 960), count("stand", 1024), count("stand", 832)]).toEqual([0, 0, 2]);
    expect([count("old", 960), count("old", 1024), count("old", 832)]).toEqual([0, 2, 2]);
    expect(sent[0]).toContain(`${F}/`);
  });

  it("続けて押しても、キューにある分は重ねて積まない", async () => {
    await startFillSizes(F, [C], 4);
    await expect(startFillSizes(F, [C], 4)).rejects.toThrow();
    expect(folderSizes(F).find((g) => g.group === "sit")!.counts).toEqual({ "960x1600": 1, "832x1216": 4 });
  });

  it("構成の無い画像は、確定済みのプロンプトをそのまま使う(トリガーワードを二重に足さない)", async () => {
    fs.mkdirSync(path.join(out, "f2"), { recursive: true });
    for (const s of ["", ".json"]) fs.copyFileSync(path.join(out, F, `old_00001_.jpg${s}`), path.join(out, "f2", `old_00001_.jpg${s}`));
    await startFillSizes("f2", [B], 1);
    expect(readJobs()[0].meta).toMatchObject({ positivePrompt: "frozen prompt", loras: [{ name: "l" }], settings: B });
  });

  it("追加した画像から「あと n 枚」を作っても、元の解像度の設定に戻る", () => {
    expect(templateFromMeta({ ...base, template, settings: { ...settings, ...C } }, "g")!.settings).toMatchObject(A);
  });

  it("不正な指定は断る", async () => {
    await expect(startFillSizes("../x", [C], 1)).rejects.toThrow("フォルダ");
    await expect(startFillSizes("", [C], 1)).rejects.toThrow("フォルダ");
    await expect(startFillSizes(F, [], 1)).rejects.toThrow("解像度");
    await expect(startFillSizes(F, [C], 0)).rejects.toThrow("枚数");
  });
});
