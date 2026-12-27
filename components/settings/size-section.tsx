"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/client/use-poll";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { GenerationSettings, Size } from "@/lib/comfy/comfy-types";
import { sameSize, sizeKey, type SizePreset } from "@/lib/comfy/size";

/** 生成サイズの選択(固定は1つ、ランダムは複数)と、一覧の追加・削除。一覧の変更はすぐ保存する。 */
export function SizeSection({ sizes, draft, onChange, onListChanged }: {
  sizes: SizePreset[];
  draft: GenerationSettings;
  onChange: (patch: Partial<GenerationSettings>) => void;
  onListChanged: () => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [width, setWidth] = useState("");
  const [height, setHeight] = useState("");
  const random = !!draft.randomSize;
  const pool = draft.sizePool ?? [];

  const inPool = (s: Size) => pool.some((p) => sameSize(p, s));
  const selected = (s: Size) => (random ? inPool(s) : sameSize(draft, s));

  function select(s: SizePreset) {
    if (!random) return onChange({ width: s.width, height: s.height });
    onChange({ sizePool: inPool(s) ? pool.filter((p) => !sameSize(p, s)) : [...pool, { width: s.width, height: s.height }] });
  }

  function setRandom(on: boolean) {
    // 初めてオンにしたときは、いまの固定サイズだけを候補にする
    onChange({ randomSize: on, sizePool: on && pool.length === 0 ? [{ width: draft.width, height: draft.height }] : pool });
  }

  async function add() {
    try {
      await api("/api/sizes", "POST", { width: Number(width), height: Number(height) });
      setWidth("");
      setHeight("");
      await onListChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "追加できませんでした");
    }
  }

  async function remove(s: SizePreset) {
    try {
      const r = await api<{ settings: GenerationSettings }>("/api/sizes", "DELETE", { width: s.width, height: s.height });
      // 下書きにも反映する(保存で、削除した解像度が戻らないように)
      const nextPool = pool.filter((p) => !sameSize(p, s));
      onChange({ sizePool: nextPool, randomSize: random && nextPool.length > 0, ...(sameSize(draft, s) ? { width: r.settings.width, height: r.settings.height } : {}) });
      await onListChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "削除できませんでした");
    }
  }

  return (
    <section className="panel panel-body" aria-label="生成サイズ">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--space-sm)" }}>
        <span className="label" id="size-label">生成サイズ</span>
        <button type="button" className="chip" aria-pressed={editing} onClick={() => setEditing((v) => !v)}>
          {editing ? "完了" : "追加・削除"}
        </button>
      </div>
      <label className="row" htmlFor="random-size" style={{ justifyContent: "space-between", padding: 0 }}>
        <span>ランダム(選んだ中から抽選)</span>
        <Switch id="random-size" checked={random} onCheckedChange={setRandom} />
      </label>
      <div role="group" aria-labelledby="size-label" style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-xs)" }}>
        {sizes.map((s) => {
          const dims = `${s.width}×${s.height}`;
          return (
            <button key={sizeKey(s)} type="button" className="chip" aria-pressed={editing ? undefined : selected(s)} aria-label={editing ? `${dims}を削除` : undefined} disabled={editing && sizes.length <= 1} onClick={() => (editing ? void remove(s) : select(s))}>
              {s.label !== dims && <span style={{ marginRight: 6 }}>{s.label}</span>}
              <span className="measured">{dims}</span>
              {editing && <X size={14} aria-hidden style={{ display: "inline", marginLeft: 6 }} />}
            </button>
          );
        })}
      </div>
      {editing && (
        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-xs)" }}>
          <Input type="number" inputMode="numeric" step={8} aria-label="幅" placeholder="幅" value={width} onChange={(e) => setWidth(e.target.value)} className="measured" />
          <span className="label">×</span>
          <Input type="number" inputMode="numeric" step={8} aria-label="高さ" placeholder="高さ" value={height} onChange={(e) => setHeight(e.target.value)} className="measured" />
          <Button variant="outline" disabled={!width || !height} onClick={() => void add()}>
            <Plus /> 追加
          </Button>
        </div>
      )}
    </section>
  );
}
