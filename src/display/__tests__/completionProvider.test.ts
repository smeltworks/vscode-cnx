import { afterAll, beforeAll, describe, it, expect, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import CnxCompletionProvider, {
  mapToCompletionKind,
  type TSymbolKind,
} from "../CompletionProvider";
import type { ISymbolInfo } from "../../server/CnxServerClient";
import WorkspaceIndex from "../../state/WorkspaceIndex";
import SymbolResolver from "../../state/SymbolResolver";

const editor = vscode as unknown as typeof import("../../__mocks__/vscode");

describe("CnxCompletionProvider", () => {
  it("should not write debug files to /tmp", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../CompletionProvider.ts"),
      "utf-8",
    );
    expect(source).not.toContain("/tmp/cnx-completions.txt");
    expect(source).not.toContain("/tmp/cnx-workspace-symbols.txt");
  });
});

describe("mapToCompletionKind", () => {
  it("maps namespace to Module", () => {
    expect(mapToCompletionKind("namespace")).toBe(
      vscode.CompletionItemKind.Module,
    );
  });

  it("maps scope to Module", () => {
    expect(mapToCompletionKind("scope")).toBe(vscode.CompletionItemKind.Module);
  });

  it("maps class to Module", () => {
    expect(mapToCompletionKind("class")).toBe(vscode.CompletionItemKind.Module);
  });

  it("maps struct to Struct", () => {
    expect(mapToCompletionKind("struct")).toBe(
      vscode.CompletionItemKind.Struct,
    );
  });

  it("maps register to Module", () => {
    expect(mapToCompletionKind("register")).toBe(
      vscode.CompletionItemKind.Module,
    );
  });

  it("maps function to Function", () => {
    expect(mapToCompletionKind("function")).toBe(
      vscode.CompletionItemKind.Function,
    );
  });

  it("maps method to Function", () => {
    expect(mapToCompletionKind("method")).toBe(
      vscode.CompletionItemKind.Function,
    );
  });

  it("maps variable to Variable", () => {
    expect(mapToCompletionKind("variable")).toBe(
      vscode.CompletionItemKind.Variable,
    );
  });

  it("maps field to Variable", () => {
    expect(mapToCompletionKind("field")).toBe(
      vscode.CompletionItemKind.Variable,
    );
  });

  it("maps enum to Enum", () => {
    expect(mapToCompletionKind("enum")).toBe(vscode.CompletionItemKind.Enum);
  });

  it("maps enumMember to EnumMember", () => {
    expect(mapToCompletionKind("enumMember")).toBe(
      vscode.CompletionItemKind.EnumMember,
    );
  });

  it("maps bitmap to Struct", () => {
    expect(mapToCompletionKind("bitmap")).toBe(
      vscode.CompletionItemKind.Struct,
    );
  });

  it("maps bitmapField to Field", () => {
    expect(mapToCompletionKind("bitmapField")).toBe(
      vscode.CompletionItemKind.Field,
    );
  });

  it("maps registerMember to Field", () => {
    expect(mapToCompletionKind("registerMember")).toBe(
      vscode.CompletionItemKind.Field,
    );
  });

  it("maps callback to Function", () => {
    expect(mapToCompletionKind("callback")).toBe(
      vscode.CompletionItemKind.Function,
    );
  });

  it("maps unknown kind to Text", () => {
    expect(mapToCompletionKind("unknown" as TSymbolKind)).toBe(
      vscode.CompletionItemKind.Text,
    );
  });
});

// Helper to access private getMemberCompletions
function callGetMemberCompletions(
  provider: CnxCompletionProvider,
  symbols: ISymbolInfo[],
  chain: string[],
  currentScope: string | null,
  currentFunction: string | null,
): vscode.CompletionItem[] {
  return (
    provider as unknown as {
      getMemberCompletions: (
        symbols: ISymbolInfo[],
        chain: string[],
        currentScope: string | null,
        currentFunction: string | null,
      ) => vscode.CompletionItem[];
    }
  ).getMemberCompletions(symbols, chain, currentScope, currentFunction);
}

function names(items: vscode.CompletionItem[]): string[] {
  return items.map((i) =>
    typeof i.label === "string" ? i.label : i.label.label,
  );
}

// Helper to access private filterCompletionsByPrefix
function callFilterCompletionsByPrefix(
  provider: CnxCompletionProvider,
  items: vscode.CompletionItem[] | undefined,
  prefix: string,
): vscode.CompletionItem[] {
  return (
    provider as unknown as {
      filterCompletionsByPrefix: (
        items: vscode.CompletionItem[] | undefined,
        prefix: string,
      ) => vscode.CompletionItem[];
    }
  ).filterCompletionsByPrefix(items, prefix);
}

// Helper to access private addWorkspaceSymbols
function callAddWorkspaceSymbols(
  provider: CnxCompletionProvider,
  allItems: vscode.CompletionItem[],
  symbols: vscode.SymbolInformation[] | undefined,
  prefix: string,
): void {
  (
    provider as unknown as {
      addWorkspaceSymbols: (
        allItems: vscode.CompletionItem[],
        symbols: vscode.SymbolInformation[] | undefined,
        prefix: string,
      ) => void;
    }
  ).addWorkspaceSymbols(allItems, symbols, prefix);
}

// Helper to access private addArduinoFallbacks
function callAddArduinoFallbacks(
  provider: CnxCompletionProvider,
  allItems: vscode.CompletionItem[],
  prefix: string,
): void {
  (
    provider as unknown as {
      addArduinoFallbacks: (
        allItems: vscode.CompletionItem[],
        prefix: string,
      ) => void;
    }
  ).addArduinoFallbacks(allItems, prefix);
}

describe("filterCompletionsByPrefix", () => {
  const resolver = new SymbolResolver(null);
  const provider = new CnxCompletionProvider(resolver);

  it("filters items by prefix", () => {
    const items = [
      new vscode.CompletionItem("Serial", vscode.CompletionItemKind.Variable),
      new vscode.CompletionItem("Serial1", vscode.CompletionItemKind.Variable),
      new vscode.CompletionItem("pinMode", vscode.CompletionItemKind.Function),
    ];

    const result = callFilterCompletionsByPrefix(provider, items, "ser");
    expect(result).toHaveLength(2);
    expect(names(result)).toContain("Serial");
    expect(names(result)).toContain("Serial1");
  });

  it("returns empty array for undefined items", () => {
    const result = callFilterCompletionsByPrefix(provider, undefined, "ser");
    expect(result).toHaveLength(0);
  });

  it("returns empty array when no items match prefix", () => {
    const items = [
      new vscode.CompletionItem(
        "digitalWrite",
        vscode.CompletionItemKind.Function,
      ),
    ];
    const result = callFilterCompletionsByPrefix(provider, items, "ser");
    expect(result).toHaveLength(0);
  });
});

describe("addWorkspaceSymbols", () => {
  const resolver = new SymbolResolver(null);
  const provider = new CnxCompletionProvider(resolver);

  it("adds workspace symbols not already in the list", () => {
    const allItems: vscode.CompletionItem[] = [
      new vscode.CompletionItem("Serial", vscode.CompletionItemKind.Variable),
    ];

    const symbols: vscode.SymbolInformation[] = [
      {
        name: "Serial",
        kind: vscode.SymbolKind.Variable,
        location: new vscode.Location(
          vscode.Uri.file("/test.cpp"),
          new vscode.Range(0, 0, 0, 0),
        ),
        containerName: "",
      },
      {
        name: "Serial1",
        kind: vscode.SymbolKind.Variable,
        location: new vscode.Location(
          vscode.Uri.file("/test.cpp"),
          new vscode.Range(0, 0, 0, 0),
        ),
        containerName: "",
      },
    ];

    callAddWorkspaceSymbols(provider, allItems, symbols, "ser");
    expect(allItems).toHaveLength(2);
    expect(names(allItems)).toContain("Serial1");
  });

  it("does nothing for undefined symbols", () => {
    const allItems: vscode.CompletionItem[] = [];
    callAddWorkspaceSymbols(provider, allItems, undefined, "ser");
    expect(allItems).toHaveLength(0);
  });
});

describe("addArduinoFallbacks", () => {
  const resolver = new SymbolResolver(null);
  const provider = new CnxCompletionProvider(resolver);

  it("adds Arduino globals matching prefix", () => {
    const allItems: vscode.CompletionItem[] = [];
    callAddArduinoFallbacks(provider, allItems, "ser");
    expect(allItems.length).toBeGreaterThan(0);
    expect(names(allItems).some((n) => n.startsWith("Serial"))).toBe(true);
  });

  it("skips items already in the list", () => {
    const allItems: vscode.CompletionItem[] = [
      new vscode.CompletionItem("Serial", vscode.CompletionItemKind.Variable),
    ];
    callAddArduinoFallbacks(provider, allItems, "ser");
    const serialCount = names(allItems).filter((n) => n === "Serial").length;
    expect(serialCount).toBe(1);
  });
});

describe("a typed variable's members", () => {
  const resolver = new SymbolResolver(null);
  const provider = new CnxCompletionProvider(resolver);

  it("come from its type, inside the scope that declares it", () => {
    const symbols: ISymbolInfo[] = [
      {
        name: "Sensor",
        fullName: "Sensor",
        id: "Sensor",
        kind: "namespace",
      },
      {
        name: "current",
        fullName: "Sensor.current",
        id: "Sensor.current",
        parentId: "Sensor",
        kind: "variable",
        type: "TSensorValue",
        parent: "Sensor",
      },
      {
        name: "TSensorValue",
        fullName: "TSensorValue",
        id: "TSensorValue",
        kind: "struct",
      },
      {
        name: "value",
        fullName: "TSensorValue.value",
        id: "TSensorValue.value",
        parentId: "TSensorValue",
        kind: "field",
        type: "f32",
        parent: "TSensorValue",
      },
      {
        name: "valid",
        fullName: "TSensorValue.valid",
        id: "TSensorValue.valid",
        parentId: "TSensorValue",
        kind: "field",
        type: "bool",
        parent: "TSensorValue",
      },
    ];

    // "current" is a typed variable — should resolve to TSensorValue members
    const inScope = callGetMemberCompletions(
      provider,
      symbols,
      ["current"],
      "Sensor",
      null,
    );
    expect(names(inScope)).toEqual(["value", "valid"]);

    // Outside Sensor the bare name is not Sensor's variable (ADR-057)
    const outside = callGetMemberCompletions(
      provider,
      symbols,
      ["current"],
      null,
      null,
    );
    expect(outside).toEqual([]);
  });
});

describe("getMemberCompletions", () => {
  const resolver = new SymbolResolver(null);
  const provider = new CnxCompletionProvider(resolver);

  const scopeSymbols: ISymbolInfo[] = [
    { name: "LED", fullName: "LED", id: "LED", kind: "namespace" },
    {
      name: "pin",
      fullName: "LED.pin",
      id: "LED.pin",
      parentId: "LED",
      kind: "variable",
      parent: "LED",
    },
    {
      name: "state",
      fullName: "LED.state",
      id: "LED.state",
      parentId: "LED",
      kind: "variable",
      parent: "LED",
    },
    {
      name: "on",
      fullName: "LED.on",
      id: "LED.on",
      parentId: "LED",
      kind: "function",
      parent: "LED",
    },
    {
      name: "off",
      fullName: "LED.off",
      id: "LED.off",
      parentId: "LED",
      kind: "function",
      parent: "LED",
    },
    {
      name: "toggle",
      fullName: "LED.toggle",
      id: "LED.toggle",
      parentId: "LED",
      kind: "function",
      parent: "LED",
    },
  ];

  const enumSymbols: ISymbolInfo[] = [
    { name: "Color", fullName: "Color", id: "Color", kind: "enum" },
    {
      name: "Red",
      fullName: "Color.Red",
      id: "Color.Red",
      parentId: "Color",
      kind: "enumMember",
      parent: "Color",
    },
    {
      name: "Green",
      fullName: "Color.Green",
      id: "Color.Green",
      parentId: "Color",
      kind: "enumMember",
      parent: "Color",
    },
    {
      name: "Blue",
      fullName: "Color.Blue",
      id: "Color.Blue",
      parentId: "Color",
      kind: "enumMember",
      parent: "Color",
    },
    { name: "Display", fullName: "Display", id: "Display", kind: "namespace" },
    {
      name: "currentColor",
      fullName: "Display.currentColor",
      id: "Display.currentColor",
      parentId: "Display",
      kind: "variable",
      parent: "Display",
      type: "Color",
    },
    {
      name: "setColor",
      fullName: "Display.setColor",
      id: "Display.setColor",
      parentId: "Display",
      kind: "function",
      parent: "Display",
    },
  ];

  const globalSymbols: ISymbolInfo[] = [
    { name: "Driver", fullName: "Driver", id: "Driver", kind: "namespace" },
    {
      name: "init",
      fullName: "Driver.init",
      id: "Driver.init",
      parentId: "Driver",
      kind: "function",
      parent: "Driver",
    },
    {
      name: "driverVersion",
      fullName: "driverVersion",
      id: "driverVersion",
      kind: "variable",
    },
    {
      name: "driverHelper",
      fullName: "driverHelper",
      id: "driverHelper",
      kind: "function",
    },
  ];

  it("returns empty for empty chain", () => {
    const items = callGetMemberCompletions(
      provider,
      scopeSymbols,
      [],
      null,
      null,
    );
    expect(items).toHaveLength(0);
  });

  describe("this. completions", () => {
    it("shows scope members for this.", () => {
      const items = callGetMemberCompletions(
        provider,
        scopeSymbols,
        ["this"],
        "LED",
        "toggle",
      );
      const n = names(items);
      expect(n).toContain("pin");
      expect(n).toContain("state");
      expect(n).toContain("on");
      expect(n).toContain("off");
      expect(n).not.toContain("toggle"); // current function filtered
    });

    it("returns empty outside a scope", () => {
      const items = callGetMemberCompletions(
        provider,
        scopeSymbols,
        ["this"],
        null,
        null,
      );
      expect(items).toHaveLength(0);
    });

    it("resolves this.field. chain via type", () => {
      const items = callGetMemberCompletions(
        provider,
        enumSymbols,
        ["this", "currentColor"],
        "Display",
        "setColor",
      );
      const n = names(items);
      expect(n).toContain("Red");
      expect(n).toContain("Green");
      expect(n).toContain("Blue");
    });
  });

  describe("ScopeName. completions", () => {
    it("shows members for named scope", () => {
      const items = callGetMemberCompletions(
        provider,
        scopeSymbols,
        ["LED"],
        null,
        null,
      );
      const n = names(items);
      expect(n).toContain("pin");
      expect(n).toContain("on");
      expect(n).toContain("toggle");
    });

    it("shows enum members for enum name", () => {
      const items = callGetMemberCompletions(
        provider,
        enumSymbols,
        ["Color"],
        null,
        null,
      );
      const n = names(items);
      expect(n).toContain("Red");
      expect(n).toContain("Green");
      expect(n).toContain("Blue");
    });

    it("returns empty for unknown parent", () => {
      const items = callGetMemberCompletions(
        provider,
        scopeSymbols,
        ["Unknown"],
        null,
        null,
      );
      expect(items).toHaveLength(0);
    });
  });

  describe("global. completions", () => {
    it("shows top-level symbols", () => {
      const items = callGetMemberCompletions(
        provider,
        globalSymbols,
        ["global"],
        "Driver",
        "init",
      );
      const n = names(items);
      expect(n).toContain("driverVersion");
      expect(n).toContain("driverHelper");
      expect(n).not.toContain("Driver"); // namespace excluded
    });

    it("filters out current function at global level", () => {
      const items = callGetMemberCompletions(
        provider,
        globalSymbols,
        ["global"],
        null,
        "driverHelper",
      );
      const n = names(items);
      expect(n).toContain("driverVersion");
      expect(n).not.toContain("driverHelper");
    });
  });

  describe("cross-file include merge", () => {
    it("merges included symbols from WorkspaceIndex", () => {
      // Set up a WorkspaceIndex with cached included symbols
      const existing = WorkspaceIndex.getInstance();
      existing.dispose();
      const index = WorkspaceIndex.getInstance();

      const mainUri = vscode.Uri.file("/project/main.cnx");
      const driverUri = vscode.Uri.file("/project/driver.cnx");

      // Populate cache and include dependencies
      const raw = index as unknown as {
        cache: {
          set: (
            uri: typeof vscode.Uri.prototype,
            symbols: ISymbolInfo[],
            mtime: number,
            hasErrors: boolean,
          ) => void;
        };
        scanner: {
          includeDependencies: Map<string, string[]>;
        };
      };
      const internals = {
        cache: raw.cache,
        includeDependencies: raw.scanner.includeDependencies,
      };

      internals.cache.set(
        driverUri,
        [
          {
            name: "Motor",
            fullName: "Motor",
            id: "Motor",
            kind: "namespace",
            parent: undefined,
          },
          {
            name: "spin",
            fullName: "Motor.spin",
            id: "Motor.spin",
            parentId: "Motor",
            kind: "function",
            parent: "Motor",
          },
        ],
        Date.now(),
        false,
      );
      internals.includeDependencies.set(mainUri.fsPath, [driverUri.fsPath]);

      // Create provider with the workspaceIndex
      const resolverWithIndex = new SymbolResolver(index);
      const providerWithIndex = new CnxCompletionProvider(
        resolverWithIndex,
        index,
      );

      // Call getMemberCompletions with documentUri — should merge included symbols
      const items = (
        providerWithIndex as unknown as {
          getMemberCompletions: (
            symbols: ISymbolInfo[],
            chain: string[],
            currentScope: string | null,
            currentFunction: string | null,
            documentUri?: typeof vscode.Uri.prototype,
          ) => vscode.CompletionItem[];
        }
      ).getMemberCompletions([], ["Motor"], null, null, mainUri);

      const n = names(items);
      expect(n).toContain("spin");

      index.dispose();
    });
  });
});

// ADR-072: a register member's completions come from the block the cursor is
// in -- a register body, one of its offset groups, or neither
describe("register member completions", () => {
  const MODIFIERS = ["rw", "ro", "wo", "w1c", "w0c", "w1s"];

  const itemsAt = async (
    content: string,
    symbols: object[] = [],
    workspaceIndex?: WorkspaceIndex,
  ): Promise<vscode.CompletionItem[]> => {
    const document = editor.createMockTextDocument({ content }) as never;
    const lines = content.split("\n");
    const provider = new CnxCompletionProvider(
      new SymbolResolver(workspaceIndex ?? null),
      workspaceIndex,
      {
        debug: () => {},
        serverClient: { parseSymbols: async () => ({ symbols }) },
      } as never,
    );
    return provider.provideCompletionItems(
      document,
      new vscode.Position(lines.length - 1, lines.at(-1)!.length),
      editor.createMockCancellationToken() as never,
      editor.createMockCompletionContext() as never,
    );
  };

  const labelsAt = async (
    content: string,
    symbols: object[] = [],
  ): Promise<string[]> =>
    (await itemsAt(content, symbols)).map((item) => String(item.label));

  it.each([
    ["a literal offset", "register R {\n    0x00 "],
    ["a named offset", "register R {\n    CTRL_OFFSET "],
    ["an 0X offset", "register R {\n    0X10 "],
    ["an offset expression", "register R {\n    BASE + 4 "],
    ["a group member's start", "register R {\n    0x00 {\n        "],
    ["a partly typed modifier", "register R {\n    0x00 r"],
    ["a group member on the brace's line", "register R {\n    0x00 { "],
    ["a ternary offset", "register R {\n    (mode = 1) ? 0x10 : 0x20 "],
    [
      "a ternary offset wrapped before its ':'",
      "register R {\n    (mode = 1) ? 0x10\n        : 0x20 ",
    ],
    [
      "an offset wrapped inside its parentheses",
      "register R {\n    (base +\n        4) ",
    ],
    [
      "an offset wrapped before an operator",
      "register R {\n    (base\n        + 4) ",
    ],
    ["an offset and a comment", "register R {\n    0x00 /* status */ "],
    [
      "an offset below a comment holding a brace",
      "register R {\n    // 0x00 {\n    0x04 ",
    ],
    [
      "an offset in a register below a #pragma line",
      "#pragma target cortex-m7\nregister R {\n    0x00 ",
    ],
    ["a member after another on one line", "register R { 0x00 rw u8 A, 0x04 "],
    [
      "a member after a group",
      "register R {\n    0x00 {\n        ro u8 A,\n    },\n    0x04 ",
    ],
  ])("offers access modifiers after %s", async (_name, content) => {
    expect(await labelsAt(content)).toEqual(MODIFIERS);
  });

  it("shows a register member's type when sent and never guesses u32", () => {
    const provider = new CnxCompletionProvider(new SymbolResolver(null));
    const symbols: ISymbolInfo[] = [
      { name: "Mixed", fullName: "Mixed", id: "Mixed", kind: "register" },
      {
        name: "DR",
        fullName: "Mixed.DR",
        id: "Mixed.DR",
        parentId: "Mixed",
        parent: "Mixed",
        kind: "registerMember",
        type: "u32",
        accessModifier: "rw",
      },
      {
        name: "PSR",
        fullName: "Mixed.PSR",
        id: "Mixed.PSR",
        parentId: "Mixed",
        parent: "Mixed",
        kind: "registerMember",
        accessModifier: "ro",
      },
      {
        name: "LOAD",
        fullName: "Mixed.LOAD",
        id: "Mixed.LOAD",
        parentId: "Mixed",
        parent: "Mixed",
        kind: "registerMember",
        type: "u8",
        accessModifier: "wo",
      },
    ];
    const details = Object.fromEntries(
      callGetMemberCompletions(provider, symbols, ["Mixed"], null, null).map(
        (item) => [String(item.label), item.detail],
      ),
    );

    expect(details).toEqual({
      DR: "u32 rw",
      PSR: "ro",
      LOAD: "u8 wo",
    });
    expect(details.PSR).not.toContain("u32");
  });

  it("offers types after an access modifier, in a register and in a group", async () => {
    const types = await labelsAt("register R {\n    0x00 rw ");
    expect(types).toContain("u32");
    expect(await labelsAt("register R {\n    0x00 rw u")).toEqual(types);
    expect(types).not.toContain("rw");
    expect(await labelsAt("register R {\n    0x00 {\n        ro ")).toEqual(
      types,
    );
  });

  it("offers neither outside a register", async () => {
    const types = await labelsAt("register R {\n    0x00 rw ");
    const continuation = await labelsAt(
      "void f() {\n    u32 x <- 1 +\n        5 ",
    );
    expect(continuation).not.toEqual(MODIFIERS);
    expect(continuation).not.toEqual(types);
    expect(
      await labelsAt("register R {\n    0x00 rw u8 A,\n}\n0x00 "),
    ).not.toEqual(MODIFIERS);
    expect(await labelsAt("Point p <- {x: ")).not.toEqual(types);
  });

  it.each([
    ["a member's name", "register R {\n    0x00 rw u32 "],
    ["a group member's name", "register R {\n    0x00 {\n        ro u8 "],
    ["a blank line in a register", "register R {\n    "],
    ["an offset with no space after it", "register R {\n    (BASE)"],
    [
      "a group's closing brace",
      "register R {\n    0x00 {\n        ro u8 A,\n    } ",
    ],
  ])("offers no access modifiers at %s", async (_name, content) => {
    expect(await labelsAt(content)).not.toEqual(MODIFIERS);
  });

  it("offers no types on a blank line in a register", async () => {
    const types = await labelsAt("void f() {\n    ");
    expect(await labelsAt("register R {\n    ")).not.toEqual(types);
  });

  it("offers the file's bitmaps, enums and structs after an access modifier", async () => {
    const types = await labelsAt("register R {\n    0x00 rw ", [
      { name: "Flags", fullName: "Flags", id: "Flags", kind: "bitmap" },
      { name: "Mode", fullName: "Mode", id: "Mode", kind: "enum" },
      { name: "Pair", fullName: "Pair", id: "Pair", kind: "struct" },
      { name: "Port", fullName: "Port", id: "Port", kind: "register" },
    ]);
    expect(types).toEqual(
      expect.arrayContaining(["u32", "Flags", "Mode", "Pair"]),
    );
    expect(types).not.toContain("bitmap8");
    expect(types).not.toContain("Port");
    const inScope = await labelsAt(
      "scope Gpio {\n    register Port {\n        0x00 rw ",
      [
        { name: "Gpio", fullName: "Gpio", id: "Gpio", kind: "namespace" },
        {
          name: "Pins",
          fullName: "Gpio__Pins",
          id: "Gpio.Pins",
          parentId: "Gpio",
          kind: "bitmap",
        },
        {
          name: "Flags",
          fullName: "Other__Flags",
          id: "Other.Flags",
          parentId: "Other",
          kind: "bitmap",
        },
      ],
    );
    expect(inScope).toContain("Pins");
    expect(inScope).not.toContain("Flags");
  });

  it("offers an included header's types after an access modifier, once each", async () => {
    WorkspaceIndex.getInstance().dispose();
    const index = WorkspaceIndex.getInstance();
    const raw = index as unknown as {
      headerCache: {
        set: (
          uri: vscode.Uri,
          symbols: object[],
          mtime: number,
          hasErrors: boolean,
        ) => void;
      };
      scanner: { includeDependencies: Map<string, string[]> };
    };
    // What parseCHeader sends for `typedef struct { ... } Pair;`,
    // `typedef enum { ... } Mode;` and `void init(void);`, in the shape
    // WorkspaceScanner.indexHeaderFile stores it
    const header = "/test/hw.h";
    raw.headerCache.set(
      vscode.Uri.file(header),
      [
        { name: "Pair", fullName: "Pair", kind: "struct", sourceFile: header },
        { name: "Pair", fullName: "Pair", kind: "type", sourceFile: header },
        { name: "Mode", fullName: "Mode", kind: "type", sourceFile: header },
        {
          name: "init",
          fullName: "init",
          kind: "function",
          sourceFile: header,
        },
      ],
      Date.now(),
      false,
    );
    raw.scanner.includeDependencies.set("/test/file.cnx", [header]);
    // The document's own includes come from its live text; the index is a
    // fake without files on disk, so map hw.h straight to the cached header
    (
      index as unknown as {
        includeResolver: {
          resolve: (includePath: string) => string | undefined;
        };
      }
    ).includeResolver.resolve = (includePath) =>
      includePath === "hw.h" ? header : undefined;
    try {
      const items = await itemsAt(
        '#include "hw.h"\nregister R {\n    0x00 rw ',
        [],
        index,
      );
      expect(
        items
          .filter((item) =>
            ["Pair", "Mode", "init"].includes(String(item.label)),
          )
          .map((item) => `${String(item.label)}: ${item.detail}`),
      ).toEqual(["Pair: struct (hw.h)", "Mode: type (hw.h)"]);
      // the global list names the header the same way
      const global = await itemsAt('#include "hw.h"\nu32 x <- ', [], index);
      expect(
        global
          .filter((item) => item.label === "Mode")
          .map((item) => item.detail),
      ).toEqual(["type (hw.h)"]);
    } finally {
      index.dispose();
    }
  });

  it("offers neither while an offset expression is unfinished", async () => {
    expect(await labelsAt("register R {\n    (mode = 1) ? ")).not.toEqual(
      MODIFIERS,
    );
    expect(await labelsAt("register R {\n    (mode = 1) ? 0x10 ")).not.toEqual(
      MODIFIERS,
    );
    expect(
      await labelsAt("register R {\n    (mode = 1) ? 0x10 : "),
    ).not.toEqual(MODIFIERS);
    expect(await labelsAt("register R {\n    BASE + ")).not.toEqual(MODIFIERS);
    expect(await labelsAt("register R {\n    BASE + O")).not.toEqual(MODIFIERS);
    expect(await labelsAt("register R {\n    (BASE ")).not.toEqual(MODIFIERS);
  });
});

describe("global keyword completions", () => {
  // A blank line offers types only, so a word is under way
  const labelsInFunction = async (): Promise<string[]> => {
    const content = "void main() {\n    x";
    const provider = new CnxCompletionProvider(
      new SymbolResolver(null),
      undefined,
      {
        debug: () => {},
        serverClient: { parseSymbols: async () => ({ symbols: [] }) },
      } as never,
    );
    const items = await provider.provideCompletionItems(
      editor.createMockTextDocument({ content }) as never,
      new vscode.Position(1, 5),
      editor.createMockCancellationToken() as never,
      editor.createMockCompletionContext() as never,
    );
    return items.map((item) => String(item.label));
  };

  it.each(["mut", "forever", "C_NULL"])("offers %s", async (word) => {
    expect(await labelsInFunction()).toContain(word);
  });

  it.each(["sizeof", "const", "bitmap", "NULL"])(
    "does not offer %s, which cnx rejects",
    async (word) => {
      expect(await labelsInFunction()).not.toContain(word);
    },
  );
});

// Issue #32: a name from an included file is offered only where it can be
// written bare, by the rules of the language the file is in
describe("plain completion of an included file's symbols", () => {
  const DOCUMENT = "/project/main.cnx";

  /** The items offered at `u32 x <- ` in a file with these includes */
  const itemsWith = async (
    includes: Record<string, { symbols: object[]; includes?: string[] }>,
    directIncludes: string[],
  ): Promise<vscode.CompletionItem[]> => {
    WorkspaceIndex.getInstance().dispose();
    const index = WorkspaceIndex.getInstance();
    const internals = index as unknown as {
      cache: { set: (...entry: unknown[]) => void };
      headerCache: { set: (...entry: unknown[]) => void };
      scanner: { includeDependencies: Map<string, string[]> };
    };
    for (const [file, { symbols, includes: nested }] of Object.entries(
      includes,
    )) {
      const cache = file.endsWith(".cnx")
        ? internals.cache
        : internals.headerCache;
      cache.set(
        vscode.Uri.file(file),
        symbols.map((symbol) => ({ ...symbol, sourceFile: file })),
        Date.now(),
        false,
      );
      internals.scanner.includeDependencies.set(file, nested ?? []);
    }
    internals.scanner.includeDependencies.set(DOCUMENT, directIncludes);
    // The index is a fake without files on disk, so resolve each live
    // include to the cached file of the same name
    (
      index as unknown as {
        includeResolver: {
          resolve: (includePath: string) => string | undefined;
        };
      }
    ).includeResolver.resolve = (includePath) =>
      directIncludes.find(
        (included) => path.basename(included) === includePath,
      );

    // The document's own include directives, as the editor holds them
    const includeLines = directIncludes.map(
      (included) => `#include "${path.basename(included)}"`,
    );
    const content = [...includeLines, "u32 x <- "].join("\n");
    const lines = content.split("\n");
    const lastLine = lines.at(-1)!;

    try {
      const provider = new CnxCompletionProvider(
        new SymbolResolver(index),
        index,
        {
          debug: () => {},
          serverClient: { parseSymbols: async () => ({ symbols: [] }) },
        } as never,
      );
      const items = await provider.provideCompletionItems(
        editor.createMockTextDocument({
          content,
          uri: vscode.Uri.file(DOCUMENT),
          fileName: DOCUMENT,
        }) as never,
        new vscode.Position(lines.length - 1, lastLine.length),
        editor.createMockCancellationToken() as never,
        editor.createMockCompletionContext() as never,
      );
      return items;
    } finally {
      index.dispose();
    }
  };

  /** The labels offered at `u32 x <- ` in a file with these includes */
  const labelsWith = async (
    ...setup: Parameters<typeof itemsWith>
  ): Promise<string[]> =>
    (await itemsWith(...setup)).map((item) => String(item.label));

  // What parseSymbols sends for
  // `scope Motor { public u8 speed <- 0; public enum State { IDLE } }`
  const motor = [
    { name: "Motor", fullName: "Motor", id: "Motor", kind: "namespace" },
    {
      name: "speed",
      fullName: "Motor__speed",
      id: "Motor.speed",
      parentId: "Motor",
      parent: "Motor",
      kind: "variable",
    },
    {
      name: "State",
      fullName: "Motor__State",
      id: "Motor.State",
      parentId: "Motor",
      parent: "Motor",
      kind: "enum",
    },
    {
      name: "IDLE",
      fullName: "Motor__State__IDLE",
      id: "Motor.State.IDLE",
      parentId: "Motor.State",
      parent: "Motor__State",
      kind: "enumMember",
    },
  ];

  it("offers an included cnx scope, and not its member by a bare name", async () => {
    const labels = await labelsWith(
      { "/project/motor.cnx": { symbols: motor } },
      ["/project/motor.cnx"],
    );

    expect(labels).toContain("Motor");
    expect(labels).not.toContain("speed");
    expect(labels).not.toContain("State");
    expect(labels).not.toContain("IDLE");
  });

  it("does the same for a file reached through an include of an include", async () => {
    const labels = await labelsWith(
      {
        "/project/middle.cnx": {
          symbols: [],
          includes: ["/project/motor.cnx"],
        },
        "/project/motor.cnx": { symbols: motor },
      },
      ["/project/middle.cnx"],
    );

    expect(labels).toContain("Motor");
    expect(labels).not.toContain("speed");
  });

  // The index keeps a header symbol's `parent`, as parseCHeader sends it for
  // `enum Mode { MODE_IDLE, MODE_RUN };`
  it("offers a C header's enumerators by their bare names, as C does", async () => {
    const labels = await labelsWith(
      {
        "/project/api.h": {
          symbols: [
            { name: "Mode", fullName: "Mode", kind: "enum" },
            {
              name: "MODE_RUN",
              fullName: "Mode.MODE_RUN",
              kind: "enumMember",
              parent: "Mode",
            },
          ],
        },
      },
      ["/project/api.h"],
    );

    expect(labels).toContain("MODE_RUN");
  });

  // parseCHeader sends `typedef struct { int a; } Pair;` as a struct and a
  // type, and `typedef struct Node Node; struct Node { int value; };` as a
  // struct, a type and a struct
  it("offers a C header's typedef'd struct once", async () => {
    const labels = await labelsWith(
      {
        "/project/api.h": {
          symbols: [
            { name: "Pair", fullName: "Pair", kind: "struct" },
            { name: "Pair", fullName: "Pair", kind: "type" },
            { name: "Node", fullName: "Node", kind: "struct" },
            { name: "Node", fullName: "Node", kind: "type" },
            { name: "Node", fullName: "Node", kind: "struct" },
          ],
        },
      },
      ["/project/api.h"],
    );

    expect(labels.filter((label) => label === "Pair")).toEqual(["Pair"]);
    expect(labels.filter((label) => label === "Node")).toEqual(["Node"]);
  });

  // C keeps struct tags apart from other names: `struct stat` and `stat()`.
  // parseCHeader sends `struct status { int code; }; int status(void);` so
  it("offers a C header's function that shares its name with a struct", async () => {
    const items = await itemsWith(
      {
        "/project/api.h": {
          symbols: [
            { name: "status", fullName: "status", kind: "struct" },
            {
              name: "status",
              fullName: "status",
              kind: "function",
              type: "int",
            },
          ],
        },
      },
      ["/project/api.h"],
    );

    const inserted = items
      .filter((item) => item.label === "status")
      .map((item) => item.insertText ?? item.label);
    expect(inserted).toEqual(["status", "status()"]);
  });
});

// Issue #12: #pragma keys and catalog target names
describe("pragma completions", () => {
  const hostPlatform = `${process.platform}-${process.arch}`;
  const CATALOG = `struct TargetDescription {
    string<24> name;
    u8 word_size;
    bool big_endian;
    bool interrupt_mask;
    string<32> toolchain_triple;
    string<16> toolchain_cpu;
    string<16> host_platform;
}
TargetDescription CORTEX_M7 <- {
    name: "cortex-m7",
    word_size: 32,
    big_endian: false,
    interrupt_mask: true,
    toolchain_triple: "",
    toolchain_cpu: "",
    host_platform: "${hostPlatform}"
};
TargetAlias TEENSY41 <- { name: "teensy41", target: "cortex-m7" };
TargetDescription CORTEX_M0_PLUS <- {
    name: "cortex-m0+",
    word_size: 32,
    big_endian: false,
    interrupt_mask: false,
    toolchain_triple: "",
    toolchain_cpu: "",
    host_platform: ""
};
`;
  let tempDir: string;
  let restoreConfig: (() => void) | undefined;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cnx-pragma-"));
    const binary = path.join(tempDir, "bin", "cnx");
    const catalog = path.join(tempDir, "targets", "targets.cnx");
    fs.mkdirSync(path.dirname(binary), { recursive: true });
    fs.mkdirSync(path.dirname(catalog), { recursive: true });
    fs.writeFileSync(binary, "");
    fs.writeFileSync(catalog, CATALOG);

    const configSpy = vi
      .spyOn(vscode.workspace, "getConfiguration")
      .mockReturnValue({
        ...vscode.workspace.getConfiguration(),
        get: <T>(key: string, fallback?: T) =>
          key === "serverPath" ? (binary as T) : fallback,
      });
    restoreConfig = () => configSpy.mockRestore();
  });

  afterAll(() => {
    restoreConfig?.();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const itemsFor = async (
    linePrefix: string,
  ): Promise<vscode.CompletionItem[]> => {
    const provider = new CnxCompletionProvider(new SymbolResolver(null));
    return provider.provideCompletionItems(
      editor.createMockTextDocument({ content: linePrefix }) as never,
      new vscode.Position(0, linePrefix.length),
      editor.createMockCancellationToken() as never,
      editor.createMockCompletionContext() as never,
    );
  };

  it("offers pragma keys after #pragma", async () => {
    const items = await itemsFor("#pragma ");
    expect(names(items)).toEqual([
      "target",
      "word_size",
      "big_endian",
      "interrupt_mask",
    ]);
    expect(items.every((item) => item.detail === "pragma key")).toBe(true);
  });

  it("offers keys for an indented or spaced directive and partial key", async () => {
    expect(names(await itemsFor("    #pragma "))).toContain("word_size");
    expect(names(await itemsFor("# pragma tar"))).toContain("target");
  });

  it("offers catalog target names after #pragma target", async () => {
    const items = await itemsFor("#pragma target ");
    expect(names(items)).toEqual([
      "cortex-m7",
      "cortex-m0+",
      "teensy41",
      "host",
    ]);
    expect(items.every((item) => item.detail === "target")).toBe(true);
  });

  it("offers targets while typing a name and not after a value", async () => {
    expect(names(await itemsFor("#pragma target cor"))).toContain("cortex-m0+");
    expect(names(await itemsFor("#pragma target host "))).toEqual([]);
  });

  it("skips extra spaces before a target name", async () => {
    expect(names(await itemsFor("#pragma target   "))).toContain("cortex-m0+");
    expect(names(await itemsFor("#pragma target   cor"))).toContain(
      "cortex-m0+",
    );
  });

  it("inserts a space when accepting a key after bare #pragma", async () => {
    const line = "#pragma";
    const items = await itemsFor(line);
    const chosen = items.find((item) => item.label === "target");
    expect(chosen).toBeDefined();
    const range = chosen!.range as vscode.Range;
    expect(range.start.character).toBe(line.length);
    expect(range.end.character).toBe(line.length);
    const inserted = String(chosen!.insertText ?? chosen!.label);
    const edited =
      line.slice(0, range.start.character) +
      inserted +
      line.slice(range.end.character);
    expect(edited).toBe("#pragma target");
  });

  it("replaces the whole hyphenated target value when accepting", async () => {
    const line = "#pragma target cortex-m";
    const items = await itemsFor(line);
    const chosen = items.find((item) => item.label === "cortex-m0+");
    expect(chosen).toBeDefined();
    const range = chosen!.range as vscode.Range;
    expect(range.start.character).toBe("#pragma target ".length);
    expect(range.end.character).toBe(line.length);
    const edited =
      line.slice(0, range.start.character) +
      String(chosen!.label) +
      line.slice(range.end.character);
    expect(edited).toBe("#pragma target cortex-m0+");
  });

  it("does not offer global completions for other pragma keys", async () => {
    expect(names(await itemsFor("#pragma word_size "))).toEqual([]);
  });
});
