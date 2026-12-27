import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import CnxDefinitionProvider from "../DefinitionProvider";
import type CnxServerClient from "../../server/CnxServerClient";
import SymbolResolver from "../../state/SymbolResolver";
import type WorkspaceIndex from "../../state/WorkspaceIndex";
import {
  createWorkspaceIndex,
  describeIntegration,
  startServerClient,
} from "../../__tests__/helpers";

const editor = vscode as unknown as typeof import("../../__mocks__/vscode");

const FILES: Record<string, string> = {
  "firmware/main.cnx": [
    '#include "driver.cnx"',
    "",
    "void run() {",
    "  Driver.init();",
    "}",
    "",
  ].join("\n"),
  "firmware/driver.cnx": "scope Driver {\n  public void init() { }\n}\n",
  "examples/driver.cnx": "scope Driver {\n  public void init() { }\n}\n",
  "firmware/locals.cnx": [
    "scope Display {",
    "  public mut u32 level <- 0;",
    "}",
    "",
    "u32 doubled(u32 level) {",
    "  u32 result <- level * 2;",
    "  return result;",
    "}",
    "",
  ].join("\n"),
  "nested/top.cnx": [
    '#include "middle.cnx"',
    "",
    "void run() {",
    "  Leaf.compute();",
    "}",
    "",
  ].join("\n"),
  "nested/middle.cnx": '#include "leaf.cnx"\n',
  "nested/leaf.cnx": "scope Leaf {\n  public void compute() { }\n}\n",
  "header/main.cnx": [
    '#include "board.h"',
    "",
    "void run() {",
    "  helper(1);",
    "}",
    "",
  ].join("\n"),
  "header/board.h": "int helper(int a);\n",
  "header/other.h": "int helper(int a);\n",
};

describeIntegration("go to definition", () => {
  let client: CnxServerClient;
  let folder: string;
  let index: WorkspaceIndex;
  const uriOf = (file: string): vscode.Uri =>
    vscode.Uri.file(path.join(folder, file));

  beforeAll(async () => {
    client = await startServerClient();
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "cnx-definition-"));
    for (const [file, text] of Object.entries(FILES)) {
      fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
      fs.writeFileSync(path.join(folder, file), text);
    }
    index = createWorkspaceIndex(client);
    await index.initialize([{ uri: uriOf(""), name: "workspace", index: 0 }]);
    const cnxFiles = Object.keys(FILES).filter((file) =>
      file.endsWith(".cnx"),
    ).length;
    await vi.waitFor(() =>
      expect(index.getStats().filesIndexed).toBe(cnxFiles),
    );
  });

  afterAll(async () => {
    await client.stop();
    fs.rmSync(folder, { recursive: true, force: true });
  });

  /** Index `file` again, as a save does: it becomes the last file indexed */
  const indexAgain = async (file: string): Promise<void> => {
    index.onFileDeleted(uriOf(file));
    await index.getSymbolsForFileAsync(uriOf(file));
    await index.getSymbolsForFileAsync(uriOf("firmware/main.cnx"));
  };

  /** Go to definition on `name` in the line of `file` that holds `lineText` */
  const definitionOf = async (
    file: string,
    lineText: string,
    name: string,
  ): Promise<string> => {
    const lines = FILES[file].split("\n");
    const line = lines.findIndex((each) => each.includes(lineText));
    const provider = new CnxDefinitionProvider(new SymbolResolver(index), {
      debug: () => {},
      lastGoodOutputPath: new Map(),
      serverClient: client,
    } as never);
    const location = (await provider.provideDefinition(
      editor.createMockTextDocument({
        content: FILES[file],
        uri: uriOf(file),
        fileName: uriOf(file).fsPath,
      }) as never,
      new vscode.Position(line, lines[line].indexOf(name) + 1),
      editor.createMockCancellationToken() as never,
    )) as vscode.Location | null;
    return location
      ? `${path.relative(folder, location.uri.fsPath)}:${location.range.start.line + 1}`
      : "no definition";
  };

  it.each(["examples/driver.cnx", "firmware/driver.cnx"])(
    "jumps to the included driver.cnx when %s was indexed last",
    async (indexedLast) => {
      await indexAgain(indexedLast);

      expect([
        await definitionOf("firmware/main.cnx", "Driver.init", "Driver"),
        await definitionOf("firmware/main.cnx", "Driver.init", "init"),
      ]).toEqual(["firmware/driver.cnx:1", "firmware/driver.cnx:2"]);
    },
  );

  it("reaches a declaration through an include of an include", async () => {
    expect([
      await definitionOf("nested/top.cnx", "Leaf.compute", "Leaf"),
      await definitionOf("nested/top.cnx", "Leaf.compute", "compute"),
    ]).toEqual(["nested/leaf.cnx:1", "nested/leaf.cnx:2"]);
  });

  it("jumps to a declaration in an included header", async () => {
    expect(await definitionOf("header/main.cnx", "helper(1)", "helper")).toBe(
      "header/board.h:1",
    );
  });

  it("does not let another scope's member stand in for a parameter", async () => {
    expect(
      await definitionOf("firmware/locals.cnx", "level * 2", "level"),
    ).toBe("no definition");
  });

  // The parameter and the local have no symbol until cnx's parseSymbols
  // reports functions' parameters and locals (smeltworks/cnx#2878).
  it.skip("jumps from a parameter's use to the parameter", async () => {
    expect(
      await definitionOf("firmware/locals.cnx", "level * 2", "level"),
    ).toBe("firmware/locals.cnx:5");
  });

  it.skip("jumps from a local's use to its declaration", async () => {
    expect(
      await definitionOf("firmware/locals.cnx", "return result", "result"),
    ).toBe("firmware/locals.cnx:6");
  });
});
