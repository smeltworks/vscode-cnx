import { describe, expect, it } from "vitest";
import { buildServerSpawn } from "../serverSpawn";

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
      undefined,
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

  it("runs bare commands through cmd so PATHEXT finds .cmd", () => {
    expect(buildServerSpawn("cnx", "win32", "cmd.exe")).toEqual({
      command: "cmd.exe",
      args: ["/d", "/s", "/c", '""cnx" "--serve""'],
      windowsVerbatimArguments: true,
    });
  });

  it("starts .exe directly", () => {
    const executable = "C:\\Program Files\\cnx\\cnx.exe";
    expect(buildServerSpawn(executable, "win32", "cmd.exe")).toEqual({
      command: executable,
      args: ["--serve"],
      windowsVerbatimArguments: false,
    });
  });

  it("starts a TypeScript dev server through npx on Windows", () => {
    const launch = buildServerSpawn(
      "C:\\work\\cnx\\src\\cli\\index.ts",
      "win32",
      "cmd.exe",
    );
    expect(launch.args).toEqual([
      "/d",
      "/s",
      "/c",
      '""npx" "tsx" "C:\\work\\cnx\\src\\cli\\index.ts" "--serve""',
    ]);
  });
});
