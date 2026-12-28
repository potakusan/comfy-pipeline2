import { NextRequest, NextResponse } from "next/server";
import { folderSizes, startFillSizes } from "@/lib/server/queue-ops";
import { readSizePresets } from "@/lib/server/library";
import { readSettings } from "@/lib/server/store";
import { fail } from "@/lib/server/http";
import type { Size } from "@/lib/comfy/comfy-types";

export const dynamic = "force-dynamic";

/** GET ?folder=…  解像度の一覧と、プリセットごと・解像度ごとの枚数。initial はランダム解像度で選んでいる候補 */
export async function GET(req: NextRequest) {
  try {
    const groups = folderSizes(req.nextUrl.searchParams.get("folder") ?? "");
    const s = readSettings();
    return NextResponse.json({ sizes: readSizePresets(), initial: s.randomSize ? (s.sizePool ?? []) : [], groups });
  } catch (e) {
    return fail(e);
  }
}

/** POST { folder, sizes: [{ width, height }], count }  各プリセットに、まだ無い解像度だけを count 枚ずつ追加する */
export async function POST(req: NextRequest) {
  try {
    const b = (await req.json()) as { folder?: string; sizes?: Size[]; count?: number };
    return NextResponse.json(await startFillSizes(b.folder ?? "", Array.isArray(b.sizes) ? b.sizes : [], Number(b.count)));
  } catch (e) {
    return fail(e);
  }
}
