import { describe, it, expect } from "vitest";
import { referenceAt, withoutToken } from "./referenceToken";

describe("explicit keyboard references", () => {
  it("does not capture mail addresses, links, paths, or selections", () => {
    for (const value of [
      "lena@example.test",
      "https://host/@test",
      "/home/name",
      "ein /pfad",
      "@ein wort",
    ])
      expect(referenceAt(value, value.length)).toBeUndefined();
    expect(referenceAt("@Text", 2, 4)).toBeUndefined();
    expect(referenceAt("@Text", 3)).toBeUndefined();
  });
  it("accepts a Unicode name and preserves the surrounding draft", () => {
    const value = "Bitte @Prüf vergleichen";
    const token = referenceAt(value, 11)!;
    expect(token).toMatchObject({ trigger: "@", query: "Prüf", start: 6 });
    expect(withoutToken(value, token)).toEqual({
      text: "Bitte vergleichen",
      cursor: 6,
    });
    expect(referenceAt("/Gründlich", 10)).toMatchObject({
      trigger: "/",
      query: "Gründlich",
    });
  });
});
