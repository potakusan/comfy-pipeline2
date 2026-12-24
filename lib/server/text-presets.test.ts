import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cp2-presets-"));
let store: typeof import("./store");
beforeAll(async () => {
  vi.stubEnv("DATA_DIR", dir);
  vi.resetModules();
  store = await import("./store");
});
afterAll(() => {
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

it("入力欄ごとに分けて保存し、同じ名前は置き換え、削除できる", () => {
  store.saveTextPreset("var:cloth", { name: "水着", text: "black swimsuit" });
  store.saveTextPreset("var:cloth", { name: "制服", text: "school uniform" });
  store.saveTextPreset("release:group", { name: "本番", text: "本番" });
  store.saveTextPreset("var:cloth", { name: "水着", text: "red swimsuit" });
  expect(store.readTextPresets("var:cloth")).toEqual([{ name: "水着", text: "red swimsuit" }, { name: "制服", text: "school uniform" }]);
  store.deleteTextPreset("var:cloth", "水着");
  expect(store.readTextPresets("var:cloth").map((p) => p.name)).toEqual(["制服"]);
  expect(store.readTextPresets("release:group")).toHaveLength(1);
});
