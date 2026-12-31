/**
 * Workspace Scanner
 * Handles scanning/indexing/file-watching logic for .cnx and header files.
 * Extracted from WorkspaceIndex to separate scanning concern from query concern.
 */

import * as vscode from "vscode";
import * as fs from "node:fs";
import * as path from "node:path";
import SymbolCache from "./SymbolCache";
import { IWorkspaceConfig, ISymbolInfo } from "./types";
import IncludeResolver from "./IncludeResolver";
import { withoutParametersAndLocals } from "./parametersAndLocals";
import CnxServerClient from "../server/CnxServerClient";

/** One piece of a glob path segment */
type SegmentToken =
  | { kind: "star" }
  | { kind: "any" }
  | { kind: "literal"; char: string }
  | { kind: "class"; spec: string };

/**
 * Scans workspace folders, indexes .cnx and header files,
 * and manages file change events for re-indexing.
 */
export default class WorkspaceScanner {
  /** Map of file -> included headers (dependency graph) */
  readonly includeDependencies: Map<string, string[]> = new Map();

  /** Whether a full workspace scan is in progress */
  private indexing: boolean = false;

  /** Debounce timer for file changes */
  private fileChangeTimer: NodeJS.Timeout | null = null;

  /** Pending file change URIs waiting for debounce */
  private readonly pendingChanges: Set<string> = new Set();

  /** Server client for parsing (set via setServerClient) */
  private serverClient: CnxServerClient | null = null;

  /** Optional callback for status updates (replaces direct status bar access) */
  onStatusUpdate?: (text: string) => void;

  constructor(
    private readonly cache: SymbolCache,
    private readonly headerCache: SymbolCache,
    private readonly includeResolver: IncludeResolver,
    private readonly config: IWorkspaceConfig,
  ) {}

  /**
   * Set the server client for parsing
   */
  setServerClient(client: CnxServerClient): void {
    this.serverClient = client;
  }

  /**
   * Scan all workspace folders for .cnx files and index them.
   * This is the main entry point called by WorkspaceIndex during initialization.
   */
  async scanFolders(
    folders: vscode.WorkspaceFolder[],
    getStats: () => {
      cnxSymbols: number;
      headerSymbols: number;
      headersIndexed: number;
    },
  ): Promise<void> {
    if (this.indexing) {
      return;
    }

    this.indexing = true;
    this.onStatusUpdate?.("$(sync~spin) Indexing...");

    try {
      for (const folder of folders) {
        const root = folder.uri.fsPath;
        const excludePatterns =
          this.includeResolver.indexingExcludePatternsFor(root);
        await this.indexFolder(root, root, excludePatterns);
      }

      const stats = getStats();
      const totalSymbols = stats.cnxSymbols + stats.headerSymbols;
      const headerInfo =
        stats.headersIndexed > 0 ? ` (+${stats.headersIndexed} headers)` : "";
      this.onStatusUpdate?.(`$(check) ${totalSymbols} symbols${headerInfo}`);
    } catch (error) {
      console.error("Workspace indexing error:", error);
      this.onStatusUpdate?.("$(warning) Index error");
    } finally {
      this.indexing = false;
    }
  }

  /**
   * Recursively index a folder for .cnx files, skipping paths excluded by
   * the workspace folder's indexing patterns
   */
  private async indexFolder(
    folderPath: string,
    folderRoot: string,
    excludePatterns: string[],
  ): Promise<void> {
    try {
      const entries = fs.readdirSync(folderPath, { withFileTypes: true });

      for (const entry of entries) {
        const fullPath = path.join(folderPath, entry.name);

        // Skip excluded patterns
        if (this.isExcluded(fullPath, folderRoot, excludePatterns)) {
          continue;
        }

        if (entry.isDirectory()) {
          await this.indexFolder(fullPath, folderRoot, excludePatterns);
        } else if (entry.isFile() && entry.name.endsWith(".cnx")) {
          await this.indexFile(vscode.Uri.file(fullPath));
        }
      }
    } catch {
      // Ignore permission errors, etc.
    }
  }

  /**
   * Read and validate a file for indexing, returning its source and mtime.
   * Returns null if the file should be skipped (cached, too large, server down).
   */
  private readFileForIndexing(
    uri: vscode.Uri,
    cache: SymbolCache,
  ): { source: string; mtimeMs: number } | null {
    if (cache.has(uri) && !cache.isStale(uri)) return null;
    if (!this.serverClient?.isRunning()) return null;
    const stat = fs.statSync(uri.fsPath);
    if (stat.size > this.config.maxFileSizeKb * 1024) return null;
    return {
      source: fs.readFileSync(uri.fsPath, "utf-8"),
      mtimeMs: stat.mtimeMs,
    };
  }

  /**
   * Index a single .cnx file
   * @param indexingStack Tracks files currently being indexed to prevent circular includes
   */
  async indexFile(uri: vscode.Uri, indexingStack?: Set<string>): Promise<void> {
    // Circular include protection
    if (indexingStack?.has(uri.fsPath)) {
      return;
    }

    try {
      const fileData = this.readFileForIndexing(uri, this.cache);
      if (!fileData) return;

      const { source, mtimeMs } = fileData;
      const result = await this.serverClient!.parseSymbols(source, uri.fsPath);

      // Add source file path to each symbol. The index is what other files
      // see of this one, and none can reach its parameters and locals.
      const symbolsWithFile: ISymbolInfo[] = withoutParametersAndLocals(
        result.symbols,
      ).map((s) => ({
        id: s.id,
        parentId: s.parentId,
        name: s.name,
        fullName: s.fullName,
        kind: s.kind,
        type: s.type,
        parent: s.parent,
        signature: s.signature,
        accessModifier: s.accessModifier,
        line: s.line ?? 0,
        size: s.size,
        sourceFile: uri.fsPath,
      }));

      this.cache.set(uri, symbolsWithFile, mtimeMs, !result.success);

      // Extract and resolve includes, then index included files
      const includes = this.includeResolver.extractIncludes(source);
      const resolvedIncludes: string[] = [];

      // Build indexing stack for circular include protection.
      // The same stack is shared across sibling includes so we detect
      // circular dependencies across the entire include tree, not just
      // direct parent chains (e.g., A->B->C->A is caught even from A's perspective).
      const stack = indexingStack ?? new Set<string>();
      stack.add(uri.fsPath);

      for (const inc of includes) {
        const resolvedPath = this.includeResolver.resolve(
          inc.path,
          uri.fsPath,
          inc.isSystem,
        );
        if (resolvedPath) {
          resolvedIncludes.push(resolvedPath);
          // Route .cnx includes through indexFile, others through indexHeaderFile
          if (resolvedPath.endsWith(".cnx")) {
            await this.indexFile(vscode.Uri.file(resolvedPath), stack);
          } else {
            await this.indexHeaderFile(vscode.Uri.file(resolvedPath));
          }
        }
      }

      // Store dependency graph
      this.includeDependencies.set(uri.fsPath, resolvedIncludes);
    } catch {
      // Parse error or file read error - skip silently
    }
  }

  /**
   * Index included files by path without changing any including document's
   * saved include edges. `.cnx` targets go through the cnx parser and follow
   * their own saved includes; other targets go through the header parser.
   */
  async indexIncludedFiles(paths: string[]): Promise<void> {
    for (const includedPath of paths) {
      if (includedPath.endsWith(".cnx")) {
        await this.indexFile(vscode.Uri.file(includedPath));
      } else {
        await this.indexHeaderFile(vscode.Uri.file(includedPath));
      }
    }
  }

  /**
   * Index a header file (.h or .c) using the server's C parser
   */
  private async indexHeaderFile(uri: vscode.Uri): Promise<void> {
    try {
      const fileData = this.readFileForIndexing(uri, this.headerCache);
      if (!fileData) return;

      const { source, mtimeMs } = fileData;
      const result = await this.serverClient!.parseCHeader(source, uri.fsPath);

      // Convert to ISymbolInfo format with source file
      const symbolsWithFile: ISymbolInfo[] = result.symbols.map((s) => ({
        name: s.name,
        fullName: s.fullName,
        kind: s.kind,
        type: s.type,
        parent: s.parent,
        line: s.line ?? 0,
        sourceFile: uri.fsPath,
      }));

      this.headerCache.set(uri, symbolsWithFile, mtimeMs, false);
    } catch {
      // Parse error or server error - skip silently
    }
  }

  /**
   * Check if a path should be excluded from indexing, matching each glob
   * against path segments relative to the workspace folder
   */
  private isExcluded(
    filePath: string,
    folderRoot: string,
    patterns: string[],
  ): boolean {
    const relative = path
      .relative(folderRoot, filePath)
      .split(path.sep)
      .join("/");
    const segments = relative.split("/").filter(Boolean);

    for (const pattern of patterns) {
      for (const expanded of WorkspaceScanner.expandBraces(pattern)) {
        const patternSegments = expanded
          .replace(/\\/g, "/")
          .split("/")
          .filter(Boolean);
        if (
          patternSegments.length > 0 &&
          WorkspaceScanner.matchesSegments(segments, patternSegments)
        ) {
          return true;
        }
      }
    }
    return false;
  }

  /** Match path segments against glob pattern segments, including `**` */
  private static matchesSegments(
    segments: string[],
    patternSegments: string[],
  ): boolean {
    let previous = new Array<boolean>(segments.length + 1).fill(false);
    previous[0] = true;

    for (const part of patternSegments) {
      const current = new Array<boolean>(segments.length + 1).fill(false);
      if (part === "**") {
        current[0] = previous[0];
        for (let i = 1; i <= segments.length; i++) {
          current[i] = previous[i] || current[i - 1];
        }
      } else {
        for (let i = 1; i <= segments.length; i++) {
          current[i] =
            previous[i - 1] &&
            WorkspaceScanner.matchesSegment(segments[i - 1], part);
        }
      }
      previous = current;
    }

    return previous[segments.length];
  }

  /**
   * Expand brace alternatives in a glob (`{build,dist}`), including nested
   * ones, with a cap so a pathological pattern cannot explode
   */
  private static expandBraces(pattern: string): string[] {
    const MAX_EXPANSIONS = 256;
    const expanded: string[] = [];
    const pending = [pattern];

    while (pending.length > 0) {
      const current = pending.pop()!;
      const group = WorkspaceScanner.findBraceGroup(current);
      if (!group) {
        expanded.push(current);
        continue;
      }
      const prefix = current.slice(0, group.open);
      const suffix = current.slice(group.close + 1);
      for (const alternative of group.alternatives) {
        pending.push(prefix + alternative + suffix);
        if (expanded.length + pending.length >= MAX_EXPANSIONS) break;
      }
      if (expanded.length + pending.length >= MAX_EXPANSIONS) break;
    }

    return expanded;
  }

  /** Find the first brace group with alternatives in a glob */
  private static findBraceGroup(pattern: string): {
    open: number;
    close: number;
    alternatives: string[];
  } | null {
    for (let open = 0; open < pattern.length; open++) {
      if (pattern[open] !== "{") continue;
      let depth = 0;
      let commaCount = 0;

      for (let i = open; i < pattern.length; i++) {
        const ch = pattern[i];
        if (ch === "[") {
          const close = WorkspaceScanner.findClosingBracket(pattern, i);
          if (close !== -1) i = close;
          continue;
        }
        if (ch === "{") {
          depth++;
        } else if (ch === "}") {
          depth--;
          if (depth === 0) {
            if (commaCount > 0) {
              const alternatives = WorkspaceScanner.splitTopLevelCommas(
                pattern.slice(open + 1, i),
              );
              if (alternatives.length > 1) {
                return { open, close: i, alternatives };
              }
            }
            break;
          }
        } else if (ch === "," && depth === 1) {
          commaCount++;
        }
      }
    }
    return null;
  }

  /** Split brace contents on commas that are not inside a nested brace */
  private static splitTopLevelCommas(contents: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let start = 0;

    for (let i = 0; i < contents.length; i++) {
      const ch = contents[i];
      if (ch === "[") {
        const close = WorkspaceScanner.findClosingBracket(contents, i);
        if (close !== -1) i = close;
        continue;
      }
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === "," && depth === 0) {
        parts.push(contents.slice(start, i));
        start = i + 1;
      }
    }
    parts.push(contents.slice(start));
    return parts;
  }

  /**
   * Match one path segment against a glob segment with `*`, `?`, `[...]`
   * classes and `{...}` alternatives
   */
  private static matchesSegment(segment: string, pattern: string): boolean {
    const tokens = WorkspaceScanner.tokenizeSegment(pattern);
    let s = 0;
    let t = 0;
    let star = -1;
    let matched = 0;

    while (s < segment.length) {
      const token = tokens[t];
      if (token && WorkspaceScanner.matchesToken(segment[s], token)) {
        s++;
        t++;
      } else if (token?.kind === "star") {
        star = t++;
        matched = s;
      } else if (star !== -1) {
        t = star + 1;
        s = ++matched;
      } else {
        return false;
      }
    }

    while (tokens[t]?.kind === "star") t++;
    return t === tokens.length;
  }

  /** Index of the `]` closing a bracket class opened at `open`, or -1 */
  private static findClosingBracket(pattern: string, open: number): number {
    let close = open + 1;
    if (pattern[close] === "!" || pattern[close] === "^") close++;
    if (pattern[close] === "]") close++;
    while (close < pattern.length && pattern[close] !== "]") {
      if (pattern[close] === "/" || pattern[close] === "\\") return -1;
      close++;
    }
    return close < pattern.length ? close : -1;
  }

  /** Split a glob segment into literal, wildcard and character-class tokens */
  private static tokenizeSegment(pattern: string): SegmentToken[] {
    const tokens: SegmentToken[] = [];
    let i = 0;

    while (i < pattern.length) {
      const ch = pattern[i];
      if (ch === "*") {
        if (tokens.at(-1)?.kind !== "star") tokens.push({ kind: "star" });
        i++;
      } else if (ch === "?") {
        tokens.push({ kind: "any" });
        i++;
      } else if (ch === "[") {
        const close = WorkspaceScanner.findClosingBracket(pattern, i);
        if (close !== -1) {
          tokens.push({ kind: "class", spec: pattern.slice(i + 1, close) });
          i = close + 1;
        } else {
          tokens.push({ kind: "literal", char: ch });
          i++;
        }
      } else {
        tokens.push({ kind: "literal", char: ch });
        i++;
      }
    }

    return tokens;
  }

  /** Whether one character matches a glob segment token */
  private static matchesToken(character: string, token: SegmentToken): boolean {
    if (token.kind === "any") return true;
    if (token.kind === "literal") return token.char === character;
    if (token.kind === "star") return false;
    return WorkspaceScanner.matchesClass(character, token.spec);
  }

  /** Whether a character matches a `[...]` class body */
  private static matchesClass(character: string, spec: string): boolean {
    const negated = spec[0] === "!" || spec[0] === "^";
    const body = negated ? spec.slice(1) : spec;
    let found = false;

    for (let i = 0; i < body.length; i++) {
      if (
        i + 2 < body.length &&
        body[i + 1] === "-" &&
        body[i] <= body[i + 2]
      ) {
        if (character >= body[i] && character <= body[i + 2]) found = true;
        i += 2;
      } else if (body[i] === character) {
        found = true;
      }
    }
    return negated ? !found : found;
  }

  /**
   * Handle file change event (debounced)
   */
  onFileChanged(uri: vscode.Uri): void {
    // Debounce rapid changes
    this.pendingChanges.add(uri.toString());

    if (this.fileChangeTimer) {
      clearTimeout(this.fileChangeTimer);
    }

    this.fileChangeTimer = setTimeout(() => {
      this.processPendingChanges();
    }, 300);
  }

  /**
   * Handle file deletion
   */
  onFileDeleted(uri: vscode.Uri): void {
    const filePath = uri.fsPath;

    if (filePath.endsWith(".cnx")) {
      this.cache.invalidate(uri);
      this.includeDependencies.delete(filePath);
      // Invalidate any files that included this .cnx file
      this.invalidateDependentFiles(filePath);
    } else if (filePath.endsWith(".h") || filePath.endsWith(".c")) {
      this.headerCache.invalidate(uri);
      // Invalidate any .cnx files that included this header
      this.invalidateDependentFiles(filePath);
    }
  }

  /**
   * Handle file creation
   */
  onFileCreated(uri: vscode.Uri): void {
    const filePath = uri.fsPath;

    if (filePath.endsWith(".cnx")) {
      this.indexFile(uri);
    }
    // Headers are indexed on-demand when included
  }

  /**
   * Invalidate .cnx files that include a changed file
   */
  private invalidateDependentFiles(headerPath: string): void {
    for (const [cnxPath, headers] of this.includeDependencies) {
      if (headers.includes(headerPath)) {
        this.cache.invalidate(vscode.Uri.file(cnxPath));
      }
    }
  }

  /**
   * Process pending file changes after debounce
   */
  private processPendingChanges(): void {
    for (const uriString of this.pendingChanges) {
      const uri = vscode.Uri.parse(uriString);
      const filePath = uri.fsPath;

      if (filePath.endsWith(".cnx")) {
        this.cache.invalidate(uri);
        // Invalidate any files that included this .cnx file
        this.invalidateDependentFiles(filePath);
        this.indexFile(uri);
      } else if (filePath.endsWith(".h") || filePath.endsWith(".c")) {
        this.headerCache.invalidate(uri);
        // Invalidate dependent .cnx files so they re-resolve includes
        this.invalidateDependentFiles(filePath);
      }
    }

    this.pendingChanges.clear();
    this.fileChangeTimer = null;
  }

  /**
   * Dispose scanner resources (timers)
   */
  dispose(): void {
    if (this.fileChangeTimer) {
      clearTimeout(this.fileChangeTimer);
      this.fileChangeTimer = null;
    }
    this.includeDependencies.clear();
  }
}
