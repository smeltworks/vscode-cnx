import { describe, expect, it } from "vitest";
import * as vscode from "vscode";
import toDiagnostic from "../toDiagnostic";

const editor = vscode as unknown as typeof import("../../__mocks__/vscode");

const SOURCE = ["void main() {", "    u32 n <- 0;", "    n <- 1;", "}"].join(
  "\n",
);
const document = editor.createMockTextDocument({
  content: SOURCE,
  uri: editor.Uri.file("/work/main.cnx"),
  fileName: "/work/main.cnx",
}) as unknown as vscode.TextDocument;

// As cnx 0.5.0's transpile reports a write to a read-only binding
const READ_ONLY_WRITE = {
  line: 3,
  column: 4,
  message: "error[E0900]: cannot assign to read-only variable 'n'",
  severity: "error" as const,
  helpText: "A binding is read-only unless declared `mut` (ADR-071).",
  declaredAt: { sourcePath: "/work/main.cnx", line: 2, column: 4 },
};

describe("toDiagnostic", () => {
  it("takes the error code out of the message", () => {
    const diagnostic = toDiagnostic(READ_ONLY_WRITE, document);

    expect(diagnostic.code).toMatchObject({ value: "E0900" });
    expect(diagnostic.message).not.toContain("error[E0900]");
    expect(diagnostic.message).toContain(
      "cannot assign to read-only variable 'n'",
    );
  });

  it("links an E code to the cnx error code registry", () => {
    const { code } = toDiagnostic(READ_ONLY_WRITE, document);

    expect((code as { target: vscode.Uri }).target.path).toContain(
      "docs/error-codes.md",
    );
  });

  it("shows the transpiler's help text under the message", () => {
    const diagnostic = toDiagnostic(READ_ONLY_WRITE, document);

    expect(diagnostic.message.split("\n")).toEqual([
      "cannot assign to read-only variable 'n'",
      READ_ONLY_WRITE.helpText,
    ]);
  });

  it("points at the declaration the error names", () => {
    const [related] = toDiagnostic(
      READ_ONLY_WRITE,
      document,
    ).relatedInformation!;

    expect(related.location.uri.path).toBe("/work/main.cnx");
    expect((related.location.range as vscode.Range).start).toMatchObject({
      line: 1,
      character: 4,
    });
  });

  it("points into the buffer itself when the declaration is in an unsaved one", () => {
    const uri = { scheme: "untitled", fsPath: "Untitled-1" };
    const untitled = { ...document, uri } as unknown as vscode.TextDocument;

    const [related] = toDiagnostic(
      {
        ...READ_ONLY_WRITE,
        declaredAt: { sourcePath: "Untitled-1", line: 2, column: 4 },
      },
      untitled,
    ).relatedInformation!;

    expect(related.location.uri).toBe(uri);
  });

  it("points into the included file that holds the declaration", () => {
    const [related] = toDiagnostic(
      {
        ...READ_ONLY_WRITE,
        declaredAt: { sourcePath: "/work/pins.cnx", line: 7, column: 0 },
      },
      document,
    ).relatedInformation!;

    expect(related.location.uri).toMatchObject({
      scheme: "file",
      path: "/work/pins.cnx",
    });
    expect((related.location.range as vscode.Range).start).toMatchObject({
      line: 6,
      character: 0,
    });
  });

  it("marks the word at the error's position", () => {
    const { range } = toDiagnostic(READ_ONLY_WRITE, document);

    expect(range.start).toMatchObject({ line: 2, character: 4 });
    expect(range.end).toMatchObject({ line: 2, character: 5 });
  });

  it("keeps a MISRA rule as the code, without a link", () => {
    const diagnostic = toDiagnostic(
      {
        line: 1,
        column: 0,
        message: "error[MISRA-3.1]: nested comment",
        severity: "error",
      },
      document,
    );

    expect(diagnostic.code).toBe("MISRA-3.1");
    expect(diagnostic.message).toBe("nested comment");
  });

  it("calls an error without a code a parse error", () => {
    const diagnostic = toDiagnostic(
      {
        line: 3,
        column: 6,
        message: "mismatched input '<-' expecting ';'",
        severity: "error",
      },
      document,
    );

    expect(diagnostic.code).toBe("parse-error");
    expect(diagnostic.message).toBe("mismatched input '<-' expecting ';'");
    expect(diagnostic.relatedInformation).toBeUndefined();
  });

  it("calls a failure to generate C a code generation error", () => {
    const diagnostic = toDiagnostic(
      {
        line: 1,
        column: 0,
        message: "Code generation failed: no target for this file",
        severity: "error",
      },
      document,
    );

    expect(diagnostic.code).toBe("codegen-error");
    expect(diagnostic.message).toBe(
      "Code generation failed: no target for this file",
    );
  });

  it("reports a warning as a warning", () => {
    const diagnostic = toDiagnostic(
      { line: 1, column: 0, message: "unused", severity: "warning" },
      document,
    );

    expect(diagnostic.severity).toBe(vscode.DiagnosticSeverity.Warning);
  });
});
