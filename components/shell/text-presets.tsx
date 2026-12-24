"use client";

import { useEffect, useState } from "react";
import { Save, X } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/client/use-poll";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface TextPreset {
  name: string;
  text: string;
}

interface Props {
  /** 保存先: "var:変数名" / "release:character" / "release:group" */
  scope: string;
  /** 読み上げ用の入力欄の名前 */
  label: string;
  value: string;
  onPick: (text: string) => void;
  /** true: 保存するときに名前を付ける(値が長いタグ列のとき)。false: 値をそのまま名前にする */
  named?: boolean;
}

/** 入力欄の下に置く、保存した値の一覧。タップで入力し、いまの値を保存・削除できる。PC 側に保存するので、どの端末でも同じものが出る。 */
export function TextPresets({ scope, label, value, onPick, named }: Props) {
  const [presets, setPresets] = useState<TextPreset[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [removing, setRemoving] = useState(false);
  /** 名前の入力中(null = 閉じている) */
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api<{ presets: TextPreset[] }>(`/api/text-presets?scope=${encodeURIComponent(scope)}`, "GET")
      .then((r) => {
        if (!alive) return;
        setPresets(r.presets);
        setLoaded(true);
      })
      .catch((e) => alive && toast.error(e instanceof Error ? e.message : "プリセットを読み込めませんでした"));
    return () => void (alive = false);
  }, [scope]);

  const text = value.trim();
  const canSave = loaded && text !== "" && !presets.some((p) => p.text === text);

  async function send(method: "POST" | "DELETE", body: Record<string, string>, ok: string) {
    setBusy(true);
    try {
      const r = await api<{ presets: TextPreset[] }>("/api/text-presets", method, { scope, ...body });
      setPresets(r.presets);
      if (r.presets.length === 0) setRemoving(false);
      toast.success(ok);
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "保存できませんでした");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function save(as: string) {
    const n = as.trim();
    if (!n) return;
    if (presets.some((p) => p.name === n) && !window.confirm(`「${n}」はすでにあります。いまの値で置き換えます。よろしいですか？`)) return;
    if (await send("POST", { name: n, text }, `「${n}」を保存しました`)) setName(null);
  }

  if (presets.length === 0 && !canSave) return null;
  return (
    <div role="group" aria-label={`${label}のプリセット`} style={{ display: "grid", gap: "var(--space-xs)", minWidth: 0 }}>
      {presets.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-xs)", maxHeight: "11rem", overflowY: "auto" }}>
          {presets.map((p) => (
            <button
              key={p.name}
              type="button"
              className="chip"
              title={p.text}
              aria-pressed={!removing && p.text === text}
              aria-label={removing ? `${p.name}を削除` : undefined}
              disabled={busy}
              onClick={() => {
                if (!removing) onPick(p.text);
                else if (window.confirm(`プリセット「${p.name}」を削除します。よろしいですか？`)) void send("DELETE", { name: p.name }, `「${p.name}」を削除しました`);
              }}
              style={{ overflowWrap: "anywhere", minWidth: 0, ...(removing ? { color: "var(--color-bad)" } : {}) }}
            >
              {p.name}
              {removing && <X size={14} aria-hidden style={{ marginLeft: 6, flexShrink: 0 }} />}
            </button>
          ))}
        </div>
      )}
      {name != null && canSave ? (
        <div style={{ display: "flex", gap: "var(--space-xs)" }}>
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && void save(name)} placeholder="プリセットの名前" aria-label="プリセットの名前" />
          <Button disabled={busy || !name.trim()} onClick={() => void save(name)}>
            保存
          </Button>
          <Button variant="ghost" size="icon" aria-label="保存をやめる" onClick={() => setName(null)}>
            <X />
          </Button>
        </div>
      ) : (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-xs)" }}>
          {canSave && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => (named ? setName("") : void save(text))}>
              <Save /> プリセットに保存
            </Button>
          )}
          {presets.length > 0 && (
            <Button variant="ghost" size="sm" onClick={() => setRemoving(!removing)}>
              {removing ? "整理を終える" : "整理"}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
