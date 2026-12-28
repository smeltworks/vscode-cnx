import * as path from "node:path";

/**
 * What the user is told when no cnx transpiler answers
 */
export const SERVER_INSTALL_HINT =
  "cnx server not found. Install with: npm i -g @smeltworks/cnx";

/**
 * Where to look for the cnx transpiler
 */
interface IServerBinarySearch {
  /** The `serverPath` setting; empty when unset */
  customPath: string;
  /** File system paths of the open workspace folders */
  workspaceFolderPaths: readonly string[];
  platform: NodeJS.Platform;
  fileExists: (filePath: string) => boolean;
}

/**
 * Find the cnx transpiler: the configured path, then a workspace folder's
 * node_modules, then the `cnx` command on PATH.
 */
function resolveServerBinary(search: IServerBinarySearch): string {
  if (search.customPath && search.fileExists(search.customPath)) {
    return path.isAbsolute(search.customPath)
      ? search.customPath
      : path.resolve(search.customPath);
  }

  const binaryName = search.platform === "win32" ? "cnx.cmd" : "cnx";
  for (const folderPath of search.workspaceFolderPaths) {
    const localPath = path.join(folderPath, "node_modules", ".bin", binaryName);
    if (search.fileExists(localPath)) {
      return localPath;
    }
  }

  // Spawning reports it when the command is not on PATH
  return "cnx";
}

export default resolveServerBinary;
