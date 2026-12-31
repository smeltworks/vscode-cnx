/**
 * Which parameter or local a name refers to at a position, from the spans
 * cnx's parseSymbols sends (cnx 0.5.1).
 */
import { describe, expect, it } from "vitest";
import {
  findParameterOrLocal,
  isParameterOrLocal,
  withoutParametersAndLocals,
} from "../parametersAndLocals";
import type { ISymbolInfo } from "../types";

/**
 * What cnx 0.5.1 sends for this file. Lines count from 1, columns from 0.
 *
 *  1  u32 offset <- 4;
 *  2
 *  3  u32 shifted(u32 value) {
 *  4    u32 offset <- offset + value;
 *  5    return offset;
 *  6  }
 *  7
 *  8  u32 total(u32 count) {
 *  9    mut u32 sum <- 0;
 * 10    if (count > 2) {
 * 11      u32 extra <- count;
 * 12      sum +<- extra;
 * 13    } else {
 * 14      u32 extra <- 1;
 * 15      sum +<- extra + 1;
 * 16    }
 * 17    return sum;
 * 18  }
 */
const span = (
  line: number,
  column: number,
  endLine: number,
  endColumn: number,
): ISymbolInfo["visibleIn"] => ({ line, column, endLine, endColumn });

const GLOBAL_OFFSET: ISymbolInfo = {
  name: "offset",
  fullName: "offset",
  id: "offset",
  kind: "variable",
  type: "u32",
  line: 1,
};
const VALUE: ISymbolInfo = {
  name: "value",
  fullName: "value",
  id: "shifted.value@3:16",
  parentId: "shifted",
  kind: "parameter",
  type: "u32",
  line: 3,
  column: 16,
  visibleIn: span(3, 0, 6, 1),
  declarationExtent: span(3, 12, 3, 21),
};
const LOCAL_OFFSET: ISymbolInfo = {
  name: "offset",
  fullName: "offset",
  id: "shifted.offset@4:6",
  parentId: "shifted",
  kind: "local",
  type: "u32",
  line: 4,
  column: 6,
  visibleIn: span(3, 23, 6, 1),
  declarationExtent: span(4, 2, 4, 31),
};
const EXTRA_IN_IF: ISymbolInfo = {
  name: "extra",
  fullName: "extra",
  id: "total.extra@11:8",
  parentId: "total",
  kind: "local",
  type: "u32",
  line: 11,
  column: 8,
  visibleIn: span(10, 17, 13, 3),
  declarationExtent: span(11, 4, 11, 23),
};
const EXTRA_IN_ELSE: ISymbolInfo = {
  name: "extra",
  fullName: "extra",
  id: "total.extra@14:8",
  parentId: "total",
  kind: "local",
  type: "u32",
  line: 14,
  column: 8,
  visibleIn: span(13, 9, 16, 3),
  declarationExtent: span(14, 4, 14, 19),
};
const SYMBOLS = [
  GLOBAL_OFFSET,
  VALUE,
  LOCAL_OFFSET,
  EXTRA_IN_IF,
  EXTRA_IN_ELSE,
];

/** `findParameterOrLocal` at a 1-based line, as the comment above counts */
const at = (name: string, line: number, column: number) =>
  findParameterOrLocal(SYMBOLS, name, line - 1, column);

describe("findParameterOrLocal", () => {
  it("binds a use in the body to the parameter", () => {
    expect(at("value", 4, 25)).toBe(VALUE);
  });

  it("binds a use after the declaration to the local", () => {
    expect(at("offset", 5, 9)).toBe(LOCAL_OFFSET);
  });

  it("binds the declared name to its own declaration", () => {
    expect(at("offset", 4, 6)).toBe(LOCAL_OFFSET);
    expect(at("value", 3, 16)).toBe(VALUE);
  });

  it("does not bind a local inside its own initializer", () => {
    // `u32 offset <- offset + value;`: the second `offset` is the global
    expect(at("offset", 4, 16)).toBeUndefined();
  });

  it("does not bind a name outside the function", () => {
    expect(at("value", 8, 4)).toBeUndefined();
    expect(at("offset", 1, 4)).toBeUndefined();
  });

  it("keeps sibling blocks apart", () => {
    expect(at("extra", 12, 12)).toBe(EXTRA_IN_IF);
    expect(at("extra", 15, 12)).toBe(EXTRA_IN_ELSE);
  });

  it("does not bind a block's local after the block closes", () => {
    expect(at("extra", 17, 9)).toBeUndefined();
  });

  it("prefers the innermost frame when two frames declare the name", () => {
    const outer: ISymbolInfo = {
      ...EXTRA_IN_IF,
      id: "total.extra@9:6",
      line: 9,
      column: 6,
      visibleIn: span(8, 21, 18, 1),
      declarationExtent: span(9, 2, 9, 19),
    };

    expect(findParameterOrLocal([outer, EXTRA_IN_IF], "extra", 11, 12)).toBe(
      EXTRA_IN_IF,
    );
    expect(findParameterOrLocal([EXTRA_IN_IF, outer], "extra", 11, 12)).toBe(
      EXTRA_IN_IF,
    );
  });

  it("finds nothing among symbols an older cnx sends", () => {
    expect(findParameterOrLocal([GLOBAL_OFFSET], "offset", 4, 9)).toBe(
      undefined,
    );
  });
});

describe("isParameterOrLocal", () => {
  it("is true for a parameter and a local, and for nothing else", () => {
    expect(SYMBOLS.map(isParameterOrLocal)).toEqual([
      false,
      true,
      true,
      true,
      true,
    ]);
  });
});

describe("withoutParametersAndLocals", () => {
  it("keeps what a file declares for others to name", () => {
    expect(withoutParametersAndLocals(SYMBOLS)).toEqual([GLOBAL_OFFSET]);
  });
});
