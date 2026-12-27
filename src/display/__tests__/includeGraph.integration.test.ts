import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import CnxCompletionProvider from "../CompletionProvider";
import type CnxServerClient from "../../server/CnxServerClient";
import type { ISymbolInfo } from "../../server/CnxServerClient";
import SymbolResolver from "../../state/SymbolResolver";
import {
  completionNames,
  createWorkspaceIndex,
  describeIntegration,
  startServerClient,
} from "../../__tests__/helpers";

const DRIVER = "scope Driver {\n  public void init() { }\n}\n";
const USE = "void run() {\n  Driver.init();\n}\n";
const WITH_INCLUDE = `#include "driver.cnx"\n\n${USE}`;

const FILES: Record<string, string> = {
  "first/other.cnx": "u32 unused <- 0;\n",
  "second/main.cnx": WITH_INCLUDE,
  "second/driver.cnx": DRIVER,
  "unsaved/main.cnx": "void run() {\n}\n",
  "unsaved/driver.cnx": DRIVER,
  "deleted/main.cnx": WITH_INCLUDE,
  "deleted/driver.cnx": DRIVER,
};

// Issue #39: the include graph must match what cnx sees for the text in the
// editor, in every workspace folder
describeIntegration("Driver. in a file that includes driver.cnx", () => {
  let client: CnxServerClient;
  let folder: string;
  const uriOf = (file: string): vscode.Uri =>
    vscode.Uri.file(path.join(folder, file));

  beforeAll(async () => {
    client = await startServerClient();
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "cnx-include-graph-"));
    for (const [file, text] of Object.entries(FILES)) {
      fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
      fs.writeFileSync(path.join(folder, file), text);
    }
  });

  afterAll(async () => {
    await client.stop();
    fs.rmSync(folder, { recursive: true, force: true });
  });

  /**
   * The members offered after `Driver.` in `file`, whose editor text is
   * `liveContent`, with `workspaceFolders` open and indexed
   */
  const driverMembers = async (
    workspaceFolders: string[],
    file: string,
    liveContent: string,
  ): Promise<string[]> => {
    const index = createWorkspaceIndex(client);
    await index.initialize(
      workspaceFolders.map((each, at) => ({
        uri: uriOf(each),
        name: each,
        index: at,
      })),
    );
    const fileCount = Object.keys(FILES).filter((each) =>
      workspaceFolders.some((root) => each.startsWith(`${root}/`)),
    ).length;
    await vi.waitFor(() =>
      expect(index.getStats().filesIndexed).toBe(fileCount),
    );
    await index.getSymbolsForFileAsync(uriOf(file));

    const provider = new CnxCompletionProvider(
      new SymbolResolver(index),
      index,
    );
    const live = await client.parseSymbols(liveContent, uriOf(file).fsPath);
    const completions = (
      provider as unknown as {
        getMemberCompletions: (
          symbols: ISymbolInfo[],
          chain: string[],
          currentScope: string | null,
          currentFunction: string | null,
          documentUri: vscode.Uri,
          source?: string,
        ) => vscode.CompletionItem[];
      }
    ).getMemberCompletions(
      live.symbols,
      ["Driver"],
      null,
      "run",
      uriOf(file),
      liveContent,
    );
    return completionNames(completions);
  };

  it("offers init when the file's folder is the only workspace folder", async () => {
    expect(
      await driverMembers(["second"], "second/main.cnx", WITH_INCLUDE),
    ).toEqual(["init"]);
  });

  it("offers init when the file's folder is the second workspace folder", async () => {
    expect(
      await driverMembers(["first", "second"], "second/main.cnx", WITH_INCLUDE),
    ).toEqual(["init"]);
  });

  it("offers init when the include is typed and not yet saved", async () => {
    expect(
      await driverMembers(["unsaved"], "unsaved/main.cnx", WITH_INCLUDE),
    ).toEqual(["init"]);
  });

  it("stops offering init when a saved include is deleted and not yet saved", async () => {
    expect(await driverMembers(["deleted"], "deleted/main.cnx", USE)).toEqual(
      [],
    );
  });
});
