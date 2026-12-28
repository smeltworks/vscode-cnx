import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import CnxServerClient from "../CnxServerClient";
import { SERVER_INSTALL_HINT } from "../resolveServerBinary";

const resolver = vi.hoisted(() => ({
  binary: "",
  missing: false,
}));

vi.mock("../resolveServerBinary", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../resolveServerBinary")>()),
  default: () => resolver.binary,
}));

vi.mock("../serverSpawn", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../serverSpawn")>();
  return {
    ...actual,
    buildServerSpawn: (...args: Parameters<typeof actual.buildServerSpawn>) =>
      resolver.missing
        ? {
            command: args[0],
            args: ["--serve"],
            windowsVerbatimArguments: false,
            missing: true,
          }
        : actual.buildServerSpawn(...args),
  };
});

resolver.binary = path.join(os.tmpdir(), "no-cnx-installed-here", "cnx");

describe("CnxServerClient without a cnx command", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("tells the user how to install cnx", async () => {
    const warning = vi.spyOn(vscode.window, "showWarningMessage");
    const client = new CnxServerClient({
      appendLine: () => {},
    } as unknown as vscode.OutputChannel);

    const started = await client.start();

    expect(started).toBe(false);
    expect(warning).toHaveBeenCalledWith(SERVER_INSTALL_HINT);
  });

  it("tells the user how to install when the bare cnx fallback is missing", async () => {
    resolver.binary = "cnx";
    const warning = vi.spyOn(vscode.window, "showWarningMessage");
    const savedPath = process.env.PATH;
    process.env.PATH = "";
    try {
      const client = new CnxServerClient({
        appendLine: () => {},
      } as unknown as vscode.OutputChannel);

      expect(await client.start()).toBe(false);
    } finally {
      process.env.PATH = savedPath;
      resolver.binary = path.join(os.tmpdir(), "no-cnx-installed-here", "cnx");
    }

    expect(warning).toHaveBeenCalledWith(SERVER_INSTALL_HINT);
  });

  it("tells the user when the Windows shim cannot be resolved", async () => {
    resolver.missing = true;
    const warning = vi.spyOn(vscode.window, "showWarningMessage");
    try {
      const client = new CnxServerClient({
        appendLine: () => {},
      } as unknown as vscode.OutputChannel);

      expect(await client.start()).toBe(false);
    } finally {
      resolver.missing = false;
    }

    expect(warning).toHaveBeenCalledWith(SERVER_INSTALL_HINT);
  });

  it("tells the user the same when no folder is open", async () => {
    // The editor has no list of folders then, not an empty one
    const { workspace } = vscode as unknown as {
      workspace: { workspaceFolders: unknown };
    };
    const folders = workspace.workspaceFolders;
    workspace.workspaceFolders = undefined;
    const warning = vi.spyOn(vscode.window, "showWarningMessage");
    const logged: string[] = [];
    const client = new CnxServerClient({
      appendLine: (line: string) => logged.push(line),
    } as unknown as vscode.OutputChannel);

    try {
      expect(await client.start()).toBe(false);
    } finally {
      workspace.workspaceFolders = folders;
    }

    expect(warning).toHaveBeenCalledWith(SERVER_INSTALL_HINT);
    expect(logged).toContain(SERVER_INSTALL_HINT);
  });
});
