import { describe, expect, it } from "vitest";
import { buildServerSpawn } from "../serverSpawn";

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
