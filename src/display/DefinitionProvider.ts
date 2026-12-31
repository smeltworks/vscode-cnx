import * as vscode from "vscode";
import * as fs from "node:fs";
import CnxExtensionContext from "../ExtensionContext";
import SymbolResolver, { IResolvedSymbol } from "../state/SymbolResolver";
import { extractStructFields } from "../state/utils";
import { ISymbolInfo } from "../state/types";
import { getWordContext } from "./providerUtils";

/**
 * cnx Definition Provider
 * Provides "Go to Definition" support for cnx source files
 * Delegates all symbol resolution to SymbolResolver
 */
export default class CnxDefinitionProvider
  implements vscode.DefinitionProvider
{
  constructor(
    private readonly resolver: SymbolResolver,
    private readonly extensionContext?: CnxExtensionContext,
  ) {}

  /**
   * Provide definition location for the symbol at the given position
   */
  async provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken,
  ): Promise<vscode.Definition | null> {
    const ctx = getWordContext(document, position, token);
    if (!ctx) return null;

    const { word, lineText, wordRange } = ctx;
    const source = document.getText();

    // Parse symbols from the current document
    const parseResult = await this.extensionContext?.serverClient?.parseSymbols(
      source,
      document.uri.fsPath,
    );
    // Merge server symbols with locally-extracted struct fields
    const structFields = extractStructFields(source);
    const serverSymbols: ISymbolInfo[] = parseResult?.symbols ?? [];
    const symbols =
      structFields.length > 0
        ? [...serverSymbols, ...structFields]
        : serverSymbols;

    // Resolve the symbol via SymbolResolver
    const resolved = await this.resolver.resolveDocumentAtPosition(
      document.uri,
      source,
      lineText,
      word,
      { startCharacter: wordRange.start.character },
      position.line,
      symbols,
    );

    if (!resolved) {
      return null;
    }

    // Build a vscode.Location from the resolved symbol
    if (resolved.source === "workspace" && resolved.sourceFile) {
      const targetUri = vscode.Uri.file(resolved.sourceFile);
      return this.createLocationFromFile(targetUri, resolved);
    }

    return this.createLocation(document.uri, resolved, document);
  }

  /**
   * Build a Location from a line of text, highlighting the symbol name if found.
   * The name is taken at the symbol's column when cnx reported one, so that
   * `level` in `u32 level2(u32 level)` is the parameter and not the function.
   * Falls back to the start of the line if the name isn't on that line.
   */
  private buildLocation(
    uri: vscode.Uri,
    definitionLine: number,
    lineText: string,
    symbol: ISymbolInfo,
  ): vscode.Location {
    const symbolName = symbol.name;
    const nameIndex =
      symbol.column !== undefined &&
      lineText.startsWith(symbolName, symbol.column)
        ? symbol.column
        : lineText.indexOf(symbolName);
    if (nameIndex >= 0) {
      const startPos = new vscode.Position(definitionLine, nameIndex);
      const endPos = new vscode.Position(
        definitionLine,
        nameIndex + symbolName.length,
      );
      return new vscode.Location(uri, new vscode.Range(startPos, endPos));
    }
    return new vscode.Location(uri, new vscode.Position(definitionLine, 0));
  }

  /**
   * Create a location for a symbol in the current document
   */
  private createLocation(
    uri: vscode.Uri,
    symbol: ISymbolInfo,
    document: vscode.TextDocument,
  ): vscode.Location | null {
    if (!symbol.line) return null;
    const definitionLine = symbol.line - 1;
    const lineText = document.lineAt(definitionLine).text;
    return this.buildLocation(uri, definitionLine, lineText, symbol);
  }

  /**
   * Create a location for a symbol in another file (cross-file navigation)
   */
  private createLocationFromFile(
    uri: vscode.Uri,
    symbol: IResolvedSymbol,
  ): vscode.Location | null {
    if (!symbol.line) return null;
    const definitionLine = symbol.line - 1;

    try {
      const content = fs.readFileSync(uri.fsPath, "utf-8");
      const lines = content.split("\n");
      if (definitionLine < lines.length) {
        return this.buildLocation(
          uri,
          definitionLine,
          lines[definitionLine],
          symbol,
        );
      }
    } catch {
      // File read error - fall through to line-start position
    }

    return new vscode.Location(uri, new vscode.Position(definitionLine, 0));
  }
}
