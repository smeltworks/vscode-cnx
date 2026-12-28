/**
 * Workspace Symbol Index Types
 * Shared types for workspace-wide symbol indexing
 */

import type { ISymbolInfo } from "../types/symbolInfo";

export type { ISymbolInfo } from "../types/symbolInfo";

/**
 * Cache entry for a parsed file
 */
export interface ICacheEntry {
  /** File URI as string */
  uri: string;
  /** Symbols extracted from this file */
  symbols: ISymbolInfo[];
  /** File modification time (for staleness detection) */
  mtime: number;
  /** Files this file includes (for dependency tracking - Phase 2) */
  dependencies: string[];
  /** Whether the file had parse errors */
  hasErrors: boolean;
}

/**
 * Workspace configuration for symbol indexing
 */
export interface IWorkspaceConfig {
  /** Include paths for "header.h" resolution */
  localIncludePaths: string[];
  /** SDK include paths for system/SDK headers */
  sdkIncludePaths: string[];
  /** Patterns to exclude from indexing */
  excludePatterns: string[];
  /** Maximum file size to index (KB) */
  maxFileSizeKb: number;
  /** Whether background indexing is enabled */
  enableBackgroundIndexing: boolean;
}

/**
 * Default workspace configuration
 */
export const DEFAULT_WORKSPACE_CONFIG: IWorkspaceConfig = {
  localIncludePaths: [],
  sdkIncludePaths: [],
  excludePatterns: ["**/node_modules/**", "**/.git/**"],
  maxFileSizeKb: 500,
  enableBackgroundIndexing: true,
};
