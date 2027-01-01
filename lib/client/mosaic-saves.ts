import { toast } from "sonner";
import { isStroke, type MosaicEdit, type MosaicStroke } from "@/lib/comfy/mosaic-path";
import { notifyAlbumChanged } from "./mosaic-jobs";

/**
 * 手でなぞったモザイクの保存を、画面の裏で1枚ずつ送る。編集画面は待たずに次の画像やほかのページへ移れる。
 * 送るのは、なぞった線の座標だけ(モザイクは PC 側でかける)。保存済みの線を取り消したときだけ、座標では表せないので画像を送る。
 * 座標は localStorage にも控え、送り終わる前にアプリが終了しても、次に開いたときに続きを送る。
 */
interface Entry {
  path: string;
  album: string;
  /** 編集を始めたときの画像の版 */
  base: string;
  /** 画像ごと置き換える場合の中身。edits はその上に重ねる */
  blob: Blob | null;
  edits: MosaicEdit[];
  state: "queued" | "saving" | "failed";
  error?: string;
}

const KEY = "cp2_mosaic_saves";
const PROGRESS_ID = "mosaic-saves";
const failId = (path: string) => `mosaic-save-failed:${path}`;
const PILL = { width: "fit-content", marginInline: "auto", left: 0, right: 0, pointerEvents: "none" } as const;

const entries = new Map<string, Entry>();
let running: Promise<void> | null = null;
let done = 0;

const name = (path: string) => path.split("/").pop() ?? path;
// crypto.randomUUID は https でないと使えない(Tailscale のアドレスへは http でつなぐ)
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

const warnUnload = (e: BeforeUnloadEvent) => e.preventDefault();

/** 控えを書き直す。控えに残せないもの(画像・容量不足)がある間だけ、再読み込みや終了の前に確認を出す */
function persist(): void {
  const all = [...entries.values()];
  let safe = all.every((e) => !e.blob);
  try {
    const plain = all.filter((e) => !e.blob).map(({ path, album, base, edits }) => ({ path, album, base, edits }));
    if (plain.length > 0) localStorage.setItem(KEY, JSON.stringify(plain));
    else localStorage.removeItem(KEY);
  } catch {
    safe = all.length === 0;
  }
  window.removeEventListener("beforeunload", warnUnload);
  if (!safe) window.addEventListener("beforeunload", warnUnload);
}

function showProgress(): void {
  const left = [...entries.values()].filter((e) => e.state !== "failed").length;
  toast.loading(`画像を保存中 ${done + 1} / ${done + left} 枚`, { id: PROGRESS_ID, duration: Infinity, style: PILL });
}

function showFailure(entry: Entry): void {
  toast.error("保存できませんでした", {
    id: failId(entry.path),
    description: `${name(entry.path)}: ${entry.error ?? ""}`,
    duration: Infinity,
    action: { label: "再試行", onClick: () => void (entries.get(entry.path) === entry && enqueue(entry)) },
    cancel: { label: "破棄", onClick: () => void (entries.get(entry.path) === entry && discardSave(entry.path)) },
  });
}

async function post(url: string, type: string, body: BodyInit): Promise<void> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": type }, body });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${res.status}`);
}

/** たまっている分を送る。送っている間に足された分が残れば、続けて送る */
async function send(entry: Entry): Promise<void> {
  while (entry.blob || entry.edits.length > 0) {
    if (entries.get(entry.path) !== entry) return; // 破棄された
    if (entry.blob) {
      const blob = entry.blob;
      await post(`/api/mosaic/save?path=${encodeURIComponent(entry.path)}&base=${encodeURIComponent(entry.base)}`, blob.type, blob);
      if (entry.blob === blob) entry.blob = null;
    } else {
      const edits = entry.edits;
      await post("/api/mosaic/strokes", "application/json", JSON.stringify({ path: entry.path, base: entry.base, edits }));
      entry.edits = entry.edits.filter((e) => !edits.includes(e));
    }
    persist();
  }
}

async function drain(): Promise<void> {
  done = 0;
  let saved = 0;
  for (;;) {
    const entry = [...entries.values()].find((e) => e.state === "queued");
    if (!entry) break;
    entry.state = "saving";
    showProgress();
    try {
      await send(entry);
      saved++;
      if (entries.get(entry.path) === entry) entries.delete(entry.path);
      notifyAlbumChanged(entry.album);
    } catch (e) {
      entry.state = "failed";
      entry.error = e instanceof TypeError ? "PC に接続できません" : e instanceof Error ? e.message : "";
      if (entries.get(entry.path) === entry) showFailure(entry);
    }
    done++;
    persist();
  }
  if (saved > 0) toast.success(saved === 1 ? "保存しました" : `${saved}枚を保存しました`, { id: PROGRESS_ID, duration: 2000, style: PILL });
  else toast.dismiss(PROGRESS_ID);
}

function enqueue(entry: Entry): void {
  toast.dismiss(failId(entry.path));
  if (entry.state !== "saving") entry.state = "queued"; // 送信中なら、send が続けて拾う
  entries.set(entry.path, entry);
  persist();
  if (running) showProgress();
  else
    running = drain().finally(() => {
      running = null;
    });
}

function entryFor(path: string, album: string, base: string): Entry {
  const e = entries.get(path);
  if (!e) return { path, album, base, blob: null, edits: [], state: "queued" };
  if (e.state !== "saving") e.base = base;
  return e;
}

/** なぞった線を保存する。線が空なら、残っている分(失敗したもの)の送り直しだけを行う */
export function saveStrokes(path: string, album: string, base: string, strokes: MosaicStroke[]): void {
  const e = entryFor(path, album, base);
  if (strokes.length > 0) e.edits = [...e.edits, { id: newId(), strokes }];
  if (e.blob || e.edits.length > 0) enqueue(e);
}

/** 画像ごと置き換える。それまでの未送信の線は、画像に含まれているので捨てる */
export function saveImage(path: string, album: string, base: string, blob: Blob): void {
  const e = entryFor(path, album, base);
  e.blob = blob;
  e.edits = [];
  enqueue(e);
}

/** 前に開いたときに送り終わらなかった分を、続けて送る */
export function resumeSaves(): void {
  let stored: unknown;
  try {
    stored = JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    return;
  }
  if (!Array.isArray(stored)) return;
  for (const s of stored as Partial<Entry>[]) {
    const ok = s && typeof s.path === "string" && typeof s.album === "string" && typeof s.base === "string" && Array.isArray(s.edits) && s.edits.every((e) => typeof e?.id === "string" && Array.isArray(e.strokes) && e.strokes.every(isStroke));
    if (ok && !entries.has(s.path!)) enqueue({ path: s.path!, album: s.album!, base: s.base!, edits: s.edits!, blob: null, state: "queued" });
  }
}

/** まだ PC に届いていない編集 */
export function unsavedEdits(path: string): { blob: Blob | null; strokes: MosaicStroke[]; failed: boolean } | null {
  const e = entries.get(path);
  return e ? { blob: e.blob, strokes: e.edits.flatMap((x) => x.strokes), failed: e.state === "failed" } : null;
}

/** 画像を外した・差し戻したときなど、保存する意味がなくなったものを捨てる */
export function discardSave(path: string): void {
  toast.dismiss(failId(path));
  entries.delete(path);
  persist();
}

/** 進行中の保存が終わるまで待つ(失敗したものは残る) */
export async function savesSettled(): Promise<void> {
  while (running) await running;
}

/** アルバムの編集がすべて保存されてから先へ進むための確認。保存できていない画像があれば理由つきで止める */
export async function ensureSaved(album: string): Promise<void> {
  await savesSettled();
  const failed = [...entries.values()].filter((e) => e.album === album);
  if (failed.length === 0) return;
  failed.forEach(showFailure);
  throw new Error(`保存できていない画像が${failed.length}枚あります。再試行するか破棄してから、もう一度操作してください`);
}
