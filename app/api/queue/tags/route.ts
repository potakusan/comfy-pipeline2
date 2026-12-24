import { NextRequest, NextResponse } from "next/server";
import { editQueueTags, readQueueTags } from "@/lib/server/queue-ops";
import { fail, UserError } from "@/lib/server/http";
import type { PartEdit } from "@/lib/comfy/template-parts";

export const dynamic = "force-dynamic";

/** { ids } → 指定したアイテム(保留・待機中)の、編集できるタグの項目。id が多くなるので POST で受ける */
export async function POST(req: NextRequest) {
  try {
    const { ids } = (await req.json()) as { ids?: unknown };
    if (!Array.isArray(ids)) throw new UserError("対象が指定されていません");
    return NextResponse.json({ groups: readQueueTags(ids.map(String)) });
  } catch (e) {
    return fail(e);
  }
}

const isEdit = (e: unknown): e is PartEdit => {
  const x = e as PartEdit | null;
  return !!x && typeof x.from === "string" && typeof x.text === "string" && Array.isArray(x.refs) && x.refs.every((r) => typeof r?.id === "string" && typeof r?.key === "string");
};

/** { edits: [{ refs, from, text }] } → キューのアイテムのタグを書き換える */
export async function PUT(req: NextRequest) {
  try {
    const { edits } = (await req.json()) as { edits?: unknown };
    if (!Array.isArray(edits) || edits.length === 0 || !edits.every(isEdit)) throw new UserError("変更内容がありません");
    return NextResponse.json(await editQueueTags(edits));
  } catch (e) {
    return fail(e);
  }
}
