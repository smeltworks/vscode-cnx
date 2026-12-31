/**
 * What package.json contributes to the editor
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const manifestText = fs.readFileSync(path.join(ROOT, "package.json"), "utf-8");
const manifest = JSON.parse(manifestText) as {
  name: string;
  displayName: string;
  publisher: string;
  contributes: {
    languages: Array<{ id: string; extensions: string[] }>;
    grammars: Array<{ language: string; scopeName: string; path: string }>;
    snippets: Array<{ language: string; path: string }>;
    configuration: { properties: Record<string, unknown> };
    configurationDefaults: Record<string, unknown>;
  };
};
const { contributes } = manifest;

describe("extension manifest", () => {
  it("is the cnx extension under the smeltworks publisher", () => {
    expect(manifest.name).toBe("cnx");
    expect(manifest.displayName).toBe("cnx Language Support");
    expect(manifest.publisher).toBe("smeltworks");
  });

  it("names the old language nowhere", () => {
    expect(/c-?next/i.exec(manifestText)?.[0]).toBeUndefined();
  });

  it("registers .cnx files as the cnx language", () => {
    expect(contributes.languages).toMatchObject([
      { id: "cnx", extensions: [".cnx"] },
    ]);
  });

  it("gives the cnx language a grammar whose scope the grammar file states", () => {
    const [grammar] = contributes.grammars;
    const grammarFile = JSON.parse(
      fs.readFileSync(path.join(ROOT, grammar.path), "utf-8"),
    ) as { scopeName: string };

    expect(grammar).toMatchObject({ language: "cnx", scopeName: "source.cnx" });
    expect(grammarFile.scopeName).toBe("source.cnx");
  });

  it("gives the cnx language its snippets", () => {
    const [snippets] = contributes.snippets;

    expect(snippets.language).toBe("cnx");
    expect(fs.existsSync(path.join(ROOT, snippets.path))).toBe(true);
  });

  it("puts every setting under cnx.", () => {
    const settings = Object.keys(contributes.configuration.properties);

    expect(settings.filter((key) => !key.startsWith("cnx."))).toEqual([]);
  });

  const nestingPatterns = contributes.configurationDefaults[
    "explorer.fileNesting.patterns"
  ] as Record<string, string>;

  it("nests the generated C, C++ and header files under their .cnx file", () => {
    const defaults = contributes.configurationDefaults;

    expect(defaults["explorer.fileNesting.enabled"]).toBe(true);
    expect(nestingPatterns["*.cnx"]).toBe(
      "${capture}.c, ${capture}.cpp, ${capture}.h, ${capture}.hpp",
    );
  });

  // The editor nests one level deep, under a real file. So a test's
  // .expected.* files fold under the first of them, beside the .test.cnx.
  it("folds a test's expected files under its expected .c file", () => {
    expect(nestingPatterns["*.expected.c"]).toBe(
      "${capture}.expected.cpp, ${capture}.expected.h, ${capture}.expected.hpp, ${capture}.expected.error, ${capture}.expected.out",
    );
  });

  it("folds them under the expected .cpp file when there is no .c", () => {
    expect(nestingPatterns["*.expected.cpp"]).toBe(
      "${capture}.expected.h, ${capture}.expected.hpp, ${capture}.expected.error, ${capture}.expected.out",
    );
  });

  // The editor shows a file under none of its parents when two name each other
  it("never lets the expected .cpp file take the .c file as a child", () => {
    const children = (nestingPatterns["*.expected.cpp"] ?? "").split(", ");

    expect(children).not.toHaveLength(0);
    expect(children).not.toContain("${capture}.expected.c");
    expect(children).not.toContain("${capture}.expected.*");
  });
});
