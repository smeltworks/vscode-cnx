/**
 * Hover for a name cnx does not know, which the C/C++ extension is asked
 * about in the generated file.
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
import CnxHoverProvider from "../HoverProvider";
import SymbolResolver from "../../state/SymbolResolver";

const editor = vscode as unknown as typeof import("../../__mocks__/vscode");

const HOVER = "vscode.executeHoverProvider";
const DEFINITION = "vscode.executeDefinitionProvider";

const BLINK_CNX = ["void main() {", "    Serial.begin(9600);", "}"].join("\n");
const BLINK_CPP = [
  "#include <Arduino.h>",
  "",
  "// Serial is set up first",
  "void main(void) {",
  "    Serial.begin(9600);",
  "}",
  "",
].join("\n");

describe("hover from the C/C++ extension", () => {
  let folder: string;
  let answers: Record<string, unknown>;
  let asked: MockInstance<typeof editor.commands.executeCommand>;

  const generatedPath = (): string => path.join(folder, "main.cpp");

  /** Hover on `Serial` in main.cnx */
  const hoverOnSerial = async (
    serverClient: object | null = {
      parseSymbols: async () => ({ success: true, errors: [], symbols: [] }),
    },
  ): Promise<string[] | null> => {
    const provider = new CnxHoverProvider(new SymbolResolver(null), undefined, {
      debug: () => {},
      lastGoodOutputPath: new Map(),
      serverClient,
    } as never);
    const hover = await provider.provideHover(
      editor.createMockTextDocument({
        content: BLINK_CNX,
        uri: editor.Uri.file(path.join(folder, "main.cnx")),
      }) as never,
      new vscode.Position(1, 6),
      editor.createMockCancellationToken() as never,
    );
    if (!hover) {
      return null;
    }
    return (hover.contents as unknown[]).map((content) =>
      typeof content === "string"
        ? content
        : (content as vscode.MarkdownString).value,
    );
  };

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "cnx-hover-"));
    answers = {
      [HOVER]: [
        new editor.Hover([
          new editor.MarkdownString("usb_serial_class Serial"),
          new editor.MarkdownString("See usb::serial at https://pjrc.com"),
        ]),
      ],
    };
    asked = vi
      .spyOn(editor.commands, "executeCommand")
      .mockImplementation(async (command) => answers[command] as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(folder, { recursive: true, force: true });
  });

  it("asks where the generated file first uses the name, outside comments", async () => {
    fs.writeFileSync(generatedPath(), BLINK_CPP);

    await hoverOnSerial();

    const [command, uri, position] = asked.mock.calls[0];
    expect(command).toBe(HOVER);
    expect((uri as vscode.Uri).fsPath).toBe(generatedPath());
    expect(position).toMatchObject({ line: 4, character: 4 });
  });

  it("shows the answer with :: written as a dot, but leaves a link alone", async () => {
    fs.writeFileSync(generatedPath(), BLINK_CPP);

    const contents = await hoverOnSerial();

    expect(contents?.slice(0, 2)).toEqual([
      "usb_serial_class Serial",
      "See usb.serial at https://pjrc.com",
    ]);
  });

  it("names the header that defines the name", async () => {
    fs.writeFileSync(generatedPath(), BLINK_CPP);
    answers[DEFINITION] = [
      new editor.Location(
        editor.Uri.file("/arduino/cores/usb_serial.h"),
        new editor.Range(
          new editor.Position(41, 0),
          new editor.Position(41, 6),
        ),
      ),
    ];

    const contents = await hoverOnSerial();

    expect(contents?.at(-1)).toContain("usb_serial.h:42]");
    expect(contents?.at(-1)).toContain("(C (.h))");
  });

  it("names the generated file when the definition is not known", async () => {
    fs.writeFileSync(generatedPath(), BLINK_CPP);

    const contents = await hoverOnSerial();

    expect(contents?.at(-1)).toContain("main.cpp:5]");
    expect(contents?.at(-1)).toContain("(C++ (.cpp))");
  });

  it("asks even without a transpiler", async () => {
    fs.writeFileSync(generatedPath(), BLINK_CPP);

    expect((await hoverOnSerial(null))?.[0]).toBe("usb_serial_class Serial");
  });

  it("shows nothing before the file has been generated", async () => {
    expect(await hoverOnSerial()).toBeNull();
    expect(await hoverOnSerial(null)).toBeNull();
    expect(asked).not.toHaveBeenCalled();
  });

  it("shows nothing for a name the generated file never uses", async () => {
    fs.writeFileSync(generatedPath(), "void main(void) {\n}\n");

    expect(await hoverOnSerial()).toBeNull();
    expect(asked).not.toHaveBeenCalled();
  });

  it("shows nothing when the C/C++ extension has no answer", async () => {
    fs.writeFileSync(generatedPath(), BLINK_CPP);
    answers[HOVER] = [];

    expect(await hoverOnSerial()).toBeNull();
  });

  it("shows nothing when the C/C++ extension fails", async () => {
    const problems = vi.spyOn(console, "error").mockImplementation(() => {});
    fs.writeFileSync(generatedPath(), BLINK_CPP);
    asked.mockRejectedValue(new Error("not installed"));

    expect(await hoverOnSerial()).toBeNull();
    expect(problems).toHaveBeenCalledWith(
      "cnx: Failed to query C/C++ hover:",
      expect.any(Error),
    );
  });
});
