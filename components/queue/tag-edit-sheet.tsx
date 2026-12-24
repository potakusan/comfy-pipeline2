"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/client/use-poll";
import { findColorTags, recolor, replaceColorTags, type ColorTag } from "@/lib/comfy/color-tags";
import type { PartGroup } from "@/lib/comfy/template-parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ScreenSheet } from "@/components/shell/screen-sheet";
import { TagField } from "@/components/shell/tag-field";
import { TextPresets } from "@/components/shell/text-presets";

const mono = { fontFamily: "var(--font-outlier)", fontSize: "var(--text-sm)" } as const;
const COLORS = ["black", "white", "red", "blue", "light blue", "green", "yellow", "orange", "purple", "pink", "brown", "grey"];

interface Draft extends PartGroup {
  /** 編集中の内容(text は開いたときの内容) */
  draft: string;
}

/** 保留中・待機中のアイテムのタグを、キューの中だけで書き換える。同じ内容の項目は、使っている全アイテムにまとめて反映する。 */
export function TagEditSheet({ ids, name, onClose, onSaved }: { ids: string[]; name: string; onClose: () => void; onSaved: () => void }) {
  const [parts, setParts] = useState<Draft[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [color, setColor] = useState("");
  /** 色を変えるタグ。値は個別に書き換えた結果(null なら color から作る) */
  const [picked, setPicked] = useState<ReadonlyMap<string, string | null>>(new Map());

  useEffect(() => {
    let alive = true;
    api<{ groups: PartGroup[] }>("/api/queue/tags", "POST", { ids })
      .then((r) => alive && setParts(r.groups.map((g) => ({ ...g, draft: g.text }))))
      .catch((e) => alive && setError(e instanceof Error ? e.message : "読み込めませんでした"));
    return () => void (alive = false);
  }, [ids]);

  const colorTags = useMemo(() => {
    const m = new Map<string, ColorTag & { items: Set<string> }>();
    for (const p of parts ?? []) {
      if (p.negative) continue;
      for (const t of findColorTags(p.draft)) {
        const c = m.get(t.key) ?? { ...t, items: new Set<string>() };
        for (const r of p.refs) c.items.add(r.id);
        m.set(t.key, c);
      }
    }
    return [...m.values()];
  }, [parts]);

  const resultOf = (t: ColorTag) => picked.get(t.key) ?? (color.trim() ? recolor(t.text, color) : t.text);
  const chosen = colorTags.filter((t) => picked.has(t.key));
  const replacements = new Map(chosen.filter((t) => resultOf(t) !== t.text).map((t) => [t.key, resultOf(t)]));

  /** 選んだ色の変更を反映した、いまの編集内容 */
  const applied = () => (parts ?? []).map((p) => (p.negative || replacements.size === 0 ? p : { ...p, draft: replaceColorTags(p.draft, replacements) }));

  const dirty = replacements.size > 0 || !!parts?.some((p) => p.draft !== p.text);

  function pick(key: string, value: string | null | undefined) {
    setPicked((m) => {
      const next = new Map(m);
      if (value === undefined) next.delete(key);
      else next.set(key, value);
      return next;
    });
  }

  function applyColors() {
    setParts(applied());
    setPicked(new Map());
    setColor("");
  }

  async function save() {
    setSaving(true);
    try {
      const edits = applied()
        .filter((p) => p.draft !== p.text)
        .map((p) => ({ refs: p.refs, from: p.text, text: p.draft }));
      if (edits.length > 0) {
        const r = await api<{ skipped: number }>("/api/queue/tags", "PUT", { edits });
        if (r.skipped > 0) toast.warning("タグを変更しました", { description: `${r.skipped}か所は、編集中にキューの内容が変わったため反映していません` });
        else toast.success("キューのタグを変更しました");
      }
      onSaved();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "変更できませんでした");
      setSaving(false);
    }
  }

  function close() {
    if (!saving && (!dirty || window.confirm("変更を保存せずに閉じます。よろしいですか？"))) onClose();
  }

  return (
    <ScreenSheet
      title={`タグを編集: ${name}`}
      onClose={close}
      footer={
        <Button size="lg" className="flex-1" disabled={!dirty || saving} onClick={() => void save()}>
          {saving ? "保存中…" : "保存してキューに反映"}
        </Button>
      }
    >
      <p className="label" style={{ maxWidth: "none" }}>
        {ids.length}件が対象です。変わるのはキューの中だけで、元のプリセットはそのままです。生成中の1枚には反映されません。
      </p>
      {error ? (
        <p role="alert" style={{ color: "var(--color-bad)" }}>{error}</p>
      ) : !parts ? (
        <Skeleton className="h-48 w-full" />
      ) : parts.length === 0 ? (
        <p className="label">このアイテムはもうキューにありません。</p>
      ) : (
        <>
          {colorTags.length > 0 && (
            <section className="panel panel-body" aria-label="色をまとめて変更">
              <h3 style={{ fontSize: "var(--text-md)", maxWidth: "none" }}>色をまとめて変更</h3>
              <span className="label">変えるタグを選ぶ({chosen.length} / {colorTags.length})</span>
              <div style={{ display: "flex", gap: "var(--space-xs)", flexWrap: "wrap", maxHeight: "40dvh", overflowY: "auto" }}>
                {colorTags.map((t) => (
                  <button key={t.key} type="button" className="chip" aria-pressed={picked.has(t.key)} onClick={() => pick(t.key, picked.has(t.key) ? undefined : null)} style={{ overflowWrap: "anywhere", textAlign: "left" }}>
                    {t.text}
                    {ids.length > 1 && <span className="measured" style={{ marginLeft: 6 }}>{t.items.size}件</span>}
                  </button>
                ))}
              </div>
              {chosen.length > 0 && (
                <>
                  <label className="label" htmlFor="qt-color">新しい色</label>
                  <Input id="qt-color" value={color} onChange={(e) => setColor(e.target.value)} placeholder="例: light blue" autoCapitalize="off" autoCorrect="off" spellCheck={false} style={mono} />
                  <div style={{ display: "flex", gap: "var(--space-xs)", flexWrap: "wrap" }}>
                    {COLORS.map((c) => (
                      <button key={c} type="button" className="chip" aria-pressed={color === c} onClick={() => setColor(c)}>
                        {c}
                      </button>
                    ))}
                  </div>
                  <span className="label">変更後のタグ(1つずつ直せます。空にするとタグを消します)</span>
                  {chosen.map((t) => (
                    <label key={t.key} style={{ display: "grid", gap: 2, minWidth: 0 }}>
                      <span className="measured" style={{ color: "var(--color-muted)", overflowWrap: "anywhere" }}>{t.text} →</span>
                      <Input value={resultOf(t)} onChange={(e) => pick(t.key, e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} style={mono} />
                    </label>
                  ))}
                  <Button variant="outline" disabled={replacements.size === 0} onClick={applyColors}>
                    {replacements.size}種類のタグを置き換える
                  </Button>
                </>
              )}
            </section>
          )}

          <section style={{ display: "grid", gap: "var(--space-xs)" }} aria-label="項目ごとに編集">
            <h3 style={{ fontSize: "var(--text-md)", maxWidth: "none" }}>項目ごとに編集</h3>
            {parts.map((p, i) => (
              <PartEditor key={i} part={p} many={ids.length > 1} onChange={(draft) => setParts((all) => all && all.map((x, n) => (n === i ? { ...x, draft } : x)))} />
            ))}
          </section>
        </>
      )}
    </ScreenSheet>
  );
}

function PartEditor({ part, many, onChange }: { part: Draft; many: boolean; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const title = part.name ? `${part.slot}: ${part.name}` : part.slot;
  // 値が1つの変数だけ、生成タブと同じプリセットから選べる(ランダムの変数は候補の一覧なので対象外)
  const variable = part.random ? undefined : /^%%(\w+)%%$/.exec(part.name)?.[1];
  const changed = part.draft !== part.text;
  const users = part.labels.map((l) => l.split(" / ").pop());
  return (
    <details className="accordion" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary style={{ gap: "var(--space-xs)" }}>
        <span style={{ flex: 1, minWidth: 0, padding: "var(--space-xs) 0" }}>
          <span style={{ display: "block", overflowWrap: "anywhere" }}>
            {title}
            {changed && <span className="label" style={{ marginLeft: 8, color: "var(--color-accent)" }}>変更あり</span>}
          </span>
          <span className="label" style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {many && part.refs.length === 1 ? `${users[0]} ／ ` : ""}
            {part.draft.trim() || "(なし)"}
          </span>
        </span>
        <span className="measured" style={{ color: "var(--color-muted)", whiteSpace: "nowrap" }}>
          {[part.random && "ランダム", many && `${part.refs.length}件`].filter(Boolean).join(" ／ ")}
        </span>
      </summary>
      {open && (
        <div style={{ display: "grid", gap: "var(--space-xs)", padding: "var(--space-sm)" }}>
          {part.random && <span className="label">1行が1候補で、1枚ごとに抽選します。1行だけ残すと、それに固定できます。</span>}
          {many && (
            <span className="label" style={{ overflowWrap: "anywhere" }}>
              対象: {users.slice(0, 5).join("、")}
              {users.length > 5 ? ` ほか${users.length - 5}` : ""}
            </span>
          )}
          <TagField multiline value={part.draft} onChange={onChange} rows={part.random ? 8 : 4} style={mono} aria-label={title} />
          {variable && <TextPresets named scope={`var:${variable}`} label={title} value={part.draft} onPick={onChange} />}
        </div>
      )}
    </details>
  );
}
