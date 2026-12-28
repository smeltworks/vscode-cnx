/**
 * Reads the target catalog shipped with the installed cnx compiler.
 *
 * The catalog (`targets/targets.cnx`) is the only list of targets and target
 * description fields (ADR-049), so pragma completions read it from the
 * compiler installation instead of copying it.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";

interface ITargetCatalog {
  /** Pragma keys accepted after `#pragma` */
  pragmaKeys: string[];
  /** Target names accepted after `#pragma target`, including `host` when available */
  targetNames: string[];
}

/** TargetDescription fields that are metadata, not inline pragma keys */
const NON_PRAGMA_FIELDS = new Set([
  "name",
  "toolchain_triple",
  "toolchain_cpu",
  "host_platform",
]);

interface ICatalogSearch {
  customPath: string;
  workspaceFolderPaths: readonly string[];
  platform: NodeJS.Platform;
  envPath: string;
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

/** Parse a target catalog's schema fields and target names */
export function parseTargetCatalog(
  source: string,
  hostPlatform = `${process.platform}-${process.arch}`,
): ITargetCatalog {
  const struct = /\bstruct\s+TargetDescription\s*\{([\s\S]*?)\}/.exec(source);
  const fields: string[] = [];
  if (struct) {
    const memberPattern =
      /^\s*[A-Za-z_][A-Za-z0-9_]*(?:<[^>\n]+>)?\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:\[[^\]\n]*\])?\s*;/gm;
    for (const match of struct[1].matchAll(memberPattern)) {
      fields.push(match[1]);
    }
  }
  const pragmaKeys = [
    "target",
    ...unique(fields.filter((field) => !NON_PRAGMA_FIELDS.has(field))),
  ];

  const descriptions: string[] = [];
  const aliases: string[] = [];
  let hasHostRow = false;
  const entryPattern =
    /\b(TargetDescription|TargetAlias)\s+[A-Za-z_][A-Za-z0-9_]*\s*<-\s*\{([\s\S]*?)\}\s*;/g;
  for (const entry of source.matchAll(entryPattern)) {
    const kind = entry[1];
    const body = entry[2];
    const name = /\bname\s*:\s*"([^"]+)"/.exec(body)?.[1];
    if (name) {
      (kind === "TargetDescription" ? descriptions : aliases).push(name);
    }
    if (/\bhost_platform\s*:\s*"([^"]*)"/.exec(body)?.[1] === hostPlatform) {
      hasHostRow = true;
    }
  }
  const targetNames = [...descriptions, ...aliases];
  if (hasHostRow) {
    targetNames.push("host");
  }

  return { pragmaKeys, targetNames: unique(targetNames) };
}

function realpath(filePath: string): string {
  try {
    return fs.realpathSync(filePath);
  } catch {
    return filePath;
  }
}

function catalogNearBinary(binaryPath: string): string | undefined {
  const roots = new Set<string>();
  for (const candidate of [binaryPath, realpath(binaryPath)]) {
    let directory = path.dirname(candidate);
    for (let depth = 0; depth < 4; depth++) {
      roots.add(directory);
      const parent = path.dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
  }

  for (const root of roots) {
    for (const catalog of [
      path.resolve(root, "targets", "targets.cnx"),
      path.resolve(
        root,
        "node_modules",
        "@smeltworks",
        "cnx",
        "targets",
        "targets.cnx",
      ),
    ]) {
      if (fs.existsSync(catalog)) return catalog;
    }
  }
  return undefined;
}

/** Find the installed compiler's target catalog */
export function findTargetCatalogPath(
  search: ICatalogSearch,
): string | undefined {
  if (search.customPath) {
    const catalog = catalogNearBinary(search.customPath);
    if (catalog) return catalog;
  }

  const commandNames =
    search.platform === "win32" ? ["cnx.cmd", "cnx.exe", "cnx"] : ["cnx"];
  for (const folder of search.workspaceFolderPaths) {
    const localCatalog = path.resolve(
      folder,
      "node_modules",
      "@smeltworks",
      "cnx",
      "targets",
      "targets.cnx",
    );
    if (fs.existsSync(localCatalog)) return localCatalog;

    for (const command of commandNames) {
      const binaryPath = path.join(folder, "node_modules", ".bin", command);
      if (!fs.existsSync(binaryPath)) continue;
      const catalog = catalogNearBinary(binaryPath);
      if (catalog) return catalog;
    }
  }

  for (const directory of search.envPath.split(path.delimiter)) {
    if (!directory) continue;
    for (const command of commandNames) {
      const binaryPath = path.join(directory, command);
      if (!fs.existsSync(binaryPath)) continue;
      const catalog = catalogNearBinary(binaryPath);
      if (catalog) return catalog;
    }
  }
  return undefined;
}

/** Read the installed compiler's target catalog, or empty lists if unavailable */
export function loadTargetCatalog(): ITargetCatalog {
  const config = vscode.workspace.getConfiguration("cnx");
  const catalogPath = findTargetCatalogPath({
    customPath: config.get<string>("serverPath", ""),
    workspaceFolderPaths: (vscode.workspace.workspaceFolders ?? []).map(
      (folder) => folder.uri.fsPath,
    ),
    platform: process.platform,
    envPath: process.env.PATH ?? "",
  });
  if (!catalogPath) {
    return { pragmaKeys: [], targetNames: [] };
  }
  try {
    return parseTargetCatalog(fs.readFileSync(catalogPath, "utf8"));
  } catch {
    return { pragmaKeys: [], targetNames: [] };
  }
}
