import { describe, it, expect, vi } from "vitest";
import * as vscode from "vscode";
import CnxDefinitionProvider from "../DefinitionProvider";
import SymbolResolver from "../../state/SymbolResolver";
import type CnxExtensionContext from "../../ExtensionContext";
import type { ISymbolInfo } from "../../state/types";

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

/**
 * Helper: build a simple SymbolResolver with a mock WorkspaceIndex
 */
function createResolver(
  includedSymbols: ISymbolInfo[] = [],
  workspaceSymbols: ISymbolInfo[] = includedSymbols,
): SymbolResolver {
  const mockWorkspaceIndex = {
    findDefinition: vi.fn(
      (name: string, _fromFile?: unknown, parent?: string) => {
        return includedSymbols.find(
          (s) =>
            (s.name === name || s.fullName === name) &&
            (parent ? s.parent === parent : true),
        );
      },
    ),
    getAllSymbols: vi.fn(() => workspaceSymbols),
    getIncludedSymbols: vi.fn(() => includedSymbols),
  };

  return new SymbolResolver(
    mockWorkspaceIndex as unknown as import("../../state/WorkspaceIndex").default,
  );
}

describe("CnxDefinitionProvider", () => {
  describe("top-level symbol resolution", () => {
    it("resolves a top-level symbol to a Location in the current document", async () => {
      const source = ["void setup() {", "  setup();", "}"].join("\n");

      const symbols: ISymbolInfo[] = [
        {
          name: "setup",
          fullName: "setup",
          kind: "function",
          type: "void",
          signature: "void setup()",
          line: 1,
        },
      ];

      const mockCtx = createMockExtensionContext(() => ({
        success: true,
        errors: [],
        symbols,
      }));

      const resolver = createResolver();
      const provider = new CnxDefinitionProvider(resolver, mockCtx);

      const document = editor.createMockTextDocument({
        content: source,
        uri: vscode.Uri.file("/test/main.cnx"),
        fileName: "/test/main.cnx",
      }) as never;

      // Cursor on "setup" in "  setup();" (line 1, character 2)
      const position = new vscode.Position(1, 2);
      const token = editor.createMockCancellationToken() as never;

      const result = await provider.provideDefinition(
        document,
        position,
        token,
      );

      expect(result).not.toBeNull();
      const location = result as vscode.Location;
      expect(location.uri.fsPath).toBe("/test/main.cnx");
      // Symbol is on line 0 (0-based), "void setup() {" — "setup" starts at index 5
      expect(location.range).toBeDefined();
      const range = location.range as vscode.Range;
      expect(range.start.line).toBe(0);
      expect(range.start.character).toBe(5);
      expect(range.end.character).toBe(10); // "setup" is 5 chars
    });
  });

  describe("member access resolution", () => {
    it("resolves Ossm.setup to a cross-file Location", async () => {
      const source = ["void main() {", "  Ossm.setup();", "}"].join("\n");

      const localSymbols: ISymbolInfo[] = [
        {
          name: "main",
          fullName: "main",
          kind: "function",
          type: "void",
          line: 1,
        },
      ];

      const workspaceSymbols: ISymbolInfo[] = [
        {
          name: "Ossm",
          fullName: "Ossm",
          id: "Ossm",
          kind: "namespace",
          line: 1,
          sourceFile: "/project/ossm.cnx",
        },
        {
          name: "setup",
          fullName: "Ossm_setup",
          id: "Ossm.setup",
          parentId: "Ossm",
          kind: "function",
          type: "void",
          parent: "Ossm",
          signature: "void Ossm_setup()",
          line: 3,
          sourceFile: "/project/ossm.cnx",
        },
      ];

      const mockCtx = createMockExtensionContext(() => ({
        success: true,
        errors: [],
        symbols: localSymbols,
      }));

      const resolver = createResolver(workspaceSymbols);
      const provider = new CnxDefinitionProvider(resolver, mockCtx);

      const document = editor.createMockTextDocument({
        content: source,
        uri: vscode.Uri.file("/project/main.cnx"),
        fileName: "/project/main.cnx",
      }) as never;

      // Cursor on "setup" in "  Ossm.setup();" — line 1, character 7
      const position = new vscode.Position(1, 7);
      const token = editor.createMockCancellationToken() as never;

      const result = await provider.provideDefinition(
        document,
        position,
        token,
      );

      expect(result).not.toBeNull();
      const location = result as vscode.Location;
      // Cross-file: should point to ossm.cnx
      expect(location.uri.fsPath).toBe("/project/ossm.cnx");
    });
  });

  describe("null results", () => {
    it("returns null when symbol is not found", async () => {
      const source = "void main() {\n  unknown();\n}";

      const mockCtx = createMockExtensionContext(() => ({
        success: true,
        errors: [],
        symbols: [
          {
            name: "main",
            fullName: "main",
            kind: "function",
            type: "void",
            line: 1,
          },
        ],
      }));

      const resolver = createResolver();
      const provider = new CnxDefinitionProvider(resolver, mockCtx);

      const document = editor.createMockTextDocument({
        content: source,
        uri: vscode.Uri.file("/test/main.cnx"),
        fileName: "/test/main.cnx",
      }) as never;

      // Cursor on "unknown" — line 1, character 2
      const position = new vscode.Position(1, 2);
      const token = editor.createMockCancellationToken() as never;

      const result = await provider.provideDefinition(
        document,
        position,
        token,
      );
      expect(result).toBeNull();
    });

    it("returns null for a cancelled request", async () => {
      const resolver = createResolver();
      const provider = new CnxDefinitionProvider(resolver);

      const document = editor.createMockTextDocument({
        content: "void main() {}",
        uri: vscode.Uri.file("/test/main.cnx"),
      }) as never;

      const position = new vscode.Position(0, 5);
      const token = editor.createMockCancellationToken(true) as never; // cancelled

      const result = await provider.provideDefinition(
        document,
        position,
        token,
      );
      expect(result).toBeNull();
    });

    it("returns null when cursor is on whitespace (no word range)", async () => {
      const resolver = createResolver();
      const mockCtx = createMockExtensionContext(() => ({
        success: true,
        errors: [],
        symbols: [],
      }));

      const provider = new CnxDefinitionProvider(resolver, mockCtx);

      const document = editor.createMockTextDocument({
        content: "  \n  ",
        uri: vscode.Uri.file("/test/empty.cnx"),
      }) as never;

      // Cursor on whitespace — line 0, character 0
      const position = new vscode.Position(0, 0);
      const token = editor.createMockCancellationToken() as never;

      const result = await provider.provideDefinition(
        document,
        position,
        token,
      );
      expect(result).toBeNull();
    });
  });

  describe("server unavailable", () => {
    it("still resolves from an included file when server returns no symbols", async () => {
      const source = "void main() {\n  setup();\n}";

      const workspaceSymbols: ISymbolInfo[] = [
        {
          name: "setup",
          fullName: "setup",
          kind: "function",
          type: "void",
          line: 5,
          sourceFile: "/project/other.cnx",
        },
      ];

      // Server returns no symbols (unavailable)
      const mockCtx = createMockExtensionContext(() => null);
      const resolver = createResolver(workspaceSymbols);
      const provider = new CnxDefinitionProvider(resolver, mockCtx);

      const document = editor.createMockTextDocument({
        content: source,
        uri: vscode.Uri.file("/project/main.cnx"),
        fileName: "/project/main.cnx",
      }) as never;

      // Cursor on "setup" — line 1, character 2
      const position = new vscode.Position(1, 2);
      const token = editor.createMockCancellationToken() as never;

      const result = await provider.provideDefinition(
        document,
        position,
        token,
      );

      expect(result).not.toBeNull();
      const location = result as vscode.Location;
      expect(location.uri.fsPath).toBe("/project/other.cnx");
    });

    it("returns null for a symbol only in a file the document does not include", async () => {
      const source = "void main() {\n  setup();\n}";
      const unrelatedSymbols: ISymbolInfo[] = [
        {
          name: "setup",
          fullName: "setup",
          kind: "function",
          type: "void",
          line: 5,
          sourceFile: "/project/unrelated.cnx",
        },
      ];

      const mockCtx = createMockExtensionContext(() => ({
        success: true,
        errors: [],
        symbols: [
          {
            name: "main",
            fullName: "main",
            kind: "function",
            type: "void",
            line: 1,
          },
        ],
      }));
      const resolver = createResolver([], unrelatedSymbols);
      const provider = new CnxDefinitionProvider(resolver, mockCtx);

      const document = editor.createMockTextDocument({
        content: source,
        uri: vscode.Uri.file("/project/main.cnx"),
        fileName: "/project/main.cnx",
      }) as never;

      const result = await provider.provideDefinition(
        document,
        new vscode.Position(1, 2),
        editor.createMockCancellationToken() as never,
      );

      expect(result).toBeNull();
    });
  });
});
