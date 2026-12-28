import { describe, it, expect, vi } from "vitest";
import * as vscode from "vscode";
import CnxHoverProvider from "../HoverProvider";
import SymbolResolver from "../../state/SymbolResolver";
import type CnxExtensionContext from "../../ExtensionContext";

const editor = vscode as unknown as typeof import("../../__mocks__/vscode");

/**
 * Create a mock extension context with a parseSymbols stub
 */
function createMockExtensionContext(
  parseSymbolsFn: (...args: unknown[]) => unknown,
): CnxExtensionContext {
  return {
    outputChannel: editor.createMockOutputChannel("Test"),
    lastGoodOutputPath: new Map(),
    serverClient: {
      parseSymbols: vi.fn(parseSymbolsFn),
      isRunning: () => true,
    },
    debug: () => {},
    setServerClient: () => {},
  } as unknown as CnxExtensionContext;
}

describe("CnxHoverProvider", () => {
  describe("this. qualifier resolution", () => {
    it("resolves this.field to enclosing scope via ScopeTracker", async () => {
      // Source: scope LED with a "pin" field, cursor on "pin" in "this.pin"
      const source = [
        "scope LED {",
        "  u8 pin;",
        "  public void on() {",
        "    this.pin;",
        "  }",
        "}",
      ].join("\n");

      const symbols = [
        {
          name: "LED",
          fullName: "LED",
          id: "LED",
          kind: "namespace",
          line: 1,
        },
        {
          name: "pin",
          fullName: "LED_pin",
          id: "LED.pin",
          parentId: "LED",
          kind: "field",
          type: "u8",
          parent: "LED",
          line: 2,
        },
        {
          name: "on",
          fullName: "LED_on",
          id: "LED.on",
          parentId: "LED",
          kind: "function",
          type: "void",
          parent: "LED",
          signature: "void LED_on()",
          line: 3,
        },
      ];

      const mockCtx = createMockExtensionContext(() => ({
        success: true,
        errors: [],
        symbols,
      }));

      const provider = new CnxHoverProvider(
        new SymbolResolver(null),
        undefined,
        mockCtx,
      );

      // Cursor on "pin" in "    this.pin;" (line 3, character 9 = 'p' of pin)
      const document = editor.createMockTextDocument({
        content: source,
        uri: vscode.Uri.file("/test/led.cnx"),
        fileName: "/test/led.cnx",
      }) as never;
      const position = new vscode.Position(3, 9);
      const token = editor.createMockCancellationToken() as never;

      const hover = await provider.provideHover(document, position, token);

      expect(hover).not.toBeNull();
      // The hover should be for LED.pin (field), not just "pin"
      const md = hover!.contents as unknown as vscode.MarkdownString;
      expect(md.value).toContain("field");
      expect(md.value).toContain("pin");
      expect(md.value).toContain("u8");
    });

    it("shows a scope function by its cnx name, not its C name", async () => {
      const source = ["scope Motor {", "  public void start() { }", "}"].join(
        "\n",
      );
      // What cnx 0.5.0's parseSymbols sends for Motor.start
      const symbols = [
        { name: "Motor", fullName: "Motor", id: "Motor", kind: "namespace" },
        {
          name: "start",
          fullName: "Motor__start",
          id: "Motor.start",
          parentId: "Motor",
          kind: "function",
          type: "void",
          parent: "Motor",
          signature: "void Motor__start()",
          accessModifier: "public",
          line: 2,
        },
      ];
      const provider = new CnxHoverProvider(
        new SymbolResolver(null),
        undefined,
        createMockExtensionContext(() => ({
          success: true,
          errors: [],
          symbols,
        })),
      );

      const hover = await provider.provideHover(
        editor.createMockTextDocument({
          content: source,
          uri: editor.Uri.file("/test/motor.cnx"),
          fileName: "/test/motor.cnx",
        }) as never,
        new vscode.Position(1, 15),
        editor.createMockCancellationToken() as never,
      );

      const text = (hover!.contents as unknown as vscode.MarkdownString).value;
      expect(text).toContain("void Motor.start()");
      expect(text).not.toContain("Motor__start");
    });

    it("shows a scope function with a dot when the server sends no id", async () => {
      const source = ["scope Motor {", "  public void start() { }", "}"].join(
        "\n",
      );
      const symbols = [
        { name: "Motor", fullName: "Motor", kind: "namespace" },
        {
          name: "start",
          fullName: "Motor__start",
          kind: "function",
          type: "void",
          parent: "Motor",
          signature: "void Motor__start()",
          line: 2,
        },
      ];
      const provider = new CnxHoverProvider(
        new SymbolResolver(null),
        undefined,
        createMockExtensionContext(() => ({
          success: true,
          errors: [],
          symbols,
        })),
      );

      const hover = await provider.provideHover(
        editor.createMockTextDocument({
          content: source,
          uri: editor.Uri.file("/test/motor.cnx"),
          fileName: "/test/motor.cnx",
        }) as never,
        new vscode.Position(1, 15),
        editor.createMockCancellationToken() as never,
      );

      const text = (hover!.contents as unknown as vscode.MarkdownString).value;
      expect(text).toContain("void Motor.start()");
      expect(text).not.toContain("Motor__start");
    });

    it("does not resolve this.field when outside any scope", async () => {
      // Source: this.something at global level (no enclosing scope)
      const source = "this.something;";

      // Only a scope member exists — no global "something"
      const symbols = [
        {
          name: "LED",
          fullName: "LED",
          id: "LED",
          kind: "namespace",
          line: 1,
        },
        {
          name: "something",
          fullName: "LED_something",
          id: "LED.something",
          parentId: "LED",
          kind: "field",
          type: "u8",
          parent: "LED",
          line: 2,
        },
      ];

      const mockCtx = createMockExtensionContext(() => ({
        success: true,
        errors: [],
        symbols,
      }));

      const provider = new CnxHoverProvider(
        new SymbolResolver(null),
        undefined,
        mockCtx,
      );

      const document = editor.createMockTextDocument({
        content: source,
        uri: vscode.Uri.file("/test/global.cnx"),
        fileName: "/test/global.cnx",
      }) as never;
      // Cursor on "something" in "this.something;" (line 0, character 5)
      const position = new vscode.Position(0, 5);
      const token = editor.createMockCancellationToken() as never;

      const hover = await provider.provideHover(document, position, token);

      // ScopeTracker returns null → parentName stays "this" →
      // findSymbolByName looks for parent="this" → no match →
      // falls through to C/C++ fallback → returns null (no output file)
      expect(hover).toBeNull();
    });

    it("resolves global.X to top-level scope", async () => {
      const source = "global.counter;";

      const symbols = [
        {
          name: "counter",
          fullName: "counter",
          kind: "variable",
          type: "u32",
          line: 1,
        },
      ];

      const mockCtx = createMockExtensionContext(() => ({
        success: true,
        errors: [],
        symbols,
      }));

      const provider = new CnxHoverProvider(
        new SymbolResolver(null),
        undefined,
        mockCtx,
      );

      const document = editor.createMockTextDocument({
        content: source,
        uri: vscode.Uri.file("/test/global.cnx"),
        fileName: "/test/global.cnx",
      }) as never;
      // Cursor on "counter" in "global.counter;" (line 0, character 7)
      const position = new vscode.Position(0, 7);
      const token = editor.createMockCancellationToken() as never;

      const hover = await provider.provideHover(document, position, token);

      expect(hover).not.toBeNull();
      const md = hover!.contents as unknown as vscode.MarkdownString;
      expect(md.value).toContain("counter");
      expect(md.value).toContain("u32");
    });
  });

  describe("register member hover", () => {
    it("shows the member's type, access and register", async () => {
      const source = ["register GPIO7 {", "    0x04 w1c u32 STATUS,", "}"].join(
        "\n",
      );
      // As cnx 0.5.0's parseSymbols sends them, with the type that cnx
      // issue 2485 is to add
      const symbols = [
        { name: "GPIO7", fullName: "GPIO7", id: "GPIO7", kind: "register" },
        {
          name: "STATUS",
          fullName: "GPIO7.STATUS",
          id: "GPIO7.STATUS",
          parentId: "GPIO7",
          parent: "GPIO7",
          kind: "registerMember",
          type: "u32",
          accessModifier: "w1c",
          line: 2,
        },
      ];
      const provider = new CnxHoverProvider(
        new SymbolResolver(null),
        undefined,
        createMockExtensionContext(() => ({
          success: true,
          errors: [],
          symbols,
        })),
      );

      const hover = await provider.provideHover(
        editor.createMockTextDocument({
          content: source,
          uri: editor.Uri.file("/test/gpio.cnx"),
          fileName: "/test/gpio.cnx",
        }) as never,
        new vscode.Position(1, 18),
        editor.createMockCancellationToken() as never,
      );

      const text = (hover!.contents as unknown as vscode.MarkdownString).value;
      expect(text).toContain("**register member** `GPIO7.STATUS`");
      expect(text).toContain("u32 w1c");
      expect(text).toContain("*Access:* write-1-to-clear");
      expect(text).toContain("*Register:* GPIO7");
    });

    const hoverOnMember = async (type: string | undefined): Promise<string> => {
      const source = ["register Mixed {", "    0x08 ro u8 PSR,", "}"].join(
        "\n",
      );
      const symbols = [
        { name: "Mixed", fullName: "Mixed", id: "Mixed", kind: "register" },
        {
          name: "PSR",
          fullName: "Mixed.PSR",
          id: "Mixed.PSR",
          parentId: "Mixed",
          parent: "Mixed",
          kind: "registerMember",
          ...(type ? { type } : {}),
          accessModifier: "ro",
          line: 2,
        },
      ];
      const provider = new CnxHoverProvider(
        new SymbolResolver(null),
        undefined,
        createMockExtensionContext(() => ({
          success: true,
          errors: [],
          symbols,
        })),
      );
      const hover = await provider.provideHover(
        editor.createMockTextDocument({
          content: source,
          uri: editor.Uri.file("/test/mixed.cnx"),
          fileName: "/test/mixed.cnx",
        }) as never,
        new vscode.Position(1, 18),
        editor.createMockCancellationToken() as never,
      );
      return (hover!.contents as unknown as vscode.MarkdownString).value;
    };

    it("shows the member's width when the server sends it", async () => {
      const text = await hoverOnMember("u8");
      expect(text).toContain("```cnx\nu8 ro\n```");
      expect(text).not.toContain("u32");
    });

    it("shows no width when the server sends no type", async () => {
      const text = await hoverOnMember(undefined);
      expect(text).toContain("```cnx\nro\n```");
      expect(text).not.toContain("u32");
    });
  });

  describe("keyword hover", () => {
    const keywordHover = async (source: string): Promise<string> => {
      const provider = new CnxHoverProvider(
        new SymbolResolver(null),
        undefined,
        createMockExtensionContext(() => ({
          success: true,
          errors: [],
          symbols: [],
        })),
      );
      const hover = await provider.provideHover(
        editor.createMockTextDocument({
          content: source,
          uri: editor.Uri.file("/test/test.cnx"),
          fileName: "/test/test.cnx",
        }) as never,
        new vscode.Position(0, 0),
        editor.createMockCancellationToken() as never,
      );
      return hover
        ? (hover.contents as unknown as vscode.MarkdownString).value
        : "";
    };

    it.each([
      ["mut u32 count <- 0;", "ADR-071"],
      ["forever {", "ADR-113"],
      ["w0c u32 SR,", "Write-0-to-clear"],
      ["C_NULL", "null pointer"],
    ])("explains the keyword that starts '%s'", async (source, text) => {
      expect(await keywordHover(source)).toContain(text);
    });

    it.each([
      ["sizeof(count)", "memory_byte_length"],
      ["const u32 LIMIT <- 5;", "read-only by default"],
      ["NULL", "C_NULL"],
    ])("says what replaces the rejected word in '%s'", async (source, text) => {
      expect(await keywordHover(source)).toContain(text);
    });

    it("returns hover for cnx keywords", async () => {
      const source = "scope LED {";

      const mockCtx = createMockExtensionContext(() => ({
        success: true,
        errors: [],
        symbols: [],
      }));

      const provider = new CnxHoverProvider(
        new SymbolResolver(null),
        undefined,
        mockCtx,
      );

      const document = editor.createMockTextDocument({
        content: source,
        uri: vscode.Uri.file("/test/test.cnx"),
        fileName: "/test/test.cnx",
      }) as never;
      // Cursor on "scope" (line 0, character 0)
      const position = new vscode.Position(0, 0);
      const token = editor.createMockCancellationToken() as never;

      const hover = await provider.provideHover(document, position, token);

      expect(hover).not.toBeNull();
      const md = hover!.contents as unknown as vscode.MarkdownString;
      expect(md.value).toContain("keyword");
      expect(md.value).toContain("scope");
    });
  });

  describe("type hover", () => {
    it("returns hover for primitive types", async () => {
      const source = "u32 counter;";

      const mockCtx = createMockExtensionContext(() => ({
        success: true,
        errors: [],
        symbols: [],
      }));

      const provider = new CnxHoverProvider(
        new SymbolResolver(null),
        undefined,
        mockCtx,
      );

      const document = editor.createMockTextDocument({
        content: source,
        uri: vscode.Uri.file("/test/test.cnx"),
        fileName: "/test/test.cnx",
      }) as never;
      // Cursor on "u32" (line 0, character 0)
      const position = new vscode.Position(0, 0);
      const token = editor.createMockCancellationToken() as never;

      const hover = await provider.provideHover(document, position, token);

      expect(hover).not.toBeNull();
      const md = hover!.contents as unknown as vscode.MarkdownString;
      expect(md.value).toContain("type");
      expect(md.value).toContain("u32");
      expect(md.value).toContain("32");
    });
  });

  describe("C library function hover", () => {
    it("returns hover for C library functions like fgets", async () => {
      const source = "fgets(buf, 10, stream);";

      const mockCtx = createMockExtensionContext(() => ({
        success: true,
        errors: [],
        symbols: [],
      }));

      const provider = new CnxHoverProvider(
        new SymbolResolver(null),
        undefined,
        mockCtx,
      );

      const document = editor.createMockTextDocument({
        content: source,
        uri: vscode.Uri.file("/test/test.cnx"),
        fileName: "/test/test.cnx",
      }) as never;
      const position = new vscode.Position(0, 0);
      const token = editor.createMockCancellationToken() as never;

      const hover = await provider.provideHover(document, position, token);

      expect(hover).not.toBeNull();
      const md = hover!.contents as unknown as vscode.MarkdownString;
      expect(md.value).toContain("fgets");
    });
  });

  describe("forbidden C function hover", () => {
    it("returns hover warning for forbidden functions like malloc", async () => {
      const source = "malloc(64);";

      const mockCtx = createMockExtensionContext(() => ({
        success: true,
        errors: [],
        symbols: [],
      }));

      const provider = new CnxHoverProvider(
        new SymbolResolver(null),
        undefined,
        mockCtx,
      );

      const document = editor.createMockTextDocument({
        content: source,
        uri: vscode.Uri.file("/test/test.cnx"),
        fileName: "/test/test.cnx",
      }) as never;
      const position = new vscode.Position(0, 0);
      const token = editor.createMockCancellationToken() as never;

      const hover = await provider.provideHover(document, position, token);

      expect(hover).not.toBeNull();
      const md = hover!.contents as unknown as vscode.MarkdownString;
      expect(md.value).toContain("malloc");
      expect(md.value).toContain("forbidden");
    });
  });

  describe("cancellation", () => {
    it("returns null when token is cancelled", async () => {
      const provider = new CnxHoverProvider(new SymbolResolver(null));

      const document = editor.createMockTextDocument({
        content: "u32 x;",
      }) as never;
      const position = new vscode.Position(0, 0);
      const token = editor.createMockCancellationToken(true) as never;

      const hover = await provider.provideHover(document, position, token);
      expect(hover).toBeNull();
    });
  });
});
