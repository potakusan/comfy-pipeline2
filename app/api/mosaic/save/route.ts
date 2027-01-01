import { NextRequest, NextResponse } from "next/server";
import { overwriteMosaicFile } from "@/lib/server/mosaic-strokes";
import { fail } from "@/lib/server/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/mosaic/save?path=…  手で編集した画像(リクエストボディ)で、mosaic/ の既存ファイルを置き換える。
 * 普段は座標だけを送る /api/mosaic/strokes を使い、これは保存済みの線を取り消したときだけ使う
 */
export async function POST(req: NextRequest) {
  try {
    const rel = req.nextUrl.searchParams.get("path") ?? "";
    if (!rel) return NextResponse.json({ error: "画像が指定されていません" }, { status: 400 });
    const bytes = Buffer.from(await req.arrayBuffer());
    if (bytes.length === 0) return NextResponse.json({ error: "画像データが空です" }, { status: 400 });
    overwriteMosaicFile(rel, bytes, req.nextUrl.searchParams.get("base") ?? undefined);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
