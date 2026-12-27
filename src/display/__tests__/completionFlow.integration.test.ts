/**
 * Integration Test — Layer 3: Completion Flow (End-to-End)
 * Tests the full completion pipeline: server parses .cnx → WorkspaceIndex caches →
 * CompletionProvider resolves chains.
 *
 * Accesses `getMemberCompletions` via (provider as any) with real server-parsed symbols.
 */

import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import * as vscode from "vscode";
import {
  describeIntegration,
  startServerClient,
  createWorkspaceIndex,
  loadFixture,
  completionNames,
  initializeWithFixtureDir,
} from "../../__tests__/helpers";
import CnxServerClient from "../../server/CnxServerClient";
import type { ISymbolInfo } from "../../server/CnxServerClient";
import WorkspaceIndex from "../../state/WorkspaceIndex";
import SymbolResolver from "../../state/SymbolResolver";
import CnxCompletionProvider from "../CompletionProvider";

/**
 * Access the private getMemberCompletions method on the provider
 */
function getMemberCompletions(
  provider: CnxCompletionProvider,
  symbols: ISymbolInfo[],
  chain: string[],
  currentScope: string | null,
  currentFunction: string | null,
  documentUri?: vscode.Uri,
): vscode.CompletionItem[] {
  return (
    provider as unknown as {
      getMemberCompletions: (
        symbols: ISymbolInfo[],
        chain: string[],
        currentScope: string | null,
        currentFunction: string | null,
        documentUri?: vscode.Uri,
      ) => vscode.CompletionItem[];
    }
  ).getMemberCompletions(
    symbols,
    chain,
    currentScope,
    currentFunction,
    documentUri,
  );
}

describeIntegration("Completion Flow Integration", () => {
  let client: CnxServerClient;
  let index: WorkspaceIndex;
  let provider: CnxCompletionProvider;

  beforeAll(async () => {
    client = await startServerClient();
  });

  afterAll(async () => {
    await client.stop();
  });

  afterEach(() => {
    const existing = WorkspaceIndex.getInstance();
    existing.dispose();
  });

  // ==========================================================================
  // this. completions
  // ==========================================================================

  describeIntegration("this. completions", () => {
    it("shows scope members for this.", async () => {
      const { content } = loadFixture("scope-basic", "LED.cnx");
      const result = await client.parseSymbols(content, "/test/LED.cnx");

      index = createWorkspaceIndex(client);
      provider = new CnxCompletionProvider(new SymbolResolver(index), index);

      const items = getMemberCompletions(
        provider,
        result.symbols,
        ["this"],
        "LED",
        "toggle",
      );

      const names = completionNames(items);
      expect(names).toContain("pin");
      expect(names).toContain("state");
      expect(names).toContain("on");
      expect(names).toContain("off");
    });

    it("filters out current function (no recursion)", async () => {
      const { content } = loadFixture("scope-basic", "LED.cnx");
      const result = await client.parseSymbols(content, "/test/LED.cnx");

      index = createWorkspaceIndex(client);
      provider = new CnxCompletionProvider(new SymbolResolver(index), index);

      const items = getMemberCompletions(
        provider,
        result.symbols,
        ["this"],
        "LED",
        "toggle",
      );

      const names = completionNames(items);
      expect(names).not.toContain("toggle");
    });

    it("returns empty outside a scope", async () => {
      const { content } = loadFixture("scope-basic", "LED.cnx");
      const result = await client.parseSymbols(content, "/test/LED.cnx");

      index = createWorkspaceIndex(client);
      provider = new CnxCompletionProvider(new SymbolResolver(index), index);

      const items = getMemberCompletions(
        provider,
        result.symbols,
        ["this"],
        null, // No current scope
        null,
      );

      expect(items).toHaveLength(0);
    });

    it("this.currentColor. chain resolves to enum members", async () => {
      const { content } = loadFixture("enum-scope", "main.cnx");
      const result = await client.parseSymbols(content, "/test/enum.cnx");

      index = createWorkspaceIndex(client);
      provider = new CnxCompletionProvider(new SymbolResolver(index), index);

      const items = getMemberCompletions(
        provider,
        result.symbols,
        ["this", "currentColor"],
        "Display",
        "setColor",
      );

      const names = completionNames(items);
      expect(names).toContain("Red");
      expect(names).toContain("Green");
      expect(names).toContain("Blue");
    });
  });

  // ==========================================================================
  // ScopeName. completions
  // ==========================================================================

  describeIntegration("ScopeName. completions", () => {
    it("LED. shows LED members", async () => {
      const { content } = loadFixture("scope-basic", "LED.cnx");
      const result = await client.parseSymbols(content, "/test/LED.cnx");

      index = createWorkspaceIndex(client);
      provider = new CnxCompletionProvider(new SymbolResolver(index), index);

      const items = getMemberCompletions(
        provider,
        result.symbols,
        ["LED"],
        null,
        null,
      );

      const names = completionNames(items);
      expect(names).toContain("pin");
      expect(names).toContain("state");
      expect(names).toContain("on");
      expect(names).toContain("off");
      expect(names).toContain("toggle");
    });

    it("Color. shows enum members", async () => {
      const { content } = loadFixture("enum-scope", "main.cnx");
      const result = await client.parseSymbols(content, "/test/enum.cnx");

      index = createWorkspaceIndex(client);
      provider = new CnxCompletionProvider(new SymbolResolver(index), index);

      const items = getMemberCompletions(
        provider,
        result.symbols,
        ["Color"],
        null,
        null,
      );

      const names = completionNames(items);
      expect(names).toContain("Red");
      expect(names).toContain("Green");
      expect(names).toContain("Blue");
    });
  });

  // ==========================================================================
  // Types declared inside a scope: the server joins their names with "__"
  // ==========================================================================

  describeIntegration("types declared inside a scope", () => {
    const scopedTypeMembers = async (
      chain: string[],
      currentScope: string | null,
    ): Promise<string[]> => {
      const { content } = loadFixture("scoped-types", "main.cnx");
      const result = await client.parseSymbols(content, "/test/motor.cnx");

      index = createWorkspaceIndex(client);
      provider = new CnxCompletionProvider(new SymbolResolver(index), index);

      return completionNames(
        getMemberCompletions(
          provider,
          result.symbols,
          chain,
          currentScope,
          currentScope ? "start" : null,
        ),
      );
    };

    it.each([
      ["Motor.State.", ["Motor", "State"], null, ["IDLE", "RUN"]],
      ["this.State.", ["this", "State"], "Motor", ["IDLE", "RUN"]],
      ["this.current.", ["this", "current"], "Motor", ["IDLE", "RUN"]],
      ["Motor.TIM2.", ["Motor", "TIM2"], null, ["COUNT", "STATUS"]],
      ["this.TIM2.", ["this", "TIM2"], "Motor", ["COUNT", "STATUS"]],
      ["State. in the scope", ["State"], "Motor", ["IDLE", "RUN"]],
      ["current. in the scope", ["current"], "Motor", ["IDLE", "RUN"]],
      ["TIM2. in the scope", ["TIM2"], "Motor", ["COUNT", "STATUS"]],
      ["settings.", ["settings"], null, ["speed"]],
      ["Motor.Config.", ["Motor", "Config"], null, ["speed"]],
    ])("%s shows its members", async (_label, chain, currentScope, members) => {
      expect(await scopedTypeMembers(chain, currentScope)).toEqual(members);
    });
  });

  // ==========================================================================
  // Cross-file ScopeName. completions
  // ==========================================================================

  describeIntegration("Cross-file ScopeName. completions", () => {
    it("Driver. from main.cnx shows members via include", async () => {
      index = createWorkspaceIndex(client);
      await initializeWithFixtureDir(index, "cross-file");
      provider = new CnxCompletionProvider(new SymbolResolver(index), index);

      // Index main.cnx (triggers indexing of driver.cnx via include)
      const { uri: mainUri, content: mainContent } = loadFixture(
        "cross-file",
        "main.cnx",
      );
      await index.getSymbolsForFileAsync(mainUri);

      // Parse main.cnx symbols (what the provider would see)
      const mainResult = await client.parseSymbols(mainContent, mainUri.fsPath);

      const items = getMemberCompletions(
        provider,
        mainResult.symbols,
        ["Driver"],
        "App",
        "setup",
        mainUri,
      );

      const names = completionNames(items);
      expect(names).toContain("init");
      expect(names).toContain("start");
      expect(names).toContain("status");
    });
  });

  // ==========================================================================
  // Only what the document can see: its own text and the files it includes
  // ==========================================================================

  describeIntegration("files the document does not include", () => {
    /** Index main.cnx and other.cnx as saved, then complete in main.cnx */
    const membersInMain = async (
      chain: string[],
      liveContent?: string,
    ): Promise<string[]> => {
      index = createWorkspaceIndex(client);
      await initializeWithFixtureDir(index, "unrelated-files");
      provider = new CnxCompletionProvider(new SymbolResolver(index), index);

      const main = loadFixture("unrelated-files", "main.cnx");
      const other = loadFixture("unrelated-files", "other.cnx");
      await index.getSymbolsForFileAsync(main.uri);
      await index.getSymbolsForFileAsync(other.uri);

      const live = await client.parseSymbols(
        liveContent ?? main.content,
        main.fsPath,
      );
      return completionNames(
        getMemberCompletions(
          provider,
          live.symbols,
          chain,
          null,
          "run",
          main.uri,
        ),
      );
    };

    it("Motor. leaves out the Motor of a file that is not included", async () => {
      expect(await membersInMain(["Motor"])).toEqual(["start", "stop"]);
    });

    it("Motor. leaves out a member deleted from the unsaved document", async () => {
      const { content } = loadFixture("unrelated-files", "main.cnx");
      const unsaved = content.replace("  public void stop() { }\n", "");
      expect(unsaved).not.toContain("stop");

      expect(await membersInMain(["Motor"], unsaved)).toEqual(["start"]);
    });

    it("gearbox. shows nothing for a variable of a file that is not included", async () => {
      expect(await membersInMain(["gearbox"])).toEqual([]);
    });
  });

  describeIntegration("an include that is commented out", () => {
    it("Driver. shows nothing when only comments in an included file name driver.cnx", async () => {
      index = createWorkspaceIndex(client);
      await initializeWithFixtureDir(index, "commented-include");
      provider = new CnxCompletionProvider(new SymbolResolver(index), index);

      const main = loadFixture("commented-include", "main.cnx");
      const driver = loadFixture("commented-include", "driver.cnx");
      await index.getSymbolsForFileAsync(main.uri);
      await index.getSymbolsForFileAsync(driver.uri);
      const live = await client.parseSymbols(main.content, main.fsPath);

      const members = (chain: string[]): string[] =>
        completionNames(
          getMemberCompletions(
            provider,
            live.symbols,
            chain,
            null,
            "run",
            main.uri,
          ),
        );

      expect(members(["Middle"])).toEqual(["process"]);
      expect(members(["Driver"])).toEqual([]);
    });
  });

  // ==========================================================================
  // global. completions
  // ==========================================================================

  describeIntegration("global. completions", () => {
    it("shows top-level symbols from current file", async () => {
      const { content } = loadFixture("cross-file", "driver.cnx");
      const result = await client.parseSymbols(content, "/test/driver.cnx");

      index = createWorkspaceIndex(client);
      provider = new CnxCompletionProvider(new SymbolResolver(index), index);

      const items = getMemberCompletions(
        provider,
        result.symbols,
        ["global"],
        "Driver",
        "init",
      );

      const names = completionNames(items);
      expect(names).toContain("driverVersion");
      expect(names).toContain("driverHelper");
      // Should NOT contain scope members
      expect(names).not.toContain("init");
      expect(names).not.toContain("status");
    });

    it("shows top-level symbols from included files", async () => {
      index = createWorkspaceIndex(client);
      await initializeWithFixtureDir(index, "global-symbols");
      provider = new CnxCompletionProvider(new SymbolResolver(index), index);

      const { uri: mainUri, content: mainContent } = loadFixture(
        "global-symbols",
        "main.cnx",
      );
      await index.getSymbolsForFileAsync(mainUri);

      const mainResult = await client.parseSymbols(mainContent, mainUri.fsPath);

      const items = getMemberCompletions(
        provider,
        mainResult.symbols,
        ["global"],
        "App",
        "start",
        mainUri,
      );

      const names = completionNames(items);
      expect(names).toContain("globalCounter");
      expect(names).toContain("globalThreshold");
      expect(names).toContain("resetCounters");
    });
  });

  // ==========================================================================
  // Transitive includes
  // ==========================================================================

  describeIntegration("Transitive includes", () => {
    it("Leaf. from top.cnx returns members (cnx accepts a transitive include)", async () => {
      index = createWorkspaceIndex(client);
      await initializeWithFixtureDir(index, "transitive-include");
      provider = new CnxCompletionProvider(new SymbolResolver(index), index);

      const { uri: topUri, content: topContent } = loadFixture(
        "transitive-include",
        "top.cnx",
      );
      await index.getSymbolsForFileAsync(topUri);

      const topResult = await client.parseSymbols(topContent, topUri.fsPath);

      const items = getMemberCompletions(
        provider,
        topResult.symbols,
        ["Leaf"],
        "Top",
        "run",
        topUri,
      );

      // top.cnx includes middle.cnx, which includes leaf.cnx: cnx 0.5.0
      // transpiles `Leaf.compute()` in top.cnx
      const names = completionNames(items);
      expect(names).toContain("compute");
      expect(names).toContain("value");
    });

    it("Leaf. from middle.cnx returns members (direct include works)", async () => {
      index = createWorkspaceIndex(client);
      await initializeWithFixtureDir(index, "transitive-include");
      provider = new CnxCompletionProvider(new SymbolResolver(index), index);

      const { uri: middleUri, content: middleContent } = loadFixture(
        "transitive-include",
        "middle.cnx",
      );
      await index.getSymbolsForFileAsync(middleUri);

      const middleResult = await client.parseSymbols(
        middleContent,
        middleUri.fsPath,
      );

      const items = getMemberCompletions(
        provider,
        middleResult.symbols,
        ["Leaf"],
        "Middle",
        "process",
        middleUri,
      );

      const names = completionNames(items);
      expect(names).toContain("compute");
      expect(names).toContain("value");
    });
  });
});
