/**
 * What activating the extension registers with the editor, and what it does
 * as documents open, change and close. The transpiler is a stand-in: the real
 * client has its own tests.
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
import { activate, deactivate } from "../extension";
import { DIAGNOSTIC_DEBOUNCE_MS } from "../constants/diagnosticDebounceMs";
import { EDITOR_SWITCH_DEBOUNCE_MS } from "../constants/editorSwitchDebounceMs";

const editor = vscode as unknown as typeof import("../__mocks__/vscode");

const transpiler = vi.hoisted(() => ({
  starts: true,
  running: true,
  initialize: vi.fn(),
  transpile: vi.fn(),
  stop: vi.fn(),
}));

vi.mock("../server/CnxServerClient", () => ({
  default: class {
    initialize = transpiler.initialize;

    transpile = transpiler.transpile;

    stop = transpiler.stop;

    async start(): Promise<boolean> {
      return transpiler.starts;
    }

    isRunning(): boolean {
      return transpiler.starts && transpiler.running;
    }
  },
}));

const manifest = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "../../package.json"), "utf-8"),
) as {
  contributes: {
    commands: Array<{ command: string }>;
    languages: Array<{ id: string }>;
    configuration: { properties: Record<string, unknown> };
  };
};
const LANGUAGE = manifest.contributes.languages[0].id;

const TRANSPILE_DELAY_MS = 500;
const PREVIEW_DELAY_MS = 300;

const GENERATED_C = "int main(void) {\n    return 0;\n}\n";
const TRANSPILED = {
  success: true,
  code: GENERATED_C,
  errors: [],
  cppDetected: false,
};
// As cnx 0.5.0's transpile reports a write to a read-only binding
const REJECTED = {
  success: false,
  code: "",
  errors: [
    {
      line: 3,
      column: 4,
      message: "error[E0900]: cannot assign to read-only variable 'n'",
      severity: "error",
    },
  ],
  cppDetected: false,
};

type TListener<TEvent> = (event: TEvent) => void;
/** A spy on a function the extension hands something to */
type TEventSpy = { mock: { calls: unknown[][] } };
type TPanel = ReturnType<typeof editor.window.createWebviewPanel>;

describe("the extension", () => {
  let folder: string;
  let logged: string[];
  let settings: Record<string, unknown>;
  let settingsRead: Set<string>;
  let subscriptions: Array<{ dispose(): void }>;
  let diagnostics: {
    set: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
  };
  let commands: MockInstance<typeof editor.commands.registerCommand>;
  let panels: MockInstance<typeof editor.window.createWebviewPanel>;
  let statusBarItems: MockInstance<typeof editor.window.createStatusBarItem>;
  let warnings: MockInstance<typeof editor.window.showWarningMessage>;
  let editorSwitches: TEventSpy;
  let documentChanges: TEventSpy;
  let documentCloses: TEventSpy;
  let selectionChanges: TEventSpy;

  /** The listener the extension gave to one of the editor's events */
  const listenerOf = <TEvent>(event: TEventSpy): TListener<TEvent> =>
    event.mock.calls[0][0] as TListener<TEvent>;

  const cnxDocument = (name = "main.cnx"): vscode.TextDocument => {
    const filePath = path.join(folder, name);
    return editor.createMockTextDocument({
      uri: editor.Uri.file(filePath),
      fileName: filePath,
      content: "void main() {\n    u32 n <- 0;\n    n <- 1;\n}\n",
    }) as unknown as vscode.TextDocument;
  };

  const open = (document: vscode.TextDocument): void => {
    editor.window.activeTextEditor = { document } as never;
  };

  const start = async (): Promise<void> => {
    await activate({ subscriptions } as unknown as vscode.ExtensionContext);
    await settle();
  };

  /** Lets what is already due run: promises, and timers at zero delay */
  const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);

  const run = async (command: string): Promise<void> => {
    const registered = commands.mock.calls.find(([id]) => id === command);
    if (!registered) {
      throw new Error(`${command} is not registered`);
    }
    registered[1]();
    await settle();
  };

  const panel = (): TPanel => panels.mock.results[0].value as TPanel;

  beforeEach(() => {
    vi.useFakeTimers();
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "cnx-extension-"));
    logged = [];
    settings = {};
    settingsRead = new Set();
    subscriptions = [];
    diagnostics = { set: vi.fn(), delete: vi.fn() };

    transpiler.starts = true;
    transpiler.running = true;
    transpiler.initialize.mockReset().mockResolvedValue(true);
    transpiler.transpile.mockReset().mockResolvedValue(TRANSPILED);
    transpiler.stop.mockReset().mockResolvedValue(undefined);

    editor.window.activeTextEditor = undefined;
    editor.workspace.workspaceFolders = [];

    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(editor.window, "createOutputChannel").mockImplementation(
      (name) => ({
        ...editor.createMockOutputChannel(name),
        appendLine: (line: string) => logged.push(line),
      }),
    );
    vi.spyOn(editor.workspace, "getConfiguration").mockImplementation(
      (section) => ({
        get: <T>(key: string, fallback?: T) => {
          settingsRead.add(`${section}.${key}`);
          return key in settings ? (settings[key] as T) : fallback;
        },
        has: (key: string) => key in settings,
        update: async () => {},
      }),
    );
    vi.spyOn(editor.languages, "createDiagnosticCollection").mockImplementation(
      (name) => ({ name, ...diagnostics, clear: vi.fn(), dispose: vi.fn() }),
    );
    commands = vi.spyOn(editor.commands, "registerCommand");
    panels = vi.spyOn(editor.window, "createWebviewPanel");
    statusBarItems = vi.spyOn(editor.window, "createStatusBarItem");
    warnings = vi.spyOn(editor.window, "showWarningMessage");
    editorSwitches = vi.spyOn(editor.window, "onDidChangeActiveTextEditor");
    selectionChanges = vi.spyOn(
      editor.window,
      "onDidChangeTextEditorSelection",
    );
    documentChanges = vi.spyOn(editor.workspace, "onDidChangeTextDocument");
    documentCloses = vi.spyOn(editor.workspace, "onDidCloseTextDocument");
  });

  afterEach(async () => {
    await deactivate();
    subscriptions.forEach((subscription) => subscription.dispose());
    vi.restoreAllMocks();
    vi.useRealTimers();
    fs.rmSync(folder, { recursive: true, force: true });
  });

  describe("on activation", () => {
    it("registers every command the manifest contributes", async () => {
      await start();

      expect(commands.mock.calls.map(([id]) => id).sort()).toEqual(
        manifest.contributes.commands.map(({ command }) => command).sort(),
      );
    });

    it("offers completion, hover and go to definition for the manifest's language", async () => {
      const providers = [
        vi.spyOn(editor.languages, "registerCompletionItemProvider"),
        vi.spyOn(editor.languages, "registerHoverProvider"),
        vi.spyOn(editor.languages, "registerDefinitionProvider"),
      ];

      await start();

      const languages = (providers as TEventSpy[]).map(
        (provider) => provider.mock.calls[0][0],
      );

      expect(languages).toEqual([LANGUAGE, LANGUAGE, LANGUAGE]);
    });

    it("reads only settings the manifest declares", async () => {
      const document = cnxDocument();
      open(document);
      await start();
      await run("cnx.openPreview");
      listenerOf<{ document: vscode.TextDocument }>(documentChanges)({
        document,
      });
      await vi.advanceTimersByTimeAsync(TRANSPILE_DELAY_MS);

      expect(settingsRead.size).toBeGreaterThan(0);
      expect(
        [...settingsRead].filter(
          (setting) =>
            !(setting in manifest.contributes.configuration.properties),
        ),
      ).toEqual([]);
    });

    it("gives the transpiler the workspace folder", async () => {
      editor.workspace.workspaceFolders = [
        { uri: editor.Uri.file(folder), name: "work", index: 0 },
      ];

      await start();

      expect(transpiler.initialize).toHaveBeenCalledWith(folder);
      expect(logged).toContain(`Server initialized with workspace: ${folder}`);
    });

    it("says so when the transpiler does not take the workspace folder", async () => {
      editor.workspace.workspaceFolders = [
        { uri: editor.Uri.file(folder), name: "work", index: 0 },
      ];
      transpiler.initialize.mockResolvedValue(false);

      await start();

      expect(logged).toContain(
        "Server initialization failed - running without workspace config",
      );
    });

    it("still registers its commands without a transpiler", async () => {
      transpiler.starts = false;

      await start();

      expect(logged).toContain(
        "Server not available - syntax highlighting only mode",
      );
      expect(commands).toHaveBeenCalledTimes(
        manifest.contributes.commands.length,
      );
    });
  });

  describe("diagnostics", () => {
    it("shows the transpiler's errors for the document already open", async () => {
      const document = cnxDocument();
      open(document);
      transpiler.transpile.mockResolvedValue(REJECTED);

      await start();

      const [uri, shown] = diagnostics.set.mock.calls[0];
      expect(uri).toBe(document.uri);
      expect(shown).toHaveLength(1);
      expect(shown[0]).toMatchObject({
        message: "cannot assign to read-only variable 'n'",
        code: { value: "E0900" },
        source: "cnx",
      });
    });

    it("checks a changed document once, after the typing pauses", async () => {
      const document = cnxDocument();
      await start();
      const change = listenerOf<{ document: vscode.TextDocument }>(
        documentChanges,
      );

      change({ document });
      await vi.advanceTimersByTimeAsync(DIAGNOSTIC_DEBOUNCE_MS - 1);
      change({ document });
      await vi.advanceTimersByTimeAsync(DIAGNOSTIC_DEBOUNCE_MS - 1);
      expect(diagnostics.set).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(diagnostics.set).toHaveBeenCalledTimes(1);
      expect(diagnostics.set).toHaveBeenCalledWith(document.uri, []);
    });

    it("checks the document the user switches to", async () => {
      const document = cnxDocument("other.cnx");
      transpiler.transpile.mockResolvedValue(REJECTED);
      await start();

      listenerOf<{ document: vscode.TextDocument }>(editorSwitches)({
        document,
      });
      await vi.advanceTimersByTimeAsync(EDITOR_SWITCH_DEBOUNCE_MS);

      expect(diagnostics.set).toHaveBeenCalledWith(document.uri, [
        expect.objectContaining({
          code: expect.objectContaining({ value: "E0900" }),
        }),
      ]);
    });

    it("leaves a document of another language alone", async () => {
      const document = {
        ...cnxDocument("main.c"),
        languageId: "c",
      } as vscode.TextDocument;
      open(document);
      await start();

      listenerOf<{ document: vscode.TextDocument }>(documentChanges)({
        document,
      });
      listenerOf<{ document: vscode.TextDocument }>(editorSwitches)({
        document,
      });
      await vi.advanceTimersByTimeAsync(TRANSPILE_DELAY_MS);

      expect(transpiler.transpile).not.toHaveBeenCalled();
    });

    it("keeps what it showed last while the transpiler is down", async () => {
      open(cnxDocument());
      transpiler.running = false;

      await start();

      expect(transpiler.transpile).not.toHaveBeenCalled();
      expect(diagnostics.delete).not.toHaveBeenCalled();
      expect(diagnostics.set).not.toHaveBeenCalled();
    });

    it("keeps what it showed last when the transpiler fails to answer", async () => {
      open(cnxDocument());
      transpiler.transpile.mockRejectedValue(new Error("timed out"));

      await start();

      expect(logged).toContain("Validation error: timed out");
      expect(diagnostics.set).not.toHaveBeenCalled();
    });

    it("drops a document's diagnostics when it closes", async () => {
      const document = cnxDocument();
      await start();

      listenerOf<vscode.TextDocument>(documentCloses)(document);

      expect(diagnostics.delete).toHaveBeenCalledWith(document.uri);
    });
  });

  describe("the generated C file", () => {
    const generated = (name: string): string =>
      fs.readFileSync(path.join(folder, name), "utf-8");

    it("is written beside the document already open", async () => {
      open(cnxDocument());

      await start();

      expect(generated("main.c")).toBe(GENERATED_C);
    });

    it("is a C++ file when the transpiler finds C++", async () => {
      open(cnxDocument());
      transpiler.transpile.mockResolvedValue({
        ...TRANSPILED,
        cppDetected: true,
      });

      await start();

      expect(generated("main.cpp")).toBe(GENERATED_C);
      expect(fs.existsSync(path.join(folder, "main.c"))).toBe(false);
    });

    it("is rewritten after an edit, once the delay has passed", async () => {
      const document = cnxDocument();
      await start();

      listenerOf<{ document: vscode.TextDocument }>(documentChanges)({
        document,
      });
      await vi.advanceTimersByTimeAsync(TRANSPILE_DELAY_MS - 1);
      expect(fs.existsSync(path.join(folder, "main.c"))).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      expect(generated("main.c")).toBe(GENERATED_C);
    });

    it("waits as long as the setting says", async () => {
      settings["transpile.updateDelay"] = 2000;
      const document = cnxDocument();
      await start();

      listenerOf<{ document: vscode.TextDocument }>(documentChanges)({
        document,
      });
      await vi.advanceTimersByTimeAsync(1999);
      expect(fs.existsSync(path.join(folder, "main.c"))).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      expect(generated("main.c")).toBe(GENERATED_C);
    });

    it("keeps the last good file when the document does not transpile", async () => {
      fs.writeFileSync(path.join(folder, "main.c"), "last good");
      open(cnxDocument());
      transpiler.transpile.mockResolvedValue(REJECTED);

      await start();

      expect(generated("main.c")).toBe("last good");
    });

    it("is not written when the setting is off", async () => {
      settings["transpile.generateCFile"] = false;
      open(cnxDocument());

      await start();

      expect(fs.readdirSync(folder)).toEqual([]);
    });

    it("is not written for a document that was never saved", async () => {
      open({ ...cnxDocument(), isUntitled: true } as vscode.TextDocument);

      await start();

      expect(fs.readdirSync(folder)).toEqual([]);
    });

    it("is not written while the transpiler is down", async () => {
      open(cnxDocument());
      transpiler.running = false;

      await start();

      expect(fs.readdirSync(folder)).toEqual([]);
    });

    it("costs the user nothing when it cannot be written", async () => {
      const problems = vi.spyOn(console, "error").mockImplementation(() => {});
      open(cnxDocument("missing-folder/main.cnx"));

      await start();

      expect(problems).toHaveBeenCalledWith(
        "cnx: Failed to write output file:",
        expect.objectContaining({ code: "ENOENT" }),
      );
    });

    it("logs a transpiler that fails to answer", async () => {
      open(cnxDocument());
      transpiler.transpile.mockRejectedValue(new Error("timed out"));

      await start();

      expect(logged).toContain("Transpile error: timed out");
    });
  });

  describe("the preview", () => {
    it.each(["cnx.openPreview", "cnx.openPreviewToSide"])(
      "%s asks for a cnx file when none is open",
      async (command) => {
        await start();

        await run(command);

        expect(warnings).toHaveBeenCalledWith("cnx: Open a .cnx file first");
        expect(panels).not.toHaveBeenCalled();
      },
    );

    it.each([
      ["cnx.openPreview", editor.ViewColumn.Active],
      ["cnx.openPreviewToSide", editor.ViewColumn.Beside],
    ])("%s opens in its own column", async (command, column) => {
      open(cnxDocument());
      await start();

      await run(command);

      expect(panels).toHaveBeenCalledWith(
        "cnxPreview",
        "cnx Preview",
        column,
        expect.anything(),
      );
    });

    it("shows the generated C under the file's name", async () => {
      open(cnxDocument());
      await start();

      await run("cnx.openPreview");

      expect(panel().title).toBe("C Preview: main.cnx");
      expect(panel().webview.html).toContain('data-line="2"');
      expect(panel().webview.html).toContain(
        '<span class="keyword">return</span>',
      );
    });

    it("leaves the line numbers out when the setting is off", async () => {
      settings["preview.showLineNumbers"] = false;
      open(cnxDocument());
      await start();

      await run("cnx.openPreview");

      expect(panel().webview.html).toContain('data-line="2"');
      expect(panel().webview.html).not.toContain('<span class="line-number">');
    });

    it("counts the errors in the status bar, over the last good C", async () => {
      open(cnxDocument());
      await start();
      await run("cnx.openPreview");
      transpiler.transpile.mockResolvedValue({
        ...REJECTED,
        errors: [REJECTED.errors[0], REJECTED.errors[0]],
      });

      listenerOf<{ document: vscode.TextDocument }>(documentChanges)({
        document: cnxDocument(),
      });
      await vi.advanceTimersByTimeAsync(PREVIEW_DELAY_MS);

      const texts = statusBarItems.mock.results.map(({ value }) => value.text);
      expect(texts).toContain("$(error) cnx: 2 errors");
      expect(panel().webview.html).toContain(
        "Line 3:4 - error[E0900]: cannot assign to read-only variable 'n'",
      );
      expect(panel().webview.html).toContain(
        '<span class="keyword">return</span>',
      );
    });

    it("says the status bar is clear again once the document transpiles", async () => {
      open(cnxDocument());
      transpiler.transpile.mockResolvedValue(REJECTED);
      await start();
      await run("cnx.openPreview");
      transpiler.transpile.mockResolvedValue(TRANSPILED);

      listenerOf<{ document: vscode.TextDocument }>(documentChanges)({
        document: cnxDocument(),
      });
      await vi.advanceTimersByTimeAsync(PREVIEW_DELAY_MS);

      const items = statusBarItems.mock.results.map(({ value }) => value);
      expect(items.map(({ text }) => text)).not.toContain(
        "$(error) cnx: 1 error",
      );
      expect(items.map(({ tooltip }) => tooltip)).toContain("cnx: No errors");
    });

    it("ignores a change to a document it is not showing", async () => {
      open(cnxDocument());
      await start();
      await run("cnx.openPreview");
      const shown = panel().webview.html;
      transpiler.transpile.mockResolvedValue({ ...TRANSPILED, code: "other" });

      listenerOf<{ document: vscode.TextDocument }>(documentChanges)({
        document: cnxDocument("other.cnx"),
      });
      await vi.advanceTimersByTimeAsync(PREVIEW_DELAY_MS);

      expect(panel().webview.html).toBe(shown);
    });

    it("follows the user to another cnx file", async () => {
      open(cnxDocument());
      await start();
      await run("cnx.openPreview");

      listenerOf<{ document: vscode.TextDocument }>(editorSwitches)({
        document: cnxDocument("other.cnx"),
      });
      await vi.advanceTimersByTimeAsync(EDITOR_SWITCH_DEBOUNCE_MS);

      expect(panel().title).toBe("C Preview: other.cnx");
    });

    it("scrolls to the line the cursor is on", async () => {
      const document = cnxDocument();
      open(document);
      await start();
      await run("cnx.openPreview");
      const messages = vi.spyOn(panel().webview, "postMessage");

      listenerOf<unknown>(selectionChanges)({
        textEditor: { document },
        selections: [{ active: { line: 2 } }],
      });

      expect(messages).toHaveBeenCalledWith({ type: "scrollToLine", line: 3 });
    });

    it("says the transpiler is missing instead of showing nothing", async () => {
      transpiler.starts = false;
      open(cnxDocument());
      await start();

      await run("cnx.openPreview");

      expect(panel().webview.html).toContain("Server not available");
    });

    it("shows a transpiler failure in the panel", async () => {
      const problems = vi.spyOn(console, "error").mockImplementation(() => {});
      open(cnxDocument());
      await start();
      transpiler.transpile.mockRejectedValue(new Error("timed out"));

      await run("cnx.openPreview");

      expect(panel().webview.html).toContain("Internal error: timed out");
      expect(problems).toHaveBeenCalledWith(
        "cnx preview update failed:",
        expect.any(Error),
      );
    });
  });

  describe("on deactivation", () => {
    it("stops the transpiler and drops the work still waiting", async () => {
      const document = cnxDocument();
      await start();
      listenerOf<{ document: vscode.TextDocument }>(documentChanges)({
        document,
      });
      listenerOf<{ document: vscode.TextDocument }>(editorSwitches)({
        document,
      });

      await deactivate();
      await vi.advanceTimersByTimeAsync(TRANSPILE_DELAY_MS);

      expect(transpiler.stop).toHaveBeenCalled();
      expect(transpiler.transpile).not.toHaveBeenCalled();
    });
  });
});
