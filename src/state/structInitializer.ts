/**
 * Where a struct initializer's label is written: which variable the
 * initializer is for, and through which outer labels.
 *
 * This reads the shape of the text only (braces, `<-`, `:`). What a name in
 * the result refers to is the symbols' business, not this file's.
 */
import { blankNonCode, isWordChar } from "./utils";

/** The variable a struct initializer is for, as a chain of names */
interface IInitializerTarget {
  /**
   * The names that lead to the initialized struct: the target of the `<-`
   * (`["chosen"]`, `["global", "settings"]`), then the label of each outer
   * initializer (`["chosen", "limits"]`). Empty when the target is not a
   * chain of names, such as an array element.
   */
  chain: string[];
  /** The line of the chain's first name, counted from 0 */
  line: number;
  /** The column of the chain's first name, counted from 0 */
  character: number;
}

const WHITESPACE = new Set([" ", "\t", "\r", "\n"]);

/** The index of the last character before `index` that is not whitespace, or -1 */
function lastCodeBefore(code: string, index: number): number {
  let position = index - 1;
  while (position >= 0 && WHITESPACE.has(code[position])) position--;
  return position;
}

/** The index of the first character from `index` on that is not whitespace */
function firstCodeFrom(code: string, index: number): number {
  let position = index;
  while (position < code.length && WHITESPACE.has(code[position])) position++;
  return position;
}

/** The index of the `{` that opens the braces around `index`, or -1 */
function enclosingBrace(code: string, index: number): number {
  let closed = 0;
  for (let position = index - 1; position >= 0; position--) {
    if (code[position] === "}") {
      closed++;
    } else if (code[position] === "{") {
      if (closed === 0) return position;
      closed--;
    }
  }
  return -1;
}

/** Where the word that ends at `end` starts */
function wordStartBefore(code: string, end: number): number {
  let start = end;
  while (start > 0 && isWordChar(code.codePointAt(start - 1)!)) start--;
  return start;
}

/** A target whose first name starts at `start` */
function targetAt(
  code: string,
  chain: string[],
  start: number,
): IInitializerTarget {
  const lineStart = code.lastIndexOf("\n", start - 1) + 1;
  return {
    chain,
    line: code.substring(0, lineStart).split("\n").length - 1,
    character: start - lineStart,
  };
}

/**
 * The chain of names that ends just before the `<-` at `arrow`. Whitespace
 * may stand on either side of a dot, as cnx allows: `this .settings`.
 */
function assignedChain(code: string, arrow: number): IInitializerTarget {
  const names: string[] = [];
  let end = lastCodeBefore(code, arrow) + 1;
  let start = wordStartBefore(code, end);
  while (start < end) {
    names.unshift(code.substring(start, end));
    const dot = lastCodeBefore(code, start);
    if (code[dot] !== ".") return targetAt(code, names, start);
    end = lastCodeBefore(code, dot) + 1;
    start = wordStartBefore(code, end);
  }
  // Not a chain of names, such as an array's element
  return targetAt(code, [], start);
}

/** The target of the initializer whose `{` is at `brace` */
function targetOfBrace(
  code: string,
  brace: number,
): IInitializerTarget | undefined {
  const last = lastCodeBefore(code, brace);

  // `target <- {`
  if (code[last] === "-" && code[last - 1] === "<") {
    return assignedChain(code, last - 1);
  }

  // `label: {` is a struct inside a struct: the outer label's field type
  if (code[last] !== ":") return undefined;
  const labelEnd = lastCodeBefore(code, last) + 1;
  const labelStart = wordStartBefore(code, labelEnd);
  const outer = targetOfLabel(code, labelStart, labelEnd);
  if (!outer) return undefined;
  const chain =
    outer.chain.length === 0
      ? []
      : [...outer.chain, code.substring(labelStart, labelEnd)];
  return { ...outer, chain };
}

/** The target of the initializer that the word from `start` to `end` labels */
function targetOfLabel(
  code: string,
  start: number,
  end: number,
): IInitializerTarget | undefined {
  // Only a label, not a value: `{label: value, label: value}`
  if (start === end || code[firstCodeFrom(code, end)] !== ":") return undefined;
  const before = code[lastCodeBefore(code, start)];
  if (before !== "{" && before !== ",") return undefined;

  const brace = enclosingBrace(code, start);
  return brace < 0 ? undefined : targetOfBrace(code, brace);
}

/**
 * The target of the struct initializer whose field label is the word at the
 * cursor, such as `speed` in `Motor.Config settings <- {speed: 10};`. The
 * initializer may run over several lines and stand inside another one.
 *
 * Undefined when the word is not such a label: a value, a register member,
 * or anything outside an initializer.
 */
export function findInitializerTarget(
  source: string,
  cursorLine: number,
  wordStart: number,
  wordLength: number,
): IInitializerTarget | undefined {
  const code = blankNonCode(source);
  let lineStart = 0;
  for (let line = 0; line < cursorLine; line++) {
    const lineEnd = code.indexOf("\n", lineStart);
    if (lineEnd < 0) return undefined;
    lineStart = lineEnd + 1;
  }
  const start = lineStart + wordStart;
  return targetOfLabel(code, start, start + wordLength);
}

/**
 * Whether the word that ends at `wordEnd` stands where a type goes: another
 * name follows it, as in `Config settings`. A value is followed by an
 * operator or punctuation, never by a name.
 */
export function isFollowedByName(lineText: string, wordEnd: number): boolean {
  let position = wordEnd;
  while (lineText[position] === " " || lineText[position] === "\t") position++;
  if (position === wordEnd) return false;
  const next = lineText.codePointAt(position);
  const isDigit = next !== undefined && next >= 48 && next <= 57;
  return next !== undefined && isWordChar(next) && !isDigit;
}
