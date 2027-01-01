import { toast } from "sonner";
import { notifyAlbumChanged } from "./mosaic-jobs";

/**
 * 手でなぞったモザイクの保存を、画面の裏で1枚ずつ送る。編集画面は待たずに次の画像やほかのページへ移れる。
 * 送り終わるまで(失敗したものは再試行か破棄まで)画像をここに持ち、同じ画像を開き直したときも編集後の内容を見せる。
 */
interface Entry {
  path: string;
  album: string;
  blob: Blob;
  state: "queued" | "saving" | "failed";
  error?: string;
}

const PROGRESS_ID = "mosaic-saves";
const failId = (path: string) => `mosaic-save-failed:${path}`;
const PILL = { width: "fit-content", marginInline: "auto", left: 0, right: 0, pointerEvents: "none" } as const;

const entries = new Map<string, Entry>();
let running: Promise<void> | null = null;
let done = 0;

const name = (path: string) => path.split("/").pop() ?? path;

const warnUnload = (e: BeforeUnloadEvent) => e.preventDefault();
/** 保存していない画像がある間だけ、再読み込みやアプリを閉じる前に確認を出す */
function syncUnload(): void {
  window.removeEventListener("beforeunload", warnUnload);
  if (entries.size > 0) window.addEventListener("beforeunload", warnUnload);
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
    action: {
      label: "再試行",
      onClick: () => {
        if (entries.get(entry.path) === entry) saveInBackground(entry.path, entry.album, entry.blob);
      },
    },
    cancel: {
      label: "破棄",
      onClick: () => {
        if (entries.get(entry.path) === entry) discardSave(entry.path);
      },
    },
  });
}

async function send(entry: Entry): Promise<void> {
  const res = await fetch(`/api/mosaic/save?path=${encodeURIComponent(entry.path)}`, { method: "POST", headers: { "Content-Type": entry.blob.type }, body: entry.blob });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${res.status}`);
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
      // 送っている間に同じ画像がもう一度保存されていたら、新しいほうを残して続けて送る
      if (entries.get(entry.path) === entry) entries.delete(entry.path);
      notifyAlbumChanged(entry.album);
    } catch (e) {
      entry.state = "failed";
      entry.error = e instanceof TypeError ? "PC に接続できません" : e instanceof Error ? e.message : "";
      if (entries.get(entry.path) === entry) showFailure(entry);
    }
    done++;
    syncUnload();
  }
  if (saved > 0) toast.success(saved === 1 ? "保存しました" : `${saved}枚を保存しました`, { id: PROGRESS_ID, duration: 2000, style: PILL });
  else toast.dismiss(PROGRESS_ID);
}

export function saveInBackground(path: string, album: string, blob: Blob): void {
  toast.dismiss(failId(path));
  entries.delete(path);
  entries.set(path, { path, album, blob, state: "queued" });
  syncUnload();
  if (running) showProgress();
  else
    running = drain().finally(() => {
      running = null;
    });
}

/** まだサーバーに届いていない編集後の画像 */
export function unsavedImage(path: string): { blob: Blob; failed: boolean } | null {
  const e = entries.get(path);
  return e ? { blob: e.blob, failed: e.state === "failed" } : null;
}

/** 画像を外した・差し戻したときなど、保存する意味がなくなったものを捨てる */
export function discardSave(path: string): void {
  toast.dismiss(failId(path));
  entries.delete(path);
  syncUnload();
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
