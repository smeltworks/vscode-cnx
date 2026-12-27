import * as vscode from "vscode";
import CnxServerClient from "./server/CnxServerClient";

/**
 * Shared extension context
 * Replaces exported module-level globals with an injectable object
 */
export default class CnxExtensionContext {
  readonly outputChannel: vscode.OutputChannel;

  readonly lastGoodOutputPath: Map<string, string> = new Map();

  serverClient: CnxServerClient | null = null;

  constructor(outputChannel: vscode.OutputChannel) {
    this.outputChannel = outputChannel;
  }

  /**
   * Set the server client
   */
  setServerClient(client: CnxServerClient): void {
    this.serverClient = client;
  }

  debug(message: string): void {
    this.outputChannel.appendLine(message);
  }
}
