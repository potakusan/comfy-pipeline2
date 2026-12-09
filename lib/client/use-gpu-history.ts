"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { GPU_HISTORY_MS, type GpuInfo, type GpuSample } from "@/lib/comfy/gpu-stats";

interface GpuResponse {
  info: GpuInfo | null;
  error: string | null;
  intervalMs: number;
  samples: GpuSample[];
  now: number;
  thermal: { enabled: boolean; pauseAt: number; resumeAt: number };
  clockCap: number | null;
}

export interface GpuHistoryState {
  /** now はサーバーの時計(最後に取得した時点)。端末の時計はずれうるので、グラフの右端(今)はこれで決める */
  data: GpuResponse | null;
  /** 通信できなかったとき */
  error: string | null;
  loading: boolean;
}

/**
 * /api/gpu を一定間隔で読み、新しい分だけ足していく(1時間分を保つ)。
 * タブが裏に回っている間は止め、戻ったら取り直す。止めていた間の分もサーバーがためているので抜けない。
 */
export function useGpuHistory(interval = 2000): GpuHistoryState {
  const [state, setState] = useState<GpuHistoryState>({ data: null, error: null, loading: true });
  const lastT = useRef(0);
  const alive = useRef(true);
  /** 通信が遅いとき、前の取得と重なって同じ分を二重に足さない */
  const busy = useRef(false);

  const load = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const res = await fetch(lastT.current ? `/api/gpu?since=${lastT.current}` : "/api/gpu", { cache: "no-store" });
      const body = (await res.json().catch(() => ({}))) as GpuResponse & { error?: string };
      if (!alive.current) return;
      if (!res.ok) {
        setState((s) => ({ ...s, error: body.error ?? `HTTP ${res.status}`, loading: false }));
        return;
      }
      if (body.samples.length) lastT.current = body.samples[body.samples.length - 1].t;
      setState((s) => {
        const merged = s.data ? [...s.data.samples, ...body.samples] : body.samples;
        const keep = merged.findIndex((x) => x.t >= body.now - GPU_HISTORY_MS);
        return { data: { ...body, samples: keep < 0 ? [] : merged.slice(keep) }, error: null, loading: false };
      });
    } catch {
      if (alive.current) setState((s) => ({ ...s, error: "PC に接続できません。Tailscale が接続中か確認してください", loading: false }));
    } finally {
      busy.current = false;
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    // 初回取得と、以降の定期取得・復帰時の取得。state の更新は load 内の非同期完了後に行う。
    void load();
    const tick = () => {
      if (document.visibilityState === "visible") void load();
    };
    const id = setInterval(tick, interval);
    document.addEventListener("visibilitychange", tick);
    return () => {
      alive.current = false;
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [load, interval]);

  return state;
}
