import { NextRequest, NextResponse } from "next/server";
import { applyMosaicEdits } from "@/lib/server/mosaic-strokes";
import { isStroke, type MosaicEdit } from "@/lib/comfy/mosaic-path";
import { fail } from "@/lib/server/http";

export const dynamic = "force-dynamic";

const isEdit = (v: unknown): v is MosaicEdit => {
  const e = v as MosaicEdit | null;
  return !!e && typeof e.id === "string" && Array.isArray(e.strokes) && e.strokes.every(isStroke);
};

/** POST { path, base, edits }  なぞった線の座標だけを受け取り、PC 側で mosaic/ の画像にモザイクをかける */
export async function POST(req: NextRequest) {
  try {
    const b = (await req.json()) as { path?: string; base?: string; edits?: unknown };
    if (!b.path || !b.base || !Array.isArray(b.edits) || !b.edits.every(isEdit)) return NextResponse.json({ error: "保存する内容が不正です" }, { status: 400 });
    await applyMosaicEdits(b.path, b.base, b.edits);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
