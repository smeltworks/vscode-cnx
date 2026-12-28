/**
 * Shared symbol representation used by the server client, workspace index,
 * and IDE providers.
 */
export interface ISymbolInfo {
  /** Symbol name (e.g., "toggle", "DR_SET") */
  name: string;
  /** Full qualified name (e.g., "LED_toggle", "GPIO7_DR_SET") */
  fullName: string;
  /** Dot-path unique identifier (e.g. "LED.toggle") */
  id?: string;
  /** Dot-path parent identifier (e.g. "LED") */
  parentId?: string;
  /** Kind of symbol */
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
  /** Array size or bit width */
  size?: number;
  /** Source file path */
  sourceFile?: string;
  /** Source language */
  language?: string;
}
