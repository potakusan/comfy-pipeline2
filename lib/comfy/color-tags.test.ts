import { describe, expect, it } from "vitest";
import { findColorTags, recolor, replaceColorTags } from "./color-tags";

const found = (s: string) => findColorTags(s).map((t) => t.text);

describe("findColorTags", () => {
  it("色指定つきのタグだけを、重複なしで拾う", () => {
    expect(found("1girl, black swimsuit, smile\nBlack_Swimsuit, light blue ribbon, blackboard, looking back, red")).toEqual(["black swimsuit", "light blue ribbon"]);
  });
  it("コメント行・LoRA 記法は対象外", () => {
    expect(found("# red dress\n<lora:black dress:1>, white shirt")).toEqual(["white shirt"]);
  });
  it("強調のカッコと重みを除き、エスケープされたカッコはタグとして残す", () => {
    expect(found("(black swimsuit:1.2), ((red bow)), (blue eyes, white hair:1.1), black dress \\(cosplay\\), (red) scarf")).toEqual([
      "black swimsuit", "red bow", "blue eyes", "white hair", "black dress \\(cosplay\\)", "(red) scarf",
    ]);
  });
});

describe("recolor", () => {
  it("最初の色だけを置き換える", () => {
    expect(recolor("black swimsuit", "light blue")).toBe("light blue swimsuit");
    expect(recolor("black and white bikini", "red")).toBe("red bikini");
    expect(recolor("dark_blue_skirt", "light green")).toBe("light_green_skirt");
    expect(recolor("black-framed eyewear", "red")).toBe("red-framed eyewear");
    expect(recolor("black dress with red ribbon", "white")).toBe("white dress with red ribbon");
  });
});

describe("replaceColorTags", () => {
  it("指定したタグだけを、重みと改行を保って置き換える", () => {
    const m = new Map([["black swimsuit", "red swimsuit"]]);
    expect(replaceColorTags("a, (Black_swimsuit:1.2),\nblack hair, black swimsuit", m)).toBe("a, (red swimsuit:1.2),\nblack hair, red swimsuit");
  });
  it("空にするとタグを消す", () => {
    const m = new Map([["red bow", ""]]);
    expect(replaceColorTags("a, (red bow:1.2), b", m)).toBe("a, b");
    expect(replaceColorTags("a, red bow", m)).toBe("a");
    expect(replaceColorTags("(red bow, b:1.1)", m)).toBe("(, b:1.1)");
  });
});
