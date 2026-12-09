"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, usePoll } from "@/lib/client/use-poll";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Picker } from "@/components/generate/picker";
import { SIZE_PRESETS } from "@/lib/comfy/prompt";
import type { GenerationSettings } from "@/lib/comfy/comfy-types";
import type { ClockCapStatus, ThermalSettings } from "@/lib/comfy/thermal";

interface SettingsResponse {
  settings: GenerationSettings;
  thermal: ThermalSettings;
  /** いまの GPU 温度(取れなければ null) */
  gpuTemp: number | null;
  clock: ClockCapStatus;
  options: { checkpoints: string[]; upscalers: string[]; samplers: string[]; schedulers: string[] };
  warning?: string;
}

const asItems = (names: string[]) => names.map((n) => ({ id: n, name: n }));

/** クロック上限ごとの、上限なしと比べた遅さと消費電力(この PC の RTX 5070 Ti で、いつもの生成を測った目安) */
const CLOCK_CAP_EFFECT: Record<number, string> = {
  2500: "約4%遅く・電力−17%",
  2300: "約15%遅く・電力−32%",
  2100: "約26%遅く・電力−40%",
  1900: "約33%遅く・電力−43%",
};

function NumberField({ id, label, value, step, onChange }: { id: string; label: string; value: number; step?: number; onChange: (n: number) => void }) {
  return (
    <div className="row">
      <label htmlFor={id} className="label" style={{ width: "8em", flexShrink: 0 }}>
        {label}
      </label>
      <Input id={id} type="number" inputMode="decimal" step={step ?? 1} value={Number.isFinite(value) ? value : ""} onChange={(e) => onChange(Number(e.target.value))} className="measured" style={{ textAlign: "right" }} />
    </div>
  );
}

export function SettingsScreen() {
  const { data, error, loading, reload } = usePoll<SettingsResponse>("/api/settings", null);
  const [draft, setDraft] = useState<GenerationSettings | null>(null);
  const [thermal, setThermal] = useState<ThermalSettings | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    // 取得した保存値を編集用の下書きに取り込む(初回のみ。編集中に上書きしない)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (data && !draft) setDraft(data.settings);
    if (data && !thermal) setThermal(data.thermal);
  }, [data, draft, thermal]);

  async function save() {
    if (!draft || !thermal) return;
    setSaving(true);
    try {
      // 温度は範囲外・逆転をサーバーが直すので、保存後の値を下書きに戻す
      const r = await api<{ thermal: ThermalSettings }>("/api/settings", "PUT", { ...draft, thermal });
      setThermal(r.thermal);
      toast.success("保存しました。次の生成から反映されます");
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "保存に失敗しました");
    } finally {
      setSaving(false);
    }
  }

  if (loading || (data && (!draft || !thermal))) {
    return (
      <div className="page" aria-busy="true" aria-label="読み込み中">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (error || !data || !draft || !thermal) {
    return (
      <div className="page">
        <div className="panel panel-body" role="alert">
          <h2>設定を読み込めません</h2>
          <p className="label">{error}</p>
          <Button onClick={() => void reload()}>再試行</Button>
        </div>
      </div>
    );
  }

  const set = (patch: Partial<GenerationSettings>) => setDraft({ ...draft, ...patch });
  const { options } = data;

  return (
    <div className="page">
      {data.warning && (
        <div className="panel panel-body" role="status" style={{ background: "var(--color-accent-soft)" }}>
          <p className="label">モデルの一覧を取得できませんでした(ComfyUI 未接続)。現在の値は保存済みのものです。</p>
        </div>
      )}
      {options.checkpoints.length > 0 && !options.checkpoints.includes(draft.checkpoint) && (
        <div className="panel panel-body" role="alert" style={{ background: "var(--color-bad-soft)" }}>
          <p>選択中のチェックポイント「{draft.checkpoint}」は ComfyUI にありません。このままでは生成できません。下で選び直して保存してください。</p>
        </div>
      )}
      <section className="seams" aria-label="モデル">
        <Picker label="チェックポイント" items={asItems(options.checkpoints.length ? options.checkpoints : [draft.checkpoint])} value={draft.checkpoint} onChange={(v) => v && set({ checkpoint: v })} />
        <Picker label="アップスケーラー" items={asItems(options.upscalers.length ? options.upscalers : [draft.upscaleModel])} value={draft.upscaleModel} onChange={(v) => v && set({ upscaleModel: v })} />
      </section>
      <section className="panel panel-body" aria-label="既定サイズ">
        <span className="label" id="size-label">既定の生成サイズ</span>
        <div role="group" aria-labelledby="size-label" style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-xs)" }}>
          {SIZE_PRESETS.map((s) => (
            <button key={s.label} type="button" className="chip" aria-pressed={draft.width === s.width && draft.height === s.height} onClick={() => set({ width: s.width, height: s.height })}>
              {s.label} <span className="measured" style={{ marginLeft: 6 }}>{s.width}×{s.height}</span>
            </button>
          ))}
        </div>
        <p className="label" style={{ fontSize: "var(--text-xs)" }}>生成タブはこのサイズで開きます。生成タブで変えると、その回だけ上書きできます。</p>
      </section>
      <section className="seams" aria-label="サンプリング">
        <Picker label="サンプラー" items={asItems(options.samplers.length ? options.samplers : [draft.sampler])} value={draft.sampler} onChange={(v) => v && set({ sampler: v })} />
        <Picker label="スケジューラー" items={asItems(options.schedulers.length ? options.schedulers : [draft.scheduler])} value={draft.scheduler} onChange={(v) => v && set({ scheduler: v })} />
        <NumberField id="steps" label="ステップ数" value={draft.steps} onChange={(n) => set({ steps: n })} />
        <NumberField id="cfg" label="CFG" step={0.5} value={draft.cfg} onChange={(n) => set({ cfg: n })} />
        <NumberField id="denoise" label="ノイズ除去の強さ(denoise)" step={0.05} value={draft.denoise} onChange={(n) => set({ denoise: n })} />
        <NumberField id="upsteps" label="アップスケール後の追加ステップ" value={draft.upscaleSteps} onChange={(n) => set({ upscaleSteps: n })} />
        <NumberField id="updenoise" label="アップスケール後のノイズ除去の強さ" step={0.05} value={draft.upscaleDenoise ?? 0.5} onChange={(n) => set({ upscaleDenoise: n })} />
      </section>
      <p className="label">
        ノイズ除去の強さは 0より大きく1以下。下絵を使わない通常の生成は 1 が標準で、下げると絵が崩れやすくなります。アップスケール後の強さは、追加ステップが1以上のときだけ効き、上げるほど大きく描き直します。
      </p>
      <section className="seams" aria-label="GPU の温度">
        <label className="row" htmlFor="thermal-on" style={{ justifyContent: "space-between" }}>
          <span>GPU が熱くなったら休憩する</span>
          <Switch id="thermal-on" checked={thermal.enabled} onCheckedChange={(v) => setThermal({ ...thermal, enabled: v })} />
        </label>
        <NumberField id="pause-at" label="休憩する温度(°C)" value={thermal.pauseAt} onChange={(n) => setThermal({ ...thermal, pauseAt: n })} />
        <NumberField id="resume-at" label="再開する温度(°C)" value={thermal.resumeAt} onChange={(n) => setThermal({ ...thermal, resumeAt: n })} />
        <div className="panel-body">
          <span className="label" id="clock-label">生成中のクロック上限</span>
          {data.clock.available.length === 0 ? (
            <p className="label" style={{ fontSize: "var(--text-xs)" }}>
              上限のタスクが登録されていません。PC で <code>scripts/gpu-clock/register.ps1</code> を実行すると選べます(管理者の確認が1回出ます)。
            </p>
          ) : (
            <div role="group" aria-labelledby="clock-label" style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-xs)" }}>
              <button type="button" className="chip" aria-pressed={thermal.clockCapMhz == null} onClick={() => setThermal({ ...thermal, clockCapMhz: null })}>
                上限なし
              </button>
              {data.clock.available.map((mhz) => (
                <button key={mhz} type="button" className="chip" aria-pressed={thermal.clockCapMhz === mhz} onClick={() => setThermal({ ...thermal, clockCapMhz: mhz })}>
                  {mhz}MHz
                  {CLOCK_CAP_EFFECT[mhz] && <span className="measured" style={{ marginLeft: 6 }}>{CLOCK_CAP_EFFECT[mhz]}</span>}
                </button>
              ))}
            </div>
          )}
          {thermal.clockCapMhz != null && data.clock.available.length > 0 && !data.clock.available.includes(thermal.clockCapMhz) && (
            <p role="alert" style={{ color: "var(--color-bad)" }}>{thermal.clockCapMhz}MHz のタスクは登録されていないため、上限はかかりません。上から選び直してください。</p>
          )}
          {data.clock.error && <p className="label" style={{ color: "var(--color-bad)" }}>{data.clock.error}</p>}
          <p className="label" style={{ fontSize: "var(--text-xs)" }}>
            ComfyUI に生成がある間だけかけ、終わって1分たつと外します(テスト生成・再生成・v1 からの生成も含む)。
          </p>
        </div>
        <p className="label" style={{ padding: "var(--space-xs) var(--space-md)", fontSize: "var(--text-xs)" }}>
          休憩する温度に達すると次の1枚を送らずに待ち、再開する温度まで下がったら続きを送ります。送り済みの1〜2枚はそのまま終わります。
          {data.gpuTemp != null ? ` いまの GPU: ${data.gpuTemp}°C` : " GPU の温度を読めないため、いまは休憩しません(nvidia-smi が必要です)。"}
        </p>
      </section>
      <p className="label">プリセットとLoRAは comfy-pipeline 側のデータを読み取り専用で共有しています。</p>
      <Button size="lg" disabled={saving} onClick={() => void save()}>
        {saving ? "保存中…" : "保存"}
      </Button>
    </div>
  );
}
