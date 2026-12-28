import * as vscode from "vscode";
import * as path from "node:path";
import * as fs from "node:fs";
import { ISymbolInfo } from "../server/CnxServerClient";
import { loadTargetCatalog } from "../server/targetCatalog";
import WorkspaceIndex from "../state/WorkspaceIndex";
import SymbolResolver from "../state/SymbolResolver";
import CnxExtensionContext from "../ExtensionContext";
import { MIN_PREFIX_LENGTH_FOR_CPP_QUERY } from "../constants/minPrefixLengthForCppQuery";
import ScopeTracker from "../state/ScopeTracker";
import {
  extractStructFields,
  extractTrailingWord,
  parseMemberAccessChain,
  countBraceChange,
  stripComments,
} from "../state/utils";
import {
  getAccessDescription,
  getCompletionLabel,
  escapeRegex,
  findDocumentOutputPath,
} from "./utils";
import { C_FUNCTION_DECLARATION_PATTERN } from "../constants/cFunctionDeclarationPattern";
import { INDENTED_LINE_PATTERN } from "../constants/indentedLinePattern";
import { INDENTATION_PATTERN } from "../constants/indentationPattern";
import { MAX_GLOBAL_COMPLETION_ITEMS } from "../constants/maxGlobalCompletionItems";

/**
 * Symbol kind type for completion mapping
 * Mirrors TSymbolKind from the transpiler but defined locally to avoid direct import
 */
export type TSymbolKind =
  | "namespace"
  | "scope"
  | "class"
  | "struct"
  | "register"
  | "function"
  | "method"
  | "variable"
  | "field"
  | "registerMember"
  | "enum"
  | "enumMember"
  | "bitmap"
  | "bitmapField"
  | "callback";

/**
 * cnx keywords for autocomplete
 * Note: Excludes C keywords that are NOT part of cnx:
 * - namespace, class (use scope instead)
 * - break, continue, goto (not allowed - no unstructured control flow)
 * - static, extern, inline, typedef (not in cnx)
 */
const KEYWORDS = [
  "register",
  "scope",
  "struct",
  "enum",
  "if",
  "else",
  "for",
  "while",
  "do",
  "forever",
  "switch",
  "case",
  "default",
  "return",
  "mut",
  "volatile",
  "atomic",
  "critical",
  "public",
  "private",
  "this",
  "global",
];

/**
 * cnx primitive types
 */
const TYPES = [
  "u8",
  "u16",
  "u32",
  "u64",
  "i8",
  "i16",
  "i32",
  "i64",
  "f32",
  "f64",
  "bool",
  "void",
  "string",
  "ISR",
  "bitmap8",
  "bitmap16",
  "bitmap24",
  "bitmap32",
];

/**
 * Register access modifiers
 */
const ACCESS_MODIFIERS = ["rw", "ro", "wo", "w1c", "w0c", "w1s"];
const ACCESS_MODIFIER_BEFORE_CURSOR = new RegExp(
  `\\s(?:${ACCESS_MODIFIERS.join("|")})\\s+$`,
);
// The kinds that name a type the program declares. "type" is a C header's
// typedef (parseCHeader); parseSymbols never sends it
const USER_TYPE_KINDS = new Set(["bitmap", "enum", "struct", "type"]);
const OFFSET_CONTINUES = /[-+*/%&|^~<>(!:]$/;
const ACCESS_MODIFIER_WORD = new RegExp(
  `\\b(?:${ACCESS_MODIFIERS.join("|")})\\b`,
);

/**
 * Boolean and null literals
 */
const LITERALS = ["true", "false", "C_NULL"];

/**
 * Overflow behavior modifiers (ADR-044)
 */
const OVERFLOW_MODIFIERS = ["clamp", "wrap"];

/**
 * Common Arduino symbols that might not be returned by executeCompletionItemProvider
 * These serve as a fallback to ensure essential Arduino functions appear
 */
const ARDUINO_GLOBALS: Array<{
  name: string;
  kind: vscode.CompletionItemKind;
  detail: string;
}> = [
  {
    name: "Serial",
    kind: vscode.CompletionItemKind.Variable,
    detail: "USB serial port (usb_serial_class)",
  },
  {
    name: "Serial1",
    kind: vscode.CompletionItemKind.Variable,
    detail: "Hardware serial port 1",
  },
  {
    name: "Serial2",
    kind: vscode.CompletionItemKind.Variable,
    detail: "Hardware serial port 2",
  },
  {
    name: "pinMode",
    kind: vscode.CompletionItemKind.Function,
    detail: "void pinMode(uint8_t pin, uint8_t mode)",
  },
  {
    name: "digitalWrite",
    kind: vscode.CompletionItemKind.Function,
    detail: "void digitalWrite(uint8_t pin, uint8_t val)",
  },
  {
    name: "digitalRead",
    kind: vscode.CompletionItemKind.Function,
    detail: "int digitalRead(uint8_t pin)",
  },
  {
    name: "analogRead",
    kind: vscode.CompletionItemKind.Function,
    detail: "int analogRead(uint8_t pin)",
  },
  {
    name: "analogWrite",
    kind: vscode.CompletionItemKind.Function,
    detail: "void analogWrite(uint8_t pin, int val)",
  },
  {
    name: "delay",
    kind: vscode.CompletionItemKind.Function,
    detail: "void delay(uint32_t msec)",
  },
  {
    name: "delayMicroseconds",
    kind: vscode.CompletionItemKind.Function,
    detail: "void delayMicroseconds(uint32_t usec)",
  },
  {
    name: "millis",
    kind: vscode.CompletionItemKind.Function,
    detail: "uint32_t millis(void)",
  },
  {
    name: "micros",
    kind: vscode.CompletionItemKind.Function,
    detail: "uint32_t micros(void)",
  },
  {
    name: "HIGH",
    kind: vscode.CompletionItemKind.Constant,
    detail: "Digital HIGH (1)",
  },
  {
    name: "LOW",
    kind: vscode.CompletionItemKind.Constant,
    detail: "Digital LOW (0)",
  },
  {
    name: "INPUT",
    kind: vscode.CompletionItemKind.Constant,
    detail: "Pin mode INPUT",
  },
  {
    name: "OUTPUT",
    kind: vscode.CompletionItemKind.Constant,
    detail: "Pin mode OUTPUT",
  },
  {
    name: "INPUT_PULLUP",
    kind: vscode.CompletionItemKind.Constant,
    detail: "Pin mode INPUT with internal pull-up",
  },
  {
    name: "INPUT_PULLDOWN",
    kind: vscode.CompletionItemKind.Constant,
    detail: "Pin mode INPUT with internal pull-down",
  },
  {
    name: "LED_BUILTIN",
    kind: vscode.CompletionItemKind.Constant,
    detail: "Built-in LED pin number",
  },
];

/**
 * Map symbol kind to VS Code completion item kind
 */
export function mapToCompletionKind(
  kind: TSymbolKind,
): vscode.CompletionItemKind {
  switch (kind) {
    case "namespace":
      return vscode.CompletionItemKind.Module;
    case "struct":
      return vscode.CompletionItemKind.Struct;
    case "register":
      return vscode.CompletionItemKind.Module;
    case "function":
    case "method":
      return vscode.CompletionItemKind.Function;
    case "variable":
    case "field":
      return vscode.CompletionItemKind.Variable;
    case "scope":
    case "class":
      return vscode.CompletionItemKind.Module;
    case "enum":
      return vscode.CompletionItemKind.Enum;
    case "enumMember":
      return vscode.CompletionItemKind.EnumMember;
    case "bitmap":
      return vscode.CompletionItemKind.Struct;
    case "bitmapField":
    case "registerMember":
      return vscode.CompletionItemKind.Field;
    case "callback":
      return vscode.CompletionItemKind.Function;
    default:
      return vscode.CompletionItemKind.Text;
  }
}

/**
 * Create a completion item from a symbol
 */
function createSymbolCompletion(symbol: ISymbolInfo): vscode.CompletionItem {
  const item = new vscode.CompletionItem(
    symbol.name,
    mapToCompletionKind(symbol.kind as TSymbolKind),
  );

  // Build detail string
  if (symbol.kind === "function" || symbol.kind === "method") {
    item.detail =
      symbol.signature || `${symbol.type || "void"} ${symbol.name}()`;
    item.insertText = symbol.name + "()";
  } else if (symbol.kind === "registerMember") {
    const access = symbol.accessModifier || "rw";
    const type = symbol.type ? `${symbol.type} ` : "";
    item.detail = `${type}${access}`;
    item.documentation = new vscode.MarkdownString(
      `**Register member** \`${symbol.fullName}\`\n\n` +
        `Access: ${getAccessDescription(access)}`,
    );
  } else if (symbol.kind === "variable" || symbol.kind === "field") {
    item.detail = symbol.type || "unknown";
  } else {
    item.detail = symbol.kind;
  }

  return item;
}

/**
 * Create a completion item for a symbol of an included file, with the
 * file's name after its detail
 */
function createIncludedSymbolCompletion(
  symbol: ISymbolInfo & { sourceFile?: string },
): vscode.CompletionItem {
  const item = createSymbolCompletion(symbol);
  if (symbol.sourceFile) {
    item.detail = `${item.detail || ""} (${path.basename(symbol.sourceFile)})`;
  }
  return item;
}

/**
 * Whether an included file's symbol can be written by its bare name. A cnx
 * file's member needs its scope or type before it, as a member of the
 * document itself does. A C or C++ header follows its own language, which
 * puts an enum's members in the scope around the enum.
 */
function isBareNameOfInclude(
  symbol: ISymbolInfo & { sourceFile?: string },
): boolean {
  const isMember = Boolean(symbol.parentId ?? symbol.parent);
  const isHeaderEnumMember =
    symbol.kind === "enumMember" && !symbol.sourceFile?.endsWith(".cnx");
  return !isMember || isHeaderEnumMember;
}

/**
 * The symbols with each type once. parseCHeader sends a typedef'd struct as
 * a "struct" and as a "type", and one that is declared before its body as a
 * "struct" twice. Only records of a type are dropped: C keeps a struct's tag
 * apart from other names, so `struct stat` and the function `stat` both stay.
 */
function withoutRepeatedTypes<T extends ISymbolInfo>(symbols: T[]): T[] {
  const typeNames = new Set<string>();
  return symbols.filter((symbol) => {
    if (!USER_TYPE_KINDS.has(symbol.kind)) return true;
    if (typeNames.has(symbol.name)) return false;
    typeNames.add(symbol.name);
    return true;
  });
}

/**
 * cnx Completion Provider
 * Provides context-aware autocomplete for cnx source files
 * Queries C/C++ extension for stdlib and Arduino completions via generated .c/.cpp files
 */
export default class CnxCompletionProvider
  implements vscode.CompletionItemProvider
{
  constructor(
    private readonly resolver: SymbolResolver,
    private readonly workspaceIndex?: WorkspaceIndex,
    private readonly extensionContext?: CnxExtensionContext,
  ) {}

  /**
   * Log debug messages to the output channel and console
   */
  private debug(message: string): void {
    if (this.extensionContext) {
      this.extensionContext.debug(message);
    }
    console.log(message);
  }

  /**
   * Provide completion items for the given position
   */
  async provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken,
    context: vscode.CompletionContext,
  ): Promise<vscode.CompletionItem[]> {
    if (token.isCancellationRequested) return [];

    const lineText = document.lineAt(position).text;
    const linePrefix = lineText.substring(0, position.character);

    this.debug(
      `cnx: provideCompletionItems called, linePrefix="${linePrefix}"`,
    );

    const pragmaCompletions = this.getPragmaCompletions(
      lineText,
      position,
      linePrefix,
    );
    if (pragmaCompletions) return pragmaCompletions;

    // Parse document to get symbols via server
    const source = document.getText();
    const parseResult = await this.extensionContext?.serverClient?.parseSymbols(
      source,
      document.uri.fsPath,
    );
    if (!parseResult) {
      // Server unavailable - return keyword/type completions only
      return this.getGlobalCompletions([], document.uri, source);
    }
    // Merge server symbols with locally-extracted struct fields
    // (the server doesn't return struct members as individual symbols)
    const structFields = extractStructFields(source);
    const symbols =
      structFields.length > 0
        ? [...parseResult.symbols, ...structFields]
        : parseResult.symbols;

    // Determine current scope context for this/global resolution
    const currentScope = ScopeTracker.getCurrentScope(
      source,
      position.line,
      position.character,
    );
    this.debug(
      `cnx DEBUG: Current scope at cursor: ${currentScope ?? "global"}`,
    );

    // Determine current function (to filter from completions - no recursion allowed)
    const currentFunction = ScopeTracker.getCurrentFunction(
      source,
      position.line,
      position.character,
    );
    this.debug(
      `cnx DEBUG: Current function at cursor: ${currentFunction ?? "none"}`,
    );

    // Ensure current file is indexed for cross-file include resolution.
    // This populates includeDependencies so getIncludedSymbols() works, and
    // indexes live includes that are not saved yet.
    if (this.workspaceIndex) {
      await this.workspaceIndex.getSymbolsForFileAsync(document.uri);
      await this.workspaceIndex.ensureIncludedFilesIndexed(
        document.uri,
        source,
      );
    }

    // Check for member access context (after a dot)
    // Captures chained access like "this.GPIO7." as well as simple "this."
    const memberMatch = parseMemberAccessChain(linePrefix);
    this.debug(
      `cnx DEBUG: memberMatch result: ${memberMatch ? JSON.stringify(memberMatch) : "null"}`,
    );

    if (memberMatch) {
      // Parse the chain: "this.GPIO7." -> ["this", "GPIO7"]
      const chain = memberMatch.chain.split(".").filter((s) => s.length > 0);
      const partialMember = memberMatch.partial;
      this.debug(
        `cnx DEBUG: Detected member access - chain=[${chain.join(", ")}], partial="${partialMember}"`,
      );

      // Get cnx member completions (handles this/global and chained access)
      const cnxMembers = this.getMemberCompletions(
        symbols,
        chain,
        currentScope,
        currentFunction,
        document.uri,
        source,
        position.line,
        position.character,
      );
      this.debug(
        `cnx DEBUG: getMemberCompletions returned ${cnxMembers.length} items`,
      );

      // If we found cnx members, use ONLY those (e.g., GPIO7_CNX.DR)
      // This prevents polluting register completions with C/C++ noise
      if (cnxMembers.length > 0) {
        return cnxMembers;
      }

      // For this/global with no results, don't fall back to C++ (would be confusing)
      if (chain[0] === "this" || chain[0] === "global") {
        return [];
      }

      // No cnx members found - fall back to C/C++ extension (e.g., Serial.begin)
      // Pass the last element of chain as parentName for C++ lookup
      const cppMembers = await this.queryCExtensionCompletions(
        document,
        position,
        context,
        chain.at(-1),
      );
      return cppMembers;
    }

    // Inside a register or one of its offset groups (ADR-072). The partial
    // word being typed is left off, so the list shows while typing.
    const registerBlock = ScopeTracker.getRegisterBlock(
      [...source.split("\n").slice(0, position.line), linePrefix].join("\n"),
    );
    if (registerBlock !== null) {
      const word = extractTrailingWord(linePrefix);
      const stem = stripComments(
        word ? linePrefix.slice(0, -word.length) : linePrefix,
      );
      if (ACCESS_MODIFIER_BEFORE_CURSOR.test(stem)) {
        return this.getRegisterMemberTypeCompletions(
          symbols,
          document.uri,
          currentScope,
          source,
        );
      }
      if (CnxCompletionProvider.expectsAccessModifier(registerBlock, stem)) {
        return this.getAccessModifierCompletions();
      }
    }

    // Check if we're in a type context
    if (registerBlock === null && this.isInTypeContext(linePrefix)) {
      return this.getTypeCompletions();
    }

    // Default: return all top-level symbols + keywords + types + header symbols
    const cnxCompletions = this.getGlobalCompletions(
      symbols,
      document.uri,
      source,
    );
    this.debug(`cnx: Got ${cnxCompletions.length} cnx completions`);

    // Get the current word prefix for filtering C/C++ completions
    const trailingWord = extractTrailingWord(linePrefix);
    const prefix = trailingWord ? trailingWord.toLowerCase() : "";
    this.debug(`cnx: Word prefix="${prefix}", length=${prefix.length}`);

    // Only query C/C++ if user has typed at least 2 characters (reduces noise)
    if (prefix.length >= MIN_PREFIX_LENGTH_FOR_CPP_QUERY) {
      this.debug(`cnx: Querying C/C++ extension for prefix "${prefix}"`);
      const cppCompletions = await this.queryCExtensionGlobalCompletions(
        document,
        prefix,
      );
      this.debug(`cnx: Got ${cppCompletions.length} C/C++ completions`);
      const merged = this.mergeCompletions(cnxCompletions, cppCompletions);
      this.debug(`cnx: Returning ${merged.length} total completions`);
      return merged;
    }

    this.debug(`cnx: Prefix too short, returning only cnx completions`);
    return cnxCompletions;
  }

  /**
   * Get completions for member access (after a dot)
   * Handles special keywords: this (current scope) and global (top-level)
   * Supports chained access like this.GPIO7.
   *
   * @param symbols All available symbols
   * @param chain The member access chain (e.g., ["this", "GPIO7"] for "this.GPIO7.")
   * @param currentScope Current scope name (e.g., "Teensy4")
   * @param currentFunction Current function name (to filter out - no recursion)
   * @param source Document source text for scope resolution
   * @param line Cursor line number for scope resolution
   */
  private getMemberCompletions(
    symbols: ISymbolInfo[],
    chain: string[],
    currentScope: string | null,
    currentFunction: string | null,
    documentUri?: vscode.Uri,
    source?: string,
    line?: number,
    character?: number,
  ): vscode.CompletionItem[] {
    // Merge symbols from included files for cross-file member access. The
    // document's own includes come from its live text when we have it.
    if (this.workspaceIndex && documentUri) {
      const includedSymbols = this.workspaceIndex.getIncludedSymbols(
        documentUri,
        source,
      );
      if (includedSymbols.length > 0) {
        symbols = [...symbols, ...includedSymbols];
      }
    }

    this.debug(
      `cnx DEBUG: getMemberCompletions called with chain=[${chain.join(", ")}], currentScope="${currentScope}", currentFunction="${currentFunction}"`,
    );
    this.debug(`cnx DEBUG: Total symbols available: ${symbols.length}`);

    // Debug: log all unique parent values
    const uniqueParents = [
      ...new Set(symbols.map((s) => s.parent ?? "<no-parent>")),
    ];
    this.debug(`cnx DEBUG: Unique parent values: ${uniqueParents.join(", ")}`);

    if (chain.length === 0) {
      return [];
    }

    // this. and global. alone leave out the function being written
    if (chain.length === 1 && chain[0] === "this") {
      return this.getThisCompletions(symbols, currentScope, currentFunction);
    }
    if (chain.length === 1 && chain[0] === "global") {
      return this.getGlobalDotCompletions(symbols, currentFunction);
    }

    // Every other chain, of one name or many, is walked the same way
    return this.getChainedCompletions(
      chain,
      currentScope,
      symbols,
      documentUri,
      source,
      line,
      character,
    );
  }

  /**
   * Handle this. — returns members of the current scope
   */
  private getThisCompletions(
    symbols: ISymbolInfo[],
    currentScope: string | null,
    currentFunction: string | null,
  ): vscode.CompletionItem[] {
    if (!currentScope) {
      this.debug('cnx DEBUG: "this." used outside of scope - no completions');
      return [];
    }
    this.debug(`cnx DEBUG: "this." resolving to scope "${currentScope}"`);

    const scopeMembers = symbols.filter(
      (s) =>
        s.parentId === currentScope &&
        !(s.kind === "function" && s.name === currentFunction),
    );
    this.debug(
      `cnx DEBUG: Found ${scopeMembers.length} members for scope "${currentScope}"`,
    );
    scopeMembers.forEach((s) =>
      this.debug(`cnx DEBUG:   - ${s.name} (${s.kind}, parent=${s.parent})`),
    );
    return scopeMembers.map(createSymbolCompletion);
  }

  /**
   * Handle global. — returns top-level symbols (no parent, no namespaces)
   */
  private getGlobalDotCompletions(
    symbols: ISymbolInfo[],
    currentFunction: string | null,
  ): vscode.CompletionItem[] {
    this.debug('cnx DEBUG: "global." showing top-level symbols');

    const globalSymbols = symbols.filter(
      (s) =>
        !s.parentId &&
        s.kind !== "namespace" &&
        !(s.kind === "function" && s.name === currentFunction),
    );
    this.debug(`cnx DEBUG: Found ${globalSymbols.length} global symbols`);
    globalSymbols.forEach((s) =>
      this.debug(`cnx DEBUG:   - ${s.name} (${s.kind})`),
    );
    return globalSymbols.map(createSymbolCompletion);
  }

  /**
   * Handle a chain of names (`LED.`, `current.`, `this.GPIO7.`): the resolver
   * walks it to the scope or type whose members are shown
   */
  private getChainedCompletions(
    chain: string[],
    currentScope: string | null,
    symbols: ISymbolInfo[],
    documentUri?: vscode.Uri,
    source?: string,
    line: number = 0,
    character?: number,
  ): vscode.CompletionItem[] {
    // When source is not available but currentScope is known (e.g., direct test calls),
    // synthesize a minimal source that makes ScopeTracker resolve "this" correctly.
    let effectiveSource = source ?? "";
    let effectiveLine = line;
    if (source === undefined && currentScope) {
      effectiveSource = `scope ${currentScope} {\n`;
      effectiveLine = 1;
    }

    const resolvedParent = this.resolver.resolveChain(
      chain,
      effectiveSource,
      effectiveLine,
      symbols,
      documentUri ?? vscode.Uri.file(""),
      source,
      source === undefined ? undefined : character,
    );
    if (!resolvedParent) {
      this.debug(`cnx DEBUG: Could not resolve chain [${chain.join(", ")}]`);
      return [];
    }

    this.debug(
      `cnx DEBUG: Looking for members with parent="${resolvedParent}"`,
    );

    const members = this.resolver.findMembers(
      resolvedParent,
      symbols,
      documentUri ?? vscode.Uri.file(""),
      source,
    );
    this.debug(
      `cnx DEBUG: Found ${members.length} members for resolved parent "${resolvedParent}"`,
    );
    members.forEach((s) => this.debug(`cnx DEBUG:   - ${s.name} (${s.kind})`));

    return members.map(createSymbolCompletion);
  }

  /**
   * Get completions for register access modifiers
   */
  private getAccessModifierCompletions(): vscode.CompletionItem[] {
    return ACCESS_MODIFIERS.map((mod) => {
      const item = new vscode.CompletionItem(
        mod,
        vscode.CompletionItemKind.Keyword,
      );
      item.detail = getAccessDescription(mod);
      return item;
    });
  }

  /**
   * The types a register member can have: the primitives except the bitmapN
   * keywords, which only begin a bitmap declaration, and the bitmaps, enums,
   * structs and C typedefs of this file, its includes and the current scope
   * (a register type is E0936)
   */
  private getRegisterMemberTypeCompletions(
    symbols: ISymbolInfo[],
    documentUri: vscode.Uri,
    currentScope: string | null,
    source?: string,
  ): vscode.CompletionItem[] {
    const isMemberType = (s: ISymbolInfo): boolean =>
      (!s.parentId || s.parentId === currentScope) &&
      USER_TYPE_KINDS.has(s.kind);
    const included =
      this.workspaceIndex?.getIncludedSymbols(documentUri, source) ?? [];
    return [
      ...this.getTypeCompletions().filter(
        (item) => !/^bitmap\d+$/.test(String(item.label)),
      ),
      ...symbols.filter(isMemberType).map(createSymbolCompletion),
      ...withoutRepeatedTypes(included.filter(isMemberType)).map(
        createIncludedSymbolCompletion,
      ),
    ];
  }

  /**
   * Get completions for type contexts
   */
  private getTypeCompletions(): vscode.CompletionItem[] {
    return TYPES.map((type) => {
      const item = new vscode.CompletionItem(
        type,
        vscode.CompletionItemKind.TypeParameter,
      );
      item.detail = "cnx type";
      return item;
    });
  }

  /**
   * Complete `#pragma` keys and the target names after `#pragma target`.
   * Returns null when the line is not a pragma line.
   */
  private getPragmaCompletions(
    lineText: string,
    position: vscode.Position,
    linePrefix: string,
  ): vscode.CompletionItem[] | null {
    const match = /^\s*#\s*pragma(?:[ \t]+(.*))?$/.exec(linePrefix);
    if (!match) return null;

    const hasSeparator = match[1] !== undefined;
    const rest = match[1] ?? "";
    const restStart = linePrefix.length - rest.length;
    const tokenRange = (start: number): vscode.Range => {
      let end = start;
      while (end < lineText.length && /[\w.+-]/.test(lineText[end])) end++;
      return new vscode.Range(
        new vscode.Position(position.line, start),
        new vscode.Position(position.line, end),
      );
    };
    const keyEnd = rest.search(/[ \t]/);
    if (keyEnd === -1) {
      const range = tokenRange(restStart);
      const catalog = loadTargetCatalog();
      return catalog.pragmaKeys.map((key) => {
        const item = new vscode.CompletionItem(
          key,
          vscode.CompletionItemKind.Keyword,
        );
        item.detail = "pragma key";
        item.range = range;
        item.insertText = hasSeparator ? key : ` ${key}`;
        return item;
      });
    }

    const key = rest.slice(0, keyEnd);
    const afterKey = rest.slice(keyEnd + 1);
    const valuePrefix = afterKey.replace(/^[ \t]+/, "");
    if (key !== "target" || /[ \t]/.test(valuePrefix)) {
      return [];
    }

    const valueStart =
      restStart + keyEnd + 1 + (afterKey.length - valuePrefix.length);
    const range = tokenRange(valueStart);
    const catalog = loadTargetCatalog();
    return catalog.targetNames.map((name) => {
      const item = new vscode.CompletionItem(
        name,
        vscode.CompletionItemKind.Constant,
      );
      item.detail = "target";
      item.range = range;
      return item;
    });
  }

  /**
   * Get global completions (keywords, types, top-level symbols, header symbols)
   */
  private getGlobalCompletions(
    symbols: ISymbolInfo[],
    documentUri?: vscode.Uri,
    source?: string,
  ): vscode.CompletionItem[] {
    const items: vscode.CompletionItem[] = [];

    // Add keywords
    for (const keyword of KEYWORDS) {
      const item = new vscode.CompletionItem(
        keyword,
        vscode.CompletionItemKind.Keyword,
      );
      item.detail = "keyword";
      items.push(item);
    }

    // Add types
    for (const type of TYPES) {
      const item = new vscode.CompletionItem(
        type,
        vscode.CompletionItemKind.TypeParameter,
      );
      item.detail = "type";
      items.push(item);
    }

    // Add boolean and null literals
    for (const lit of LITERALS) {
      const item = new vscode.CompletionItem(
        lit,
        vscode.CompletionItemKind.Constant,
      );
      item.detail = lit === "true" || lit === "false" ? "bool" : "null pointer";
      items.push(item);
    }

    // Add overflow modifiers
    for (const mod of OVERFLOW_MODIFIERS) {
      const item = new vscode.CompletionItem(
        mod,
        vscode.CompletionItemKind.Keyword,
      );
      item.detail = "overflow modifier";
      items.push(item);
    }

    // Add top-level symbols (no parent)
    const topLevel = symbols.filter((s) => !s.parentId);
    for (const sym of topLevel) {
      items.push(createSymbolCompletion(sym));
    }

    // Add the symbols of included files that can be written by a bare name
    if (this.workspaceIndex && documentUri) {
      const included = this.workspaceIndex.getIncludedSymbols(
        documentUri,
        source,
      );
      const bareNames = included.filter(isBareNameOfInclude);
      for (const sym of withoutRepeatedTypes(bareNames)) {
        items.push(createIncludedSymbolCompletion(sym));
      }
    }

    return items;
  }

  /**
   * Whether a register member's access modifier comes next: in a register
   * body after a complete offset, any constant expression (`0x00 `,
   * `BASE + 4 `, `(mode = 1) ? 0x10 : 0x20 `, but not `BASE + `, `(BASE ` or
   * `(mode = 1) ? 0x10 `); in an offset group at the start of a member. A
   * member starts after the line's last `{`, `}` or `,`.
   */
  private static expectsAccessModifier(
    block: "register" | "group",
    stem: string,
  ): boolean {
    const member = stem.slice(
      Math.max(
        stem.lastIndexOf("{"),
        stem.lastIndexOf("}"),
        stem.lastIndexOf(","),
      ) + 1,
    );
    const offset = member.trim();
    if (block === "group") return offset === "";
    return (
      offset !== "" &&
      /\s$/.test(member) &&
      !ACCESS_MODIFIER_WORD.test(offset) &&
      !OFFSET_CONTINUES.test(offset) &&
      // an earlier line may open the ( or ? that this line closes
      offset.split("(").length <= offset.split(")").length &&
      offset.split("?").length <= offset.split(":").length
    );
  }

  /**
   * Check if cursor is in a type context
   */
  private isInTypeContext(linePrefix: string): boolean {
    // At start of variable declaration (simplified check)
    if (/^\s*$/.test(linePrefix)) {
      return true;
    }
    return false;
  }

  /**
   * Query the C/C++ extension for completions via the generated .c/.cpp file
   * This gives us Arduino functions, stdlib functions, etc. automatically
   *
   * @param parentName For member access (e.g., "Serial" for "Serial."), search for this in output file
   */
  private async queryCExtensionCompletions(
    document: vscode.TextDocument,
    position: vscode.Position,
    context: vscode.CompletionContext,
    parentName?: string,
  ): Promise<vscode.CompletionItem[]> {
    // Find the output file (uses cache if current file has parse errors)
    const outputPath = findDocumentOutputPath(
      document,
      this.extensionContext?.lastGoodOutputPath,
    );
    if (!outputPath) {
      return [];
    }

    try {
      const outputUri = vscode.Uri.file(outputPath);
      let queryPosition = position;

      // For member access, find the parent symbol in the output file
      // This handles line number mismatches between .cnx and output
      if (parentName) {
        const outputSource = fs.readFileSync(outputPath, "utf-8");
        const memberPosition = this.findMemberAccessPosition(
          outputSource,
          parentName,
        );
        this.debug(`cnx: Looking for "${parentName}." in output file`);
        if (memberPosition) {
          queryPosition = memberPosition;
          this.debug(
            `cnx: Found "${parentName}." at ${memberPosition.line}:${memberPosition.character}`,
          );
        } else {
          this.debug(`cnx: "${parentName}." not found in output file`);
          // Parent not found in output - can't provide completions
          return [];
        }
      }

      // Query the C/C++ extension's completion provider
      const completionList =
        await vscode.commands.executeCommand<vscode.CompletionList>(
          "vscode.executeCompletionItemProvider",
          outputUri,
          queryPosition,
          context.triggerCharacter || ".",
        );

      this.debug(
        `cnx: Member completion query returned ${completionList?.items?.length || 0} items`,
      );

      if (completionList?.items) {
        // Log first few items for debugging
        const firstFew = completionList.items
          .slice(0, 5)
          .map((i) => getCompletionLabel(i.label));
        this.debug(`cnx: First 5 member completions: ${firstFew.join(", ")}`);

        // Mark items as coming from C/C++ extension
        return completionList.items.map((item) => {
          // Clone the item to avoid modifying the original
          const newItem = new vscode.CompletionItem(
            getCompletionLabel(item.label),
            item.kind,
          );
          newItem.detail = item.detail;
          newItem.documentation = item.documentation;
          newItem.insertText = item.insertText;
          newItem.filterText = item.filterText;
          newItem.sortText = item.sortText;
          newItem.preselect = item.preselect;
          // Add a marker to show this came from C/C++
          if (!newItem.detail) {
            newItem.detail = "(C/C++)";
          }
          return newItem;
        });
      }
    } catch (err) {
      // Silently fail - C/C++ extension might not be installed
      console.error("cnx: Failed to query C/C++ completions:", err);
    }

    return [];
  }

  /**
   * Query C/C++ extension for global completions (e.g., Serial, pinMode, delay)
   * Queries at a position after includes and filters by prefix
   */
  private async queryCExtensionGlobalCompletions(
    document: vscode.TextDocument,
    prefix: string,
  ): Promise<vscode.CompletionItem[]> {
    this.debug(
      `cnx: queryCExtensionGlobalCompletions called with prefix="${prefix}"`,
    );

    // Find the output file (uses cache if current file has parse errors)
    const outputPath = findDocumentOutputPath(
      document,
      this.extensionContext?.lastGoodOutputPath,
    );
    this.debug(`cnx: findOutputPath returned: ${outputPath}`);
    if (!outputPath) {
      console.log("cnx: No output path found, returning empty");
      return [];
    }

    try {
      const outputUri = vscode.Uri.file(outputPath);

      // Open the document to ensure C/C++ extension has it indexed
      const outputDoc = await vscode.workspace.openTextDocument(outputUri);
      const outputSource = outputDoc.getText();

      // Find a position inside a function body where global objects are valid
      const queryPosition = this.findPositionInsideFunction(outputSource);
      this.debug(
        `cnx: Querying C/C++ at position ${queryPosition.line}:${queryPosition.character}`,
      );

      // Query C/C++ extension with trigger character to simulate typing
      const completionList =
        await vscode.commands.executeCommand<vscode.CompletionList>(
          "vscode.executeCompletionItemProvider",
          outputUri,
          queryPosition,
          prefix.charAt(0), // Pass first char as trigger
        );

      this.debug(
        `cnx: C/C++ returned ${completionList?.items?.length || 0} items`,
      );

      const allItems = this.filterCompletionsByPrefix(
        completionList?.items,
        prefix,
      );

      // Also query workspace symbols to find globals like Serial
      this.debug(`cnx: Querying workspace symbols for "${prefix}"`);
      const symbols = await vscode.commands.executeCommand<
        vscode.SymbolInformation[]
      >("vscode.executeWorkspaceSymbolProvider", prefix);

      this.addWorkspaceSymbols(allItems, symbols, prefix);
      this.addArduinoFallbacks(allItems, prefix);

      // Limit results
      const limited = allItems.slice(0, MAX_GLOBAL_COMPLETION_ITEMS);
      this.debug(`cnx: Returning ${limited.length} total items`);
      return limited;
    } catch (err) {
      console.error("cnx: Failed to query C/C++ global completions:", err);
    }

    return [];
  }

  /**
   * Map VS Code SymbolKind to CompletionItemKind
   */
  private mapSymbolKindToCompletionKind(
    kind: vscode.SymbolKind,
  ): vscode.CompletionItemKind {
    switch (kind) {
      case vscode.SymbolKind.Class:
        return vscode.CompletionItemKind.Class;
      case vscode.SymbolKind.Function:
      case vscode.SymbolKind.Method:
        return vscode.CompletionItemKind.Function;
      case vscode.SymbolKind.Variable:
      case vscode.SymbolKind.Field:
        return vscode.CompletionItemKind.Variable;
      case vscode.SymbolKind.Constant:
        return vscode.CompletionItemKind.Constant;
      case vscode.SymbolKind.Struct:
        return vscode.CompletionItemKind.Struct;
      case vscode.SymbolKind.Enum:
        return vscode.CompletionItemKind.Enum;
      case vscode.SymbolKind.Module:
      case vscode.SymbolKind.Namespace:
        return vscode.CompletionItemKind.Module;
      default:
        return vscode.CompletionItemKind.Variable;
    }
  }

  /**
   * Filter C/C++ completion items by prefix
   */
  private filterCompletionsByPrefix(
    items: vscode.CompletionItem[] | undefined,
    prefix: string,
  ): vscode.CompletionItem[] {
    const result: vscode.CompletionItem[] = [];
    if (!items) return result;

    for (const item of items) {
      const label = getCompletionLabel(item.label);
      if (label.toLowerCase().startsWith(prefix)) {
        const newItem = new vscode.CompletionItem(label, item.kind);
        newItem.detail = item.detail || "(C/C++)";
        newItem.documentation = item.documentation;
        newItem.insertText = item.insertText;
        result.push(newItem);
      }
    }
    return result;
  }

  /**
   * Add workspace symbols that aren't already in the completion list
   */
  private addWorkspaceSymbols(
    allItems: vscode.CompletionItem[],
    symbols: vscode.SymbolInformation[] | undefined,
    prefix: string,
  ): void {
    if (!symbols?.length) return;

    this.debug(`cnx: Found ${symbols.length} workspace symbols`);
    const existingLabels = new Set(
      allItems.map((i) => getCompletionLabel(i.label)),
    );

    for (const sym of symbols) {
      if (
        !existingLabels.has(sym.name) &&
        sym.name.toLowerCase().startsWith(prefix)
      ) {
        const kind = this.mapSymbolKindToCompletionKind(sym.kind);
        const item = new vscode.CompletionItem(sym.name, kind);
        item.detail = `(${vscode.SymbolKind[sym.kind]})`;
        allItems.push(item);
      }
    }
  }

  /**
   * Add Arduino globals as fallback if they match prefix and aren't already present
   */
  private addArduinoFallbacks(
    allItems: vscode.CompletionItem[],
    prefix: string,
  ): void {
    const existingLabels = new Set(
      allItems.map((i) => getCompletionLabel(i.label)),
    );

    for (const arduino of ARDUINO_GLOBALS) {
      if (
        arduino.name.toLowerCase().startsWith(prefix) &&
        !existingLabels.has(arduino.name)
      ) {
        const item = new vscode.CompletionItem(arduino.name, arduino.kind);
        item.detail = arduino.detail;
        allItems.push(item);
        this.debug(`cnx: Added Arduino fallback: ${arduino.name}`);
      }
    }
  }

  /**
   * Check if a line looks like the start of a function body (indented, non-empty, non-comment)
   */
  private isValidFunctionBodyLine(line: string, trimmed: string): boolean {
    return (
      INDENTED_LINE_PATTERN.test(line) &&
      trimmed.length > 0 &&
      !trimmed.startsWith("//")
    );
  }

  /**
   * Find a position inside a function body where global objects like Serial are valid
   * Returns position at the START of a line inside a function body (where new statements go)
   */
  private findPositionInsideFunction(source: string): vscode.Position {
    const lines = source.split("\n");
    let inFunction = false;
    let braceDepth = 0;

    // Primary search: Find an indented line inside a function body
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();

      // Track function entry
      if (C_FUNCTION_DECLARATION_PATTERN.test(trimmed)) {
        inFunction = true;
      }

      // Track braces using utility
      braceDepth += countBraceChange(line);

      // Check if we found a valid position inside a function
      if (
        inFunction &&
        braceDepth > 0 &&
        this.isValidFunctionBodyLine(line, trimmed)
      ) {
        const indent = INDENTATION_PATTERN.exec(line)?.[1].length ?? 4;
        this.debug(
          `cnx: Querying inside function at line ${i}, indent ${indent}: "${trimmed.substring(0, 20)}..."`,
        );
        return new vscode.Position(i, indent);
      }
    }

    // Fallback: look for opening brace of common function patterns
    return this.findFunctionOpeningPosition(lines);
  }

  /**
   * Fallback: find position after a function opening brace
   */
  private findFunctionOpeningPosition(lines: string[]): vscode.Position {
    const functionKeywords = ["void ", "int ", "setup", "loop"];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const hasOpenBrace = line.includes("{");
      const hasFunctionKeyword = functionKeywords.some((kw) =>
        line.includes(kw),
      );

      if (hasOpenBrace && hasFunctionKeyword) {
        this.debug(`cnx: Found function opening at line ${i}`);
        return new vscode.Position(i + 1, 4);
      }
    }

    this.debug(`cnx: Fallback to line 0`);
    return new vscode.Position(0, 0);
  }

  /**
   * Find a position in the source where we can query member completions
   * Searches for "parentName." and returns the position right after the dot
   */
  private findMemberAccessPosition(
    source: string,
    parentName: string,
  ): vscode.Position | null {
    const lines = source.split("\n");
    const pattern = new RegExp(
      String.raw`\b` + escapeRegex(parentName) + String.raw`\.`,
    );

    for (let lineNum = 0; lineNum < lines.length; lineNum++) {
      const line = lines[lineNum];
      const match = pattern.exec(line);

      if (match) {
        // Return position right after the dot
        const dotPosition = match.index + parentName.length + 1;
        return new vscode.Position(lineNum, dotPosition);
      }
    }

    return null;
  }

  /**
   * Merge cnx and C/C++ completions, preferring cnx items for duplicates
   */
  private mergeCompletions(
    cnxItems: vscode.CompletionItem[],
    cppItems: vscode.CompletionItem[],
  ): vscode.CompletionItem[] {
    // Build a set of cnx item names for deduplication
    const cnxNames = new Set(
      cnxItems.map((item) => getCompletionLabel(item.label)),
    );

    // Filter out C++ items that duplicate cnx items
    const uniqueCppItems = cppItems.filter((item) => {
      const name = getCompletionLabel(item.label);
      return !cnxNames.has(name);
    });

    // cnx items first (higher priority), then C++ items
    return [...cnxItems, ...uniqueCppItems];
  }
}
