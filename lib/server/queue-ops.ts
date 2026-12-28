import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { buildWorkflow } from "@/lib/comfy/workflow-builder";
import { renderItem, type ItemTemplate } from "@/lib/comfy/item";
import { buildOutputPrefix } from "@/lib/comfy/prompt";
import { applyEdits, groupParts, type PartEdit, type PartGroup } from "@/lib/comfy/template-parts";
import type { ImageMetadata, LoraEntry, Size } from "@/lib/comfy/comfy-types";
import { isValidSize, missingSizes, pickSize, planSizes, sizeKey } from "@/lib/comfy/size";
import { ComfyError, deletePending, getHistory, getQueue, interrupt, submitPrompt } from "./comfy";
import { UserError } from "./http";
import { getOutputDir, safePath } from "./env";
import {
  readEntries,
  updateEntries,
  updateJobs,
  readHeld,
  readJobs,
  readTodo,
  updateTodo,
  writeHeld,
  type HeldEntry,
  type PendingJob,
} from "./store";
import { DATA_DIR } from "./env";
import type { PlannedItem } from "./plan";
import { findMoreSource, frozenTemplate, scanFolderSizes, type GroupSizes } from "./more";
import { checkThermal } from "./thermal";

const MAX_IMAGES_PER_ENTRY = 500;

// ---- 保留(まだ送らない) ------------------------------------------------------------

export function addToHeld(items: PlannedItem[]): { entries: number; images: number } {
  const held = readHeld();
  const added: HeldEntry[] = items.map((it) => {
    const count = Math.min(it.count, MAX_IMAGES_PER_ENTRY);
    return {
      id: randomUUID(),
      template: { ...it.template, sizePlan: planSizes(it.template.settings, count) },
      count,
      addedAt: Date.now(),
      ...(it.setId ? { setId: it.setId, setName: it.setName } : {}),
    };
  });
  writeHeld([...held, ...added]);
  return { entries: added.length, images: added.reduce((s, e) => s + e.count, 0) };
}

export function removeHeld(id: string | "all"): void {
  writeHeld(id === "all" ? [] : readHeld().filter((e) => e.id !== id));
}

// ---- 保留・待機中のタグの編集 -------------------------------------------------------------

/** 指定したアイテム(保留・これから送る分・送信済みで待機中)の、編集できる項目を集める */
export function readQueueTags(ids: string[]): PartGroup[] {
  const entries = readEntries();
  const templates = new Map([...readHeld(), ...readTodo()].map((e) => [e.id, e.template]));
  return groupParts(
    ids.flatMap((id) => {
      const template = templates.get(id) ?? entries[id]?.template;
      return template ? [{ id, template }] : [];
    }),
  );
}

/**
 * キューのアイテムのタグを書き換える。ライブラリのプリセットは変えない。
 * すでに ComfyUI の待機列にある分(次の1枚など)は、新しい内容で送り直す。実行中の1枚はそのまま続ける。
 */
export function editQueueTags(edits: PartEdit[]): Promise<{ applied: number; skipped: number }> {
  return exclusive(async () => {
    const requested = edits.reduce((n, e) => n + e.refs.length, 0);
    const ids = new Set(edits.flatMap((e) => e.refs.map((r) => r.id)));
    const appliedBy = new Map<string, number>();
    const edit = (id: string, template: ItemTemplate): ItemTemplate => {
      if (!ids.has(id)) return template;
      const r = applyEdits(id, template, edits);
      // 同じアイテムは、これから送る分と雛形の両方にあるので、二重に数えない
      if (r.applied > 0) appliedBy.set(id, Math.max(appliedBy.get(id) ?? 0, r.applied));
      return r.template;
    };
    writeHeld(readHeld().map((h) => ({ ...h, template: edit(h.id, h.template) })));
    updateTodo((all) => all.map((t) => ({ ...t, template: edit(t.id, t.template) })));
    updateEntries((all) => Object.fromEntries(Object.entries(all).map(([id, r]) => [id, { ...r, template: edit(id, r.template) }])));

    const applied = [...appliedBy.values()].reduce((n, x) => n + x, 0);
    if (applied === 0) throw new UserError("編集している間にキューの内容が変わったため、反映できませんでした。開き直してください");

    const sent = readJobs().filter((j) => j.kind === "batch" && appliedBy.has(j.entryId));
    if (sent.length > 0) {
      const pending = new Set((await getQueue()).pending.map((q) => q.promptId));
      for (const old of sent) if (pending.has(old.promptId)) await resubmit(old);
    }
    return { applied, skipped: requested - applied };
  });
}

/** 待機列の1枚を、いまの雛形で送り直す。新しいものを先に入れるので、途中で失敗しても元の1枚は残る */
async function resubmit(old: PendingJob): Promise<void> {
  const entry = readEntries()[old.entryId];
  if (!entry) return;
  const next = await submitImage({ template: entry.template, entryId: old.entryId, index: old.index, kind: old.kind, outputPrefix: old.outputPrefix, size: old.meta.settings });
  updateJobs((js) => [...js, next]);
  await deletePending([old.promptId]);
  const q = await getQueue();
  // 入れ替えている間に元の1枚の実行が始まった・終わったときは、増えないよう新しいほうを取り下げる
  const started = q.running.some((x) => x.promptId === old.promptId) || (await getHistory(old.promptId)) !== null;
  const drop = started ? next.promptId : old.promptId;
  if (started) await deletePending([drop]);
  updateJobs((js) => js.filter((j) => j.promptId !== drop));
}

// ---- 1枚分を組み立てて ComfyUI へ送る -----------------------------------------------------

interface SubmitArgs {
  template: ItemTemplate;
  entryId: string;
  index: number;
  kind: PendingJob["kind"];
  front?: boolean | "now";
  /** テスト生成は本番のフォルダを汚さないよう専用フォルダへ出す */
  outputPrefix?: string;
  /** やり直しで引き継ぐ解像度。省略時は雛形の設定から決める */
  size?: Size;
}

/** 雛形の画像の保存先(フォルダ/接頭辞) */
const targetPrefix = (t: ItemTemplate) => t.outputPrefix ?? buildOutputPrefix(t.loraName, t.filePrefix);

async function submitImage({ template: t, entryId, index, kind, front, outputPrefix, size }: SubmitArgs): Promise<PendingJob> {
  const r = renderItem(t);
  const prefix = outputPrefix ?? targetPrefix(t);
  const settings = { ...t.settings, ...pickSize(t.settings, size ?? t.sizePlan?.[index]) };
  const { workflow, seed, upscaleSeed } = buildWorkflow({
    settings,
    loras: r.loras,
    positivePrompt: r.positive,
    negativePrompt: t.negativePrompt,
    outputPrefix: prefix,
  });
  const promptId = await submitPrompt(workflow, { front });
  const meta: ImageMetadata = {
    mode: "normal",
    loraName: t.loraName,
    positivePrompt: r.positive,
    negativePrompt: t.negativePrompt,
    settings: { ...settings, randomizeSeed: false, seed, ...(upscaleSeed != null ? { upscaleSeed } : {}) },
    loras: r.loras,
    queueLabel: t.label,
    createdAt: Date.now(),
    appliedAdditional: r.pickedAdditional,
    bindings: Object.keys(r.bindings).length ? r.bindings : undefined,
    randomChoices: r.choices.length ? r.choices : undefined,
  };
  return { promptId, kind, entryId, index, label: t.label, outputPrefix: prefix, meta, submittedAt: Date.now() };
}

// ---- 開始: 保留中のものを「これから送る分」に移し、1枚ずつ ComfyUI へ送る ---------------------------------------

/**
 * ComfyUI のキューに常に置いておく枚数(実行中 + 次の1枚)。v1 と同じく、全部を一度に投げず逐次送る。
 * 次の1枚を先に置いておくのは、1枚終わってから次を送るまでの GPU の空きをなくすため。
 */
const FEED_WINDOW = 2;

export interface StartResult {
  /** 開始したアイテムの枚数の合計 */
  submitted: number;
  remainingHeld: number;
  error?: string;
  /** GPU が熱いので、下がるまで待ってから送り始める(再開する温度) */
  coolingUntil?: number;
}

const feedState = globalThis as unknown as { __cpFeedChain?: Promise<unknown>; __cpFeedError?: string | null };

/** 送り出しと、一時停止・取り消しは同時に走らせない(同じ「これから送る分」を触るため)。プロセスをまたぐ排他はファイルロック。 */
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = (feedState.__cpFeedChain ?? Promise.resolve()).then(() => withFileLock(fn));
  feedState.__cpFeedChain = run.catch(() => undefined);
  return run;
}

const FEED_LOCK = path.join(DATA_DIR, "feed.lock");

async function withFileLock<T>(fn: () => Promise<T>): Promise<T> {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      const fd = fs.openSync(FEED_LOCK, "wx");
      fs.closeSync(fd);
      try {
        return await fn();
      } finally {
        fs.rmSync(FEED_LOCK, { force: true });
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      // 落ちたサーバーが残したロックは、30秒たったら無効とみなす
      try {
        if (Date.now() - fs.statSync(FEED_LOCK).mtimeMs > 30_000) fs.rmSync(FEED_LOCK, { force: true });
      } catch {}
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  throw new UserError("別のサーバーが送信中です。少し待ってからやり直してください");
}

export function lastFeedError(): string | null {
  return feedState.__cpFeedError ?? null;
}

/** 開始: 保留をすべて「これから送る分」に移して、最初の分を送る。以降は送り出し(feed)が1枚ずつ続ける。 */
export async function startHeld(): Promise<StartResult> {
  const held = readHeld();
  if (held.length === 0) throw new ComfyError("保留中の生成がありません", 400);
  await exclusive(async () => {
    const now = readHeld();
    updateEntries((e) => ({
      ...e,
      ...Object.fromEntries(now.map((h) => [h.id, { template: h.template, total: h.count, ...(h.setId ? { setId: h.setId, setName: h.setName } : {}) }])),
    }));
    updateTodo((t) => [
      ...t,
      ...now.map((h) => ({ id: h.id, template: h.template, remaining: h.count, nextIndex: 0, addedAt: h.addedAt, ...(h.setId ? { setId: h.setId, setName: h.setName } : {}) })),
    ]);
    writeHeld([]);
    feedState.__cpFeedError = null;
  });
  const r = await feed();
  const thermal = await checkThermal();
  return {
    submitted: held.reduce((n, h) => n + h.count, 0),
    remainingHeld: readHeld().length,
    error: r.error,
    ...(thermal.cooling ? { coolingUntil: thermal.resumeAt } : {}),
  };
}

/**
 * 「これから送る分」から、ComfyUI のキューが FEED_WINDOW 枚に満たない分だけ、1枚ずつ送る。
 * 定期的に呼ばれる(lib/server/feeder.ts)ので、端末を閉じていても生成は続く。
 * GPU が熱い間は送らない(ComfyUI に置いてある分は終わるので、そのあと GPU が空いて冷える)。
 */
export async function feed(): Promise<{ submitted: number; error?: string }> {
  if (readTodo().length === 0) return { submitted: 0 };
  if ((await checkThermal()).cooling) return { submitted: 0 };
  return exclusive(async () => {
    let submitted = 0;
    try {
      const queue = await getQueue();
      let inflight = queue.running.length + queue.pending.length;
      while (inflight < FEED_WINDOW) {
        const t = readTodo()[0];
        if (!t) break;
        const job = await submitImage({ template: t.template, entryId: t.id, index: t.nextIndex, kind: "batch" });
        // 送っている間に取り消し・一時停止された(これから送る分から外れた)ときは、いま送った1枚も取り下げる
        const still = readTodo().find((x) => x.id === t.id && x.nextIndex === t.nextIndex);
        if (!still) {
          await deletePending([job.promptId]).catch(() => undefined);
          continue;
        }
        updateJobs((js) => [...js, job]);
        updateTodo((all) => all.flatMap((x) => (x.id !== t.id ? [x] : x.remaining <= 1 ? [] : [{ ...x, remaining: x.remaining - 1, nextIndex: x.nextIndex + 1 }])));
        inflight++;
        submitted++;
      }
      feedState.__cpFeedError = null;
      return { submitted };
    } catch (e) {
      // ComfyUI が落ちている・繋がらないときなど。残りは「これから送る分」に残るので、次の回でまた試す
      const message = e instanceof Error ? e.message : String(e);
      feedState.__cpFeedError = message;
      return { submitted, error: message };
    }
  });
}

// ---- 一時停止: いま実行中のプリセット(1アイテム)が終わったら止める ------------------------------------------------

export interface PausePlan {
  /** いま実行中のプリセット名(例: 事前待機) */
  currentName: string;
  /** 一時停止すると保留に戻る(まだ ComfyUI に送られている待機中の)枚数 */
  holdImages: number;
  /** 保留に戻すジョブ(アイテムごと) */
  hold: { entryId: string; promptIds: string[] }[];
}

/**
 * いま実行中のプリセット(一括キューの1アイテム。セットの中の「事前待機」など)の残りは続け、
 * それ以外の待機中のジョブを、保留に戻す対象として数える。実行中のもの・テストと再生成は対象外。
 */
export function planPause(queue: { running: { promptId: string }[]; pending: { promptId: string }[] }): PausePlan | null {
  const jobs = readJobs();
  const entries = readEntries();
  const runningIds = new Set(queue.running.map((q) => q.promptId));
  const current = jobs.find((j) => runningIds.has(j.promptId) && j.kind === "batch") ?? jobs.find((j) => runningIds.has(j.promptId));
  if (!current) return null;
  const cur = entries[current.entryId];
  const keeps = (entryId: string) => entryId === current.entryId;

  const byEntry = new Map<string, string[]>();
  for (const q of queue.pending) {
    const j = jobs.find((x) => x.promptId === q.promptId);
    if (!j || j.kind !== "batch" || keeps(j.entryId)) continue;
    byEntry.set(j.entryId, [...(byEntry.get(j.entryId) ?? []), j.promptId]);
  }
  const hold = [...byEntry].map(([entryId, promptIds]) => ({ entryId, promptIds }));
  const todoImages = readTodo()
    .filter((t) => !keeps(t.id))
    .reduce((n, t) => n + t.remaining, 0);
  return { currentName: cur?.template.filePrefix || current.label, holdImages: hold.reduce((n, h) => n + h.promptIds.length, 0) + todoImages, hold };
}

/**
 * 実行中のプリセットはそのまま最後まで続け、残りの待機中を保留に戻す。ComfyUI は何も実行しなくなるので、
 * そのプリセットが終わると止まる。再開は保留の「開始」(いつもの手順)。
 */
export function pauseAfterCurrentSet(): Promise<{ currentName: string; held: number }> {
  return exclusive(async () => {
    const plan = planPause(await getQueue());
    if (!plan) throw new UserError("実行中の生成がありません");
    if (plan.holdImages === 0) throw new UserError("このプリセットのあとに待っている生成はありません(止めなくても、終わると止まります)");

    const ids = plan.hold.flatMap((h) => h.promptIds);
    if (ids.length) await deletePending(ids);
    // 消している間に実行が始まったものは、そのまま続ける(出力を取りこぼさないよう、記録も残す)
    const nowRunning = new Set((await getQueue()).running.map((q) => q.promptId));
    const removed = new Set(ids.filter((id) => !nowRunning.has(id)));
    const currentEntry = readJobs().find((j) => nowRunning.has(j.promptId) && j.kind === "batch")?.entryId ?? null;

    const entries = readEntries();
    const toHold: HeldEntry[] = [];
    for (const h of plan.hold) {
      const mine = h.promptIds.filter((id) => removed.has(id));
      const rec = entries[h.entryId];
      if (mine.length === 0 || !rec) continue;
      // 解像度を等分しているときは、取り消した分の解像度を引き継ぐ
      const sizePlan = rec.template.sizePlan && readJobs().flatMap((j) => (mine.includes(j.promptId) && j.meta.settings ? [{ width: j.meta.settings.width, height: j.meta.settings.height }] : []));
      toHold.push({ id: randomUUID(), template: { ...rec.template, sizePlan }, count: mine.length, addedAt: Date.now(), ...(rec.setId ? { setId: rec.setId, setName: rec.setName } : {}) });
    }
    // まだ送っていない分(実行中のプリセット以外)も保留に戻す
    const todoOthers = readTodo().filter((t) => t.id !== currentEntry);
    for (const t of todoOthers) toHold.push({ id: randomUUID(), template: { ...t.template, sizePlan: t.template.sizePlan?.slice(t.nextIndex) }, count: t.remaining, addedAt: Date.now(), ...(t.setId ? { setId: t.setId, setName: t.setName } : {}) });

    // 以降は await を挟まず、ジョブ・これから送る分・雛形・保留をまとめて更新する
    updateJobs((js) => js.filter((j) => !removed.has(j.promptId)));
    updateTodo((all) => all.filter((t) => t.id === currentEntry));
    updateEntries((all) => {
      const next = { ...all };
      for (const h of plan.hold) {
        const mine = h.promptIds.filter((id) => removed.has(id)).length;
        const rec = next[h.entryId];
        if (!rec || mine === 0) continue;
        const left = rec.total - mine;
        if (left <= 0) delete next[h.entryId];
        else next[h.entryId] = { ...rec, total: left };
      }
      for (const t of todoOthers) {
        const rec = next[t.id];
        if (!rec) continue;
        const left = rec.total - t.remaining;
        if (left <= 0) delete next[t.id];
        else next[t.id] = { ...rec, total: left };
      }
      return next;
    });
    writeHeld([...toHold, ...readHeld()]);
    return { currentName: plan.currentName, held: toHold.reduce((n, h) => n + h.count, 0) };
  });
}

// ---- テスト生成(待たずに先頭へ割り込ませて1枚) ---------------------------------------------

export async function submitTest(item: PlannedItem, size?: Size): Promise<{ promptId: string; label: string; size: Size }> {
  const entryId = randomUUID();
  const job = await submitImage({
    template: item.template,
    entryId,
    index: 0,
    kind: "test",
    front: true,
    outputPrefix: buildOutputPrefix("test", item.template.filePrefix),
    size,
  });
  updateEntries((e) => ({ ...e, [entryId]: { template: item.template, total: 1 } }));
  updateJobs((js) => [...js, job]);
  const { width, height } = job.meta.settings!;
  return { promptId: job.promptId, label: job.label, size: { width, height } };
}

// ---- 実行中の「やり直し」「中止」 ----------------------------------------------------------

export type RedoMode = "reroll" | "same";

/**
 * 実行中(または指定)の1枚を中断して、同じ位置へ作り直す。
 *  - same:   完全に同じプロンプトで、別シード
 *  - reroll: ランダム要素(ランダム行・変数・構図)も引き直す
 * 先に新しいジョブを待機列の先頭へ入れてから、元のジョブだけを中断する。
 */
export async function redo(mode: RedoMode, promptId?: string): Promise<{ promptId: string }> {
  const queue = await getQueue();
  const targetId = promptId ?? queue.running[0]?.promptId;
  const jobs = readJobs();
  const job = targetId ? jobs.find((j) => j.promptId === targetId) : undefined;
  if (!job) throw new ComfyError("やり直せる生成が見つかりません", 404);

  const entry = readEntries()[job.entryId];
  let next: PendingJob;
  if (mode === "reroll" && entry && job.kind !== "regen") {
    next = await submitImage({
      template: entry.template,
      entryId: job.entryId,
      index: job.index,
      kind: job.kind,
      front: "now",
      outputPrefix: job.outputPrefix,
      size: job.meta.settings,
    });
  } else {
    const m = job.meta;
    if (!m.settings) throw new ComfyError("この生成の設定が見つかりません", 404);
    const { workflow, seed, upscaleSeed } = buildWorkflow({
      settings: { ...m.settings, randomizeSeed: true },
      loras: m.loras ?? [],
      positivePrompt: m.positivePrompt,
      negativePrompt: m.negativePrompt ?? "",
      outputPrefix: job.outputPrefix,
    });
    const newId = await submitPrompt(workflow, { front: "now" });
    next = {
      ...job,
      promptId: newId,
      submittedAt: Date.now(),
      meta: { ...m, settings: { ...m.settings, randomizeSeed: false, seed, ...(upscaleSeed != null ? { upscaleSeed } : {}) } },
    };
  }

  updateJobs((js) => [...js.filter((j) => j.promptId !== job.promptId), next]);
  // 実行中なら中断、順番待ちならキューから外す(待機中のものに interrupt は効かない)
  if (queue.running.some((q) => q.promptId === job.promptId)) await interrupt(job.promptId);
  else await deletePending([job.promptId]);
  return { promptId: next.promptId };
}

/** そのアイテムの残り(待機中)を取り消し、実行中の1枚も止める。テスト・再生成は単独のジョブ。 */
export async function cancelEntry(entryId: string): Promise<void> {
  // これから送る分から先に外す(送り出しが、取り消した分を送り続けないように)
  await exclusive(async () => updateTodo((all) => all.filter((t) => t.id !== entryId)));
  const jobs = readJobs();
  const mine = jobs.filter((j) => j.entryId === entryId);
  const queue = await getQueue();
  const running = new Set(queue.running.map((q) => q.promptId));
  const pendingIds = mine.filter((j) => !running.has(j.promptId)).map((j) => j.promptId);
  if (pendingIds.length) await deletePending(pendingIds);
  for (const j of mine) if (running.has(j.promptId)) await interrupt(j.promptId);
  updateJobs((js) => js.filter((j) => j.entryId !== entryId));
  updateEntries((all) => Object.fromEntries(Object.entries(all).filter(([id]) => id !== entryId)));
}

// ---- ギャラリーの画像を、プロンプトを編集して再生成 ---------------------------------------------

export interface RegenerateArgs {
  path: string;
  positivePrompt?: string;
  negativePrompt?: string;
  /** false: seed を固定して再現 */
  randomizeSeed?: boolean;
  seed?: number;
}

export async function regenerate(a: RegenerateArgs): Promise<{ promptId: string }> {
  const outputDir = getOutputDir();
  const full = safePath(outputDir, a.path);
  if (!full || !fs.existsSync(full)) throw new ComfyError("画像が見つかりません", 404);
  let meta: ImageMetadata;
  try {
    meta = JSON.parse(fs.readFileSync(`${full}.json`, "utf8")) as ImageMetadata;
  } catch {
    throw new ComfyError("この画像にはプロンプト情報が保存されていないため再生成できません", 400);
  }
  if (!meta.settings) throw new ComfyError("この画像には生成設定が保存されていません", 400);
  if (meta.mode !== "normal") throw new ComfyError("カップルモードの画像の再生成は、まだモバイル版では使えません", 400);

  const [folder] = a.path.split("/");
  const filename = path.basename(a.path);
  const base = filename.slice(0, filename.length - path.extname(filename).length);
  const outputPrefix = `${folder}/__regen_${base}`;
  const positivePrompt = a.positivePrompt ?? meta.positivePrompt;
  const negativePrompt = a.negativePrompt ?? meta.negativePrompt ?? "";
  const pinSeed = a.randomizeSeed === false;
  const seed = pinSeed ? (a.seed ?? meta.settings.seed) : Math.floor(Math.random() * 2 ** 32);

  const loras: LoraEntry[] = meta.loras ?? [];
  const { workflow, upscaleSeed } = buildWorkflow({
    settings: { ...meta.settings, randomizeSeed: false, seed },
    loras,
    positivePrompt,
    negativePrompt,
    outputPrefix,
  });
  const promptId = await submitPrompt(workflow, { front: true });

  const releaseDir = safePath(outputDir, `${folder}_release`);
  const released = !!releaseDir && fs.existsSync(path.join(releaseDir, filename));
  const job: PendingJob = {
    promptId,
    kind: "regen",
    entryId: randomUUID(),
    index: 0,
    label: `再生成: ${filename}`,
    outputPrefix,
    meta: {
      ...meta,
      positivePrompt,
      negativePrompt,
      settings: { ...meta.settings, randomizeSeed: false, seed, ...(upscaleSeed != null ? { upscaleSeed } : {}) },
      createdAt: Date.now(),
    },
    regen: { sourcePath: a.path, releaseAfter: released },
    submittedAt: Date.now(),
  };
  updateJobs((js) => [...js, job]);
  return { promptId };
}

// ---- 「このプリセットをあと n 枚」 --------------------------------------------------------

export interface MoreResult {
  entryId: string;
  submitted: number;
  /** true: 構成(プリセット・ランダム部分)を復元できず、同じプロンプトを別シードで作る */
  samePromptOnly: boolean;
}

/**
 * ギャラリーのプリセット(ファイル名の接頭辞)ごとに、元と同じ構成のまま count 枚を追加で作る。
 * ランダム部分(ランダム行・変数・構図)と seed は1枚ごとに引き直し、保存先は同じフォルダ・同じ接頭辞(連番は続きから)。
 * 待たずに済むよう待機列の先頭へ入れる。やり直し・中止はキューと同じ操作でできる。
 */
export async function startMore(folder: string, group: string, count: number): Promise<MoreResult> {
  const n = Math.min(Math.max(Math.floor(count) || 1, 1), 200);
  const src = findMoreSource(folder, group);
  if (!src) throw new UserError("この画像には生成設定が残っていないため、追加で生成できません");

  const entryId = randomUUID();
  const outputPrefix = `${folder}/${group}`;
  let submitted = 0;

  if (src.template) {
    const template = { ...src.template, sizePlan: planSizes(src.template.settings, n), outputPrefix };
    updateEntries((e) => ({ ...e, [entryId]: { template, total: n } }));
    try {
      for (let i = 0; i < n; i++) {
        const job = await submitImage({ template, entryId, index: i, kind: "batch", front: true, outputPrefix });
        updateJobs((js) => [...js, job]);
        submitted++;
      }
    } catch (e) {
      if (submitted === 0) updateEntries((all) => Object.fromEntries(Object.entries(all).filter(([id]) => id !== entryId)));
      else updateEntries((all) => (all[entryId] ? { ...all, [entryId]: { ...all[entryId], total: submitted } } : all));
      if (submitted === 0) throw e;
    }
    return { entryId, submitted, samePromptOnly: false };
  }

  // 雛形が無い画像: 同じプロンプトのまま、1枚ごとに別シード
  const m = src.meta;
  const label = `${group}(追加)`;
  try {
    for (let i = 0; i < n; i++) {
      const { workflow, seed, upscaleSeed } = buildWorkflow({
        settings: { ...m.settings!, randomizeSeed: true },
        loras: m.loras ?? [],
        positivePrompt: m.positivePrompt,
        negativePrompt: m.negativePrompt ?? "",
        outputPrefix,
      });
      const promptId = await submitPrompt(workflow, { front: true });
      updateJobs((js) => [
        ...js,
        {
          promptId,
          kind: "batch",
          entryId,
          index: i,
          label,
          outputPrefix,
          meta: { ...m, settings: { ...m.settings!, randomizeSeed: false, seed, ...(upscaleSeed != null ? { upscaleSeed } : {}) }, createdAt: Date.now() },
          submittedAt: Date.now(),
        },
      ]);
      submitted++;
    }
  } catch (e) {
    if (submitted === 0) throw e;
  }
  return { entryId, submitted, samePromptOnly: true };
}

// ---- フォルダに足りない解像度を、プリセットごとに追加 ------------------------------------------------

/** フォルダの解像度ごとの枚数。すでにキューにある分(保留・これから送る分・送信済み)も数え、二重に積まないようにする。 */
export function folderSizes(folder: string): GroupSizes[] {
  const groups = scanFolderSizes(folder);
  if (!groups) throw new UserError("フォルダが見つかりません");
  const byPrefix = new Map(groups.map((g) => [`${folder}/${g.group}`, g]));
  const add = (prefix: string, sizes: Size[]) => {
    const counts = byPrefix.get(prefix)?.counts;
    if (counts) for (const s of sizes) counts[sizeKey(s)] = (counts[sizeKey(s)] ?? 0) + 1;
  };
  // 1枚ごとに抽選する分は、どの解像度になるか決まっていないので数えない
  const planned = (t: ItemTemplate, from: number, count: number) =>
    t.sizePlan?.slice(from, from + count) ?? (t.settings.randomSize && t.settings.sizePool?.length ? [] : Array<Size>(count).fill(t.settings));
  for (const h of readHeld()) add(targetPrefix(h.template), planned(h.template, 0, h.count));
  for (const t of readTodo()) add(targetPrefix(t.template), planned(t.template, t.nextIndex, t.remaining));
  for (const j of readJobs()) if (j.meta.settings) add(j.outputPrefix, [j.meta.settings]);
  return groups;
}

export interface FillResult {
  /** 追加したプリセットの数と、枚数の合計 */
  presets: number;
  images: number;
  /** 生成設定が残っていないため、追加できなかったプリセット */
  skipped: string[];
  error?: string;
}

/**
 * フォルダの各プリセットに、sizes のうちまだ1枚も無い解像度だけを count 枚ずつ追加する。
 * 枚数が多くなるので「あと n 枚」と違って先頭へ割り込まず、「これから送る分」の最後に積んで1枚ずつ送る。
 */
export async function startFillSizes(folder: string, sizes: Size[], count: number): Promise<FillResult> {
  if (!Number.isInteger(count) || count < 1 || count > 50) throw new UserError("枚数は1〜50で指定してください");
  if (!sizes.length || !sizes.every(isValidSize)) throw new UserError("解像度を選んでください");
  const targets = [...new Map(sizes.map((s) => [sizeKey(s), { width: s.width, height: s.height }])).values()];
  if (targets.length * count > MAX_IMAGES_PER_ENTRY) throw new UserError(`1つのプリセットに追加できるのは${MAX_IMAGES_PER_ENTRY}枚までです`);

  // 数えるところから積むところまでを排他にして、二度押しで重複させない
  const result = await exclusive(async (): Promise<FillResult> => {
    const skipped: string[] = [];
    const items = folderSizes(folder).flatMap(({ group, counts }) => {
      const missing = missingSizes(counts, targets);
      if (!missing.length) return [];
      const src = findMoreSource(folder, group);
      if (!src) {
        skipped.push(group);
        return [];
      }
      const sizePlan = missing.flatMap((s) => Array<Size>(count).fill(s));
      const template: ItemTemplate = { ...(src.template ?? frozenTemplate(src.meta, group)), sizePlan, outputPrefix: `${folder}/${group}` };
      return [{ id: randomUUID(), template, total: sizePlan.length }];
    });
    if (!items.length) {
      throw new UserError(skipped.length ? "足りないプリセットには生成設定が残っていないため、追加で生成できません" : "選んだ解像度は、すべてのプリセットにすでにあります(キューにある分を含む)");
    }
    const set = { setId: `fill:${folder}`, setName: `解像度の追加: ${folder}` };
    updateEntries((e) => ({ ...e, ...Object.fromEntries(items.map((i) => [i.id, { template: i.template, total: i.total, ...set }])) }));
    updateTodo((t) => [...t, ...items.map((i) => ({ id: i.id, template: i.template, remaining: i.total, nextIndex: 0, addedAt: Date.now(), ...set }))]);
    return { presets: items.length, images: items.reduce((n, i) => n + i.total, 0), skipped };
  });
  const { error } = await feed();
  return { ...result, ...(error ? { error } : {}) };
}

/** 待機中をすべて取り消す: これから送る分と、ComfyUI のキューの待機中。実行中の1枚は止めない。 */
export async function clearWaiting(): Promise<void> {
  await exclusive(async () => updateTodo(() => []));
  const { clearPending } = await import("./comfy");
  await clearPending();
}
