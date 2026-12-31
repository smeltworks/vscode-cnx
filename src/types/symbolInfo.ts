import type { ISourceSpan } from "./sourceSpan";

/**
 * Shared symbol representation used by the server client, workspace index,
 * and IDE providers.
 */
export interface ISymbolInfo {
  /** Symbol name (e.g., "toggle", "DR_SET") */
  name: string;
  /** Full qualified name (e.g., "LED_toggle", "GPIO7_DR_SET") */
  fullName: string;
  /**
   * Dot-path unique identifier (e.g. "LED.toggle"). A parameter or local adds
   * where it is declared: "doubled.level@5:16".
   */
  id?: string;
  /**
   * Dot-path parent identifier (e.g. "LED"). A parameter or local's parent is
   * the function that declares it.
   */
  parentId?: string;
  /** Kind of symbol. "parameter" and "local" come from cnx 0.5.1 on. */
  kind: string;
  /** Type of the symbol (e.g., "void", "u32") */
  type?: string;
  /** Parent namespace/class/register name */
  parent?: string;
  /** Function signature (e.g., "void toggle()") */
  signature?: string;
  /** Access modifier for register members */
  accessModifier?: string;
  /** Line number in source (1-based), when known */
  line?: number;
  /** Column of the symbol's name (0-based): a parameter or local has one */
  column?: number;
  /**
   * A parameter or local's lexical frame: where its name can be used. Frames
   * beside each other do not overlap, and a frame inside another lies within it.
   */
  visibleIn?: ISourceSpan;
  /**
   * A parameter or local's whole declaration, initializer included. The name
   * binds once this closes, so its own initializer does not see it.
   */
  declarationExtent?: ISourceSpan;
  /** Array size or bit width */
  size?: number;
  /** Source file path */
  sourceFile?: string;
  /** Source language */
  language?: string;
}
