"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { MemJobState } from "@/lib/client/types";
import { finishMosaicJob, onMosaicStarted, trackedJobs, type TrackedJob } from "@/lib/client/mosaic-jobs";
import { resumeSaves } from "@/lib/client/mosaic-saves";
import type { MosaicResult } from "@/lib/comfy/mosaic";

const POLL_MS = 1500;
const TOAST_ID = "mosaic-progress";

type Job = MemJobState<MosaicResult>;

/** 縮小・モザイクの一括処理の進捗を、どの画面にいてもトーストで出す。終わったら結果を知らせる。 */
export function MosaicProgress() {
  const router = useRouter();

  useEffect(() => {
    let alive = true;
    let busy = false;
    /** 直近に取れた進み具合。PC に一時的に届かない間も、最後の件数を出し続ける */
    const latest = new Map<string, { current: number; total: number }>();

    const show = () => {
      const jobs = trackedJobs();
      if (jobs.length === 0) return void toast.dismiss(TOAST_ID);
      let current = 0;
      let total = 0;
      for (const j of jobs) {
        const p = latest.get(j.id);
        current += p?.current ?? 0;
        total += p?.total ?? j.total;
      }
      toast.loading(
        <span>
          モザイク処理中 <span className="measured">{current} / {total}</span> 枚
        </span>,
        // 出しっぱなしになるので、下にあるボタンを塞がないよう小さくして、タップは素通しする
        { id: TOAST_ID, style: { width: "fit-content", marginInline: "auto", left: 0, right: 0, pointerEvents: "none" } },
      );
    };

    const notify = (t: TrackedJob, job: Job) => {
      const action = { label: "開く", onClick: () => router.push(`/mosaic?album=${encodeURIComponent(t.album)}`) };
      if (job.status === "failed") {
        const last = job.log.at(-1);
        toast.error(job.error ?? "モザイク処理に失敗しました", { description: last ? `${t.album}: ${last}` : t.album, duration: Infinity, closeButton: true, action });
        return;
      }
      const missed = job.results.filter((r) => r.regionCount === 0).map((r) => r.filename);
      const names = missed.slice(0, 3).join("、") + (missed.length > 3 ? ` ほか${missed.length - 3}枚` : "");
      toast.success(`${job.total}枚の処理が終わりました`, {
        description: missed.length > 0 ? `${t.album} ／ 検出なし ${missed.length}枚: ${names}` : t.album,
        duration: 10_000,
        closeButton: true,
        action,
      });
    };

    const check = async (t: TrackedJob) => {
      try {
        const res = await fetch(`/api/job?id=${encodeURIComponent(t.id)}`, { cache: "no-store" });
        if (!alive) return;
        if (res.status === 404) {
          finishMosaicJob(t);
          toast.error("モザイク処理の進捗を確認できなくなりました", { description: `${t.album}: サーバーが再起動した可能性があります。アルバムを確認してください`, duration: Infinity, closeButton: true });
          return;
        }
        if (!res.ok) return;
        const job = (await res.json()) as Job;
        if (!alive) return;
        latest.set(t.id, { current: job.current, total: job.total });
        if (job.status === "running") return;
        finishMosaicJob(t);
        notify(t, job);
      } catch {
        // PC に届かないだけなら処理は続いている。次の回で取り直す
      }
    };

    const tick = async () => {
      if (busy || document.visibilityState !== "visible" || trackedJobs().length === 0) return;
      busy = true;
      try {
        await Promise.all(trackedJobs().map(check));
      } finally {
        busy = false;
      }
      if (alive) show();
    };

    const begin = () => {
      if (trackedJobs().length > 0) show();
      void tick();
    };
    begin();
    const off = onMosaicStarted(begin);
    const timer = setInterval(() => void tick(), POLL_MS);
    const onVisible = () => void tick();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      off();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [router]);

  // 前に開いたときに送り終わらなかった、手でなぞったモザイクの保存を続ける
  useEffect(() => resumeSaves(), []);

  return null;
}
