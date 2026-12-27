import { describe, it, expect } from "vitest";
import ScopeTracker from "../ScopeTracker";

const SAMPLE_SOURCE = `
u32 globalVar;

scope Teensy4 {
  u32 pin;

  public void setup() {
    pin <- 13;
  }

  public void loop() {
    // blink
  }
}

void globalFunc() {
  u32 x <- 1;
}
`.trim();

describe("ScopeTracker.getCurrentScope", () => {
  it("returns null at global level (before scope)", () => {
    expect(ScopeTracker.getCurrentScope(SAMPLE_SOURCE, 0)).toBeNull();
  });

  it("returns scope name when inside a scope block", () => {
    // Line 3 is "scope Teensy4 {", line 4 is "  u32 pin;"
    expect(ScopeTracker.getCurrentScope(SAMPLE_SOURCE, 4)).toBe("Teensy4");
  });

  it("returns scope name when inside a nested function within scope", () => {
    // Line 6 (0-indexed) is "    pin <- 13;" inside setup()
    expect(ScopeTracker.getCurrentScope(SAMPLE_SOURCE, 6)).toBe("Teensy4");
  });

  it("returns null after scope closes", () => {
    // Line 14 (0-indexed) is "void globalFunc() {"
    expect(ScopeTracker.getCurrentScope(SAMPLE_SOURCE, 14)).toBeNull();
  });

  it("returns null after a one-line scope closed on its declaration line", () => {
    const source = ["scope Driver { u32 level <- 0; }", "u32 level <- 1;"].join(
      "\n",
    );
    expect(ScopeTracker.getCurrentScope(source, 1)).toBeNull();
  });

  it("keeps a one-line scope open before its closing brace", () => {
    const source = "scope Driver { u32 level <- 0; }";
    expect(
      ScopeTracker.getCurrentScope(source, 0, source.indexOf("level")),
    ).toBe("Driver");
    expect(ScopeTracker.getCurrentScope(source, 0, source.length)).toBeNull();
  });
});

describe("ScopeTracker.getCurrentRegister", () => {
  it("keeps a one-line register open before its closing brace", () => {
    const source = "register Timer { 0x00 rw u32 COUNT, }";
    expect(
      ScopeTracker.getCurrentRegister(source, 0, source.indexOf("COUNT")),
    ).toBe("Timer");
    expect(
      ScopeTracker.getCurrentRegister(source, 0, source.length),
    ).toBeNull();
  });
});

describe("ScopeTracker.getCurrentFunction", () => {
  it("returns null at global level", () => {
    expect(ScopeTracker.getCurrentFunction(SAMPLE_SOURCE, 0)).toBeNull();
  });

  it("returns function name when inside a function", () => {
    // Line 6 (0-indexed) is "    pin <- 13;" inside setup()
    expect(ScopeTracker.getCurrentFunction(SAMPLE_SOURCE, 6)).toBe("setup");
  });

  it("returns function name for global functions", () => {
    // Line 15 (0-indexed) is "  u32 x <- 1;" inside globalFunc()
    expect(ScopeTracker.getCurrentFunction(SAMPLE_SOURCE, 15)).toBe(
      "globalFunc",
    );
  });

  it("returns null between functions", () => {
    // Line 4 is "  u32 pin;" - inside scope but not inside a function
    expect(ScopeTracker.getCurrentFunction(SAMPLE_SOURCE, 4)).toBeNull();
  });
});

describe("ScopeTracker handles comments", () => {
  it("ignores braces inside comments", () => {
    const source = `scope MyScope {
  // This { has braces } in a comment
  u32 field;
}`;
    expect(ScopeTracker.getCurrentScope(source, 2)).toBe("MyScope");
  });

  it("ignores scope keywords inside comments", () => {
    const source = `// scope FakeScope {
u32 globalVar;`;
    expect(ScopeTracker.getCurrentScope(source, 1)).toBeNull();
  });

  it("ignores a brace inside a string literal", () => {
    const source = [
      "scope Motor {",
      "  public void f() {",
      '    string<32> msg <- "/* missing } */";',
      "  }",
      "",
      "  public void g() {",
      "    this.",
      "  }",
      "}",
    ].join("\n");
    expect(ScopeTracker.getCurrentScope(source, 2)).toBe("Motor");
    expect(ScopeTracker.getCurrentFunction(source, 2)).toBe("f");
    expect(ScopeTracker.getCurrentScope(source, 6)).toBe("Motor");
    expect(ScopeTracker.getCurrentFunction(source, 6)).toBe("g");
  });

  it("ignores a brace in a block comment that starts on an earlier line", () => {
    const source = [
      "scope A {",
      "    u8 speed <- 0;",
      "    /* removed:",
      "    void old() {",
      "    */",
      "}",
      "",
      "void g() {",
      "    this.",
    ].join("\n");
    expect(ScopeTracker.getCurrentScope(source, 8)).toBeNull();
    expect(ScopeTracker.getCurrentFunction(source, 8)).toBe("g");
  });
});

describe("ScopeTracker.getRegisterBlock", () => {
  it("finds a register body, a group in it, and neither outside", () => {
    expect(ScopeTracker.getRegisterBlock("register R {\n    0x00 ")).toBe(
      "register",
    );
    expect(
      ScopeTracker.getRegisterBlock("register R {\n    0x00 {\n        "),
    ).toBe("group");
    expect(ScopeTracker.getRegisterBlock("void f() {\n    ")).toBeNull();
  });

  it("ignores a brace in a line comment", () => {
    expect(
      ScopeTracker.getRegisterBlock("register R {\n    // 0x00 {\n    0x04 "),
    ).toBe("register");
  });

  it("finds a register below a #pragma line", () => {
    expect(
      ScopeTracker.getRegisterBlock(
        "#pragma target cortex-m7\nregister R {\n    0x00 ",
      ),
    ).toBe("register");
  });

  it.each([
    [
      "a brace in a block comment",
      "register R {\n    /* old 0x00 {\n    */\n    0x04 ",
    ],
    [
      "a brace in a continued block comment",
      "register R {\n    /*\n     * the 0x00 { group moved\n     */\n    0x04 ",
    ],
    [
      "a commented-out group opener",
      "register R {\n    /* old:\n    0x00 {\n    */\n    0x04 ",
    ],
    [
      "a block comment before a real group opener",
      "register R {\n    /* RBR and THR */ 0x00 {\n        ro u8 RBR,\n        wo u8 THR,\n    },\n    0x04 ",
    ],
  ])("returns register for %s", (_name, textBefore) => {
    expect(ScopeTracker.getRegisterBlock(textBefore)).toBe("register");
  });
});
