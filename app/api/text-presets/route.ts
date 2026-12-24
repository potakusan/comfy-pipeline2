import { NextRequest, NextResponse } from "next/server";
import { fail, UserError } from "@/lib/server/http";
import { deleteTextPreset, readTextPresets, saveTextPreset } from "@/lib/server/store";

export const dynamic = "force-dynamic";

function scopeOf(v: unknown): string {
  if (typeof v !== "string" || !/^(var:[A-Za-z0-9_]+|release:(character|group))$/.test(v)) throw new UserError("保存先が正しくありません");
  return v;
}

const textOf = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** ?scope= の入力欄に保存したプリセット */
export async function GET(req: NextRequest) {
  try {
    return NextResponse.json({ presets: readTextPresets(scopeOf(req.nextUrl.searchParams.get("scope"))) });
  } catch (e) {
    return fail(e);
  }
}

/** { scope, name, text } を保存(同じ名前は置き換え) */
export async function POST(req: NextRequest) {
  try {
    const b = (await req.json()) as Record<string, unknown>;
    const name = textOf(b.name);
    const text = textOf(b.text);
    if (!name || !text) throw new UserError("名前と内容を入力してください");
    return NextResponse.json({ presets: saveTextPreset(scopeOf(b.scope), { name, text }) });
  } catch (e) {
    return fail(e);
  }
}

/** { scope, name } を削除 */
export async function DELETE(req: NextRequest) {
  try {
    const b = (await req.json()) as Record<string, unknown>;
    return NextResponse.json({ presets: deleteTextPreset(scopeOf(b.scope), textOf(b.name)) });
  } catch (e) {
    return fail(e);
  }
}
