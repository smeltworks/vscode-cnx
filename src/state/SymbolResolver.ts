/**
 * SymbolResolver — unified symbol resolution for all providers
 *
 * Centralises the dot-access detection, this/global resolution,
 * chained access walking, and local→workspace fallback that was
 * previously duplicated across DefinitionProvider, HoverProvider,
 * and CompletionProvider.
 */

import * as vscode from "vscode";
import { ISymbolInfo } from "./types";
import {
  blankComments,
  extractTrailingWord,
  findSymbolByName,
  parseMemberAccessChain,
  resolveChainStart,
  resolveNextParent,
  concatParentName,
} from "./utils";
import ScopeTracker from "./ScopeTracker";
import type WorkspaceIndex from "./WorkspaceIndex";

/**
 * Extends ISymbolInfo with the source of the resolution (local vs workspace).
 */
export interface IResolvedSymbol extends ISymbolInfo {
  source: "local" | "workspace";
}

/**
 * Minimal word-range information needed by the resolver.
 * Only the start character is required (to peek at charBefore).
 */
interface IWordRange {
  startCharacter: number;
}

export default class SymbolResolver {
  constructor(private readonly workspaceIndex: WorkspaceIndex | null) {}

  /**
   * Index the files the live document includes, so providers can read their
   * symbols before the include is saved.
   */
  async ensureIncludedFilesIndexed(
    uri: vscode.Uri,
    source: string,
  ): Promise<void> {
    await this.workspaceIndex?.ensureIncludedFilesIndexed?.(uri, source);
  }

  /**
   * Index the live document's includes, then resolve the symbol at a position
   */
  async resolveDocumentAtPosition(
    documentUri: vscode.Uri,
    source: string,
    lineText: string,
    word: string,
    wordRange: IWordRange,
    cursorLine: number,
    localSymbols: ISymbolInfo[],
  ): Promise<IResolvedSymbol | undefined> {
    await this.ensureIncludedFilesIndexed(documentUri, source);
    return this.resolveAtPosition(
      lineText,
      word,
      wordRange,
      source,
      cursorLine,
      localSymbols,
      documentUri,
    );
  }

  // --------------------------------------------------------------------------
  // resolveAtPosition
  // --------------------------------------------------------------------------

  /**
   * Resolve the symbol at a cursor position, handling:
   *  - the whole dot-chain before the word, walked as completion walks it
   *  - `this` → current scope, `global` → top-level
   *  - the document's own symbols, then those of the files it includes
   *
   * No step searches the whole workspace: a name cnx cannot reach has no
   * definition, whatever else the workspace holds or in whatever order its
   * files were indexed (issue #38).
   */
  resolveAtPosition(
    lineText: string,
    word: string,
    wordRange: IWordRange,
    documentSource: string,
    cursorLine: number,
    localSymbols: ISymbolInfo[],
    documentUri: vscode.Uri,
  ): IResolvedSymbol | undefined {
    const chain = SymbolResolver.chainBefore(lineText, wordRange);

    const isTopLevel = chain.length === 1 && chain[0] === "global";
    if (chain.length === 0 || isTopLevel) {
      return this.resolveWithoutParent(
        word,
        wordRange,
        localSymbols,
        documentUri,
        documentSource,
        cursorLine,
        isTopLevel,
      );
    }

    const parentId = SymbolResolver.walkChain(
      chain,
      documentSource,
      cursorLine,
      this.visibleSymbols(localSymbols, documentUri, documentSource),
      wordRange.startCharacter,
    );
    if (!parentId) {
      return undefined;
    }
    return this.resolveWithParent(
      word,
      parentId,
      localSymbols,
      documentUri,
      documentSource,
    );
  }

  /**
   * The names of the dot-chain that ends just before the word:
   * `Motor.State.RUN` at `RUN` gives `["Motor", "State"]`.
   */
  private static chainBefore(
    lineText: string,
    wordRange: IWordRange,
  ): string[] {
    const beforeWord = lineText.substring(0, wordRange.startCharacter);
    if (!beforeWord.endsWith(".")) {
      return [];
    }
    const access = parseMemberAccessChain(beforeWord);
    return access ? access.chain.split(".").filter((name) => name !== "") : [];
  }

  /**
   * Resolve a symbol with a parent constraint: the document, then its includes.
   */
  private resolveWithParent(
    word: string,
    parentName: string,
    localSymbols: ISymbolInfo[],
    documentUri: vscode.Uri,
    source?: string,
  ): IResolvedSymbol | undefined {
    const local = findSymbolByName(localSymbols, word, parentName);
    if (local) return { ...local, source: "local" };

    if (!this.workspaceIndex) return undefined;

    const included = findSymbolByName(
      this.workspaceIndex.getIncludedSymbols(documentUri, source),
      word,
      parentName,
    );
    return included ? { ...included, source: "workspace" } : undefined;
  }

  /**
   * Resolve a bare name (no parent chain): a struct initializer's field, the
   * current scope or register member, else a top-level symbol, from the
   * document and then its includes. `global.name` accepts only a top-level
   * symbol.
   */
  private resolveWithoutParent(
    word: string,
    wordRange: IWordRange,
    localSymbols: ISymbolInfo[],
    documentUri: vscode.Uri,
    source: string,
    cursorLine: number,
    topLevelOnly: boolean,
  ): IResolvedSymbol | undefined {
    const includedSymbols = this.workspaceIndex
      ? this.workspaceIndex.getIncludedSymbols(documentUri, source)
      : [];
    const visibleSymbols = [...localSymbols, ...includedSymbols];

    const ordinaryParents = topLevelOnly
      ? []
      : SymbolResolver.bareParents(
          source,
          cursorLine,
          wordRange.startCharacter,
        );
    const initializerParent = topLevelOnly
      ? undefined
      : SymbolResolver.initializerParent(
          source,
          cursorLine,
          word,
          wordRange,
          visibleSymbols,
          ordinaryParents,
        );
    const parents = initializerParent ? [initializerParent] : ordinaryParents;
    const find = (symbols: ISymbolInfo[]): ISymbolInfo | undefined => {
      for (const parent of parents) {
        const member = findSymbolByName(symbols, word, parent);
        if (member) return member;
      }
      if (initializerParent) return undefined;
      return findSymbolByName(symbols, word, null);
    };

    const local = find(localSymbols);
    if (local) return { ...local, source: "local" };

    const included = find(includedSymbols);
    return included ? { ...included, source: "workspace" } : undefined;
  }

  /**
   * Parent ids a bare name can belong to at the cursor: a register and its
   * scope, the current scope, or a top-level register.
   */
  private static bareParents(
    source: string,
    cursorLine: number,
    cursorCharacter?: number,
  ): string[] {
    const scope = ScopeTracker.getCurrentScope(
      source,
      cursorLine,
      cursorCharacter,
    );
    const register = ScopeTracker.getCurrentRegister(
      source,
      cursorLine,
      cursorCharacter,
    );
    const parents: string[] = [];
    if (scope && register) parents.push(`${scope}.${register}`);
    if (register) parents.push(register);
    if (scope) parents.push(scope);
    return [...new Set(parents)];
  }

  /**
   * The id of the struct whose field initializer label the cursor is on,
   * such as `speed` in `Motor.Config settings <- {speed: 10};`.
   */
  private static initializerParent(
    source: string,
    cursorLine: number,
    word: string,
    wordRange: IWordRange,
    visibleSymbols: ISymbolInfo[],
    parents: string[],
  ): string | undefined {
    const lines = blankComments(source).split("\n");
    const lineText = lines[cursorLine] ?? "";
    const before = lineText.substring(0, wordRange.startCharacter);
    const arrow = before.lastIndexOf("<-");
    if (arrow < 0) return undefined;

    const brace = before.lastIndexOf("{");
    if (brace < arrow || before.indexOf("}", brace) !== -1) return undefined;

    // Only the label token, not a value expression: `label: value`
    const afterWord = lineText
      .substring(wordRange.startCharacter + word.length)
      .trimStart();
    if (!afterWord.startsWith(":")) return undefined;
    const delimiter = Math.max(
      before.lastIndexOf("{"),
      before.lastIndexOf(","),
    );
    if (delimiter < 0 || before.substring(delimiter + 1).trim() !== "") {
      return undefined;
    }

    const variableName = extractTrailingWord(
      before.substring(0, arrow).trimEnd(),
    );
    if (!variableName) return undefined;

    let variable: ISymbolInfo | undefined;
    for (const parent of parents) {
      variable = findSymbolByName(visibleSymbols, variableName, parent);
      if (variable) break;
    }
    variable ??= findSymbolByName(visibleSymbols, variableName, null);
    if (!variable?.type) return undefined;

    const typeSymbol = visibleSymbols.find(
      (symbol) =>
        symbol.fullName === variable.type || symbol.id === variable.type,
    );
    return typeSymbol?.id;
  }

  // --------------------------------------------------------------------------
  // resolveChain
  // --------------------------------------------------------------------------

  /**
   * Walk a dot-chain (e.g. `["this", "GPIO7", "DataRegister"]`) and return
   * the final parent name that can be used for member lookup.
   *
   * For completion: the chain is walked through what the document can see,
   * which is its own symbols and those of the files it includes. A symbol of
   * any other file is not a name cnx would accept here.
   */
  resolveChain(
    chain: string[],
    documentSource: string,
    cursorLine: number,
    localSymbols: ISymbolInfo[],
    documentUri: vscode.Uri,
    includeSource?: string,
    cursorCharacter?: number,
  ): string | null {
    return SymbolResolver.walkChain(
      chain,
      documentSource,
      cursorLine,
      this.visibleSymbols(localSymbols, documentUri, includeSource),
      cursorCharacter,
    );
  }

  /**
   * Walk a dot-chain through the given symbols
   */
  private static walkChain(
    chain: string[],
    documentSource: string,
    cursorLine: number,
    allSymbols: ISymbolInfo[],
    cursorCharacter?: number,
  ): string | null {
    if (chain.length === 0) return null;

    const currentScope = ScopeTracker.getCurrentScope(
      documentSource,
      cursorLine,
      cursorCharacter,
    );

    const startResult = resolveChainStart(chain[0], currentScope);
    if (!startResult) return null;

    // "global" alone is not a valid chain endpoint
    if (chain[0] === "global" && chain.length === 1) return null;

    let currentParent = startResult.parent;
    const { startIndex } = startResult;

    for (let i = startIndex; i < chain.length; i++) {
      const memberName = chain[i];
      // The chain's first name, when it is not `this` or `global`, is a bare
      // name: a member of the current scope, else a global (ADR-057). A
      // function's locals are not in the list, so another scope's member of
      // the same name must not stand in for one.
      const isBareName = i === 0;
      if (isBareName) {
        currentParent = "";
      }
      const parentConstraint = currentParent === "" ? null : currentParent;
      const symbol = isBareName
        ? ((currentScope
            ? findSymbolByName(allSymbols, memberName, currentScope)
            : undefined) ?? findSymbolByName(allSymbols, memberName, null))
        : findSymbolByName(allSymbols, memberName, parentConstraint);

      if (!symbol) {
        currentParent = concatParentName(currentParent, memberName);
        continue;
      }

      currentParent = resolveNextParent(
        symbol,
        currentParent,
        memberName,
        currentScope,
        allSymbols,
      );
    }

    return currentParent;
  }

  // --------------------------------------------------------------------------
  // findMembers
  // --------------------------------------------------------------------------

  /**
   * Return all symbols whose `parentId` matches `parentName`, from what the
   * document can see: its own symbols, then those of the files it includes.
   * Deduplicates by id so the same symbol from two sources is returned once.
   *
   * The workspace index is not searched: it would add the members of every
   * other file that declares the same name, and the saved copy of this
   * document, which still has members the unsaved text has deleted.
   */
  findMembers(
    parentName: string,
    localSymbols: ISymbolInfo[],
    documentUri: vscode.Uri,
    includeSource?: string,
  ): ISymbolInfo[] {
    const seen = new Set<string>();
    const result: ISymbolInfo[] = [];

    for (const sym of this.visibleSymbols(
      localSymbols,
      documentUri,
      includeSource,
    )) {
      const key = sym.id ?? sym.fullName;
      if (sym.parentId !== parentName || seen.has(key)) continue;
      seen.add(key);
      result.push(sym);
    }

    return result;
  }

  // --------------------------------------------------------------------------
  // Private helpers
  // --------------------------------------------------------------------------

  /**
   * What the document can see: its own symbols, then those of the files it
   * includes. The document's symbols come first, so they win a name lookup.
   */
  private visibleSymbols(
    localSymbols: ISymbolInfo[],
    documentUri: vscode.Uri,
    source?: string,
  ): ISymbolInfo[] {
    if (!this.workspaceIndex) return localSymbols;

    return [
      ...localSymbols,
      ...this.workspaceIndex.getIncludedSymbols(documentUri, source),
    ];
  }
}
