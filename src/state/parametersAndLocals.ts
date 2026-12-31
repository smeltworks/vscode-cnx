/**
 * A function's parameters and locals, as cnx's parseSymbols reports them from
 * 0.5.1 on. cnx sends where each one is visible, so a use is bound to its
 * declaration here without reading blocks from the text: that would be a
 * second, weaker copy of cnx's own name resolution (issue #38).
 */
import type { ISourceSpan } from "../types/sourceSpan";
import type { ISymbolInfo } from "./types";

/**
 * Whether cnx reported the symbol as a function's parameter or local
 */
export function isParameterOrLocal(symbol: Pick<ISymbolInfo, "kind">): boolean {
  return symbol.kind === "parameter" || symbol.kind === "local";
}

/**
 * The symbols a name or a member lookup may match. A parameter or local names
 * its function as its parent, but it is not a member: `doubled.level` is not
 * cnx, and no other function or file can reach it.
 */
export function withoutParametersAndLocals<T extends Pick<ISymbolInfo, "kind">>(
  symbols: T[],
): T[] {
  return symbols.filter((symbol) => !isParameterOrLocal(symbol));
}

/**
 * Whether the first position comes before the second
 */
function isBefore(
  line: number,
  column: number,
  otherLine: number,
  otherColumn: number,
): boolean {
  return line < otherLine || (line === otherLine && column < otherColumn);
}

/**
 * Whether a position lies inside a span. The span's end is past it.
 */
function contains(span: ISourceSpan, line: number, column: number): boolean {
  return (
    !isBefore(line, column, span.line, span.column) &&
    isBefore(line, column, span.endLine, span.endColumn)
  );
}

/**
 * Whether `symbol` is what its name means at a position
 */
function bindsAt(symbol: ISymbolInfo, line: number, column: number): boolean {
  if (!symbol.visibleIn || !contains(symbol.visibleIn, line, column)) {
    return false;
  }
  // The declared name itself, where it is declared
  if (symbol.line === line && symbol.column === column) {
    return true;
  }
  // A declaration binds once it closes: `u32 x <- x + 1;` reads an outer x
  const declaration = symbol.declarationExtent;
  return (
    !declaration ||
    !isBefore(line, column, declaration.endLine, declaration.endColumn)
  );
}

/**
 * Whether `symbol` is declared in a deeper frame than `other`, or later in
 * the same frame. A frame inside another starts after it.
 */
function isInnerTo(symbol: ISymbolInfo, other: ISymbolInfo): boolean {
  const frame = symbol.visibleIn;
  const otherFrame = other.visibleIn;
  if (!frame || !otherFrame) return false;
  if (frame.line !== otherFrame.line || frame.column !== otherFrame.column) {
    return isBefore(
      otherFrame.line,
      otherFrame.column,
      frame.line,
      frame.column,
    );
  }
  return isBefore(
    other.line ?? 0,
    other.column ?? 0,
    symbol.line ?? 0,
    symbol.column ?? 0,
  );
}

/**
 * The parameter or local that `name` refers to at a position in the document
 * the symbols were parsed from, or undefined when it refers to neither.
 *
 * @param symbols The document's own symbols
 * @param cursorLine Line of the name, counted from 0 as the editor counts
 * @param character Column where the name starts, counted from 0
 */
export function findParameterOrLocal(
  symbols: ISymbolInfo[],
  name: string,
  cursorLine: number,
  character: number,
): ISymbolInfo | undefined {
  const line = cursorLine + 1;
  let innermost: ISymbolInfo | undefined;

  for (const symbol of symbols) {
    if (
      symbol.name !== name ||
      !isParameterOrLocal(symbol) ||
      !bindsAt(symbol, line, character)
    ) {
      continue;
    }
    if (!innermost || isInnerTo(symbol, innermost)) {
      innermost = symbol;
    }
  }

  return innermost;
}
