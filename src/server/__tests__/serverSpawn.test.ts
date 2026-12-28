import { EventEmitter } from "node:events";
import * as path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { buildServerSpawn, stopServerProcess } from "../serverSpawn";

const WINDOWS_PATH = "C:\\Windows;C:\\Tools";
const WINDOWS_PATH_EXT = ".exe;.cmd";

describe("buildServerSpawn", () => {
  it("starts the server directly off Windows", () => {
    expect(buildServerSpawn("/usr/local/bin/cnx", "linux", undefined)).toEqual({
      command: "/usr/local/bin/cnx",
      args: ["--serve"],
      windowsVerbatimArguments: false,
    });
  });

  it("runs a Windows .cmd shim through cmd.exe with the path quoted", () => {
    const launch = buildServerSpawn(
      "C:\\Program Files\\cnx\\cnx.cmd",
      "win32",
      "",
    );
    expect(launch.command).toBe("cmd.exe");
    expect(launch.windowsVerbatimArguments).toBe(true);
    expect(launch.args).toEqual([
      "/d",
      "/s",
      "/c",
      '""C:\\Program Files\\cnx\\cnx.cmd" "--serve""',
    ]);
  });

  it("quotes batch paths containing shell metacharacters and uses ComSpec", () => {
    const launch = buildServerSpawn(
      "C:\\Tools & More\\cnx.BAT",
      "win32",
      "C:\\Windows\\System32\\cmd.exe",
    );
    expect(launch.command).toBe("C:\\Windows\\System32\\cmd.exe");
    expect(launch.args).toEqual([
      "/d",
      "/s",
      "/c",
      '""C:\\Tools & More\\cnx.BAT" "--serve""',
    ]);
  });

  it("resolves a bare Windows command through PATH and PATHEXT", () => {
    const found = "C:\\Tools\\cnx.cmd";
    const launch = buildServerSpawn(
      "cnx",
      "win32",
      "cmd.exe",
      WINDOWS_PATH,
      WINDOWS_PATH_EXT,
      (candidate) => candidate === found,
    );
    expect(launch).toEqual({
      command: "cmd.exe",
      args: ["/d", "/s", "/c", '""C:\\Tools\\cnx.cmd" "--serve""'],
      windowsVerbatimArguments: true,
    });
  });

  it("reports a missing bare Windows command", () => {
    const launch = buildServerSpawn(
      "cnx",
      "win32",
      "cmd.exe",
      "C:\\Windows",
      WINDOWS_PATH_EXT,
      () => false,
    );
    expect(launch.missing).toBe(true);
  });

  it("escapes percent signs in Windows shim paths", () => {
    const launch = buildServerSpawn(
      "C:\\%CNX_LITERAL_DIR%\\cnx.cmd",
      "win32",
      "cmd.exe",
    );
    expect(launch.args).toEqual([
      "/d",
      "/s",
      "/c",
      '""C:\\%%cd:~,%CNX_LITERAL_DIR%%cd:~,%\\cnx.cmd" "--serve""',
    ]);
  });

  it("reads quoted PATH entries and commands with an extension", () => {
    const found = "C:\\Tools\\cnx.cmd";
    const launch = buildServerSpawn(
      "cnx.cmd",
      "win32",
      "cmd.exe",
      'C:\\Windows;"C:\\Tools"',
      WINDOWS_PATH_EXT,
      (candidate) => candidate === found,
    );
    expect(launch.args).toEqual([
      "/d",
      "/s",
      "/c",
      '""C:\\Tools\\cnx.cmd" "--serve""',
    ]);
  });

  it("resolves a bare Unix command through PATH", () => {
    const found = "/usr/local/bin/cnx";
    const launch = buildServerSpawn(
      "cnx",
      "linux",
      undefined,
      "/usr/bin:/usr/local/bin",
      undefined,
      (candidate) => candidate === found,
    );
    expect(launch).toEqual({
      command: found,
      args: ["--serve"],
      windowsVerbatimArguments: false,
    });
  });

  it("reports a missing bare Unix command", () => {
    const launch = buildServerSpawn(
      "cnx",
      "linux",
      undefined,
      "/usr/bin",
      undefined,
      () => false,
    );
    expect(launch.missing).toBe(true);
  });

  it("kills a Windows server tree through taskkill", () => {
    const server = {
      pid: 4321,
      kill: vi.fn(),
      removeAllListeners: vi.fn(),
    };
    const killer = new EventEmitter();
    const spawnProcess = vi.fn(() => killer);
    stopServerProcess(
      server,
      "win32",
      spawnProcess as unknown as typeof import("node:child_process").spawn,
      "D:\\Windows",
    );
    expect(server.removeAllListeners).toHaveBeenCalledWith("exit");
    expect(spawnProcess).toHaveBeenCalledWith(
      path.join("D:\\Windows", "System32", "taskkill.exe"),
      ["/pid", "4321", "/t", "/f"],
      { stdio: "ignore", windowsHide: true },
    );
    killer.emit("error", new Error("taskkill missing"));
    expect(server.kill).toHaveBeenCalled();
  });

  it("uses the default Windows root for taskkill", () => {
    const server = {
      pid: 99,
      kill: vi.fn(),
      removeAllListeners: vi.fn(),
    };
    const killer = new EventEmitter();
    const spawnProcess = vi.fn(() => killer);
    stopServerProcess(
      server,
      "win32",
      spawnProcess as unknown as typeof import("node:child_process").spawn,
      "",
    );
    expect(spawnProcess).toHaveBeenCalledWith(
      path.join("C:\\Windows", "System32", "taskkill.exe"),
      ["/pid", "99", "/t", "/f"],
      { stdio: "ignore", windowsHide: true },
    );
  });

  it("kills the server directly without a Windows pid", () => {
    const server = {
      kill: vi.fn(),
      removeAllListeners: vi.fn(),
    };
    stopServerProcess(server, "linux");
    expect(server.kill).toHaveBeenCalled();
  });

  it("starts .exe directly", () => {
    const executable = "C:\\Program Files\\cnx\\cnx.exe";
    expect(buildServerSpawn(executable, "win32", "cmd.exe")).toEqual({
      command: executable,
      args: ["--serve"],
      windowsVerbatimArguments: false,
    });
  });

  it("resolves and starts a TypeScript dev server through npx on Windows", () => {
    const npx = "C:\\Program Files\\nodejs\\npx.cmd";
    const launch = buildServerSpawn(
      "C:\\work\\cnx\\src\\cli\\index.ts",
      "win32",
      "cmd.exe",
      "C:\\Program Files\\nodejs",
      WINDOWS_PATH_EXT,
      (candidate) => candidate === npx,
    );
    expect(launch.args).toEqual([
      "/d",
      "/s",
      "/c",
      '""C:\\Program Files\\nodejs\\npx.cmd" "tsx" "C:\\work\\cnx\\src\\cli\\index.ts" "--serve""',
    ]);
  });
});
