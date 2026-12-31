/**
 * Go to definition, hover and completion on a function's parameters and
 * locals, with the symbols the real server sends. Needs cnx 0.5.1: an older
 * parseSymbols reports neither (smeltworks/cnx#2878).
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import * as vscode from "vscode";
import CnxCompletionProvider from "../CompletionProvider";
import CnxDefinitionProvider from "../DefinitionProvider";
import CnxHoverProvider from "../HoverProvider";
import type CnxServerClient from "../../server/CnxServerClient";
import SymbolResolver from "../../state/SymbolResolver";
import {
  completionNames,
  createWorkspaceIndex,
  describeIntegration,
  loadFixture,
  startServerClient,
} from "../../__tests__/helpers";

const editor = vscode as unknown as typeof import("../../__mocks__/vscode");

describeIntegration("parameters and locals", () => {
  let client: CnxServerClient;
  const { content, uri } = loadFixture("parameters-and-locals", "main.cnx");
  const lines = content.split("\n");
  const documentOf = (text: string): never =>
    editor.createMockTextDocument({
      content: text,
      uri,
      fileName: uri.fsPath,
    }) as never;

  /** Where `name` stands in the first line that holds `lineText` */
  const positionOf = (lineText: string, name: string): vscode.Position => {
    const line = lines.findIndex((each) => each.includes(lineText));
    return new vscode.Position(
      line,
      lines[line].indexOf(name, lines[line].indexOf(lineText)) + 1,
    );
  };

  const context = (): never =>
    ({
      debug: () => {},
      lastGoodOutputPath: new Map(),
      serverClient: client,
    }) as never;

  /** The line go to definition lands on, and the text its range selects */
  const definitionOf = async (
    lineText: string,
    name: string,
  ): Promise<string | undefined> => {
    const provider = new CnxDefinitionProvider(
      new SymbolResolver(createWorkspaceIndex(client)),
      context(),
    );
    const location = (await provider.provideDefinition(
      documentOf(content),
      positionOf(lineText, name),
      editor.createMockCancellationToken() as never,
    )) as vscode.Location | null;
    if (!location) return undefined;
    const { start, end } = location.range;
    const selected = lines[start.line].substring(
      start.character,
      end.character,
    );
    return `${lines[start.line].trim()} [${selected}@${start.character}]`;
  };

  const hoverOf = async (
    lineText: string,
    name: string,
  ): Promise<string | undefined> => {
    const index = createWorkspaceIndex(client);
    const provider = new CnxHoverProvider(
      new SymbolResolver(index),
      index,
      context(),
    );
    const hover = await provider.provideHover(
      documentOf(content),
      positionOf(lineText, name),
      editor.createMockCancellationToken() as never,
    );
    return (hover?.contents as unknown as vscode.MarkdownString | undefined)
      ?.value;
  };

  /** The names completion offers once `typed` replaces the line `lineText` */
  const completionsAfter = async (
    lineText: string,
    typed: string,
  ): Promise<string[]> => {
    const line = lines.findIndex((each) => each.includes(lineText));
    const edited = [...lines];
    edited[line] = typed;
    const index = createWorkspaceIndex(client);
    const provider = new CnxCompletionProvider(
      new SymbolResolver(index),
      index,
      context(),
    );
    return completionNames(
      await provider.provideCompletionItems(
        documentOf(edited.join("\n")),
        new vscode.Position(line, typed.length),
        editor.createMockCancellationToken() as never,
        editor.createMockCompletionContext() as never,
      ),
    );
  };

  beforeAll(async () => {
    client = await startServerClient();
  });

  afterAll(async () => {
    await client.stop();
  });

  it.each([
    [
      "a parameter's use, past another scope's member of its name",
      "level * 2",
      "level",
      "u32 doubled(u32 level) { [level@16]",
    ],
    [
      "a local's use",
      "return result",
      "result",
      "u32 result <- level * 2; [result@6]",
    ],
    [
      "a local's own declaration",
      "u32 result <-",
      "result",
      "u32 result <- level * 2; [result@6]",
    ],
    [
      "a scope function's parameter",
      "<- settings.speed",
      "settings",
      "public void apply(Config settings) { [settings@27]",
    ],
    [
      "a member of a parameter, through the parameter's type",
      "<- settings.speed",
      "speed",
      "u32 speed; [speed@6]",
    ],
    [
      "a scope member beside a parameter",
      "speed <- settings",
      "speed",
      "public mut u32 speed <- 0; [speed@17]",
    ],
    [
      "a local that hides a global, after its declaration",
      "return offset",
      "offset",
      "u32 offset <- offset + value; [offset@6]",
    ],
    [
      "the global inside the initializer of the local that hides it",
      "<- offset + value",
      "offset",
      "u32 offset <- 4; [offset@4]",
    ],
    [
      "a struct initializer's label, where a parameter has its name",
      "{speed: speed}",
      "speed",
      "u32 speed; [speed@6]",
    ],
    [
      "a struct initializer's value",
      ": speed}",
      "speed",
      "u32 configured(u32 speed) { [speed@19]",
    ],
    [
      "a local of a struct type",
      "return chosen.speed",
      "chosen",
      "Config chosen <- {speed: speed}; [chosen@9]",
    ],
    [
      "a member of a local, through the local's type",
      "return chosen.speed",
      "speed",
      "u32 speed; [speed@6]",
    ],
    [
      "a local in an if block",
      "sum +<- extra;",
      "extra",
      "u32 extra <- count; [extra@8]",
    ],
    [
      "a local of the same name in the else block",
      "sum +<- extra + 1",
      "extra",
      "u32 extra <- 1; [extra@8]",
    ],
    [
      "a loop's variable",
      "sum +<- index",
      "index",
      "for (mut u32 index <- 0; index < count; index +<- 1) { [index@15]",
    ],
    [
      "a parameter inside a loop's condition",
      "index < count",
      "count",
      "u32 total(u32 count) { [count@14]",
    ],
  ])("goes from %s to its declaration", async (_name, lineText, name, to) => {
    expect(await definitionOf(lineText, name)).toBe(to);
  });

  it.each([
    ["a parameter", "level * 2", "level", "**parameter** `level`", "doubled"],
    ["a local", "return result", "result", "**local** `result`", "doubled"],
    [
      "a scope function's parameter",
      "<- settings.speed",
      "settings",
      "**parameter** `settings`",
      "Motor.apply",
    ],
  ])("describes %s", async (_name, lineText, name, title, ofFunction) => {
    const hover = await hoverOf(lineText, name);

    expect(hover).toContain(title);
    expect(hover).toContain(`*Function:* ${ofFunction}`);
  });

  it("gives a parameter's type in its hover", async () => {
    expect(await hoverOf("<- settings.speed", "settings")).toContain(
      "*Type:* `Config`",
    );
  });

  it("completes the members of a parameter's type", async () => {
    expect(
      await completionsAfter("speed <- settings.speed", "    settings."),
    ).toEqual(["speed"]);
  });

  it("does not offer a function's parameters and locals as its members", async () => {
    expect(await completionsAfter("return sum", "  doubled.")).toEqual([]);
  });

  it("keeps parameters and locals out of the workspace index, which other files read", async () => {
    const indexed =
      await createWorkspaceIndex(client).getSymbolsForFileAsync(uri);

    expect(indexed.map((symbol) => symbol.name)).toContain("doubled");
    expect(
      indexed.filter(
        (symbol) => symbol.kind === "parameter" || symbol.kind === "local",
      ),
    ).toEqual([]);
  });

  it("does not offer another function's parameters and locals by name", async () => {
    const offered = await completionsAfter("return sum", "  u32 next <- re");

    expect(offered).toContain("doubled");
    expect(offered).not.toContain("result");
    expect(offered).not.toContain("level");
  });
});
