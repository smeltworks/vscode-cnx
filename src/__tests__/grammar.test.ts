/**
 * The TextMate grammar's word patterns, checked one word at a time.
 * They use no Oniguruma-only syntax, so JavaScript's RegExp reads them.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

interface IGrammarPattern {
  name?: string;
  match?: string;
}

const grammar = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, "../../syntaxes/cnx.tmLanguage.json"),
    "utf-8",
  ),
) as { repository: Record<string, { patterns: IGrammarPattern[] }> };

/** The scopes the keyword, type and literal patterns give a lone word */
function scopesOf(word: string): string[] {
  return ["keywords", "types", "literals"]
    .flatMap((section) => grammar.repository[section].patterns)
    .filter(
      (pattern) =>
        pattern.name !== undefined &&
        pattern.match !== undefined &&
        new RegExp(`^(?:${pattern.match})$`).test(word),
    )
    .map((pattern) => pattern.name!);
}

describe("TextMate grammar words", () => {
  it.each([
    ["mut", "storage.modifier.mutability.cnx"],
    ["forever", "keyword.control.cnx"],
    ["while", "keyword.control.cnx"],
    ["w0c", "storage.modifier.cnx"],
    ["w1c", "storage.modifier.cnx"],
    ["C_NULL", "constant.language.null.cnx"],
    ["NULL", "constant.language.null.cnx"],
    ["volatile", "keyword.other.cnx"],
  ])("scopes %s as %s", (word, scope) => {
    expect(scopesOf(word)).toEqual([scope]);
  });

  it.each(["sizeof", "const"])(
    "gives %s, which cnx rejects, no keyword scope",
    (word) => {
      expect(scopesOf(word)).toEqual([]);
    },
  );

  it("reads a w0c register member", () => {
    const member = grammar.repository["register-member"].patterns[0];
    const found = new RegExp(member.match!).exec("0x10 w0c u32 SR,");
    expect(found?.slice(1, 5)).toEqual(["w0c", "u32", "", "SR"]);
  });
});
