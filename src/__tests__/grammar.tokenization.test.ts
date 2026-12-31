/**
 * Tokenize fixture files with the shipped TextMate grammar and check the
 * scopes of chosen tokens. Every fixture is also transpiled by the real
 * cnx server in the integration block, so only legal cnx is tested.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as oniguruma from "vscode-oniguruma";
import * as vsctm from "vscode-textmate";
import type CnxServerClient from "../server/CnxServerClient";
import { describeIntegration, startServerClient } from "./helpers";

const GRAMMAR_PATH = path.resolve(
  __dirname,
  "../../syntaxes/cnx.tmLanguage.json",
);
const FIXTURES_DIR = path.resolve(__dirname, "fixtures/grammar");
const FIXTURE_FILES = [
  "registers.cnx",
  "register-groups.cnx",
  "brace-next-line.cnx",
  "templates.cnx",
  "pragma.cnx",
];

interface IToken {
  text: string;
  startIndex: number;
  endIndex: number;
  scopes: string[];
}

interface ITokenized {
  lines: string[];
  tokens: IToken[][];
}

let grammar: vsctm.IGrammar;

beforeAll(async () => {
  const wasm = fs.readFileSync(
    path.resolve(
      __dirname,
      "../../node_modules/vscode-oniguruma/release/onig.wasm",
    ),
  );
  const onigLib = oniguruma.loadWASM(wasm.buffer as ArrayBuffer).then(() => ({
    createOnigScanner: (patterns: string[]) =>
      new oniguruma.OnigScanner(patterns),
    createOnigString: (text: string) => new oniguruma.OnigString(text),
  }));
  const registry = new vsctm.Registry({
    onigLib,
    loadGrammar: async (scopeName: string) =>
      scopeName === "source.cnx"
        ? vsctm.parseRawGrammar(
            fs.readFileSync(GRAMMAR_PATH, "utf8"),
            GRAMMAR_PATH,
          )
        : null,
  });
  grammar = (await registry.loadGrammar("source.cnx"))!;
});

const fixture = (name: string): string =>
  fs.readFileSync(path.join(FIXTURES_DIR, name), "utf8");

function tokenize(source: string): ITokenized {
  const lines = source.split(/\r?\n/);
  const tokens: IToken[][] = [];
  let ruleStack = vsctm.INITIAL;
  for (const line of lines) {
    const result = grammar.tokenizeLine(line, ruleStack);
    tokens.push(
      result.tokens.map((token) => ({
        text: line.substring(token.startIndex, token.endIndex),
        startIndex: token.startIndex,
        endIndex: token.endIndex,
        scopes: token.scopes,
      })),
    );
    ruleStack = result.ruleStack;
  }
  return { lines, tokens };
}

/** The scopes of `tokenText` on the line that holds `lineText` */
function scopesOf(
  rendered: ITokenized,
  lineText: string,
  tokenText: string,
  occurrence = 0,
): string[] {
  let lineIndex = rendered.lines.indexOf(lineText);
  if (lineIndex === -1) {
    lineIndex = rendered.lines.findIndex((line) => line.includes(lineText));
  }
  expect(lineIndex, `line holding ${lineText}`).toBeGreaterThanOrEqual(0);
  const line = rendered.lines[lineIndex];
  let charIndex = -1;
  let fromIndex = 0;
  for (let count = 0; count <= occurrence; count++) {
    charIndex = line.indexOf(tokenText, fromIndex);
    expect(
      charIndex,
      `token ${tokenText} on line ${lineText}`,
    ).toBeGreaterThanOrEqual(0);
    fromIndex = charIndex + tokenText.length;
  }
  const token = rendered.tokens[lineIndex].find(
    (each) => each.startIndex <= charIndex && charIndex < each.endIndex,
  );
  expect(token, `token ${tokenText} on line ${lineText}`).toBeDefined();
  return token!.scopes;
}

const renderedFixtures = new Map<string, ITokenized>();

function renderedFixture(name: string): ITokenized {
  let rendered = renderedFixtures.get(name);
  if (!rendered) {
    rendered = tokenize(fixture(name));
    renderedFixtures.set(name, rendered);
  }
  return rendered;
}

describe("shipped grammar tokenization", () => {
  describe("registers (ADR-072)", () => {
    const scopesOn = (lineText: string, token: string): string[] =>
      scopesOf(renderedFixture("registers.cnx"), lineText, token);

    const expectTokenScope = (
      lineText: string,
      token: string,
      scope: string,
    ): void => {
      expect(scopesOn(lineText, token)).toContain(scope);
    };

    it("scopes a register declaration and its single members", () => {
      expectTokenScope(
        "register Port",
        "Port",
        "entity.name.type.register.cnx",
      );
      expectTokenScope(
        "register Port",
        "register",
        "keyword.declaration.register.cnx",
      );
      expectTokenScope(
        "0x00 rw u32 CTRL",
        "CTRL",
        "entity.name.field.register.cnx",
      );
      expectTokenScope(
        "0x04 ro u8 STATUS",
        "STATUS",
        "entity.name.field.register.cnx",
      );
    });

    it("scopes qualified, array and type-kinds in register members", () => {
      expectTokenScope("0x08 rw u32[4] BUF", "u32", "storage.type.cnx");
      expectTokenScope(
        "0x08 rw u32[4] BUF",
        "BUF",
        "entity.name.field.register.cnx",
      );
      expectTokenScope(
        "0x10 rw this.Pins PIN",
        "this.Pins",
        "storage.type.cnx",
      );
      expectTokenScope(
        "0x10 rw this.Pins PIN",
        "PIN",
        "entity.name.field.register.cnx",
      );
      expectTokenScope(
        "0x00 rw Gpio.Pins PIN",
        "Gpio.Pins",
        "storage.type.cnx",
      );
    });

    it("scopes keyword-named register members as fields", () => {
      expectTokenScope(
        "0x14 rw u32 register",
        "register",
        "entity.name.field.register.cnx",
      );
      expectTokenScope(
        "0x18 rw u32 scope",
        "scope",
        "entity.name.field.register.cnx",
      );
      expectTokenScope(
        "0x1c rw u32 this",
        "this",
        "entity.name.field.register.cnx",
      );
    });

    it("scopes `this.` access and a one-line register", () => {
      const access = scopesOn("return this.GPIO0.CTRL", "this");
      expect(access).toContain("variable.language.cnx");
      expectTokenScope(
        "register OneLine { 0x00 rw u32 A, }",
        "OneLine",
        "entity.name.type.register.cnx",
      );
      expectTokenScope(
        "register OneLine { 0x00 rw u32 A, }",
        "A",
        "entity.name.field.register.cnx",
      );
    });
  });

  describe("register groups", () => {
    const expectGroupScope = (
      lineText: string,
      token: string,
      scope: string,
    ): void => {
      const scopes = scopesOf(
        renderedFixture("register-groups.cnx"),
        lineText,
        token,
      );
      expect(scopes).toContain("meta.register.group.cnx");
      expect(scopes).toContain(scope);
    };

    it("opens an offset group and scopes its members", () => {
      expectGroupScope("ro u8 RBR", "RBR", "entity.name.field.register.cnx");
      expectGroupScope("wo u8 THR", "THR", "entity.name.field.register.cnx");
    });

    it("opens a named-offset group", () => {
      expectGroupScope(
        "CTRL_OFFSET {",
        "{",
        "punctuation.definition.block.begin.cnx",
      );
      expectGroupScope("rw u32 CTRL", "CTRL", "entity.name.field.register.cnx");
    });

    it("opens a parenthesized expression-offset group", () => {
      expectGroupScope("rw u32 MODE", "MODE", "entity.name.field.register.cnx");
    });

    it("ignores a brace inside a group comment", () => {
      expectGroupScope(
        "// comment inside a group with a brace {",
        "// comment inside a group with a brace {",
        "comment.line.double-slash.cnx",
      );
      expectGroupScope(
        "ro u8 STATUS",
        "STATUS",
        "entity.name.field.register.cnx",
      );
    });
  });

  describe("declaration braces on the next line (#28)", () => {
    const scopesOn = (lineText: string, token: string): string[] =>
      scopesOf(renderedFixture("brace-next-line.cnx"), lineText, token);

    const expectTokenScope = (
      lineText: string,
      token: string,
      scope: string,
    ): void => {
      expect(scopesOn(lineText, token)).toContain(scope);
    };

    it("scopes a bitmap and its fields with the brace on either line", () => {
      for (const line of ["bitmap8 Flags", "bitmap8 InlineFlags"]) {
        expectTokenScope(
          line,
          line.match(/bitmap8 (\w+)/)![1],
          "entity.name.type.bitmap.cnx",
        );
      }
      expectTokenScope(
        "Ready, Busy, Error",
        "Ready",
        "entity.name.field.bitmap.cnx",
      );
      expectTokenScope(
        "Set, Clear, Ready2",
        "Set",
        "entity.name.field.bitmap.cnx",
      );
    });

    it("scopes a register and its members with the brace on either line", () => {
      expectTokenScope(
        "register Uart",
        "Uart",
        "entity.name.type.register.cnx",
      );
      expectTokenScope(
        "0x00 ro u8 RBR",
        "RBR",
        "entity.name.field.register.cnx",
      );
      expectTokenScope(
        "register InlineUart",
        "InlineUart",
        "entity.name.type.register.cnx",
      );
      expectTokenScope(
        "0x00 ro u8 LSR",
        "LSR",
        "entity.name.field.register.cnx",
      );
    });

    it("keeps comments scoped while waiting for the brace", () => {
      expect(scopesOn("bitmap8 Flags // note", "// note")).toContain(
        "comment.line.double-slash.cnx",
      );
      expect(
        scopesOn(
          "// a { in a comment is not the block",
          "// a { in a comment is not the block",
        ),
      ).toContain("comment.line.double-slash.cnx");
      expect(scopesOn("/* more */", "/*")).toContain("comment.block.cnx");
    });

    it("closes the block when the brace ends", () => {
      expect(scopesOn("Uart UART0(0x40001000);", "0x40001000")).not.toContain(
        "meta.register.declaration.cnx",
      );
    });
  });

  describe("unfinished declarations (#28)", () => {
    it.each([
      ["bitmap8 Flags", "meta.bitmap.declaration.cnx"],
      ["register Uart", "meta.register.declaration.cnx"],
    ])(
      "stops waiting for the brace at unrelated code after %s",
      (header, declarationScope) => {
        const rendered = tokenize(
          `${header}\nvoid fn() {\n    if (true) { return; }\n}\n`,
        );
        const headerName = header.split(" ")[1];
        expect(scopesOf(rendered, header, headerName)).toContain(
          declarationScope,
        );
        const voidScopes = scopesOf(rendered, "void fn()", "void");
        expect(voidScopes).toContain("storage.type.cnx");
        expect(voidScopes).not.toContain(declarationScope);
        const returnScopes = scopesOf(rendered, "return;", "return");
        expect(returnScopes).toContain("keyword.control.cnx");
        expect(returnScopes).not.toContain(declarationScope);
      },
    );
  });

  describe("template types (#27)", () => {
    const scopesOn = (
      lineText: string,
      token: string,
      occurrence = 0,
    ): string[] =>
      scopesOf(renderedFixture("templates.cnx"), lineText, token, occurrence);

    it.each([
      ["u32 LIMIT <- 5;", "<-", "keyword.operator.assignment.cnx"],
      ["u32 LIMIT <- 5;", "5", "constant.numeric.decimal.cnx"],
      ["if (COUNT < LIMIT) {", "<", "keyword.operator.comparison.cnx"],
      ["COUNT < LIMIT;", "<", "keyword.operator.comparison.cnx"],
      [
        "COUNT < LIMIT /* upper bound */ && COUNT /* lower bound */ > 0;",
        "<",
        "keyword.operator.comparison.cnx",
      ],
      [
        "COUNT < LIMIT /* upper bound */ && COUNT /* lower bound */ > 0;",
        ">",
        "keyword.operator.comparison.cnx",
      ],
      ["X <<<- 2;", "<<<-", "keyword.operator.assignment.compound.cnx"],
    ])("does not open a template on %s", (lineText, token, scope) => {
      const scopes = scopesOn(lineText, token);
      expect(scopes).toContain(scope);
      expect(scopes).not.toContain("punctuation.definition.template.begin.cnx");
      expect(scopes).not.toContain("entity.name.type.template.cnx");
    });

    it("does not scope identifiers near `<-` or `<` as templates", () => {
      for (const [lineText, token] of [
        ["u32 LIMIT <- 5;", "LIMIT"],
        ["if (COUNT < LIMIT) {", "COUNT"],
        ["if (COUNT < LIMIT) {", "LIMIT"],
        ["COUNT < LIMIT;", "COUNT"],
        ["COUNT < LIMIT;", "LIMIT"],
        ["X <<<- 2;", "X"],
      ]) {
        expect(scopesOn(lineText, token)).not.toContain(
          "entity.name.type.template.cnx",
        );
      }
    });

    it("keeps a single-line template type scoped as a template", () => {
      const line = "FlexCAN_T4<CAN1, RX_SIZE_256, TX_SIZE_16> can1;";
      expect(scopesOn(line, "FlexCAN_T4")).toContain(
        "entity.name.type.template.cnx",
      );
      expect(scopesOn(line, "<")).toContain(
        "punctuation.definition.template.begin.cnx",
      );
      expect(scopesOn(line, "CAN1")).toContain(
        "entity.name.type.template-argument.cnx",
      );
      expect(scopesOn(line, "RX_SIZE_256")).toContain(
        "entity.name.type.template-argument.cnx",
      );
      expect(scopesOn(line, ">")).toContain(
        "punctuation.definition.template.end.cnx",
      );
    });

    it("keeps a wrapped template declaration scoped across lines", () => {
      expect(scopesOn("FlexCAN_T4<", "FlexCAN_T4")).toContain(
        "entity.name.type.template.cnx",
      );
      expect(scopesOn("FlexCAN_T4<", "<")).toContain(
        "punctuation.definition.template.begin.cnx",
      );
      expect(scopesOn("    CAN1,", "CAN1")).toContain(
        "entity.name.type.template-argument.cnx",
      );
      expect(scopesOn("    RX_SIZE_256,", "RX_SIZE_256")).toContain(
        "entity.name.type.template-argument.cnx",
      );
      expect(scopesOn("> can2;", ">")).toContain(
        "punctuation.definition.template.end.cnx",
      );
      expect(scopesOn("FlexCAN_T4<CAN1,", "FlexCAN_T4")).toContain(
        "entity.name.type.template.cnx",
      );
      expect(scopesOn("FlexCAN_T4<CAN1,", "<")).toContain(
        "punctuation.definition.template.begin.cnx",
      );
      expect(scopesOn("> can5;", ">")).toContain(
        "punctuation.definition.template.end.cnx",
      );
      expect(scopesOn("FlexCAN_T4< /* controller", "<")).toContain(
        "punctuation.definition.template.begin.cnx",
      );
      expect(
        scopesOn("    selection */ CAN1, RX_SIZE_256, TX_SIZE_16", "CAN1"),
      ).toContain("entity.name.type.template-argument.cnx");
      expect(scopesOn("> can6;", ">")).toContain(
        "punctuation.definition.template.end.cnx",
      );
      expect(scopesOn("FlexCAN_T4<CAN1", "<")).toContain(
        "punctuation.definition.template.begin.cnx",
      );
      expect(
        scopesOn("    , RX_SIZE_256, TX_SIZE_16", "RX_SIZE_256"),
      ).toContain("entity.name.type.template-argument.cnx");
      expect(scopesOn("> can7;", ">")).toContain(
        "punctuation.definition.template.end.cnx",
      );
    });

    it("does not open a template on a comparison split before its semicolon", () => {
      const rendered = tokenize("COUNT < LIMIT\n;\nreturn;\n");
      const less = scopesOf(rendered, "COUNT < LIMIT", "<");
      expect(less).toContain("keyword.operator.comparison.cnx");
      expect(less).not.toContain("punctuation.definition.template.begin.cnx");
      expect(scopesOf(rendered, "return;", "return")).toContain(
        "keyword.control.cnx",
      );
    });

    it("recovers when a template-like opener ends at a semicolon", () => {
      const rendered = tokenize("COUNT <\nLIMIT;\nreturn;\n");
      expect(scopesOf(rendered, "LIMIT;", ";")).not.toContain(
        "entity.name.type.template-argument.cnx",
      );
      expect(scopesOf(rendered, "return;", "return")).toContain(
        "keyword.control.cnx",
      );
    });

    it("handles modified and uppercase wrapped templates", () => {
      expect(scopesOn("mut FlexCAN_T4<CAN1,", "mut")).toContain(
        "storage.modifier.mutability.cnx",
      );
      expect(scopesOn("mut FlexCAN_T4<CAN1,", "FlexCAN_T4")).toContain(
        "entity.name.type.template.cnx",
      );
      expect(scopesOn("mut FlexCAN_T4<CAN1,", "<")).toContain(
        "punctuation.definition.template.begin.cnx",
      );
      expect(
        scopesOn("    RX_SIZE_256, TX_SIZE_16> can8;", "RX_SIZE_256"),
      ).toContain("entity.name.type.template-argument.cnx");
      expect(scopesOn("    RX_SIZE_256, TX_SIZE_16> can8;", ">")).toContain(
        "punctuation.definition.template.end.cnx",
      );
      expect(scopesOn("mut FIFO<", "FIFO")).toContain(
        "entity.name.type.template.cnx",
      );
      expect(scopesOn("mut FIFO<", "<")).toContain(
        "punctuation.definition.template.begin.cnx",
      );
      expect(scopesOn("    16", "16")).toContain(
        "constant.numeric.template-argument.cnx",
      );
      expect(scopesOn("> queue1;", ">")).toContain(
        "punctuation.definition.template.end.cnx",
      );
      expect(scopesOn("FIFO<16,", "<")).toContain(
        "punctuation.definition.template.begin.cnx",
      );
      expect(scopesOn("    32> queue2;", "32")).toContain(
        "constant.numeric.template-argument.cnx",
      );
      expect(scopesOn("    32> queue2;", ">")).toContain(
        "punctuation.definition.template.end.cnx",
      );
    });

    it.each([
      ["COUNT<LIMIT\n&& COUNT > 0\nreturn;\n", "COUNT<LIMIT", "&& COUNT > 0"],
      [
        "if (\n    COUNT<LIMIT\n    && COUNT > 0\n) {\n    return;\n}\n",
        "COUNT<LIMIT",
        "&& COUNT > 0",
      ],
    ])(
      "does not open a template on a tight comparison",
      (source, lessLine, greaterLine) => {
        const rendered = tokenize(source);
        const less = scopesOf(rendered, lessLine, "<");
        expect(less).toContain("keyword.operator.comparison.cnx");
        expect(less).not.toContain("punctuation.definition.template.begin.cnx");
        const greater = scopesOf(rendered, greaterLine, ">");
        expect(greater).toContain("keyword.operator.comparison.cnx");
        expect(greater).not.toContain(
          "punctuation.definition.template.end.cnx",
        );
        expect(scopesOf(rendered, "return;", "return")).toContain(
          "keyword.control.cnx",
        );
      },
    );

    it.each([
      [
        "COUNT < /* upper\nbound */ LIMIT\n&& COUNT > 0\nreturn;\n",
        "COUNT < /* upper",
        "&& COUNT > 0",
      ],
      [
        "if (\n    COUNT < /* upper\n    bound */ LIMIT\n    && COUNT > 0\n) {\n    return;\n}\n",
        "COUNT < /* upper",
        "&& COUNT > 0",
      ],
    ])(
      "does not open a template on a comparison followed by a multiline block comment",
      (source, lessLine, greaterLine) => {
        const rendered = tokenize(source);
        const less = scopesOf(rendered, lessLine, "<");
        expect(less).toContain("keyword.operator.comparison.cnx");
        expect(less).not.toContain("punctuation.definition.template.begin.cnx");
        const greater = scopesOf(rendered, greaterLine, ">");
        expect(greater).toContain("keyword.operator.comparison.cnx");
        expect(greater).not.toContain(
          "punctuation.definition.template.end.cnx",
        );
        expect(scopesOf(rendered, "return;", "return")).toContain(
          "keyword.control.cnx",
        );
      },
    );

    it("keeps a wrapped template parameter scoped as a template", () => {
      expect(scopesOn("    FlexCAN_T4<CAN1,", "FlexCAN_T4")).toContain(
        "entity.name.type.template.cnx",
      );
      expect(scopesOn("    FlexCAN_T4<CAN1,", "<")).toContain(
        "punctuation.definition.template.begin.cnx",
      );
      expect(
        scopesOn("        RX_SIZE_256, TX_SIZE_16> bus", "RX_SIZE_256"),
      ).toContain("entity.name.type.template-argument.cnx");
      expect(scopesOn("        RX_SIZE_256, TX_SIZE_16> bus", ">")).toContain(
        "punctuation.definition.template.end.cnx",
      );
    });

    it("scopes nested templates inside wrapped template parameters", () => {
      expect(scopesOn("    Pair<FIRST,", "Pair")).toContain(
        "entity.name.type.template.cnx",
      );
      expect(scopesOn("    Pair<FIRST,", "<")).toContain(
        "punctuation.definition.template.begin.cnx",
      );
      const inner = "        Box<SECOND> > value";
      expect(scopesOn(inner, "Box")).toContain("entity.name.type.template.cnx");
      expect(scopesOn(inner, "<")).toContain(
        "punctuation.definition.template.begin.cnx",
      );
      expect(scopesOn(inner, "SECOND")).toContain(
        "entity.name.type.template-argument.cnx",
      );
      expect(scopesOn(inner, ">", 0)).toContain(
        "punctuation.definition.template.end.cnx",
      );
      expect(scopesOn(inner, ">", 1)).toContain(
        "punctuation.definition.template.end.cnx",
      );
    });

    it("recovers when a nested template parameter is unfinished", () => {
      const rendered = tokenize(
        "void use(\n    Pair<FIRST,\n        Box<SECOND\n) {\n    return;\n}\n",
      );
      expect(scopesOf(rendered, "        Box<SECOND", "Box")).toContain(
        "entity.name.type.template.cnx",
      );
      expect(scopesOf(rendered, "    return;", "return")).toContain(
        "keyword.control.cnx",
      );
    });

    it("does not open a template inside wrapped call arguments", () => {
      const less = scopesOn("COUNT < LIMIT,", "<");
      expect(less).toContain("keyword.operator.comparison.cnx");
      expect(less).not.toContain("punctuation.definition.template.begin.cnx");
      const greater = scopesOn("COUNT > 0", ">");
      expect(greater).toContain("keyword.operator.comparison.cnx");
      expect(greater).not.toContain("punctuation.definition.template.end.cnx");
    });

    it("allows comments between template arguments", () => {
      const inline =
        "FlexCAN_T4<CAN1, /* controller; bus */ RX_SIZE_256, TX_SIZE_16> can3;";
      expect(scopesOn(inline, "/*")).toContain("comment.block.cnx");
      expect(scopesOn(inline, "RX_SIZE_256")).toContain(
        "entity.name.type.template-argument.cnx",
      );
      expect(scopesOn(inline, ">")).toContain(
        "punctuation.definition.template.end.cnx",
      );
      const lineComment = "FlexCAN_T4<CAN1, // controller; bus";
      expect(scopesOn(lineComment, "// controller; bus")).toContain(
        "comment.line.double-slash.cnx",
      );
      expect(scopesOn("    RX_SIZE_256, TX_SIZE_16", "RX_SIZE_256")).toContain(
        "entity.name.type.template-argument.cnx",
      );
      expect(scopesOn("> can4;", ">")).toContain(
        "punctuation.definition.template.end.cnx",
      );
    });
  });
  describe("pragmas (#12)", () => {
    const scopesOn = (lineText: string, token: string): string[] =>
      scopesOf(renderedFixture("pragma.cnx"), lineText, token);

    it("scopes directive, key, value and trailing comment", () => {
      const line = "#pragma target cortex-m0+ // smallest ARM target";
      expect(scopesOn(line, "#pragma")).toContain(
        "keyword.control.directive.pragma.cnx",
      );
      expect(scopesOn(line, "#pragma")).toContain("meta.preprocessor.cnx");
      expect(scopesOn(line, "target")).toContain("keyword.other.pragma.cnx");
      expect(scopesOn(line, "cortex-m0+")).toContain(
        "constant.language.pragma-value.cnx",
      );
      expect(scopesOn(line, "// smallest ARM target")).toContain(
        "comment.line.double-slash.cnx",
      );
    });

    it("scopes values with dots, plus and minus", () => {
      const rendered = tokenize("#pragma foo a+b.c-d\n#pragma target cortex\n");
      const values = "#pragma foo a+b.c-d";
      expect(scopesOf(rendered, values, "foo")).toContain(
        "keyword.other.pragma.cnx",
      );
      expect(scopesOf(rendered, values, "a+b.c-d")).toContain(
        "constant.language.pragma-value.cnx",
      );
      expect(scopesOf(rendered, "#pragma target cortex", "cortex")).toContain(
        "constant.language.pragma-value.cnx",
      );
    });

    it("ends before a multiline block comment and resumes code after it", () => {
      const rendered = tokenize(
        "#pragma target cortex-m0+ /* board\n*/ u8 count <- 0;\n",
      );
      expect(
        scopesOf(rendered, "#pragma target cortex-m0+ /* board", "cortex-m0+"),
      ).toContain("constant.language.pragma-value.cnx");
      expect(
        scopesOf(rendered, "#pragma target cortex-m0+ /* board", "/* board"),
      ).toContain("comment.block.cnx");
      const declaration = scopesOf(rendered, "*/ u8 count <- 0;", "u8");
      expect(declaration).toContain("storage.type.cnx");
      expect(declaration).not.toContain("constant.language.pragma-value.cnx");
    });

    it("keeps other preprocessor directives meta", () => {
      const rendered = tokenize('#include "hw.h"\n');
      expect(
        scopesOf(rendered, '#include "hw.h"', '#include "hw.h"'),
      ).toContain("meta.preprocessor.cnx");
    });
  });

  // cnx 0.5.1 reads a comment behind a directive as a comment. These lines are
  // tokenized here and not from a fixture file: the published cnx that CI
  // installs must accept every fixture, and 0.5.0 rejects the #define ones.
  describe("a comment behind a directive (cnx 0.5.1)", () => {
    it.each([
      ["#define DEBUG // a comment is not a value", "#define", "// a comment"],
      ["#ifdef FAST // the short path", "#ifdef", "// the short path"],
      ["#ifndef DEBUG /// in a release", "#ifndef", "/// in a release"],
      ["#endif // FAST", "#endif", "// FAST"],
      ['#include "hw.h" // the board', "#include", "// the board"],
    ])(
      "%s: the directive is meta, the rest a line comment",
      (line, directive, comment) => {
        const rendered = tokenize(`${line}\n`);
        expect(scopesOf(rendered, line, directive)).toContain(
          "meta.preprocessor.cnx",
        );
        expect(scopesOf(rendered, line, directive)).not.toContain(
          "comment.line.double-slash.cnx",
        );
        expect(scopesOf(rendered, line, comment)).toContain(
          "comment.line.double-slash.cnx",
        );
      },
    );

    it.each([
      ["#else /* the long path */", "#else", "/* the long path */"],
      ["#define DEBUG /* why */", "#define", "/* why */"],
      ["#endif /* DEBUG */", "#endif", "/* DEBUG */"],
    ])(
      "%s: the directive is meta, the rest a block comment",
      (line, directive, comment) => {
        const rendered = tokenize(`${line}\n`);
        expect(scopesOf(rendered, line, directive)).toContain(
          "meta.preprocessor.cnx",
        );
        expect(scopesOf(rendered, line, comment)).toContain(
          "comment.block.cnx",
        );
      },
    );

    it("control: two slashes inside an include's path are the path", () => {
      const line = '#include "drivers//hw.h"';
      const rendered = tokenize(`${line}\n`);
      const pathScopes = scopesOf(rendered, line, "//hw.h");
      expect(pathScopes).toContain("meta.preprocessor.cnx");
      expect(pathScopes).not.toContain("comment.line.double-slash.cnx");
    });

    it("control: code on the line after a directive is not meta", () => {
      const rendered = tokenize("#endif // FAST\nu8 count <- 0;\n");
      const declaration = scopesOf(rendered, "u8 count <- 0;", "u8");
      expect(declaration).toContain("storage.type.cnx");
      expect(declaration).not.toContain("meta.preprocessor.cnx");
    });
  });
});

describeIntegration("grammar fixture files", () => {
  let client: CnxServerClient;

  beforeAll(async () => {
    client = await startServerClient();
    await client.initialize(FIXTURES_DIR);
  });

  afterAll(async () => {
    await client.stop();
  });

  it.each(FIXTURE_FILES)("%s compiles with cnx", async (name) => {
    const source = fixture(name);
    const result = await client.transpile(
      source,
      path.join(FIXTURES_DIR, name),
    );
    expect(result.errors.map((error) => error.message)).toEqual([]);
    expect(result.success).toBe(true);
  });
});
