import * as vscode from "vscode";
import type { ITranspileError } from "../server/CnxServerClient";
import { ERROR_CODE_REGISTRY_URL } from "../constants/errorCodeRegistryUrl";

/** `error[E0900]: ` or `error[MISRA-3.1]: ` at the start of a message */
const CODED_MESSAGE = /^(?:error|warning)\[([\w.-]+)\]:\s*/;

/** Width marked when no word stands at the error's position */
const FALLBACK_RANGE_WIDTH = 5;

/**
 * From the error's column to the end of the word there
 */
function errorRange(
  error: ITranspileError,
  document: vscode.TextDocument,
): vscode.Range {
  const line = Math.max(0, error.line - 1);
  const lineText = document.lineAt(line).text;

  let endColumn = error.column;
  while (endColumn < lineText.length && /\w/.test(lineText[endColumn])) {
    endColumn++;
  }
  if (endColumn === error.column) {
    endColumn = Math.min(error.column + FALLBACK_RANGE_WIDTH, lineText.length);
  }

  return new vscode.Range(
    new vscode.Position(line, error.column),
    new vscode.Position(line, endColumn),
  );
}

/**
 * The code the editor shows beside the message: the transpiler's own, linked
 * to the registry when it is an E code, else the kind of error.
 */
function diagnosticCode(
  code: string | undefined,
  message: string,
): vscode.Diagnostic["code"] {
  if (code === undefined) {
    return message.includes("Code generation failed")
      ? "codegen-error"
      : "parse-error";
  }
  return /^E\d+$/.test(code)
    ? { value: code, target: vscode.Uri.parse(ERROR_CODE_REGISTRY_URL) }
    : code;
}

/**
 * One transpiler error as an editor diagnostic
 */
function toDiagnostic(
  error: ITranspileError,
  document: vscode.TextDocument,
): vscode.Diagnostic {
  const coded = CODED_MESSAGE.exec(error.message);
  const text = coded ? error.message.slice(coded[0].length) : error.message;

  const diagnostic = new vscode.Diagnostic(
    errorRange(error, document),
    error.helpText ? `${text}\n${error.helpText}` : text,
    error.severity === "error"
      ? vscode.DiagnosticSeverity.Error
      : vscode.DiagnosticSeverity.Warning,
  );
  diagnostic.source = "cnx";
  diagnostic.code = diagnosticCode(coded?.[1], error.message);

  if (error.declaredAt) {
    const { sourcePath, line, column } = error.declaredAt;
    const declaration = new vscode.Position(Math.max(0, line - 1), column);
    diagnostic.relatedInformation = [
      new vscode.DiagnosticRelatedInformation(
        new vscode.Location(
          // An unsaved buffer has no file: its own URI is the way back to it
          sourcePath === document.uri.fsPath
            ? document.uri
            : vscode.Uri.file(sourcePath),
          new vscode.Range(declaration, declaration),
        ),
        "declared here",
      ),
    ];
  }

  return diagnostic;
}

export default toDiagnostic;
