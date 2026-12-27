/**
 * What completion takes from the C/C++ extension, which it asks about the
 * generated file, and when it does not ask at all.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import * as vscode from "vscode";
import CnxCompletionProvider from "../CompletionProvider";
import SymbolResolver from "../../state/SymbolResolver";

const editor = vscode as unknown as typeof import("../../__mocks__/vscode");

const COMPLETION = "vscode.executeCompletionItemProvider";
const WORKSPACE_SYMBOLS = "vscode.executeWorkspaceSymbolProvider";

const BLINK_CPP = [
  "#include <Arduino.h>",
  "",
  "void main(void) {",
  "    Serial.begin(9600);",
  "}",
  "",
].join("\n");

// What cnx 0.5.0's parseSymbols sends for `scope LED { void on() { } }`
const LED_SCOPE = [
  { name: "LED", fullName: "LED", id: "LED", kind: "namespace", line: 1 },
  {
    name: "on",
    fullName: "LED__on",
    id: "LED.on",
    parentId: "LED",
    parent: "LED",
    kind: "function",
    type: "void",
    line: 2,
  },
];

describe("completion from the C/C++ extension", () => {
  let folder: string;
  let answers: Record<string, unknown>;
  let asked: MockInstance<typeof editor.commands.executeCommand>;

  const generatedPath = (): string => path.join(folder, "main.cpp");

  /** Completion at the end of `content`, in main.cnx */
  const itemsAt = async (
    content: string,
    symbols: object[] = [],
  ): Promise<vscode.CompletionItem[]> => {
    const lines = content.split("\n");
    const provider = new CnxCompletionProvider(
      new SymbolResolver(null),
      undefined,
      {
        debug: () => {},
        lastGoodOutputPath: new Map(),
        serverClient: { parseSymbols: async () => ({ symbols }) },
      } as never,
    );
    return provider.provideCompletionItems(
      editor.createMockTextDocument({
        content,
        uri: editor.Uri.file(path.join(folder, "main.cnx")),
      }) as never,
      new vscode.Position(lines.length - 1, lines.at(-1)!.length),
      editor.createMockCancellationToken() as never,
      editor.createMockCompletionContext() as never,
    );
  };

  const labelsAt = async (
    content: string,
    symbols: object[] = [],
  ): Promise<string[]> =>
    (await itemsAt(content, symbols)).map((item) => String(item.label));

  const item = (
    label: string,
    detail?: string,
  ): InstanceType<typeof editor.CompletionItem> => {
    const completion = new editor.CompletionItem(
      label,
      editor.CompletionItemKind.Function,
    );
    completion.detail = detail;
    return completion;
  };

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "cnx-completion-"));
    answers = {};
    asked = vi
      .spyOn(editor.commands, "executeCommand")
      .mockImplementation(async (command) => answers[command] as never);
    vi.spyOn(editor.workspace, "openTextDocument").mockImplementation(
      async (uri) =>
        editor.createMockTextDocument({
          uri,
          content: fs.readFileSync(uri.fsPath, "utf-8"),
        }),
    );
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(folder, { recursive: true, force: true });
  });

  describe("after a dot", () => {
    it("offers a scope's own members without asking", async () => {
      fs.writeFileSync(generatedPath(), BLINK_CPP);
      answers[COMPLETION] = new editor.CompletionList([item("begin")]);

      expect(await labelsAt("void main() {\n    LED.", LED_SCOPE)).toEqual([
        "on",
      ]);
      expect(asked).not.toHaveBeenCalled();
    });

    it("offers nothing after this. outside a scope, without asking", async () => {
      fs.writeFileSync(generatedPath(), "void main(void) {\n    this.x;\n}\n");
      answers[COMPLETION] = new editor.CompletionList([item("begin")]);

      expect(await labelsAt("void main() {\n    this.")).toEqual([]);
      expect(asked).not.toHaveBeenCalled();
    });

    it("asks where the generated file uses a name cnx does not know", async () => {
      fs.writeFileSync(generatedPath(), BLINK_CPP);
      answers[COMPLETION] = new editor.CompletionList([
        item("begin", "void begin(long baud)"),
        item("println"),
      ]);

      const items = await itemsAt("void main() {\n    Serial.");

      expect(items.map(({ label, detail }) => [label, detail])).toEqual([
        ["begin", "void begin(long baud)"],
        ["println", "(C/C++)"],
      ]);
      const [command, uri, position, trigger] = asked.mock.calls[0];
      expect(command).toBe(COMPLETION);
      expect((uri as vscode.Uri).fsPath).toBe(generatedPath());
      expect(position).toMatchObject({ line: 3, character: 11 });
      expect(trigger).toBe(".");
    });

    it("offers nothing for a name the generated file never uses", async () => {
      fs.writeFileSync(generatedPath(), "void main(void) {\n}\n");
      answers[COMPLETION] = new editor.CompletionList([item("begin")]);

      expect(await labelsAt("void main() {\n    Serial.")).toEqual([]);
      expect(asked).not.toHaveBeenCalled();
    });

    it("offers nothing before the file has been generated", async () => {
      answers[COMPLETION] = new editor.CompletionList([item("begin")]);

      expect(await labelsAt("void main() {\n    Serial.")).toEqual([]);
      expect(asked).not.toHaveBeenCalled();
    });

    it("offers nothing when the C/C++ extension has no answer", async () => {
      fs.writeFileSync(generatedPath(), BLINK_CPP);

      expect(await labelsAt("void main() {\n    Serial.")).toEqual([]);
    });

    it("offers nothing when the C/C++ extension fails", async () => {
      const problems = vi.spyOn(console, "error").mockImplementation(() => {});
      fs.writeFileSync(generatedPath(), BLINK_CPP);
      asked.mockRejectedValue(new Error("not installed"));

      expect(await labelsAt("void main() {\n    Serial.")).toEqual([]);
      expect(problems).toHaveBeenCalledWith(
        "cnx: Failed to query C/C++ completions:",
        expect.any(Error),
      );
    });
  });

  describe("for a word", () => {
    const TOGGLE = {
      name: "pinToggle",
      fullName: "pinToggle",
      id: "pinToggle",
      kind: "function",
      type: "void",
      line: 1,
    };

    it("adds the matches to its own once the word has two letters", async () => {
      fs.writeFileSync(generatedPath(), BLINK_CPP);
      answers[COMPLETION] = new editor.CompletionList([
        item("PIN_A0", "#define PIN_A0 14"),
        item("pinToggle", "void pinToggle(void)"),
        item("digitalWrite"),
      ]);
      answers[WORKSPACE_SYMBOLS] = [
        { name: "pinCount", kind: editor.SymbolKind.Variable },
        { name: "PIN_A0", kind: editor.SymbolKind.Constant },
        { name: "delay", kind: editor.SymbolKind.Function },
      ];

      const items = await itemsAt("void main() {\n    pi", [TOGGLE]);
      const details = (label: string): Array<string | undefined> =>
        items
          .filter((each) => each.label === label)
          .map(({ detail }) => detail);

      expect(details("PIN_A0")).toEqual(["#define PIN_A0 14"]);
      expect(details("pinCount")).toEqual(["(Variable)"]);
      // From the list of Arduino globals, when the extension does not know it
      expect(details("pinMode")).toHaveLength(1);
      // cnx's own function wins over the C/C++ extension's entry for it
      expect(details("pinToggle")).not.toContain("void pinToggle(void)");
      expect(details("pinToggle")).toHaveLength(1);
      // Neither starts with "pi"
      expect(details("digitalWrite")).toEqual([]);
      expect(details("delay")).toEqual([]);
    });

    it("asks at a statement's place in a function, with the word's first letter", async () => {
      fs.writeFileSync(generatedPath(), BLINK_CPP);

      await itemsAt("void main() {\n    pi");

      const [command, uri, position, trigger] = asked.mock.calls[0];
      expect(command).toBe(COMPLETION);
      expect((uri as vscode.Uri).fsPath).toBe(generatedPath());
      expect(position).toMatchObject({ line: 3, character: 4 });
      expect(trigger).toBe("p");
      expect(asked).toHaveBeenCalledWith(WORKSPACE_SYMBOLS, "pi");
    });

    it.each([
      [
        "below the brace of a function with a flush body",
        "void setup() {\nx();\n}\n",
        1,
        4,
      ],
      ["at the top of a file with no function", "#define LED 13\n", 0, 0],
    ])("asks %s", async (_name, generated, line, character) => {
      fs.writeFileSync(generatedPath(), generated);

      await itemsAt("void main() {\n    pi");

      expect(asked.mock.calls[0][2]).toMatchObject({ line, character });
    });

    it("does not ask for a single letter", async () => {
      fs.writeFileSync(generatedPath(), BLINK_CPP);

      expect(await labelsAt("void main() {\n    p", [TOGGLE])).toContain(
        "pinToggle",
      );
      expect(asked).not.toHaveBeenCalled();
    });

    it("offers its own before the file has been generated", async () => {
      expect(await labelsAt("void main() {\n    pi", [TOGGLE])).toContain(
        "pinToggle",
      );
      expect(asked).not.toHaveBeenCalled();
    });

    it("offers its own when the C/C++ extension fails", async () => {
      const problems = vi.spyOn(console, "error").mockImplementation(() => {});
      fs.writeFileSync(generatedPath(), BLINK_CPP);
      asked.mockRejectedValue(new Error("not installed"));

      const labels = await labelsAt("void main() {\n    pi", [TOGGLE]);

      expect(labels).toContain("pinToggle");
      expect(labels).not.toContain("pinMode");
      expect(problems).toHaveBeenCalledWith(
        "cnx: Failed to query C/C++ global completions:",
        expect.any(Error),
      );
    });
  });
});
