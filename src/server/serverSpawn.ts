/**
 * How to start the cnx server process.
 *
 * Node cannot spawn a `.cmd` or `.bat` shim directly on Windows, and a bare
 * command name does not try the `.cmd` extension. Those go through
 * `cmd.exe /d /s /c` with every token quoted.
 */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

interface IServerSpawn {
  command: string;
  args: string[];
  windowsVerbatimArguments: boolean;
  missing?: boolean;
}

function quoteCmdToken(value: string): string {
  // cmd.exe expands %VAR% even inside quotes; this no-op expansion keeps `%`
  const escaped = value.replace(/%/g, "%%cd:~,%").replace(/"/g, '""');
  return `"${escaped}"`;
}

function hasPathSeparator(command: string): boolean {
  return command.includes("\\") || command.includes("/");
}

function hasExtension(command: string): boolean {
  const separator = Math.max(
    command.lastIndexOf("\\"),
    command.lastIndexOf("/"),
  );
  return command.indexOf(".", separator + 1) !== -1;
}

function unquotePathEntry(directory: string): string {
  const trimmed = directory.trim();
  return trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
    ? trimmed.slice(1, -1)
    : trimmed;
}

function findWindowsCommand(
  command: string,
  envPath: string,
  pathExt: string,
  fileExists: (filePath: string) => boolean,
): string | undefined {
  const extensions = hasExtension(command)
    ? [""]
    : (pathExt || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  for (const directory of envPath.split(";")) {
    if (!directory) continue;
    const cleanDirectory = unquotePathEntry(directory);
    for (const extension of extensions) {
      const candidate = path.win32.join(cleanDirectory, command + extension);
      if (fileExists(candidate)) return candidate;
    }
  }
  return undefined;
}

function findUnixCommand(
  command: string,
  envPath: string,
  fileExists: (filePath: string) => boolean,
): string | undefined {
  for (const directory of envPath.split(":")) {
    if (!directory) continue;
    const candidate = path.posix.join(directory, command);
    if (fileExists(candidate)) return candidate;
  }
  return undefined;
}

/**
 * Stop a server process. On Windows a `.cmd` shim runs the real server as a
 * child of cmd.exe, so kill the whole tree with taskkill.
 */
export function stopServerProcess(
  server: Pick<ChildProcess, "pid" | "kill" | "removeAllListeners">,
  platform: NodeJS.Platform = process.platform,
  spawnProcess: typeof spawn = spawn,
  systemRoot: string | undefined = process.env.SystemRoot,
): void {
  server.removeAllListeners("exit");
  if (platform === "win32" && server.pid) {
    const taskkill = path.join(
      systemRoot || "C:\\Windows",
      "System32",
      "taskkill.exe",
    );
    const killer = spawnProcess(
      taskkill,
      ["/pid", String(server.pid), "/t", "/f"],
      {
        stdio: "ignore",
        windowsHide: true,
      },
    );
    killer.on("error", () => server.kill());
    return;
  }
  server.kill();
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

  if (!hasPathSeparator(command)) {
    const resolved =
      platform === "win32"
        ? findWindowsCommand(command, envPath, pathExt, fileExists)
        : findUnixCommand(command, envPath, fileExists);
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
