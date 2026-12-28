"use client";

import { useState } from "react";
import { Play } from "lucide-react";
import { toast } from "sonner";
import { api, usePoll } from "@/lib/client/use-poll";
import type { Size } from "@/lib/comfy/comfy-types";
import { missingSizes, sameSize, sizeKey, type SizeCounts, type SizePreset } from "@/lib/comfy/size";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ScreenSheet } from "@/components/shell/screen-sheet";

const COUNTS = [1, 2, 4, 8];
const MAX_COUNT = 50;

interface Info {
  sizes: SizePreset[];
  initial: Size[];
  groups: { group: string; counts: SizeCounts; available: boolean }[];
}

/** フォルダの全プリセットに、選んだ解像度のうちまだ1枚も無いものだけを、指定した枚数ずつ追加する。 */
export function FillSizesSheet({ folder, onClose }: { folder: string; onClose: () => void }) {
  const { data, error, reload } = usePoll<Info>(`/api/gallery/fill-sizes?folder=${encodeURIComponent(folder)}`, null);
  const [picked, setPicked] = useState<Size[] | null>(null);
  const [count, setCount] = useState(4);
  const [starting, setStarting] = useState(false);

  const sizes = data?.sizes ?? [];
  // 選ぶまでは、ランダム解像度の候補(一覧にあるもの)を選んだ状態にする
  const selected = picked ?? sizes.filter((s) => data?.initial.some((i) => sameSize(i, s)));
  const isSelected = (s: Size) => selected.some((x) => sameSize(x, s));
  const usable = data?.groups.filter((g) => g.available) ?? [];
  const unusable = (data?.groups.length ?? 0) - usable.length;
  const plan = usable.map((g) => ({ group: g.group, missing: missingSizes(g.counts, selected) })).filter((g) => g.missing.length > 0);
  const validCount = Number.isInteger(count) && count >= 1 && count <= MAX_COUNT;
  const total = validCount ? plan.reduce((n, g) => n + g.missing.length * count, 0) : 0;

  async function start() {
    setStarting(true);
    try {
      const r = await api<{ presets: number; images: number; error?: string }>("/api/gallery/fill-sizes", "POST", {
        folder,
        sizes: selected.map(({ width, height }) => ({ width, height })),
        count,
      });
      toast.success(`${r.presets}プリセット・${r.images}枚をキューに追加しました`);
      if (r.error) toast.warning(`まだ送れていません(自動で再試行します): ${r.error}`);
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "始められませんでした");
      setStarting(false);
    }
  }

  return (
    <ScreenSheet
      title="足りない解像度を追加"
      onClose={onClose}
      footer={
        <Button size="lg" className="flex-1" disabled={starting || total === 0} onClick={() => void start()}>
          <Play /> {starting ? "追加中…" : `${total}枚を生成する`}
        </Button>
      }
    >
      <p className="label">
        各プリセットに、選んだ解像度のうちまだ1枚も無いものだけを追加します(キューにある分は「ある」と数えます)。元と同じ構成のまま、ランダム部分と seed は1枚ごとに引き直し、このフォルダに連番の続きで保存します。
      </p>

      {error && (
        <div className="panel panel-body" role="alert">
          <p>{error}</p>
          <Button onClick={() => void reload()}>再試行</Button>
        </div>
      )}
      {!data && !error && <Skeleton className="h-32 w-full" />}

      {data && (
        <>
          <div style={{ display: "grid", gap: "var(--space-xs)" }}>
            <span className="label" id="fill-sizes-label">解像度(複数選択・数字は足りないプリセットの数)</span>
            <div role="group" aria-labelledby="fill-sizes-label" style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-xs)" }}>
              {sizes.map((s) => {
                const dims = `${s.width}×${s.height}`;
                const lack = usable.filter((g) => missingSizes(g.counts, [s]).length > 0).length;
                return (
                  <button key={sizeKey(s)} type="button" className="chip" style={{ minHeight: 44 }} aria-pressed={isSelected(s)} onClick={() => setPicked(isSelected(s) ? selected.filter((x) => !sameSize(x, s)) : [...selected, s])}>
                    {s.label !== dims && <span style={{ marginRight: 6 }}>{s.label}</span>}
                    <span className="measured">{dims}</span>
                    <span className="label" style={{ marginLeft: 6 }}>{lack > 0 ? `不足 ${lack}` : "あり"}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ display: "grid", gap: "var(--space-xs)" }}>
            <label htmlFor="fill-count" className="label">枚数(1プリセット・1解像度あたり)</label>
            <div style={{ display: "flex", gap: "var(--space-xs)", flexWrap: "wrap", alignItems: "center" }}>
              {COUNTS.map((c) => (
                <button key={c} type="button" className="chip" aria-pressed={count === c} aria-label={`${c}枚`} onClick={() => setCount(c)} style={{ minHeight: 44 }}>
                  <span className="measured">{c}</span>
                </button>
              ))}
              <Input id="fill-count" type="number" inputMode="numeric" min={1} max={MAX_COUNT} value={count || ""} onChange={(e) => setCount(Number(e.target.value))} className="measured" style={{ maxWidth: "6em" }} />
            </div>
          </div>

          {unusable > 0 && <p className="label">生成設定が残っていない {unusable} プリセットは対象外です。</p>}

          <section className="panel panel-body" aria-label="追加する内容" aria-live="polite">
            {selected.length === 0 ? (
              <span className="label">追加する解像度を選んでください</span>
            ) : plan.length === 0 ? (
              <span className="label">選んだ解像度は、対象のプリセットにすべてあります</span>
            ) : (
              <>
                <span className="label">対象 {plan.length} / {data.groups.length} プリセット</span>
                <ul style={{ display: "grid", gap: "var(--space-xs)", listStyle: "none", padding: 0, margin: 0 }}>
                  {plan.map((g) => (
                    <li key={g.group}>
                      <div style={{ overflowWrap: "anywhere" }}>{g.group}</div>
                      <div className="label measured">{g.missing.map((s) => `${s.width}×${s.height}`).join(" / ")}</div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </>
      )}
    </ScreenSheet>
  );
}
