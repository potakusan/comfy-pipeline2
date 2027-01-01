/**
 * 実行中の「縮小・モザイクの一括処理」の控え。処理そのものはサーバーで進むので、画面側はジョブの id だけ覚えておき、
 * どの画面にいても components/shell/mosaic-progress.tsx が進捗を出す。再読み込みしても続きを追えるよう localStorage にも残す。
 */
export interface TrackedJob {
  id: string;
  album: string;
  total: number;
}

const KEY = "cp2_mosaic_jobs";
const STARTED = "cp2:mosaic-started";
const FINISHED = "cp2:mosaic-finished";

let jobs: TrackedJob[] | null = null;

function readStored(): TrackedJob[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? (v as TrackedJob[]) : [];
  } catch {
    return [];
  }
}

function store(next: TrackedJob[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {}
}

export const trackedJobs = (): TrackedJob[] => (jobs ??= readStored());

export function trackMosaicJob(job: TrackedJob): void {
  jobs = [...trackedJobs(), job];
  store([...readStored().filter((j) => j.id !== job.id), job]); // ほかのタブが足した分を消さないよう、読み直してから書く
  window.dispatchEvent(new Event(STARTED));
}

/** 終わった(または追えなくなった)ジョブを控えから外し、開いている画面に知らせる */
export function finishMosaicJob(job: TrackedJob): void {
  jobs = trackedJobs().filter((j) => j.id !== job.id);
  store(readStored().filter((j) => j.id !== job.id));
  window.dispatchEvent(new CustomEvent<string>(FINISHED, { detail: job.album }));
}

export function onMosaicStarted(fn: () => void): () => void {
  window.addEventListener(STARTED, fn);
  return () => window.removeEventListener(STARTED, fn);
}

export function onMosaicFinished(fn: (album: string) => void): () => void {
  const h = (e: Event) => fn((e as CustomEvent<string>).detail);
  window.addEventListener(FINISHED, h);
  return () => window.removeEventListener(FINISHED, h);
}
