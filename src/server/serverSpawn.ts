/**
 * How to start the cnx server process.
 *
 * Node cannot spawn a `.cmd` or `.bat` shim directly on Windows, and a bare
 * command name does not try the `.cmd` extension. Those go through
 * `cmd.exe /d /s /c` with every token quoted.
 */
import * as fs from "node:fs";
import * as path from "node:path";

interface IServerSpawn {
  command: string;
  args: string[];
  windowsVerbatimArguments: boolean;
  missing?: boolean;
}

function quoteCmdToken(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function findWindowsCommand(
  command: string,
  envPath: string,
  pathExt: string,
  fileExists: (filePath: string) => boolean,
): string | undefined {
  const extensions = /\.[^\\/]+$/.test(command)
    ? [""]
    : (pathExt || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  for (const directory of envPath.split(";")) {
    if (!directory) continue;
    const cleanDirectory = directory.trim().replace(/^"(.*)"$/, "$1");
    for (const extension of extensions) {
      const candidate = path.win32.join(cleanDirectory, command + extension);
      if (fileExists(candidate)) return candidate;
    }
  }
  return undefined;
}

/**
 * Build the spawn command and arguments for the server at `serverPath`.
 */
export function buildServerSpawn(
  serverPath: string,
  platform: NodeJS.Platform = process.platform,
  comspec: string | undefined = process.env.ComSpec,
  envPath: string = process.env.PATH ?? "",
  pathExt: string = process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD",
  fileExists: (filePath: string) => boolean = fs.existsSync,
): IServerSpawn {
  let command = serverPath;
  let args = ["--serve"];

  if (serverPath.endsWith(".ts")) {
    // Development mode: use tsx to run TypeScript
    command = "npx";
    args = ["tsx", serverPath, "--serve"];
  }

  if (platform === "win32" && !/[\\/]/.test(command)) {
    const resolved = findWindowsCommand(command, envPath, pathExt, fileExists);
    if (!resolved) {
      return {
        command,
        args,
        windowsVerbatimArguments: false,
        missing: true,
      };
    }
    command = resolved;
  }

  const isWindowsCommand =
    platform === "win32" &&
    !/\.(?:exe|com)$/i.test(command) &&
    (/\.(?:cmd|bat)$/i.test(command) || !/[\\/]/.test(command));
  if (!isWindowsCommand) {
    return {
      command,
      args,
      windowsVerbatimArguments: false,
    };
  }

  // `/s` strips the outer quotes, leaving the quoted executable and arguments
  const commandLine = `"${[command, ...args].map(quoteCmdToken).join(" ")}"`;
  return {
    command: comspec || "cmd.exe",
    args: ["/d", "/s", "/c", commandLine],
    windowsVerbatimArguments: true,
  };
}
