// 「black swimsuit」のような色指定つきのタグを見つけて、色だけ・タグごと差し替えるための処理。
import { parseTags, removeTag } from "./tag-list";

const BASE =
  "black|white|red|blue|green|yellow|orange|purple|pink|brown|gr[ae]y|silver|gold(?:en)?|blonde?|aqua|cyan|teal|turquoise|navy|violet|indigo|lavender|magenta|crimson|scarlet|maroon|burgundy|beige|khaki|olive";
const ONE = `(?:(?:light|dark|pale|deep|bright|pastel|neon|hot|sky|navy|royal|wine|emerald|lime|mint)[ _-])?(?:${BASE})`;
/** 「black and white」「red/black」は、まとめて1つの色とみなす */
const COLOR = new RegExp(`(?<![a-z0-9])${ONE}(?:(?:[ _]and[ _]|[ _]?[/&][ _]?)${ONE})*(?![a-z0-9])`, "i");

/** タグから、強調のカッコと重みを除いた本体の範囲。例: "(black swimsuit:1.2)" → "black swimsuit" */
function coreRange(tag: string): [number, number] {
  let start = 0;
  let end = tag.length;
  const pair: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
  // 対応の取れていないカッコ(カンマをまたぐ強調の片割れ)と、全体を包むカッコだけを外す。\( \) はタグの一部
  for (;;) {
    const s = tag.slice(start, end);
    const stack: number[] = [];
    const match = new Map<number, number>();
    const orphans: number[] = [];
    for (let i = 0; i < s.length; i++) {
      if (s[i] === "\\") i++;
      else if (pair[s[i]]) stack.push(i);
      else if (")]}".includes(s[i])) {
        const open = stack.pop();
        if (open === undefined) orphans.push(i);
        else match.set(open, i);
      }
    }
    const last = s.length - 1;
    const head = !!pair[s[0]] && (!match.has(0) || match.get(0) === last);
    const tail = orphans.includes(last) || (head && match.get(0) === last);
    if (!head && !tail) break;
    if (head) start++;
    if (tail) end -= 1 + (/:\s*[\d.]+$/.exec(tag.slice(start, end - 1))?.[0].length ?? 0);
    while (start < end && tag[start] === " ") start++;
    while (end > start && tag[end - 1] === " ") end--;
  }
  return [start, end];
}

const keyOf = (core: string) => core.toLowerCase().replace(/[_\s]+/g, " ").trim();

export interface ColorTag {
  /** 大文字小文字・アンダースコアの違いを無視した同一判定用 */
  key: string;
  text: string;
  color: string;
}

function colorTagsIn(text: string) {
  return parseTags(text).flatMap((token) => {
    if (token.text.startsWith("<")) return []; // <lora:...> など
    const [s, e] = coreRange(token.text);
    const core = token.text.slice(s, e);
    const color = COLOR.exec(core)?.[0];
    // 色の名前だけのタグは、何の色かを指定していないので対象外
    if (!color || color.length === core.length) return [];
    return [{ token, start: token.start + s, end: token.start + e, key: keyOf(core), text: core, color }];
  });
}

/** 色指定つきのタグの一覧(重複なし・出てきた順) */
export function findColorTags(text: string): ColorTag[] {
  const seen = new Map<string, ColorTag>();
  for (const { key, text: t, color } of colorTagsIn(text)) if (!seen.has(key)) seen.set(key, { key, text: t, color });
  return [...seen.values()];
}

/** タグの最初の色を置き換える。"black swimsuit" + "light blue" → "light blue swimsuit" */
export function recolor(tag: string, color: string): string {
  const c = tag.includes("_") && !tag.includes(" ") ? color.trim().replace(/\s+/g, "_") : color.trim();
  return tag.replace(COLOR, () => c);
}

/** 色指定つきのタグを、key ごとの新しいタグに置き換える(空ならそのタグを消す)。強調のカッコと重みは残す */
export function replaceColorTags(text: string, next: ReadonlyMap<string, string>): string {
  let out = text;
  for (const t of colorTagsIn(text).reverse()) {
    const to = next.get(t.key)?.trim();
    if (to === undefined) continue;
    const { token } = t;
    // カンマをまたぐ強調の片割れは、カッコを残さないと対応が崩れる
    const half = /[([{]/.test(text.slice(token.start, t.start)) !== /[)\]}]/.test(text.slice(t.end, token.end));
    out = to === "" && !half ? removeTag(out, token) : out.slice(0, t.start) + to + out.slice(t.end);
  }
  return out;
}
