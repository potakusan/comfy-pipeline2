import { NextResponse, type NextRequest } from "next/server";
import { appliedClockCap } from "@/lib/server/gpu-clock";
import { ensureGpuMonitor, gpuHistory } from "@/lib/server/gpu-monitor";
import { fail } from "@/lib/server/http";
import { readThermal } from "@/lib/server/store";

export const dynamic = "force-dynamic";

/** 状態タブの GPU グラフ。?since=<ms> でそれより新しい分だけ返す。端末の時計はずれうるので、サーバーの今(now)も返す */
export async function GET(req: NextRequest) {
  try {
    ensureGpuMonitor();
    const since = Number(req.nextUrl.searchParams.get("since"));
    const { enabled, pauseAt, resumeAt } = readThermal();
    return NextResponse.json({
      ...gpuHistory(Number.isFinite(since) && since > 0 ? since : undefined),
      now: Date.now(),
      thermal: { enabled, pauseAt, resumeAt },
      clockCap: appliedClockCap() ?? null,
    });
  } catch (e) {
    return fail(e);
  }
}
