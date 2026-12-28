/**
 * How to start the cnx server process.
 *
 * Node cannot spawn a `.cmd` or `.bat` shim directly on Windows, and a bare
 * command name does not try the `.cmd` extension. Those go through
 * `cmd.exe /d /s /c` with every token quoted.
 */
interface IServerSpawn {
  command: string;
  args: string[];
  windowsVerbatimArguments: boolean;
}

function quoteCmdToken(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

/**
 * Build the spawn command and arguments for the server at `serverPath`.
 */
export function buildServerSpawn(
  serverPath: string,
  platform: NodeJS.Platform = process.platform,
  comspec: string | undefined = process.env.ComSpec,
): IServerSpawn {
  let command = serverPath;
  let args = ["--serve"];

  if (serverPath.endsWith(".ts")) {
    // Development mode: use tsx to run TypeScript
    command = "npx";
    args = ["tsx", serverPath, "--serve"];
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
