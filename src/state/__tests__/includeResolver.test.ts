import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as path from "node:path";
import * as os from "node:os";
import * as fs from "node:fs";

// Mock vscode module before importing IncludeResolver
vi.mock("vscode", () => ({
  workspace: {
    getConfiguration: () => ({
      get: () => [],
    }),
  },
}));

import IncludeResolver from "../IncludeResolver";

describe("IncludeResolver path boundary validation", () => {
  let tmpDir: string;
  let srcDir: string;
  let includeDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cnx-test-"));
    srcDir = path.join(tmpDir, "src");
    includeDir = path.join(tmpDir, "include");
    fs.mkdirSync(srcDir, { recursive: true });
    fs.mkdirSync(includeDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true });
  });

  it("blocks path traversal that escapes workspace root", () => {
    // Create a file outside workspace to prove it exists but should be blocked
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "cnx-outside-"));
    const outsideFile = path.join(outsideDir, "secret.h");
    fs.writeFileSync(outsideFile, "// secret");

    // Create a file inside the workspace for the fromFile parameter
    const fromFile = path.join(srcDir, "main.cnx");
    fs.writeFileSync(fromFile, "");

    const resolver = new IncludeResolver({
      workspaceRoot: tmpDir,
      localIncludePaths: [".", "include", "src"],
      sdkIncludePaths: [],
      excludePatterns: [],
    });

    // Calculate relative traversal path from srcDir to outsideFile
    const relativePath = path.relative(srcDir, outsideFile);

    // The file exists but should be blocked by boundary check
    const result = resolver.resolve(relativePath, fromFile, false);
    expect(result).toBeUndefined();

    fs.rmSync(outsideDir, { recursive: true });
  });

  it("allows normal relative includes within workspace", () => {
    // Create a header inside the workspace
    const headerFile = path.join(includeDir, "myheader.h");
    fs.writeFileSync(headerFile, "// header");

    // Create a source file
    const fromFile = path.join(srcDir, "main.cnx");
    fs.writeFileSync(fromFile, "");

    const resolver = new IncludeResolver({
      workspaceRoot: tmpDir,
      localIncludePaths: [".", "include", "src"],
      sdkIncludePaths: [],
      excludePatterns: [],
    });

    // Relative path from src/ to include/myheader.h
    const result = resolver.resolve("../include/myheader.h", fromFile, false);
    expect(result).toBe(path.resolve(headerFile));
  });

  it("allows includes from configured local include paths", () => {
    // Create a header inside the include directory
    const headerFile = path.join(includeDir, "types.h");
    fs.writeFileSync(headerFile, "// types");

    const fromFile = path.join(srcDir, "main.cnx");
    fs.writeFileSync(fromFile, "");

    const resolver = new IncludeResolver({
      workspaceRoot: tmpDir,
      localIncludePaths: [".", "include", "src"],
      sdkIncludePaths: [],
      excludePatterns: [],
    });

    // Should find via the "include" search path
    const result = resolver.resolve("types.h", fromFile, false);
    expect(result).toBe(path.resolve(headerFile));
  });

  it("blocks traversal via local include paths", () => {
    // Even with local include paths, traversal beyond workspace should be blocked
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "cnx-outside-"));
    const outsideFile = path.join(outsideDir, "evil.h");
    fs.writeFileSync(outsideFile, "// evil");

    const fromFile = path.join(srcDir, "main.cnx");
    fs.writeFileSync(fromFile, "");

    const resolver = new IncludeResolver({
      workspaceRoot: tmpDir,
      localIncludePaths: [".", "include", "src"],
      sdkIncludePaths: [],
      excludePatterns: [],
    });

    // Try traversal from include path
    const traversal = path.relative(includeDir, outsideFile);
    const result = resolver.resolve(`../include/${traversal}`, fromFile, false);
    expect(result).toBeUndefined();

    fs.rmSync(outsideDir, { recursive: true });
  });

  it("allows SDK include paths without boundary checking", () => {
    // SDK paths are user-configured and trusted, no boundary check
    const sdkDir = fs.mkdtempSync(path.join(os.tmpdir(), "cnx-sdk-"));
    const sdkHeader = path.join(sdkDir, "Arduino.h");
    fs.writeFileSync(sdkHeader, "// Arduino SDK");

    const fromFile = path.join(srcDir, "main.cnx");
    fs.writeFileSync(fromFile, "");

    const resolver = new IncludeResolver({
      workspaceRoot: tmpDir,
      localIncludePaths: [".", "include", "src"],
      sdkIncludePaths: [sdkDir],
      excludePatterns: [],
    });

    // SDK paths should work even though they're outside workspace
    const result = resolver.resolve("Arduino.h", fromFile, true);
    expect(result).toBe(path.resolve(sdkHeader));

    fs.rmSync(sdkDir, { recursive: true });
  });

  it("blocks classic etc/passwd traversal attack", () => {
    const fromFile = path.join(srcDir, "main.cnx");
    fs.writeFileSync(fromFile, "");

    const resolver = new IncludeResolver({
      workspaceRoot: tmpDir,
      localIncludePaths: [".", "include", "src"],
      sdkIncludePaths: [],
      excludePatterns: [],
    });

    // Classic path traversal attack
    const result = resolver.resolve("../../../../etc/passwd", fromFile, false);
    expect(result).toBeUndefined();
  });

  it("blocks paths with workspace root as prefix but different directory", () => {
    // e.g., workspace is /tmp/cnx-test-XXX, attacker creates /tmp/cnx-test-XXX-evil/
    const evilDir = tmpDir + "-evil";
    fs.mkdirSync(evilDir, { recursive: true });
    const evilFile = path.join(evilDir, "evil.h");
    fs.writeFileSync(evilFile, "// evil");

    const fromFile = path.join(srcDir, "main.cnx");
    fs.writeFileSync(fromFile, "");

    const resolver = new IncludeResolver({
      workspaceRoot: tmpDir,
      localIncludePaths: [],
      sdkIncludePaths: [],
      excludePatterns: [],
    });

    // Calculate relative traversal path from srcDir to evilFile
    const relativePath = path.relative(srcDir, evilFile);

    // This should be blocked — the evil dir shares the workspace root prefix
    const result = resolver.resolve(relativePath, fromFile, false);
    expect(result).toBeUndefined();

    fs.rmSync(evilDir, { recursive: true });
  });

  it("handles empty workspace root gracefully", () => {
    const headerFile = path.join(srcDir, "local.h");
    fs.writeFileSync(headerFile, "// local");

    const fromFile = path.join(srcDir, "main.cnx");
    fs.writeFileSync(fromFile, "");

    // Empty workspaceRoot means boundary checks rely on localIncludePaths
    const resolver = new IncludeResolver({
      workspaceRoot: "",
      localIncludePaths: [srcDir],
      sdkIncludePaths: [],
      excludePatterns: [],
    });

    // Should resolve because srcDir is an absolute local include path
    const result = resolver.resolve("local.h", fromFile, false);
    expect(result).toBe(path.resolve(headerFile));
  });
});

describe("IncludeResolver with several workspace folders", () => {
  let root: string;
  let first: string;
  let second: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "cnx-folders-"));
    first = path.join(root, "first");
    second = path.join(root, "second");
    fs.mkdirSync(first, { recursive: true });
    fs.mkdirSync(second, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const resolverForFolders = (): IncludeResolver => {
    const resolver = new IncludeResolver();
    resolver.updateConfigs([
      {
        workspaceRoot: first,
        localIncludePaths: [".", "include"],
        sdkIncludePaths: [],
        excludePatterns: [],
      },
      {
        workspaceRoot: second,
        localIncludePaths: [".", "extra"],
        sdkIncludePaths: [],
        excludePatterns: [],
      },
    ]);
    return resolver;
  };

  it("resolves a file in the second folder with that folder's root", () => {
    const driver = path.join(second, "driver.cnx");
    fs.writeFileSync(driver, "scope Driver { }\n");
    const main = path.join(second, "main.cnx");
    fs.writeFileSync(main, '#include "driver.cnx"\n');

    const resolver = resolverForFolders();
    expect(resolver.resolve("driver.cnx", main, false)).toBe(
      path.resolve(driver),
    );
  });

  it("uses each folder's own local include paths", () => {
    const extraDir = path.join(second, "extra");
    fs.mkdirSync(extraDir, { recursive: true });
    const defs = path.join(extraDir, "defs.h");
    fs.writeFileSync(defs, "// defs");
    const secondMain = path.join(second, "main.cnx");
    fs.writeFileSync(secondMain, "");
    const firstMain = path.join(first, "main.cnx");
    fs.writeFileSync(firstMain, "");

    const resolver = resolverForFolders();
    // second's extra/ is an include path for second's files only
    expect(resolver.resolve("defs.h", secondMain, false)).toBe(
      path.resolve(defs),
    );
    expect(resolver.resolve("defs.h", firstMain, false)).toBeUndefined();
  });

  it("still refuses a path outside every workspace folder", () => {
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "cnx-outside-"));
    const secret = path.join(outsideDir, "secret.h");
    fs.writeFileSync(secret, "// secret");
    const secondMain = path.join(second, "main.cnx");
    fs.writeFileSync(secondMain, "");

    const resolver = resolverForFolders();
    const traversal = path.relative(second, secret);
    expect(resolver.resolve(traversal, secondMain, false)).toBeUndefined();

    // A relative path into another workspace folder stays inside the workspace
    const firstFile = path.join(first, "other.h");
    fs.writeFileSync(firstFile, "// other");
    const intoFirst = path.relative(second, firstFile);
    expect(resolver.resolve(intoFirst, secondMain, false)).toBe(
      path.resolve(firstFile),
    );

    fs.rmSync(outsideDir, { recursive: true });
  });

  it("treats a drive root as a workspace folder root", () => {
    const driveRoot = path.parse(root).root;
    const subDir = path.join(root, "sub");
    fs.mkdirSync(subDir, { recursive: true });
    const defs = path.join(subDir, "defs.h");
    fs.writeFileSync(defs, "// defs");
    const main = path.join(root, "main.cnx");
    fs.writeFileSync(main, "");

    const resolver = new IncludeResolver();
    resolver.updateConfigs([
      {
        workspaceRoot: first,
        localIncludePaths: [first],
        sdkIncludePaths: [],
        excludePatterns: [],
      },
      {
        workspaceRoot: driveRoot,
        localIncludePaths: [subDir],
        sdkIncludePaths: [],
        excludePatterns: [],
      },
    ]);

    // The drive root must match files below it, not fail on a doubled separator
    expect(resolver.resolve("defs.h", main, false)).toBe(path.resolve(defs));
  });

  it("resolves includes through the live text's folder config", () => {
    const driver = path.join(second, "driver.cnx");
    fs.writeFileSync(driver, "scope Driver { }\n");
    const main = path.join(second, "main.cnx");
    fs.writeFileSync(main, "");

    const resolver = resolverForFolders();
    expect(resolver.resolveAll('#include "driver.cnx"\n', main)).toEqual([
      path.resolve(driver),
    ]);
  });
});

describe("extractIncludes", () => {
  const pathsIn = (source: string): string[] =>
    new IncludeResolver().extractIncludes(source).map((each) => each.path);

  it("reads quoted and angle includes with their line numbers", () => {
    const includes = new IncludeResolver().extractIncludes(
      ['#include "driver.cnx"', "", "#include <Arduino.h>"].join("\n"),
    );

    expect(includes).toEqual([
      { path: "driver.cnx", isSystem: false, line: 1 },
      { path: "Arduino.h", isSystem: true, line: 3 },
    ]);
  });

  it.each([
    ["a line comment", '// #include "driver.cnx"'],
    ["an indented line comment", '    // #include "driver.cnx"'],
    ["a block comment on one line", '/* #include "driver.cnx" */'],
    ["a block comment over several lines", '/*\n#include "driver.cnx"\n*/'],
    ["a comment after code", 'u8 a; // #include "driver.cnx"'],
  ])("leaves out an include inside %s", (_label, source) => {
    expect(pathsIn(source)).toEqual([]);
  });

  it.each([
    ["a comment after it", '#include "driver.cnx" // the motor driver'],
    [
      "a block comment before it on the line",
      '/* motor */ #include "driver.cnx"',
    ],
    [
      "a block comment that closed on the line above",
      '/* motor\n*/\n#include "driver.cnx"',
    ],
    [
      "a line comment that holds a block opener above it",
      '// see /* here\n#include "driver.cnx"',
    ],
    [
      "a string that holds a block opener above it",
      'string<8> s <- "/*";\n#include "driver.cnx"',
    ],
  ])("keeps an include with %s", (_label, source) => {
    expect(pathsIn(source)).toEqual(["driver.cnx"]);
  });

  it("keeps a path that holds two slashes", () => {
    expect(pathsIn("#include <sys//types.h>")).toEqual(["sys//types.h"]);
  });

  it("gives the line of an include that follows a block comment", () => {
    const [include] = new IncludeResolver().extractIncludes(
      '/*\n#include "old.cnx"\n*/\n#include "driver.cnx"',
    );

    expect(include).toEqual({ path: "driver.cnx", isSystem: false, line: 4 });
  });
});

describe("path boundary validation concept", () => {
  it("detects path traversal beyond workspace root", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cnx-test-"));
    const srcDir = path.join(tmpDir, "src");
    fs.mkdirSync(srcDir, { recursive: true });

    // Path traversal resolves outside workspace
    const resolved = path.resolve(srcDir, "../../../../etc/passwd");
    expect(resolved.startsWith(tmpDir)).toBe(false);

    fs.rmSync(tmpDir, { recursive: true });
  });

  it("normal relative includes stay within workspace", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cnx-test-"));
    const srcDir = path.join(tmpDir, "src");
    const includeDir = path.join(tmpDir, "include");
    fs.mkdirSync(srcDir, { recursive: true });
    fs.mkdirSync(includeDir, { recursive: true });

    const resolved = path.resolve(srcDir, "../include/header.h");
    expect(resolved.startsWith(tmpDir)).toBe(true);

    fs.rmSync(tmpDir, { recursive: true });
  });
});
