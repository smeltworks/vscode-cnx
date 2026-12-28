/**
 * The client against a stand-in server that can be told to misbehave.
 * The stand-in is a real child process speaking the server's line protocol.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import CnxServerClient from "../CnxServerClient";

const editor = vscode as unknown as typeof import("../../__mocks__/vscode");

const standIn = vi.hoisted(() => ({ path: "" }));

vi.mock("../resolveServerBinary", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../resolveServerBinary")>()),
  default: () => standIn.path,
}));

/**
 * A request's `source` tells the stand-in what to do with it. When the file
 * named by STAND_IN_ONE_LIFE exists at startup, the stand-in dies at once.
 * It writes its process id to the file STAND_IN_PROCESS_ID_FILE names, and
 * with STAND_IN_IGNORES_SHUTDOWN set it neither answers a shutdown nor exits.
 */
const STAND_IN_SERVER = `#!/usr/bin/env node
const fs = require("node:fs");
const readline = require("node:readline");

const requestLog = process.env.STAND_IN_REQUEST_LOG;
const oneLife = process.env.STAND_IN_ONE_LIFE;
const processIdFile = process.env.STAND_IN_PROCESS_ID_FILE;
if (processIdFile) fs.writeFileSync(processIdFile, String(process.pid));
if (oneLife) {
  if (fs.existsSync(oneLife)) process.exit(1);
  fs.writeFileSync(oneLife, "used");
}

const send = (text) => process.stdout.write(text + "\\n");
const reply = (id, body) => send(JSON.stringify({ id, ...body }));

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (requestLog) {
    fs.appendFileSync(requestLog, method + "\\n");
    return undefined;
  }
  if (method === "getVersion") return reply(id, { result: { version: "9.9.9" } });
  if (method === "shutdown") {
    if (process.env.STAND_IN_IGNORES_SHUTDOWN) return undefined;
    reply(id, { result: { success: true } });
    return process.exit(0);
  }
  switch (params.source) {
    case "fail":
      return reply(id, { error: { code: -32000, message: "no such header" } });
    case "silent":
      return undefined;
    case "crash":
      return process.exit(1);
    case "noise":
      send("not json");
      reply(id + 1000, { result: {} });
      return reply(id, { result: { echo: params } });
    case "complain":
      process.stderr.write("deprecated flag\\n");
      return reply(id, { result: { echo: params } });
    default:
      return reply(id, { result: { echo: params } });
  }
});
`;

describe("CnxServerClient lifecycle", () => {
  let folder: string;
  let client: CnxServerClient;
  let logged: string[];

  const logOf = (): string => logged.join("\n");

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "cnx-stand-in-"));
    if (process.platform === "win32") {
      const script = path.join(folder, "cnx-stand-in.js");
      fs.writeFileSync(script, STAND_IN_SERVER);
      standIn.path = path.join(folder, "cnx.cmd");
      fs.writeFileSync(
        standIn.path,
        `@echo off\r\n"${process.execPath}" "%~dp0${path.basename(script)}" %*\r\n`,
      );
    } else {
      standIn.path = path.join(folder, "cnx");
      fs.writeFileSync(standIn.path, STAND_IN_SERVER, { mode: 0o755 });
    }

    logged = [];
    client = new CnxServerClient({
      ...editor.createMockOutputChannel(),
      appendLine: (line: string) => logged.push(line),
    } as unknown as vscode.OutputChannel);
  });

  afterEach(async () => {
    await client.stop();
    delete process.env.STAND_IN_ONE_LIFE;
    delete process.env.STAND_IN_REQUEST_LOG;
    delete process.env.STAND_IN_PROCESS_ID_FILE;
    delete process.env.STAND_IN_IGNORES_SHUTDOWN;
    delete process.env.CNX_LITERAL_DIR;
    vi.restoreAllMocks();
    fs.rmSync(folder, { recursive: true, force: true });
  });

  it("refuses a request before the server is started", async () => {
    await expect(client.transpile("u32 x <- 1;")).rejects.toThrow(
      "Server not running",
    );
    expect(await client.getVersion()).toBeNull();
    expect(await client.initialize("/work")).toBe(false);
  });

  it.runIf(process.platform === "win32")(
    "starts a Windows shim under a directory with literal percent signs",
    async () => {
      process.env.CNX_LITERAL_DIR = "expanded-away";
      const shimFolder = path.join(folder, "%CNX_LITERAL_DIR%");
      fs.mkdirSync(shimFolder, { recursive: true });
      const script = path.join(shimFolder, "cnx-stand-in.js");
      fs.writeFileSync(script, STAND_IN_SERVER);
      standIn.path = path.join(shimFolder, "cnx.cmd");
      fs.writeFileSync(
        standIn.path,
        `@echo off\r\n"${process.execPath}" "%~dp0${path.basename(script)}" %*\r\n`,
      );

      expect(await client.start()).toBe(true);
      expect(client.isRunning()).toBe(true);
    },
  );

  it("starts once, however often it is asked", async () => {
    expect(await client.start()).toBe(true);
    expect(await client.start()).toBe(true);

    expect(logged.filter((line) => line.startsWith("Starting"))).toHaveLength(
      1,
    );
  });

  it("sends the source and file path, and returns the server's result", async () => {
    await client.start();

    const result = await client.parseCHeader("int add(int a);", "/work/a.h");

    expect(result).toEqual({
      echo: { source: "int add(int a);", filePath: "/work/a.h" },
    });
  });

  it("leaves the file path out when there is none", async () => {
    await client.start();

    expect(await client.parseCHeader("int add(int a);")).toEqual({
      echo: { source: "int add(int a);" },
    });
  });

  it("rejects a request the server answers with an error", async () => {
    await client.start();

    await expect(client.parseCHeader("fail")).rejects.toThrow("no such header");
  });

  it("gives up on a request the server never answers", async () => {
    await client.start();
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      ...vscode.workspace.getConfiguration(),
      get: <T>(key: string, fallback?: T) =>
        key === "serverTimeout" ? (50 as T) : fallback,
    });

    await expect(client.parseCHeader("silent")).rejects.toThrow(
      "Request parseCHeader timed out after 50ms",
    );
  });

  it("logs output it cannot read and answers to requests it never made", async () => {
    await client.start();

    const result = await client.parseCHeader("noise");

    expect(result).toEqual({ echo: { source: "noise" } });
    expect(logOf()).toContain("Failed to parse response: not json");
    expect(logOf()).toContain("Received response for unknown request");
  });

  it("logs what the server writes to stderr", async () => {
    await client.start();

    await client.parseCHeader("complain");

    await vi.waitFor(() =>
      expect(logOf()).toContain("[server stderr] deprecated flag"),
    );
  });

  it("stops the server", async () => {
    await client.start();
    expect(client.isRunning()).toBe(true);

    await client.stop();

    expect(client.isRunning()).toBe(false);
    await expect(client.parseCHeader("int x;")).rejects.toThrow(
      "Server not running",
    );
  });

  it("kills a server that ignores the request to shut down", async () => {
    const processIdFile = path.join(folder, "process-id");
    process.env.STAND_IN_PROCESS_ID_FILE = processIdFile;
    process.env.STAND_IN_IGNORES_SHUTDOWN = "yes";
    await client.start();
    const processId = Number(fs.readFileSync(processIdFile, "utf-8"));
    const isAlive = (): boolean => {
      try {
        return process.kill(processId, 0);
      } catch {
        return false;
      }
    };
    expect(isAlive()).toBe(true);

    // The editor waits for this on shutdown: a request's own timeout, thirty
    // seconds unless set, is far too long for it
    const asked = Date.now();
    await client.stop();

    expect(Date.now() - asked).toBeLessThan(2000);
    expect(client.isRunning()).toBe(false);
    await vi.waitFor(() => expect(isAlive()).toBe(false));
  });

  it("does not restart a crashed server once it has been stopped", async () => {
    await client.start();
    await expect(client.parseCHeader("crash")).rejects.toThrow(
      "Server stopped",
    );

    await client.stop();
    // Longer than the wait before a restart
    await new Promise((resolve) => setTimeout(resolve, 1400));

    expect(client.isRunning()).toBe(false);
    expect(logged.filter((line) => line.startsWith("Starting"))).toHaveLength(
      1,
    );
  });

  it("says why when the server cannot be spawned, and starts once it can", async () => {
    const working = standIn.path;
    // No file name holds a null byte, so spawn throws instead of failing later
    standIn.path = "cnx\0";

    expect(await client.start()).toBe(false);
    expect(logOf()).toContain("Failed to start server:");
    expect(client.isRunning()).toBe(false);

    standIn.path = working;
    expect(await client.start()).toBe(true);
    expect(client.isRunning()).toBe(true);
  });

  it("kills a server that never answers, without asking it to shut down", async () => {
    // Asking would wait out a second timeout before the editor can go on
    const requestLog = path.join(folder, "requests");
    process.env.STAND_IN_REQUEST_LOG = requestLog;
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      ...vscode.workspace.getConfiguration(),
      get: <T>(key: string, fallback?: T) =>
        key === "serverTimeout" ? (200 as T) : fallback,
    });

    expect(await client.start()).toBe(false);

    expect(client.isRunning()).toBe(false);
    expect(fs.readFileSync(requestLog, "utf-8")).toBe("getVersion\n");

    // The client's own kill is not a crash, so nothing restarts the server
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(logOf()).not.toContain("Attempting to restart server...");
  });

  it("restarts a server that crashes", async () => {
    await client.start();

    await expect(client.parseCHeader("crash")).rejects.toThrow(
      "Server stopped",
    );

    await vi.waitFor(
      async () => expect(await client.getVersion()).toBe("9.9.9"),
      { timeout: 5000, interval: 100 },
    );
    expect(logOf()).toContain("Attempting to restart server...");
  });

  it("tells the user when the restarted server dies too", async () => {
    const crashed = vi.spyOn(vscode.window, "showErrorMessage");
    process.env.STAND_IN_ONE_LIFE = path.join(folder, "one-life");
    await client.start();

    await expect(client.parseCHeader("crash")).rejects.toThrow(
      "Server stopped",
    );

    await vi.waitFor(
      () =>
        expect(crashed).toHaveBeenCalledWith(
          expect.stringContaining("server crashed"),
        ),
      { timeout: 5000, interval: 100 },
    );
    expect(client.isRunning()).toBe(false);
  });
});
