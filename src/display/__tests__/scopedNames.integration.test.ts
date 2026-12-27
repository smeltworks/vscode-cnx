/**
 * Hover and go to definition on members of types declared inside a scope,
 * with the symbols the real server sends.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import * as vscode from "vscode";
import CnxDefinitionProvider from "../DefinitionProvider";
import CnxHoverProvider from "../HoverProvider";
import type CnxServerClient from "../../server/CnxServerClient";
import SymbolResolver from "../../state/SymbolResolver";
import {
  createWorkspaceIndex,
  describeIntegration,
  loadFixture,
  startServerClient,
} from "../../__tests__/helpers";

const editor = vscode as unknown as typeof import("../../__mocks__/vscode");

describeIntegration("names inside a scope's types", () => {
  let client: CnxServerClient;
  const { content, uri } = loadFixture("scoped-types", "main.cnx");
  const lines = content.split("\n");
  const document = editor.createMockTextDocument({
    content,
    uri,
    fileName: uri.fsPath,
  });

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

  const definitionLine = async (
    lineText: string,
    name: string,
  ): Promise<string | undefined> => {
    const index = createWorkspaceIndex(client);
    const provider = new CnxDefinitionProvider(
      new SymbolResolver(index),
      context(),
    );
    const location = (await provider.provideDefinition(
      document as never,
      positionOf(lineText, name),
      editor.createMockCancellationToken() as never,
    )) as vscode.Location | null;
    return location ? lines[location.range.start.line].trim() : undefined;
  };

  const hoverText = async (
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
      document as never,
      positionOf(lineText, name),
      editor.createMockCancellationToken() as never,
    );
    return (hover?.contents as unknown as vscode.MarkdownString | undefined)
      ?.value;
  };

  beforeAll(async () => {
    client = await startServerClient();
  });

  afterAll(async () => {
    await client.stop();
  });

  it.each([
    [
      "State.RUN",
      "current <- State.RUN",
      "RUN",
      "public enum State { IDLE, RUN }",
    ],
    [
      "Motor.State.RUN",
      "Motor.State.RUN",
      "RUN",
      "public enum State { IDLE, RUN }",
    ],
    ["this.TIM2.COUNT", "this.TIM2.COUNT", "COUNT", "0x00 rw u32 COUNT,"],
    [
      "settings.speed",
      "settings.speed",
      "speed",
      "public struct Config { u32 speed; }",
    ],
    [
      "Motor.State",
      "Motor.State state",
      "State",
      "public enum State { IDLE, RUN }",
    ],
    ["this.TIM2", "this.TIM2.COUNT", "TIM2", "Timer TIM2(0x40000000);"],
    [
      "COUNT inside a scoped register declaration",
      "0x00 rw u32 COUNT",
      "COUNT",
      "0x00 rw u32 COUNT,",
    ],
    [
      "a struct initializer label",
      "settings <- {speed",
      "speed",
      "public struct Config { u32 speed; }",
    ],
  ])(
    "goes from %s to its declaration",
    async (_name, lineText, name, declaration) => {
      expect(await definitionLine(lineText, name)).toBe(declaration);
    },
  );

  it.each([
    [
      "State.RUN",
      "current <- State.RUN",
      "RUN",
      "**enum member** `Motor.State.RUN`",
    ],
    [
      "Motor.State.RUN",
      "Motor.State.RUN",
      "RUN",
      "**enum member** `Motor.State.RUN`",
    ],
    [
      "this.TIM2.COUNT",
      "this.TIM2.COUNT",
      "COUNT",
      "**register member** `Motor.TIM2.COUNT`",
    ],
    ["settings.speed", "settings.speed", "speed", "`Motor.Config.speed`"],
    [
      "COUNT inside a scoped register declaration",
      "0x00 rw u32 COUNT",
      "COUNT",
      "**register member** `Motor.Timer.COUNT`",
    ],
    [
      "a struct initializer label",
      "settings <- {speed",
      "speed",
      "`Motor.Config.speed`",
    ],
  ])("describes %s", async (_name, lineText, name, description) => {
    expect(await hoverText(lineText, name)).toContain(description);
  });
});
