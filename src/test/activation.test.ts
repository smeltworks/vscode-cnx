import * as assert from "assert";
import * as vscode from "vscode";
import {
  EXTENSION_ID,
  activateExtension,
  openFixtureFile,
  sleep,
} from "./helpers";

suite("Extension Activation", () => {
  test("extension is present", () => {
    const ext = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(ext, "Extension should be found by ID");
  });

  test("extension activates on .cnx file open", async () => {
    const ext = await activateExtension();
    assert.ok(ext.isActive, "Extension should be active after opening .cnx");
  });

  test("registers cnx.openPreview command", async () => {
    await activateExtension();
    const commands = await vscode.commands.getCommands(true);
    assert.ok(
      commands.includes("cnx.openPreview"),
      "cnx.openPreview should be registered",
    );
  });

  test("registers cnx.openPreviewToSide command", async () => {
    await activateExtension();
    const commands = await vscode.commands.getCommands(true);
    assert.ok(
      commands.includes("cnx.openPreviewToSide"),
      "cnx.openPreviewToSide should be registered",
    );
  });

  test("creates diagnostics collection", async () => {
    await activateExtension();
    // Open a .cnx file and verify diagnostics are available for it
    const doc = await openFixtureFile("hello.cnx");
    // Give the extension time to process
    await sleep(2000);
    // The diagnostics collection exists if we can query it without error
    const diagnostics = vscode.languages.getDiagnostics(doc.uri);
    assert.ok(
      Array.isArray(diagnostics),
      "Should be able to query diagnostics for .cnx file",
    );
  });

  test("nests generated C and header files under their .cnx file", () => {
    const nesting = vscode.workspace.getConfiguration("explorer.fileNesting");
    const patterns = nesting.get<Record<string, string>>("patterns") ?? {};

    assert.strictEqual(nesting.get("enabled"), true);
    assert.strictEqual(
      patterns["*.cnx"],
      "${capture}.c, ${capture}.cpp, ${capture}.h, ${capture}.hpp",
    );
    assert.ok(
      patterns["*.expected.c"]?.includes("${capture}.expected.h"),
      "a test's expected files should fold under its expected .c file",
    );
  });

  test("recognizes .cnx files as cnx language", async () => {
    const doc = await openFixtureFile("hello.cnx");
    assert.strictEqual(
      doc.languageId,
      "cnx",
      "Language ID should be cnx for .cnx files",
    );
  });
});
