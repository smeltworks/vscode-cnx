import { describe, it, expect, vi } from "vitest";
import { Uri } from "vscode";
import SymbolResolver from "../SymbolResolver";
import { ISymbolInfo } from "../types";
import type WorkspaceIndex from "../WorkspaceIndex";

// ============================================================================
// Helpers
// ============================================================================

function makeSymbol(
  overrides: Partial<ISymbolInfo> & { name: string },
): ISymbolInfo {
  const id =
    overrides.id ??
    (overrides.parent
      ? `${overrides.parent}.${overrides.name}`
      : overrides.name);
  return {
    fullName: overrides.fullName ?? overrides.name,
    kind: overrides.kind ?? "variable",
    line: overrides.line ?? 1,
    id,
    parentId: overrides.parentId ?? overrides.parent,
    ...overrides,
  };
}

function makeMockWorkspaceIndex(
  overrides: Partial<{
    getAllSymbols: () => ISymbolInfo[];
    findDefinition: (
      name: string,
      fromFile?: Uri,
      parent?: string,
    ) => ISymbolInfo | undefined;
    getIncludedSymbols: (uri: Uri) => ISymbolInfo[];
  }> = {},
): WorkspaceIndex {
  return {
    getAllSymbols: overrides.getAllSymbols ?? (() => []),
    findDefinition: overrides.findDefinition ?? (() => undefined),
    getIncludedSymbols: overrides.getIncludedSymbols ?? (() => []),
  } as unknown as WorkspaceIndex;
}

// ============================================================================
// resolveAtPosition — basic
// ============================================================================

describe("SymbolResolver", () => {
  describe("resolveAtPosition — basic", () => {
    it("resolves a top-level symbol from local symbols", () => {
      const resolver = new SymbolResolver(null);
      const localSymbols: ISymbolInfo[] = [
        makeSymbol({ name: "counter", kind: "variable", type: "u32", line: 5 }),
      ];

      const result = resolver.resolveAtPosition(
        "  u32 counter <- 0;",
        "counter",
        { startCharacter: 6 },
        "",
        4,
        localSymbols,
        Uri.file("/test/file.cnx"),
      );

      expect(result).toBeDefined();
      expect(result!.name).toBe("counter");
      expect(result!.source).toBe("local");
    });

    it("resolves a member access like Ossm.setup (word='setup', charBefore='.')", () => {
      const resolver = new SymbolResolver(null);
      const localSymbols: ISymbolInfo[] = [
        makeSymbol({
          name: "Ossm",
          fullName: "Ossm",
          kind: "namespace",
          line: 1,
        }),
        makeSymbol({
          name: "setup",
          fullName: "Ossm_setup",
          kind: "function",
          parent: "Ossm",
          line: 3,
        }),
      ];

      // lineText: "  Ossm.setup();"
      // word: "setup", wordRange starts at char 7 => charBefore is '.'
      const result = resolver.resolveAtPosition(
        "  Ossm.setup();",
        "setup",
        { startCharacter: 7 },
        "",
        0,
        localSymbols,
        Uri.file("/test/file.cnx"),
      );

      expect(result).toBeDefined();
      expect(result!.name).toBe("setup");
      expect(result!.parent).toBe("Ossm");
      expect(result!.source).toBe("local");
    });

    it("resolves the scope name in Ossm.setup (word='Ossm', no dot)", () => {
      const resolver = new SymbolResolver(null);
      const localSymbols: ISymbolInfo[] = [
        makeSymbol({
          name: "Ossm",
          fullName: "Ossm",
          kind: "namespace",
          line: 1,
        }),
        makeSymbol({
          name: "setup",
          fullName: "Ossm_setup",
          kind: "function",
          parent: "Ossm",
          line: 3,
        }),
      ];

      const result = resolver.resolveAtPosition(
        "  Ossm.setup();",
        "Ossm",
        { startCharacter: 2 },
        "",
        0,
        localSymbols,
        Uri.file("/test/file.cnx"),
      );

      expect(result).toBeDefined();
      expect(result!.name).toBe("Ossm");
      expect(result!.kind).toBe("namespace");
      expect(result!.source).toBe("local");
    });

    it("resolves word at startCharacter 0 (no charBefore)", () => {
      const resolver = new SymbolResolver(null);
      const localSymbols: ISymbolInfo[] = [
        makeSymbol({ name: "counter", kind: "variable", type: "u32", line: 1 }),
      ];

      // word starts at char 0 — no character before it, so no dot context
      const result = resolver.resolveAtPosition(
        "counter <- 5;",
        "counter",
        { startCharacter: 0 },
        "",
        0,
        localSymbols,
        Uri.file("/test/file.cnx"),
      );

      expect(result).toBeDefined();
      expect(result!.name).toBe("counter");
      expect(result!.source).toBe("local");
    });

    it("returns undefined when symbol not found locally and no workspace", () => {
      const resolver = new SymbolResolver(null);
      const localSymbols: ISymbolInfo[] = [];

      const result = resolver.resolveAtPosition(
        "  unknown();",
        "unknown",
        { startCharacter: 2 },
        "",
        0,
        localSymbols,
        Uri.file("/test/file.cnx"),
      );

      expect(result).toBeUndefined();
    });
  });

  // ============================================================================
  // resolveAtPosition — this/global
  // ============================================================================

  describe("resolveAtPosition — this/global", () => {
    it("resolves this.foo to current scope member", () => {
      const resolver = new SymbolResolver(null);
      const source = [
        "scope LED {",
        "  public void toggle() {",
        "    this.on();",
        "  }",
        "  public void on() {}",
        "}",
      ].join("\n");

      const localSymbols: ISymbolInfo[] = [
        makeSymbol({
          name: "LED",
          fullName: "LED",
          kind: "namespace",
          line: 1,
        }),
        makeSymbol({
          name: "toggle",
          fullName: "LED_toggle",
          kind: "function",
          parent: "LED",
          line: 2,
        }),
        makeSymbol({
          name: "on",
          fullName: "LED_on",
          kind: "function",
          parent: "LED",
          line: 5,
        }),
      ];

      // "    this.on();" — cursor on "on" at line 2 (0-based), char 9
      const result = resolver.resolveAtPosition(
        "    this.on();",
        "on",
        { startCharacter: 9 },
        source,
        2,
        localSymbols,
        Uri.file("/test/file.cnx"),
      );

      expect(result).toBeDefined();
      expect(result!.name).toBe("on");
      expect(result!.parent).toBe("LED");
      expect(result!.source).toBe("local");
    });

    it("resolves global.Foo to top-level symbol", () => {
      const resolver = new SymbolResolver(null);
      const source = [
        "scope LED {",
        "  public void toggle() {",
        "    global.Foo();",
        "  }",
        "}",
      ].join("\n");

      const localSymbols: ISymbolInfo[] = [
        makeSymbol({
          name: "Foo",
          fullName: "Foo",
          kind: "namespace",
          line: 10,
        }),
      ];

      // "    global.Foo();" — cursor on "Foo" at line 2, char 11
      const result = resolver.resolveAtPosition(
        "    global.Foo();",
        "Foo",
        { startCharacter: 11 },
        source,
        2,
        localSymbols,
        Uri.file("/test/file.cnx"),
      );

      expect(result).toBeDefined();
      expect(result!.name).toBe("Foo");
      expect(result!.source).toBe("local");
    });
  });

  // ============================================================================
  // resolveAtPosition — cross-file
  // ============================================================================

  describe("resolveAtPosition — a type declared in a scope", () => {
    const SOURCE = [
      "scope Motor {",
      "  public enum State { IDLE, RUN }",
      "  public struct Config { u32 speed; }",
      "  private mut State current <- State.IDLE;",
      "  public void start() {",
      "    current <- State.RUN;",
      "  }",
      "}",
      "Motor.Config settings <- {speed: 10};",
      "u32 speedOf(Motor.State state) {",
      "  return (state = Motor.State.RUN) ? settings.speed : 0;",
      "}",
    ];
    // As cnx 0.5.0's parseSymbols sends them
    const SYMBOLS: ISymbolInfo[] = [
      {
        name: "Motor",
        line: 1,
        fullName: "Motor",
        kind: "namespace",
        id: "Motor",
      },
      {
        name: "State",
        line: 2,
        fullName: "Motor__State",
        kind: "enum",
        parent: "Motor",
        id: "Motor.State",
        parentId: "Motor",
      },
      {
        name: "RUN",
        line: 2,
        fullName: "Motor__State__RUN",
        kind: "enumMember",
        parent: "Motor__State",
        id: "Motor.State.RUN",
        parentId: "Motor.State",
      },
      {
        name: "Config",
        line: 3,
        fullName: "Motor__Config",
        kind: "struct",
        parent: "Motor",
        id: "Motor.Config",
        parentId: "Motor",
      },
      {
        name: "speed",
        line: 3,
        fullName: "Motor__Config.speed",
        kind: "field",
        type: "u32",
        parent: "Motor__Config",
        id: "Motor.Config.speed",
        parentId: "Motor.Config",
      },
      {
        name: "current",
        line: 4,
        fullName: "Motor__current",
        kind: "variable",
        type: "Motor__State",
        parent: "Motor",
        id: "Motor.current",
        parentId: "Motor",
      },
      {
        name: "settings",
        line: 9,
        fullName: "settings",
        kind: "variable",
        type: "Motor__Config",
        id: "settings",
      },
    ];

    /** The id of what `name` resolves to, where it follows `before` */
    const idAt = (before: string, name: string): string | undefined => {
      const line = SOURCE.findIndex((text) => text.includes(before + name));
      const startCharacter =
        SOURCE[line].indexOf(before + name) + before.length;
      return new SymbolResolver(null).resolveAtPosition(
        SOURCE[line],
        name,
        { startCharacter },
        SOURCE.join("\n"),
        line,
        SYMBOLS,
        Uri.file("/test/motor.cnx"),
      )?.id;
    };

    it.each([
      ["a member of a type named from inside its scope", "State.", "RUN"],
      ["a member of a type named in full", "Motor.State.", "RUN"],
    ])("resolves %s", (_name, before, name) => {
      expect(idAt(before, name)).toBe("Motor.State.RUN");
    });

    it("resolves a field through its variable's scoped type", () => {
      expect(idAt("settings.", "speed")).toBe("Motor.Config.speed");
    });

    it("resolves the type itself after its scope's name", () => {
      expect(idAt("(Motor.", "State")).toBe("Motor.State");
    });

    it("resolves nothing after a name it does not know", () => {
      expect(idAt("(state = Motor.State.", "RUN")).toBe("Motor.State.RUN");
      expect(
        new SymbolResolver(null).resolveAtPosition(
          "  wheel.RUN;",
          "RUN",
          { startCharacter: 8 },
          SOURCE.join("\n"),
          9,
          SYMBOLS,
          Uri.file("/test/motor.cnx"),
        ),
      ).toBeUndefined();
    });
  });

  describe("resolveAtPosition — cross-file", () => {
    const remoteScope = makeSymbol({
      name: "RemoteScope",
      fullName: "RemoteScope",
      kind: "namespace",
      line: 1,
      sourceFile: "/other/file.cnx",
    });

    it("resolves a symbol from a file the document includes", () => {
      const mockWI = makeMockWorkspaceIndex({
        getIncludedSymbols: vi.fn().mockReturnValue([remoteScope]),
      });
      const resolver = new SymbolResolver(mockWI);

      const result = resolver.resolveAtPosition(
        "  RemoteScope.init();",
        "RemoteScope",
        { startCharacter: 2 },
        "",
        0,
        [],
        Uri.file("/test/file.cnx"),
      );

      expect(result).toBeDefined();
      expect(result!.name).toBe("RemoteScope");
      expect(result!.source).toBe("workspace");
      expect(result!.sourceFile).toBe("/other/file.cnx");
    });

    it("ignores a symbol that is only in an unrelated workspace file", () => {
      const mockWI = makeMockWorkspaceIndex({
        getAllSymbols: vi.fn().mockReturnValue([remoteScope]),
        findDefinition: vi.fn().mockReturnValue(remoteScope),
        getIncludedSymbols: vi.fn().mockReturnValue([]),
      });
      const resolver = new SymbolResolver(mockWI);

      const result = resolver.resolveAtPosition(
        "  RemoteScope.init();",
        "RemoteScope",
        { startCharacter: 2 },
        "",
        0,
        [],
        Uri.file("/test/file.cnx"),
      );

      expect(result).toBeUndefined();
    });

    it("does not resolve to wrong scope when multiple scopes share method name", () => {
      // Bug reproduction: SensorProcessor.initialize() was resolving to
      // TimingDebugHandler.initialize() because the fallback dropped the
      // parent constraint and returned the first name match.
      const timingInit = makeSymbol({
        name: "initialize",
        fullName: "TimingDebugHandler_initialize",
        kind: "function",
        parent: "TimingDebugHandler",
        line: 22,
        sourceFile: "/project/TimingDebugHandler.cnx",
      });

      const mockWI = makeMockWorkspaceIndex({
        // Only TimingDebugHandler's symbols are indexed —
        // SensorProcessor's are missing (simulates indexing gap)
        getAllSymbols: vi.fn().mockReturnValue([timingInit]),
        findDefinition: vi.fn(
          (name: string, _fromFile?: unknown, parent?: string) => {
            // Real findDefinition: filters by parent when provided
            const all = [timingInit];
            return all.find(
              (s) => s.name === name && (parent ? s.parent === parent : true),
            );
          },
        ),
      });
      const resolver = new SymbolResolver(mockWI);

      // "  SensorProcessor.initialize();" — word is "initialize", charBefore is '.'
      const result = resolver.resolveAtPosition(
        "        SensorProcessor.initialize();",
        "initialize",
        { startCharacter: 24 },
        "",
        0,
        [],
        Uri.file("/project/ossm.cnx"),
      );

      // Must NOT resolve to TimingDebugHandler's initialize
      // Returning undefined is correct; returning wrong scope is a bug
      if (result) {
        expect(result.parent).toBe("SensorProcessor");
        expect(result.sourceFile).not.toBe("/project/TimingDebugHandler.cnx");
      }
    });

    it("resolves a member of an included scope by its parent", () => {
      const sensorInit = makeSymbol({
        name: "initialize",
        fullName: "SensorProcessor_initialize",
        kind: "function",
        parent: "SensorProcessor",
        line: 104,
        sourceFile: "/project/SensorProcessor.cnx",
      });

      const mockWI = makeMockWorkspaceIndex({
        getIncludedSymbols: vi.fn().mockReturnValue([sensorInit]),
      });
      const resolver = new SymbolResolver(mockWI);

      const result = resolver.resolveAtPosition(
        "        SensorProcessor.initialize();",
        "initialize",
        { startCharacter: 24 },
        "",
        0,
        [],
        Uri.file("/project/ossm.cnx"),
      );

      expect(result).toBeDefined();
      expect(result!.name).toBe("initialize");
      expect(result!.parent).toBe("SensorProcessor");
      expect(result!.sourceFile).toBe("/project/SensorProcessor.cnx");
      expect(result!.source).toBe("workspace");
    });

    it("resolves cross-file member access with parent awareness", () => {
      const memberSymbol = makeSymbol({
        name: "init",
        fullName: "RemoteScope_init",
        kind: "function",
        parent: "RemoteScope",
        line: 5,
        sourceFile: "/other/file.cnx",
      });

      const mockWI = makeMockWorkspaceIndex({
        getAllSymbols: vi.fn().mockReturnValue([]),
        getIncludedSymbols: vi.fn().mockReturnValue([memberSymbol]),
      });
      const resolver = new SymbolResolver(mockWI);

      // "  RemoteScope.init();" — word is "init", charBefore is '.'
      const result = resolver.resolveAtPosition(
        "  RemoteScope.init();",
        "init",
        { startCharacter: 14 },
        "",
        0,
        [],
        Uri.file("/test/file.cnx"),
      );

      expect(result).toBeDefined();
      expect(result!.name).toBe("init");
      expect(result!.parent).toBe("RemoteScope");
      expect(result!.source).toBe("workspace");
    });

    it("resolves a global after a one-line scope with a same-named member", () => {
      const source = [
        "scope Driver { u32 level <- 0; }",
        "",
        "u32 level <- 1;",
        "",
        "void run() {",
        "  level;",
        "}",
      ].join("\n");
      const localSymbols: ISymbolInfo[] = [
        makeSymbol({
          name: "Driver",
          kind: "namespace",
          line: 1,
        }),
        makeSymbol({
          name: "level",
          kind: "variable",
          parent: "Driver",
          type: "u32",
          line: 1,
        }),
        makeSymbol({
          name: "level",
          kind: "variable",
          type: "u32",
          line: 3,
        }),
      ];
      const result = new SymbolResolver(null).resolveAtPosition(
        "  level;",
        "level",
        { startCharacter: 2 },
        source,
        5,
        localSymbols,
        Uri.file("/test/file.cnx"),
      );

      expect(result?.parentId).toBeUndefined();
      expect(result?.line).toBe(3);
    });

    it("resolves a struct initializer label under the initialized type", () => {
      const source = [
        "scope Motor {",
        "  public struct Config { u32 speed; }",
        "}",
        "struct Other { u32 speed; }",
        "Motor.Config settings <- {speed: 10};",
      ].join("\n");
      const localSymbols: ISymbolInfo[] = [
        makeSymbol({
          name: "Motor",
          kind: "namespace",
          line: 1,
        }),
        makeSymbol({
          name: "Config",
          fullName: "Motor__Config",
          kind: "struct",
          parent: "Motor",
          line: 2,
        }),
        makeSymbol({
          name: "speed",
          fullName: "Motor__Config.speed",
          kind: "field",
          parent: "Motor__Config",
          parentId: "Motor.Config",
          line: 2,
        }),
        makeSymbol({
          name: "Other",
          kind: "struct",
          line: 4,
        }),
        makeSymbol({
          name: "speed",
          fullName: "Other.speed",
          kind: "field",
          parent: "Other",
          parentId: "Other",
          line: 4,
        }),
        makeSymbol({
          name: "settings",
          fullName: "settings",
          kind: "variable",
          type: "Motor__Config",
          line: 5,
        }),
      ];
      const result = new SymbolResolver(null).resolveAtPosition(
        "Motor.Config settings <- {speed: 10};",
        "speed",
        { startCharacter: 26 },
        source,
        4,
        localSymbols,
        Uri.file("/test/file.cnx"),
      );

      expect(result?.parentId).toBe("Motor.Config");
      expect(result?.line).toBe(2);
    });

    it("resolves an initializer value as an ordinary name, not a field label", () => {
      const line = "Config settings <- {speed: defaultSpeed};";
      const source = [
        "struct Config { u32 speed; u32 defaultSpeed; }",
        "u32 defaultSpeed <- 10;",
        line,
      ].join("\n");
      const localSymbols: ISymbolInfo[] = [
        makeSymbol({
          name: "Config",
          fullName: "Config",
          id: "Config",
          kind: "struct",
          line: 1,
        }),
        makeSymbol({
          name: "speed",
          fullName: "Config.speed",
          kind: "field",
          parent: "Config",
          parentId: "Config",
          line: 1,
        }),
        makeSymbol({
          name: "defaultSpeed",
          fullName: "Config.defaultSpeed",
          kind: "field",
          parent: "Config",
          parentId: "Config",
          line: 1,
        }),
        makeSymbol({
          name: "defaultSpeed",
          fullName: "defaultSpeed",
          id: "defaultSpeed",
          kind: "variable",
          type: "u32",
          line: 2,
        }),
        makeSymbol({
          name: "settings",
          fullName: "settings",
          id: "settings",
          kind: "variable",
          type: "Config",
          line: 3,
        }),
      ];
      const result = new SymbolResolver(null).resolveAtPosition(
        line,
        "defaultSpeed",
        { startCharacter: line.indexOf("defaultSpeed") },
        source,
        2,
        localSymbols,
        Uri.file("/test/file.cnx"),
      );

      expect(result?.id).toBe("defaultSpeed");
      expect(result?.parentId).toBeUndefined();
      expect(result?.line).toBe(2);
    });

    it.each([
      ["a comment before the label", "{ /* note */ speed: 10}"],
      ["a comment before the colon", "{speed /* rpm */: 10}"],
    ])("resolves an initializer label with %s", (_name, initializer) => {
      const line = `Config settings <- ${initializer};`;
      const source = ["struct Config { u32 speed; }", line].join("\n");
      const localSymbols: ISymbolInfo[] = [
        makeSymbol({
          name: "Config",
          fullName: "Config",
          id: "Config",
          kind: "struct",
          line: 1,
        }),
        makeSymbol({
          name: "speed",
          fullName: "Config.speed",
          kind: "field",
          parent: "Config",
          parentId: "Config",
          line: 1,
        }),
        makeSymbol({
          name: "speed",
          fullName: "speed",
          id: "speed",
          kind: "variable",
          type: "u32",
          line: 9,
        }),
        makeSymbol({
          name: "settings",
          fullName: "settings",
          id: "settings",
          kind: "variable",
          type: "Config",
          line: 2,
        }),
      ];
      const result = new SymbolResolver(null).resolveAtPosition(
        line,
        "speed",
        { startCharacter: line.indexOf("speed") },
        source,
        1,
        localSymbols,
        Uri.file("/test/file.cnx"),
      );

      expect(result?.parentId).toBe("Config");
      expect(result?.line).toBe(1);
    });

    it("resolves a bare register member inside a one-line register", () => {
      const source = "register Timer { 0x00 rw u32 COUNT, }";
      const localSymbols: ISymbolInfo[] = [
        makeSymbol({
          name: "Timer",
          fullName: "Timer",
          id: "Timer",
          kind: "register",
          line: 1,
        }),
        makeSymbol({
          name: "COUNT",
          fullName: "Timer.COUNT",
          id: "Timer.COUNT",
          kind: "registerMember",
          parent: "Timer",
          parentId: "Timer",
          line: 1,
        }),
      ];
      const result = new SymbolResolver(null).resolveAtPosition(
        source,
        "COUNT",
        { startCharacter: source.indexOf("COUNT") },
        source,
        0,
        localSymbols,
        Uri.file("/test/file.cnx"),
      );

      expect(result?.parentId).toBe("Timer");
    });

    it("does not resolve an unknown initializer label to another symbol", () => {
      const source = [
        "struct Config { u32 speed; }",
        "Config settings <- {unknown: 10};",
      ].join("\n");
      const localSymbols: ISymbolInfo[] = [
        makeSymbol({ name: "Config", kind: "struct", line: 1 }),
        makeSymbol({
          name: "speed",
          kind: "field",
          parent: "Config",
          line: 1,
        }),
        makeSymbol({
          name: "unknown",
          kind: "variable",
          line: 9,
        }),
        makeSymbol({
          name: "settings",
          kind: "variable",
          type: "Config",
          line: 2,
        }),
      ];
      const result = new SymbolResolver(null).resolveAtPosition(
        "Config settings <- {unknown: 10};",
        "unknown",
        { startCharacter: 20 },
        source,
        1,
        localSymbols,
        Uri.file("/test/file.cnx"),
      );

      expect(result).toBeUndefined();
    });

    it("does not take another scope's member for a bare name in a function", () => {
      const displayLevel = makeSymbol({
        name: "level",
        fullName: "Display__level",
        kind: "variable",
        parent: "Display",
        type: "u32",
        line: 2,
      });
      const source = [
        "scope Display {",
        "  public mut u32 level <- 0;",
        "}",
        "u32 doubled(u32 level) {",
        "  return level * 2;",
        "}",
      ].join("\n");
      const result = new SymbolResolver(null).resolveAtPosition(
        "  return level * 2;",
        "level",
        { startCharacter: 9 },
        source,
        4,
        [displayLevel],
        Uri.file("/test/locals.cnx"),
      );

      expect(result).toBeUndefined();
    });
  });

  // ============================================================================
  // resolveChain
  // ============================================================================

  describe("resolveChain", () => {
    it("resolves simple chain: ['Ossm'] → 'Ossm'", () => {
      const resolver = new SymbolResolver(null);
      const localSymbols: ISymbolInfo[] = [
        makeSymbol({
          name: "Ossm",
          fullName: "Ossm",
          kind: "namespace",
          line: 1,
        }),
      ];

      const result = resolver.resolveChain(
        ["Ossm"],
        "",
        0,
        localSymbols,
        Uri.file("/test/file.cnx"),
      );

      expect(result).toBe("Ossm");
    });

    it("resolves this chain: ['this', 'GPIO7'] with currentScope → scope_member parent", () => {
      const source = [
        "scope Teensy4 {",
        "  register GPIO7 {}",
        "  public void init() {",
        "    this.GPIO7.DataRegister;",
        "  }",
        "}",
      ].join("\n");

      const localSymbols: ISymbolInfo[] = [
        makeSymbol({
          name: "Teensy4",
          fullName: "Teensy4",
          kind: "namespace",
          line: 1,
        }),
        makeSymbol({
          name: "GPIO7",
          fullName: "Teensy4__GPIO7",
          kind: "register",
          parent: "Teensy4",
          line: 2,
        }),
      ];

      const resolver = new SymbolResolver(null);

      const result = resolver.resolveChain(
        ["this", "GPIO7"],
        source,
        3,
        localSymbols,
        Uri.file("/test/file.cnx"),
      );

      // "this" resolves to "Teensy4", then GPIO7 is a register under Teensy4
      // resolveNextParent for registers joins with cnx's "__" separator: "Teensy4__GPIO7"
      expect(result).toBe("Teensy4__GPIO7");
    });

    it("resolves deep chain: ['this', 'GPIO7', 'DataRegister'] using resolveNextParent", () => {
      const source = [
        "scope Teensy4 {",
        "  register GPIO7 {",
        "    register DataRegister {}",
        "  }",
        "  public void init() {",
        "    this.GPIO7.DataRegister.field;",
        "  }",
        "}",
      ].join("\n");

      const localSymbols: ISymbolInfo[] = [
        makeSymbol({
          name: "Teensy4",
          fullName: "Teensy4",
          kind: "namespace",
          line: 1,
        }),
        makeSymbol({
          name: "GPIO7",
          fullName: "Teensy4__GPIO7",
          kind: "register",
          parent: "Teensy4",
          line: 2,
        }),
        makeSymbol({
          name: "DataRegister",
          fullName: "Teensy4__GPIO7__DataRegister",
          kind: "register",
          parent: "Teensy4__GPIO7",
          line: 3,
        }),
      ];

      const resolver = new SymbolResolver(null);

      const result = resolver.resolveChain(
        ["this", "GPIO7", "DataRegister"],
        source,
        5,
        localSymbols,
        Uri.file("/test/file.cnx"),
      );

      expect(result).toBe("Teensy4__GPIO7__DataRegister");
    });

    describe("a variable declared in another file", () => {
      const otherFile = "/project/other.cnx";
      const gearbox: ISymbolInfo[] = [
        makeSymbol({
          name: "Gearbox",
          fullName: "Gearbox",
          kind: "struct",
          sourceFile: otherFile,
        }),
        makeSymbol({
          name: "gearbox",
          fullName: "gearbox",
          kind: "variable",
          type: "Gearbox",
          sourceFile: otherFile,
        }),
      ];
      const walk = (index: WorkspaceIndex): string | null =>
        new SymbolResolver(index).resolveChain(
          ["gearbox"],
          "",
          0,
          [],
          Uri.file("/project/main.cnx"),
        );

      it("is walked to its type when the document includes that file", () => {
        const index = makeMockWorkspaceIndex({
          getAllSymbols: () => gearbox,
          getIncludedSymbols: () => gearbox,
        });

        expect(walk(index)).toBe("Gearbox");
      });

      it("is not walked when the document does not include that file", () => {
        const index = makeMockWorkspaceIndex({
          getAllSymbols: () => gearbox,
          getIncludedSymbols: () => [],
        });

        expect(walk(index)).toBe("gearbox");
      });
    });

    it("does not take a chain's first name from a scope the cursor is not in", () => {
      // `point` is a local of main(), which a cnx before 0.5.1 does not report.
      // Display.point is another scope's member and must not stand in for it.
      const source = [
        "scope Display {",
        "  Status point;",
        "}",
        "void main() {",
        "  point.detail.level;",
        "}",
      ].join("\n");
      const localSymbols: ISymbolInfo[] = [
        makeSymbol({
          name: "Status",
          fullName: "Status",
          id: "Status",
          kind: "struct",
        }),
        makeSymbol({
          name: "detail",
          fullName: "Status.detail",
          id: "Status.detail",
          parentId: "Status",
          parent: "Status",
          kind: "field",
          type: "Detail",
        }),
        makeSymbol({
          name: "Detail",
          fullName: "Detail",
          id: "Detail",
          kind: "struct",
        }),
        makeSymbol({
          name: "level",
          fullName: "Detail.level",
          id: "Detail.level",
          parentId: "Detail",
          parent: "Detail",
          kind: "field",
          type: "u8",
        }),
        makeSymbol({
          name: "Display",
          fullName: "Display",
          id: "Display",
          kind: "namespace",
        }),
        makeSymbol({
          name: "point",
          fullName: "Display__point",
          id: "Display.point",
          parentId: "Display",
          parent: "Display",
          kind: "variable",
          type: "Status",
        }),
      ];
      const resolver = new SymbolResolver(null);
      const uri = Uri.file("/test/file.cnx");

      const parent = resolver.resolveChain(
        ["point", "detail"],
        source,
        4,
        localSymbols,
        uri,
      );

      expect(parent).toBe("point__detail");
    });

    it("takes a chain's first name from the scope the cursor is in", () => {
      const source = [
        "scope Display {",
        "  Status point;",
        "  void show() {",
        "    point.detail.level;",
        "  }",
        "}",
      ].join("\n");
      const localSymbols: ISymbolInfo[] = [
        makeSymbol({
          name: "Status",
          fullName: "Status",
          id: "Status",
          kind: "struct",
        }),
        makeSymbol({
          name: "detail",
          fullName: "Status.detail",
          id: "Status.detail",
          parentId: "Status",
          parent: "Status",
          kind: "field",
          type: "Detail",
        }),
        makeSymbol({
          name: "Detail",
          fullName: "Detail",
          id: "Detail",
          kind: "struct",
        }),
        makeSymbol({
          name: "level",
          fullName: "Detail.level",
          id: "Detail.level",
          parentId: "Detail",
          parent: "Detail",
          kind: "field",
          type: "u8",
        }),
        makeSymbol({
          name: "Display",
          fullName: "Display",
          id: "Display",
          kind: "namespace",
        }),
        makeSymbol({
          name: "point",
          fullName: "Display__point",
          id: "Display.point",
          parentId: "Display",
          parent: "Display",
          kind: "variable",
          type: "Status",
        }),
      ];
      const resolver = new SymbolResolver(null);
      const uri = Uri.file("/test/file.cnx");

      const parent = resolver.resolveChain(
        ["point", "detail"],
        source,
        3,
        localSymbols,
        uri,
      );

      // Display.point is a Status, whose detail is a Detail
      expect(parent).toBe("Detail");
    });

    it("returns null for empty chain", () => {
      const resolver = new SymbolResolver(null);
      const result = resolver.resolveChain(
        [],
        "",
        0,
        [],
        Uri.file("/test/file.cnx"),
      );
      expect(result).toBeNull();
    });

    it("returns null when 'this' used outside a scope", () => {
      const resolver = new SymbolResolver(null);
      const result = resolver.resolveChain(
        ["this", "foo"],
        "// no scope here",
        0,
        [],
        Uri.file("/test/file.cnx"),
      );
      expect(result).toBeNull();
    });

    it("falls back to underscore concatenation when chain member not found", () => {
      const source = [
        "scope Teensy4 {",
        "  public void init() {",
        "    this.UnknownReg.field;",
        "  }",
        "}",
      ].join("\n");

      const localSymbols: ISymbolInfo[] = [
        makeSymbol({
          name: "Teensy4",
          fullName: "Teensy4",
          kind: "namespace",
          line: 1,
        }),
        // No "UnknownReg" symbol exists — triggers the fallback path
      ];

      const resolver = new SymbolResolver(null);

      const result = resolver.resolveChain(
        ["this", "UnknownReg"],
        source,
        2,
        localSymbols,
        Uri.file("/test/file.cnx"),
      );

      // When member isn't found, concatParentName is used: "Teensy4" + "UnknownReg"
      expect(result).toBe("Teensy4__UnknownReg");
    });

    it("resolves typed variable chain: ['current'] → type name for struct member lookup", () => {
      const resolver = new SymbolResolver(null);
      const source = [
        "scope SensorValues {",
        "  public TSensorValue current;",
        "  public void init() {",
        "    current.value;",
        "  }",
        "}",
      ].join("\n");

      const localSymbols: ISymbolInfo[] = [
        makeSymbol({
          name: "SensorValues",
          fullName: "SensorValues",
          kind: "namespace",
          line: 1,
        }),
        makeSymbol({
          name: "current",
          fullName: "SensorValues_current",
          kind: "variable",
          type: "TSensorValue",
          parent: "SensorValues",
          line: 2,
        }),
        // Struct fields (extracted from source by caller)
        makeSymbol({
          name: "value",
          fullName: "TSensorValue_value",
          kind: "field",
          type: "f32",
          parent: "TSensorValue",
          line: 10,
        }),
      ];

      const result = resolver.resolveChain(
        ["current"],
        source,
        3,
        localSymbols,
        Uri.file("/test/file.cnx"),
      );

      // Should resolve "current" → look up type → "TSensorValue"
      expect(result).toBe("TSensorValue");
    });
  });

  // ============================================================================
  // findMembers
  // ============================================================================

  describe("findMembers", () => {
    it("returns all symbols with matching parent from local symbols", () => {
      const resolver = new SymbolResolver(null);
      const localSymbols: ISymbolInfo[] = [
        makeSymbol({
          name: "LED",
          fullName: "LED",
          kind: "namespace",
          line: 1,
        }),
        makeSymbol({
          name: "on",
          fullName: "LED_on",
          kind: "function",
          parent: "LED",
          line: 2,
        }),
        makeSymbol({
          name: "off",
          fullName: "LED_off",
          kind: "function",
          parent: "LED",
          line: 3,
        }),
        makeSymbol({
          name: "unrelated",
          fullName: "unrelated",
          kind: "variable",
          line: 4,
        }),
      ];

      const result = resolver.findMembers(
        "LED",
        localSymbols,
        Uri.file("/test/file.cnx"),
      );

      expect(result).toHaveLength(2);
      expect(result.map((s) => s.name).sort()).toEqual(["off", "on"]);
    });

    it("leaves out members declared in a file the document does not include", () => {
      const workspaceMembers: ISymbolInfo[] = [
        makeSymbol({
          name: "remoteMethod",
          fullName: "Scope_remoteMethod",
          kind: "function",
          parent: "Scope",
          line: 10,
          sourceFile: "/other/file.cnx",
        }),
      ];

      const mockWI = makeMockWorkspaceIndex({
        getAllSymbols: vi.fn().mockReturnValue(workspaceMembers),
        getIncludedSymbols: vi.fn().mockReturnValue([]),
      });
      const resolver = new SymbolResolver(mockWI);

      const localSymbols: ISymbolInfo[] = [
        makeSymbol({
          name: "localMethod",
          fullName: "Scope_localMethod",
          kind: "function",
          parent: "Scope",
          line: 2,
        }),
      ];

      const result = resolver.findMembers(
        "Scope",
        localSymbols,
        Uri.file("/test/file.cnx"),
      );

      expect(result.map((s) => s.name)).toEqual(["localMethod"]);
    });

    it("returns empty array when no matches", () => {
      const resolver = new SymbolResolver(null);
      const result = resolver.findMembers(
        "NonExistent",
        [],
        Uri.file("/test/file.cnx"),
      );
      expect(result).toEqual([]);
    });

    it("includes symbols from included files", () => {
      const includedSymbol = makeSymbol({
        name: "includedFn",
        fullName: "Scope_includedFn",
        kind: "function",
        parent: "Scope",
        line: 5,
        sourceFile: "/included/header.h",
      });

      const mockWI = makeMockWorkspaceIndex({
        getAllSymbols: vi.fn().mockReturnValue([]),
        getIncludedSymbols: vi.fn().mockReturnValue([includedSymbol]),
      });
      const resolver = new SymbolResolver(mockWI);

      const result = resolver.findMembers(
        "Scope",
        [],
        Uri.file("/test/file.cnx"),
      );

      expect(result).toHaveLength(1);
      expect(result[0].name).toBe("includedFn");
    });

    it("deduplicates symbols that appear in both the document and an include", () => {
      const sharedSymbol = makeSymbol({
        name: "toggle",
        fullName: "LED_toggle",
        kind: "function",
        parent: "LED",
        line: 5,
      });

      const includedVersion = makeSymbol({
        name: "toggle",
        fullName: "LED_toggle",
        kind: "function",
        parent: "LED",
        line: 5,
        sourceFile: "/test/led.cnx",
      });

      const mockWI = makeMockWorkspaceIndex({
        getIncludedSymbols: vi.fn().mockReturnValue([includedVersion]),
      });
      const resolver = new SymbolResolver(mockWI);

      const result = resolver.findMembers(
        "LED",
        [sharedSymbol],
        Uri.file("/test/file.cnx"),
      );

      expect(result).toHaveLength(1);
      expect(result[0].name).toBe("toggle");
    });
  });
});

// ============================================================================
// A function's parameters and locals (cnx 0.5.1)
// ============================================================================

describe("SymbolResolver with a function's parameters and locals", () => {
  //  1  struct Config { u32 offset; }
  //  2  u32 offset <- 4;
  //  3  u32 shifted(u32 value) {
  //  4    u32 offset <- offset + value;
  //  5    u32 copy <- global.offset;
  //  6    Config chosen <- {offset: offset};
  //  7    return offset;
  //  8  }
  //  9  u32 typed(u32 Config) {
  // 10    Config picked <- {
  // 11      offset: Config
  // 12    };
  // 13    return picked.offset;
  // 14  }
  const source = [
    "struct Config { u32 offset; }",
    "u32 offset <- 4;",
    "u32 shifted(u32 value) {",
    "  u32 offset <- offset + value;",
    "  u32 copy <- global.offset;",
    "  Config chosen <- {offset: offset};",
    "  return offset;",
    "}",
    "u32 typed(u32 Config) {",
    "  Config picked <- {",
    "    offset: Config",
    "  };",
    "  return picked.offset;",
    "}",
  ];
  const body = { line: 3, column: 23, endLine: 8, endColumn: 1 };
  const typedBody = { line: 9, column: 22, endLine: 14, endColumn: 1 };
  const symbols: ISymbolInfo[] = [
    makeSymbol({ name: "Config", kind: "struct", line: 1 }),
    makeSymbol({ name: "offset", parent: "Config", kind: "field", line: 1 }),
    makeSymbol({ name: "offset", line: 2 }),
    makeSymbol({ name: "shifted", kind: "function", line: 3 }),
    makeSymbol({
      name: "value",
      id: "shifted.value@3:16",
      parentId: "shifted",
      kind: "parameter",
      line: 3,
      column: 16,
      visibleIn: { line: 3, column: 0, endLine: 8, endColumn: 1 },
      declarationExtent: { line: 3, column: 12, endLine: 3, endColumn: 21 },
    }),
    makeSymbol({
      name: "offset",
      id: "shifted.offset@4:6",
      parentId: "shifted",
      kind: "local",
      line: 4,
      column: 6,
      visibleIn: body,
      declarationExtent: { line: 4, column: 2, endLine: 4, endColumn: 31 },
    }),
    makeSymbol({
      name: "chosen",
      id: "shifted.chosen@6:9",
      parentId: "shifted",
      kind: "local",
      type: "Config",
      line: 6,
      column: 9,
      visibleIn: body,
      declarationExtent: { line: 6, column: 2, endLine: 6, endColumn: 36 },
    }),
    makeSymbol({ name: "typed", kind: "function", line: 9 }),
    makeSymbol({
      name: "Config",
      id: "typed.Config@9:14",
      parentId: "typed",
      kind: "parameter",
      line: 9,
      column: 14,
      visibleIn: { line: 9, column: 0, endLine: 14, endColumn: 1 },
      declarationExtent: { line: 9, column: 10, endLine: 9, endColumn: 20 },
    }),
    makeSymbol({
      name: "picked",
      id: "typed.picked@10:9",
      parentId: "typed",
      kind: "local",
      type: "Config",
      line: 10,
      column: 9,
      visibleIn: typedBody,
      declarationExtent: { line: 10, column: 2, endLine: 12, endColumn: 4 },
    }),
  ];

  /** The id resolved for `word` at a column of a line, counted from 1 */
  const idAt = (line: number, word: string, column: number) =>
    new SymbolResolver(null).resolveAtPosition(
      source[line - 1],
      word,
      { startCharacter: column },
      source.join("\n"),
      line - 1,
      symbols,
      Uri.file("/test/file.cnx"),
    )?.id;

  it("resolves a use to the local, before the global of its name", () => {
    expect(idAt(7, "offset", 9)).toBe("shifted.offset@4:6");
  });

  it("resolves the global inside the initializer of the local that hides it", () => {
    expect(idAt(4, "offset", 16)).toBe("offset");
  });

  it("leaves global.name to the global", () => {
    expect(idAt(5, "offset", 21)).toBe("offset");
  });

  it("resolves a struct initializer's label to the field of a local's type", () => {
    expect(idAt(6, "offset", 20)).toBe("Config.offset");
  });

  it("resolves a struct initializer's value to the local", () => {
    expect(idAt(6, "offset", 28)).toBe("shifted.offset@4:6");
  });

  it("resolves a label on a later line than the `<-` to the field, not to the global of its name", () => {
    expect(idAt(11, "offset", 4)).toBe("Config.offset");
  });

  it("resolves a name where a type goes to the type, past a parameter of its name", () => {
    expect(idAt(10, "Config", 2)).toBe("Config");
  });

  it("resolves a value to the parameter that has a type's name", () => {
    expect(idAt(11, "Config", 12)).toBe("typed.Config@9:14");
  });

  it("does not resolve a parameter as a member of its function", () => {
    expect(
      new SymbolResolver(null).resolveAtPosition(
        "  shifted.value;",
        "value",
        { startCharacter: 10 },
        source.join("\n"),
        6,
        symbols,
        Uri.file("/test/file.cnx"),
      ),
    ).toBeUndefined();
  });

  it("does not list a function's parameters and locals as its members", () => {
    expect(
      new SymbolResolver(null).findMembers(
        "shifted",
        symbols,
        Uri.file("/test/file.cnx"),
      ),
    ).toEqual([]);
  });
});
