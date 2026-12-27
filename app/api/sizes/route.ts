import { NextRequest, NextResponse } from "next/server";
import { addSizePreset, deleteSizePreset } from "@/lib/server/library";
import { readSettings, writeSettings } from "@/lib/server/store";
import { fail, UserError } from "@/lib/server/http";
import { isValidSize, sameSize } from "@/lib/comfy/size";

export const dynamic = "force-dynamic";

/** 解像度の一覧(v1 と共有)への追加。body: { width, height } */
export async function POST(req: NextRequest) {
  try {
    const { width, height } = (await req.json()) as { width?: number; height?: number };
    const size = { width: Number(width), height: Number(height) };
    if (!isValidSize(size)) throw new UserError("幅と高さは、256〜4096の8の倍数で入力してください");
    const sizes = addSizePreset(size);
    if (!sizes) throw new UserError("同じ解像度がすでにあります");
    return NextResponse.json({ sizes });
  } catch (e) {
    return fail(e);
  }
}

/** 一覧から削除し、生成設定が参照していれば外す。body: { width, height } */
export async function DELETE(req: NextRequest) {
  try {
    const { width, height } = (await req.json()) as { width?: number; height?: number };
    const size = { width: Number(width), height: Number(height) };
    const sizes = deleteSizePreset(size);
    if (!sizes) throw new UserError("最後の1件は削除できません");
    const settings = readSettings();
    const sizePool = (settings.sizePool ?? []).filter((s) => !sameSize(s, size));
    const next = sameSize(settings, size) ? { width: sizes[0].width, height: sizes[0].height } : {};
    return NextResponse.json({ sizes, settings: writeSettings({ ...next, sizePool, randomSize: !!settings.randomSize && sizePool.length > 0 }) });
  } catch (e) {
    return fail(e);
  }
}
