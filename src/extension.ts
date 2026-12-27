import * as vscode from "vscode";
import * as fs from "node:fs";
import PreviewProvider from "./display/PreviewProvider";
import CnxCompletionProvider from "./display/CompletionProvider";
import CnxHoverProvider from "./display/HoverProvider";
import CnxDefinitionProvider from "./display/DefinitionProvider";
import WorkspaceIndex from "./state/WorkspaceIndex";
import SymbolResolver from "./state/SymbolResolver";
import CnxExtensionContext from "./ExtensionContext";
import CnxServerClient from "./server/CnxServerClient";
import StatusBar from "./display/StatusBar";
import toDiagnostic from "./display/toDiagnostic";
import { EDITOR_SWITCH_DEBOUNCE_MS } from "./constants/editorSwitchDebounceMs";
import { DIAGNOSTIC_DEBOUNCE_MS } from "./constants/diagnosticDebounceMs";

let diagnosticCollection: vscode.DiagnosticCollection;
let previewProvider: PreviewProvider;
let workspaceIndex: WorkspaceIndex;
let extensionContext: CnxExtensionContext;
let serverClient: CnxServerClient;

// Debounce timers for .c file generation
const transpileTimers: Map<string, NodeJS.Timeout> = new Map();

// Debounce timer for diagnostics validation
let validateTimeout: NodeJS.Timeout | null = null;

// Debounce timer for active editor switches
let editorSwitchTimeout: NodeJS.Timeout | null = null;

/**
 * Validate a cnx document and update diagnostics
 */
async function validateDocument(document: vscode.TextDocument): Promise<void> {
  if (document.languageId !== "cnx") {
    return;
  }

  // Check if server is available
  // Note: When server is unavailable, we keep existing diagnostics to show
  // the last known state rather than clearing them (intentional behavior)
  if (!serverClient?.isRunning()) {
    return;
  }

  const source = document.getText();

  try {
    // Full transpile to catch code generation errors (not just parse errors)
    const result = await serverClient.transpile(source, document.uri.fsPath);

    // Clear diagnostics for this specific document
    diagnosticCollection.delete(document.uri);

    const diagnostics = result.errors.map((error) =>
      toDiagnostic(error, document),
    );

    diagnosticCollection.set(document.uri, diagnostics);
  } catch (err) {
    // Server communication error - don't update diagnostics
    extensionContext?.outputChannel.appendLine(
      `Validation error: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/**
 * Transpile a cnx document and write the .c file alongside it
 * Only writes if transpilation succeeds (preserves last good .c file)
 */
async function transpileToFile(document: vscode.TextDocument): Promise<void> {
  if (document.languageId !== "cnx") {
    return;
  }

  // Check if feature is enabled
  const config = vscode.workspace.getConfiguration("cnx");
  if (!config.get<boolean>("transpile.generateCFile", true)) {
    return;
  }

  // Don't transpile untitled documents
  if (document.isUntitled) {
    return;
  }

  // Check if server is available
  if (!serverClient?.isRunning()) {
    return;
  }

  const source = document.getText();

  try {
    const cnxPath = document.uri.fsPath;
    const result = await serverClient.transpile(source, cnxPath);

    if (result.success) {
      // Use cppDetected from server (auto-detected from headers)
      const outputExt = result.cppDetected ? ".cpp" : ".c";
      const outputPath = cnxPath.replace(/\.cnx$/, outputExt);

      try {
        fs.writeFileSync(outputPath, result.code, "utf-8");
        // Cache the output path for completion/hover queries
        // This allows completions to work even when current code has parse errors
        extensionContext.lastGoodOutputPath.set(
          document.uri.toString(),
          outputPath,
        );
      } catch (err) {
        // Silently fail - don't interrupt the user's workflow
        console.error("cnx: Failed to write output file:", err);
      }
    }
    // If transpilation fails, we keep the last good .c/.cpp file
    // and the lastGoodOutputPath cache remains valid for completions
  } catch (err) {
    // Server communication error
    extensionContext?.outputChannel.appendLine(
      `Transpile error: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/**
 * Schedule a debounced transpile-to-file operation
 */
function scheduleTranspileToFile(document: vscode.TextDocument): void {
  const uri = document.uri.toString();

  // Clear existing timer
  const existingTimer = transpileTimers.get(uri);
  if (existingTimer) {
    clearTimeout(existingTimer);
  }

  // Get debounce delay from settings
  const config = vscode.workspace.getConfiguration("cnx");
  const delay = config.get<number>("transpile.updateDelay", 500);

  // Schedule new transpile
  const timer = setTimeout(() => {
    transpileToFile(document);
    transpileTimers.delete(uri);
  }, delay);

  transpileTimers.set(uri, timer);
}

export async function activate(
  context: vscode.ExtensionContext,
): Promise<void> {
  console.log("cnx extension activated");

  // Create output channel for debug logging
  const outputChannel = vscode.window.createOutputChannel("cnx");
  context.subscriptions.push(outputChannel);
  extensionContext = new CnxExtensionContext(outputChannel);
  outputChannel.appendLine("cnx extension activated");

  // Start the server client
  serverClient = new CnxServerClient(outputChannel);
  const serverStarted = await serverClient.start();
  if (serverStarted) {
    extensionContext.setServerClient(serverClient);

    // Initialize server with workspace path for config loading and include resolution
    const workspaceFolders = vscode.workspace.workspaceFolders;
    if (workspaceFolders?.length) {
      const initialized = await serverClient.initialize(
        workspaceFolders[0].uri.fsPath,
      );
      if (initialized) {
        outputChannel.appendLine(
          `Server initialized with workspace: ${workspaceFolders[0].uri.fsPath}`,
        );
      } else {
        outputChannel.appendLine(
          "Server initialization failed - running without workspace config",
        );
      }
    }
  } else {
    outputChannel.appendLine(
      "Server not available - syntax highlighting only mode",
    );
  }

  // Create diagnostic collection for errors
  diagnosticCollection = vscode.languages.createDiagnosticCollection("cnx");
  context.subscriptions.push(diagnosticCollection);

  // Create preview provider
  previewProvider = PreviewProvider.getInstance();
  previewProvider.setExtensionContext(extensionContext);
  context.subscriptions.push(previewProvider);

  // Initialize workspace-wide symbol index
  workspaceIndex = WorkspaceIndex.getInstance();
  if (serverStarted) {
    workspaceIndex.setServerClient(serverClient);
  }

  // Create status bar item for index status
  const statusBar = new StatusBar();
  const statusBarItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100,
  );
  statusBarItem.text = "$(database) cnx";
  statusBarItem.tooltip = "cnx Workspace Index";
  statusBarItem.show();
  context.subscriptions.push(statusBarItem);
  statusBar.setStatusBarItem(statusBarItem);
  workspaceIndex.setStatusCallback((text: string) => {
    statusBar.update(text);
  });

  // Initialize the workspace index with workspace folders
  workspaceIndex.initialize([...(vscode.workspace.workspaceFolders || [])]);

  // File watcher for .cnx files (cross-file symbol updates)
  const cnxWatcher = vscode.workspace.createFileSystemWatcher("**/*.cnx");
  cnxWatcher.onDidChange((uri) => workspaceIndex.onFileChanged(uri));
  cnxWatcher.onDidCreate((uri) => workspaceIndex.onFileCreated(uri));
  cnxWatcher.onDidDelete((uri) => workspaceIndex.onFileDeleted(uri));
  context.subscriptions.push(cnxWatcher);

  // File watcher for header files (.h, .c) - for re-indexing when headers change
  const headerWatcher = vscode.workspace.createFileSystemWatcher("**/*.{h,c}");
  headerWatcher.onDidChange((uri) => workspaceIndex.onFileChanged(uri));
  headerWatcher.onDidDelete((uri) => workspaceIndex.onFileDeleted(uri));
  context.subscriptions.push(headerWatcher);

  // Register preview commands
  const openPreview = vscode.commands.registerCommand("cnx.openPreview", () => {
    const editor = vscode.window.activeTextEditor;
    if (editor?.document.languageId === "cnx") {
      previewProvider.show(editor.document, vscode.ViewColumn.Active);
    } else {
      vscode.window.showWarningMessage("cnx: Open a .cnx file first");
    }
  });

  const openPreviewToSide = vscode.commands.registerCommand(
    "cnx.openPreviewToSide",
    () => {
      const editor = vscode.window.activeTextEditor;
      if (editor?.document.languageId === "cnx") {
        previewProvider.show(editor.document, vscode.ViewColumn.Beside);
      } else {
        vscode.window.showWarningMessage("cnx: Open a .cnx file first");
      }
    },
  );

  context.subscriptions.push(openPreview, openPreviewToSide);

  // Create shared SymbolResolver (reusable by multiple providers)
  const symbolResolver = new SymbolResolver(workspaceIndex);

  // Register completion provider
  const completionProvider = vscode.languages.registerCompletionItemProvider(
    "cnx",
    new CnxCompletionProvider(symbolResolver, workspaceIndex, extensionContext),
    ".", // Trigger on dot for member access
  );
  context.subscriptions.push(completionProvider);

  // Register hover provider
  const hoverProvider = vscode.languages.registerHoverProvider(
    "cnx",
    new CnxHoverProvider(symbolResolver, workspaceIndex, extensionContext),
  );
  context.subscriptions.push(hoverProvider);

  // Register definition provider (Ctrl+Click / F12)
  const definitionProvider = vscode.languages.registerDefinitionProvider(
    "cnx",
    new CnxDefinitionProvider(symbolResolver, extensionContext),
  );
  context.subscriptions.push(definitionProvider);

  // Validate and transpile on document open
  if (vscode.window.activeTextEditor) {
    const doc = vscode.window.activeTextEditor.document;
    validateDocument(doc);
    transpileToFile(doc); // Immediate transpile on open
  }

  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor?.document.languageId === "cnx") {
        if (editorSwitchTimeout) {
          clearTimeout(editorSwitchTimeout);
        }
        editorSwitchTimeout = setTimeout(() => {
          validateDocument(editor.document);
          previewProvider.onActiveEditorChange(editor);
          transpileToFile(editor.document);
          editorSwitchTimeout = null;
        }, EDITOR_SWITCH_DEBOUNCE_MS);
      }
    }),

    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.languageId === "cnx") {
        // Debounce diagnostics
        if (validateTimeout) {
          clearTimeout(validateTimeout);
        }
        validateTimeout = setTimeout(() => {
          validateDocument(event.document);
        }, DIAGNOSTIC_DEBOUNCE_MS);

        // Update preview (has its own debouncing)
        previewProvider.onDocumentChange(event.document);

        // Generate .c file (debounced)
        scheduleTranspileToFile(event.document);
      }
    }),

    vscode.workspace.onDidCloseTextDocument((doc) => {
      diagnosticCollection.delete(doc.uri);
    }),

    // Scroll sync: update preview when cursor moves
    vscode.window.onDidChangeTextEditorSelection((event) => {
      if (event.textEditor.document.languageId === "cnx") {
        const line = event.selections[0].active.line + 1; // Convert to 1-based
        previewProvider.scrollToLine(line);
      }
    }),
  );
}

export async function deactivate(): Promise<void> {
  console.log("cnx extension deactivated");

  // Stop the server client
  if (serverClient) {
    await serverClient.stop();
  }

  // Clear any pending validation timeout
  if (validateTimeout) {
    clearTimeout(validateTimeout);
    validateTimeout = null;
  }

  // Clear any pending editor switch timeout
  if (editorSwitchTimeout) {
    clearTimeout(editorSwitchTimeout);
    editorSwitchTimeout = null;
  }

  // Clear all pending transpile timers
  for (const timer of transpileTimers.values()) {
    clearTimeout(timer);
  }
  transpileTimers.clear();

  if (diagnosticCollection) {
    diagnosticCollection.dispose();
  }
  if (workspaceIndex) {
    workspaceIndex.dispose();
  }
}
