import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  findTargetCatalogPath,
  loadTargetCatalog,
  parseTargetCatalog,
} from "../targetCatalog";

const CATALOG = `// sample catalog
struct TargetDescription {
    string<24> name;
    u8 word_size;
    bool big_endian;
    bool interrupt_mask;
    string<32> toolchain_triple;
    string<16> toolchain_cpu;
    string<16> host_platform;
}

TargetDescription CORTEX_M7 <- {
    name: "cortex-m7",
    word_size: 32,
    big_endian: false,
    interrupt_mask: true,
    toolchain_triple: "",
    toolchain_cpu: "",
    host_platform: "linux-x64"
};
TargetAlias TEENSY41 <- { name: "teensy41", target: "cortex-m7" };
TargetDescription CORTEX_M0_PLUS <- {
    name: "cortex-m0+",
    word_size: 32,
    big_endian: false,
    interrupt_mask: false,
    toolchain_triple: "",
    toolchain_cpu: "",
    host_platform: ""
};
`;

const tempDirs: string[] = [];
const originalPath = process.env.PATH;

function makeTempDir(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cnx-catalog-"));
  tempDirs.push(directory);
  return directory;
}

function writeFile(filePath: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, "");
}

function writeCatalog(catalogPath: string): string {
  fs.mkdirSync(path.dirname(catalogPath), { recursive: true });
  fs.writeFileSync(catalogPath, CATALOG);
  return catalogPath;
}

function search(
  overrides: Partial<Parameters<typeof findTargetCatalogPath>[0]> = {},
): Parameters<typeof findTargetCatalogPath>[0] {
  return {
    customPath: "",
    workspaceFolderPaths: [],
    platform: "linux",
    envPath: "",
    ...overrides,
  };
}

function mockServerPath(serverPath: string): void {
  vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
    ...vscode.workspace.getConfiguration(),
    get: <T>(key: string, fallback?: T) =>
      key === "serverPath" ? (serverPath as T) : fallback,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  if (originalPath === undefined) {
    delete process.env.PATH;
  } else {
    process.env.PATH = originalPath;
  }
  for (const directory of tempDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe("parseTargetCatalog", () => {
  it("reads pragma keys from the description schema, skipping metadata", () => {
    expect(parseTargetCatalog(CATALOG, "linux-x64").pragmaKeys).toEqual([
      "target",
      "word_size",
      "big_endian",
      "interrupt_mask",
    ]);
  });

  it("reads descriptions and aliases in compiler order, then host", () => {
    expect(parseTargetCatalog(CATALOG, "linux-x64").targetNames).toEqual([
      "cortex-m7",
      "cortex-m0+",
      "teensy41",
      "host",
    ]);
  });

  it("omits host when no catalog row describes the machine", () => {
    expect(parseTargetCatalog(CATALOG, "darwin-arm64").targetNames).toEqual([
      "cortex-m7",
      "cortex-m0+",
      "teensy41",
    ]);
  });

  it("handles a missing schema and entries without names", () => {
    expect(parseTargetCatalog("// empty", "linux-x64")).toEqual({
      pragmaKeys: ["target"],
      targetNames: [],
    });
    expect(
      parseTargetCatalog('TargetAlias BROKEN <- { target: "cortex-m7" };')
        .targetNames,
    ).toEqual([]);
  });
});

describe("findTargetCatalogPath", () => {
  it("finds a catalog beside a configured binary", () => {
    const root = makeTempDir();
    const binary = path.join(root, "bin", "cnx");
    writeFile(binary);
    const catalog = writeCatalog(path.join(root, "targets", "targets.cnx"));
    expect(findTargetCatalogPath(search({ customPath: binary }))).toBe(catalog);
  });

  it("finds a catalog under node_modules near a configured binary", () => {
    const root = makeTempDir();
    const binary = path.join(root, "bin", "cnx");
    writeFile(binary);
    const catalog = writeCatalog(
      path.join(
        root,
        "node_modules",
        "@smeltworks",
        "cnx",
        "targets",
        "targets.cnx",
      ),
    );
    expect(findTargetCatalogPath(search({ customPath: binary }))).toBe(catalog);
  });

  it("finds a workspace folder's local package catalog", () => {
    const root = makeTempDir();
    const folder = path.join(root, "workspace");
    const catalog = writeCatalog(
      path.join(
        folder,
        "node_modules",
        "@smeltworks",
        "cnx",
        "targets",
        "targets.cnx",
      ),
    );
    expect(
      findTargetCatalogPath(search({ workspaceFolderPaths: [folder] })),
    ).toBe(catalog);
  });

  it("finds a catalog near a workspace .bin binary", () => {
    const root = makeTempDir();
    const folder = path.join(root, "workspace");
    writeFile(path.join(folder, "node_modules", ".bin", "cnx"));
    const catalog = writeCatalog(path.join(folder, "targets", "targets.cnx"));
    expect(
      findTargetCatalogPath(search({ workspaceFolderPaths: [folder] })),
    ).toBe(catalog);
  });

  it("finds a catalog near a Windows workspace wrapper", () => {
    const root = makeTempDir();
    const folder = path.join(root, "workspace");
    writeFile(path.join(folder, "node_modules", ".bin", "cnx.cmd"));
    const catalog = writeCatalog(path.join(folder, "targets", "targets.cnx"));
    expect(
      findTargetCatalogPath(
        search({ workspaceFolderPaths: [folder], platform: "win32" }),
      ),
    ).toBe(catalog);
  });

  it("checks PATH entries and skips empty or missing ones", () => {
    const root = makeTempDir();
    const binary = path.join(root, "bin", "cnx");
    writeFile(binary);
    const catalog = writeCatalog(
      path.join(
        root,
        "node_modules",
        "@smeltworks",
        "cnx",
        "targets",
        "targets.cnx",
      ),
    );
    const empty = makeTempDir();
    const envPath = ["", empty, path.dirname(binary)].join(path.delimiter);
    expect(findTargetCatalogPath(search({ envPath }))).toBe(catalog);
  });

  it("returns undefined when no catalog is available", () => {
    const root = makeTempDir();
    const missing = path.join(root, "missing", "cnx");
    expect(
      findTargetCatalogPath(
        search({
          customPath: missing,
          workspaceFolderPaths: [root],
          envPath: root,
        }),
      ),
    ).toBeUndefined();
  });
});

describe("loadTargetCatalog", () => {
  it("returns empty lists when no catalog is found", () => {
    process.env.PATH = "";
    mockServerPath("");
    expect(loadTargetCatalog()).toEqual({ pragmaKeys: [], targetNames: [] });
  });

  it("returns empty lists when the catalog cannot be read", () => {
    const root = makeTempDir();
    const binary = path.join(root, "bin", "cnx");
    writeFile(binary);
    fs.mkdirSync(path.join(root, "targets", "targets.cnx"), {
      recursive: true,
    });
    mockServerPath(binary);
    expect(loadTargetCatalog()).toEqual({ pragmaKeys: [], targetNames: [] });
  });
});
