import * as path from "node:path";
import { describe, expect, it } from "vitest";
import resolveServerBinary, {
  SERVER_INSTALL_HINT,
} from "../resolveServerBinary";

const WORKSPACE = path.join(path.sep, "work", "firmware");
const LOCAL_BIN = path.join(WORKSPACE, "node_modules", ".bin");

function search(
  overrides: Partial<Parameters<typeof resolveServerBinary>[0]> = {},
): Parameters<typeof resolveServerBinary>[0] {
  return {
    customPath: "",
    workspaceFolderPaths: [WORKSPACE],
    platform: "linux",
    fileExists: () => false,
    ...overrides,
  };
}

describe("resolveServerBinary", () => {
  it("falls back to the cnx command on PATH", () => {
    expect(resolveServerBinary(search())).toBe("cnx");
  });

  it("prefers the configured path when that file exists", () => {
    const customPath = path.join(path.sep, "opt", "cnx", "bin", "cnx.js");
    const found = resolveServerBinary(
      search({ customPath, fileExists: (file) => file === customPath }),
    );
    expect(found).toBe(customPath);
  });

  it("resolves a configured relative path to an absolute path", () => {
    const relative = path.join("tools", "cnx.cmd");
    const found = resolveServerBinary(
      search({ customPath: relative, fileExists: (file) => file === relative }),
    );
    expect(found).toBe(path.resolve(relative));
  });

  it("ignores a configured path that does not exist", () => {
    const found = resolveServerBinary(
      search({ customPath: path.join(path.sep, "missing", "cnx") }),
    );
    expect(found).toBe("cnx");
  });

  it("finds cnx in a workspace folder's node_modules", () => {
    const local = path.join(LOCAL_BIN, "cnx");
    const found = resolveServerBinary(
      search({ fileExists: (file) => file === local }),
    );
    expect(found).toBe(local);
  });

  it("looks for cnx.cmd on Windows", () => {
    const local = path.join(LOCAL_BIN, "cnx.cmd");
    const found = resolveServerBinary(
      search({ platform: "win32", fileExists: (file) => file === local }),
    );
    expect(found).toBe(local);
  });

  it("does not pick up the retired cnext binary", () => {
    const retired = path.join(LOCAL_BIN, "cnext");
    const found = resolveServerBinary(
      search({ fileExists: (file) => file === retired }),
    );
    expect(found).toBe("cnx");
  });
});

describe("SERVER_INSTALL_HINT", () => {
  it("names the package that ships the cnx command", () => {
    expect(SERVER_INSTALL_HINT).toContain("npm i -g @smeltworks/cnx");
  });
});
