/**
 * CnxServerClient
 * Manages communication with the cnx --serve JSON-RPC server
 */

import { spawn, ChildProcess } from "node:child_process";
import { createInterface, Interface } from "node:readline";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { SERVER_RESTART_DELAY_MS } from "../constants/serverRestartDelayMs";
import { SERVER_SHUTDOWN_TIMEOUT_MS } from "../constants/serverShutdownTimeoutMs";
import resolveServerBinary, {
  SERVER_INSTALL_HINT,
} from "./resolveServerBinary";
import { buildServerSpawn } from "./serverSpawn";
import type { ISymbolInfo } from "../types/symbolInfo";

export type { ISymbolInfo } from "../types/symbolInfo";

/**
 * One error from the server. `message` opens with the error's code when it
 * has one: `error[E0900]: cannot assign to read-only variable 'n'`.
 */
export interface ITranspileError {
  line: number;
  column: number;
  message: string;
  severity: "error" | "warning";
  /** How to fix it */
  helpText?: string;
  /** Where the thing the error is about was declared */
  declaredAt?: { sourcePath: string; line: number; column: number };
}

/**
 * Transpile result from server
 */
interface ITranspileResult {
  success: boolean;
  code: string;
  errors: ITranspileError[];
  cppDetected?: boolean;
}

/**
 * Parse symbols result from server
 */
interface IParseSymbolsResult {
  success: boolean;
  errors: Array<{
    line: number;
    column: number;
    message: string;
    severity: "error" | "warning";
  }>;
  symbols: ISymbolInfo[];
}

/**
 * Parse C header result from server
 */
interface IParseCHeaderResult {
  success: boolean;
  errors: Array<{
    line: number;
    column: number;
    message: string;
    severity: "error" | "warning";
  }>;
  symbols: ISymbolInfo[];
}

/**
 * Pending request tracker
 */
interface IPendingRequest {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

/**
 * Server client for cnx --serve
 */
class CnxServerClient {
  private process: ChildProcess | null = null;

  private readline: Interface | null = null;

  private requestId = 0;

  private readonly pendingRequests: Map<number, IPendingRequest> = new Map();

  private readonly outputChannel: vscode.OutputChannel;

  private isStarting = false;

  private hasRestarted = false;

  /** The wait before a crashed server is started again, while it runs */
  private restartTimer: NodeJS.Timeout | null = null;

  private serverPath: string = "";

  constructor(outputChannel: vscode.OutputChannel) {
    this.outputChannel = outputChannel;
  }

  /**
   * Start the server process
   */
  async start(): Promise<boolean> {
    if (this.process || this.isStarting) {
      return true;
    }

    this.isStarting = true;

    try {
      const serverPath = this.findServerBinary();

      this.serverPath = serverPath;
      this.outputChannel.appendLine(`Starting cnx server: ${serverPath}`);

      const launch = buildServerSpawn(serverPath);
      if (launch.missing) {
        this.outputChannel.appendLine(
          `Failed to start server: ${serverPath} not found`,
        );
        this.outputChannel.appendLine(SERVER_INSTALL_HINT);
        vscode.window.showWarningMessage(SERVER_INSTALL_HINT);
        this.isStarting = false;
        return false;
      }

      this.process = spawn(launch.command, launch.args, {
        stdio: ["pipe", "pipe", "pipe"],
        shell: false,
        windowsVerbatimArguments: launch.windowsVerbatimArguments,
      });

      // Set up readline for stdout
      this.readline = createInterface({
        input: this.process.stdout!,
        terminal: false,
      });

      this.readline.on("line", (line) => this.handleResponse(line));

      // Log stderr for debugging
      this.process.stderr?.on("data", (data) => {
        this.outputChannel.appendLine(
          `[server stderr] ${data.toString().trim()}`,
        );
      });

      // Handle process exit
      this.process.on("exit", (code, signal) => {
        this.outputChannel.appendLine(
          `cnx server exited (code: ${code}, signal: ${signal})`,
        );
        this.cleanup();

        // Auto-restart once on crash
        if (code !== 0 && !this.hasRestarted) {
          this.hasRestarted = true;
          this.outputChannel.appendLine("Attempting to restart server...");
          this.restartTimer = setTimeout(
            () => this.start(),
            SERVER_RESTART_DELAY_MS,
          );
        } else if (code !== 0) {
          vscode.window.showErrorMessage(
            "cnx server crashed. Please check the output channel for details.",
          );
        }
      });

      this.process.on("error", (err: NodeJS.ErrnoException) => {
        this.outputChannel.appendLine(`Server error: ${err.message}`);
        if (err.code === "ENOENT") {
          this.outputChannel.appendLine(SERVER_INSTALL_HINT);
          vscode.window.showWarningMessage(SERVER_INSTALL_HINT);
        }
        this.cleanup();
      });

      // Verify server is responsive
      const version = await this.getVersion();
      if (version) {
        this.outputChannel.appendLine(`cnx server v${version} started`);
        this.isStarting = false;
        this.hasRestarted = false; // Reset so future crashes can trigger restart
        return true;
      }

      // No shutdown request: a server that answered nothing would make the
      // editor wait out a second timeout
      this.outputChannel.appendLine("Server did not respond to getVersion");
      this.terminate();
      return false;
    } catch (err) {
      this.outputChannel.appendLine(
        `Failed to start server: ${err instanceof Error ? err.message : String(err)}`,
      );
      this.isStarting = false;
      return false;
    }
  }

  /**
   * Stop the server process
   */
  async stop(): Promise<void> {
    // A server that crashed a moment ago must not come back after this
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }

    if (!this.process) {
      return;
    }

    try {
      // The editor waits for this, so not for as long as any other request
      await this.sendRequest("shutdown", {}, SERVER_SHUTDOWN_TIMEOUT_MS);
    } catch {
      // Ignore shutdown errors
    }

    // Give the process a moment to exit gracefully
    await new Promise((resolve) => setTimeout(resolve, 100));

    this.terminate();
  }

  /**
   * Kill the server, if it is still there. Our own kill is not a crash, so
   * nothing restarts the server after it.
   */
  private terminate(): void {
    const server = this.process;
    if (!server) return;
    server.removeAllListeners("exit");
    if (process.platform === "win32" && server.pid) {
      // A .cmd shim runs the real server as a child of cmd.exe; kill the tree
      const taskkill = path.join(
        process.env.SystemRoot || "C:\\Windows",
        "System32",
        "taskkill.exe",
      );
      const killer = spawn(taskkill, ["/pid", String(server.pid), "/t", "/f"], {
        stdio: "ignore",
        windowsHide: true,
      });
      killer.on("error", () => server.kill());
    } else {
      server.kill();
    }
    this.cleanup();
  }

  /**
   * Check if server is running
   */
  isRunning(): boolean {
    return this.process !== null && !this.process.killed;
  }

  /**
   * Get server version
   */
  async getVersion(): Promise<string | null> {
    try {
      const result = (await this.sendRequest("getVersion", {})) as {
        version: string;
      };
      return result.version;
    } catch {
      return null;
    }
  }

  /**
   * Initialize the server with workspace configuration
   * Must be called after start() before transpile/parseSymbols
   */
  async initialize(workspacePath: string): Promise<boolean> {
    try {
      const result = (await this.sendRequest("initialize", {
        workspacePath,
      })) as { success: boolean };
      return result.success;
    } catch {
      return false;
    }
  }

  /**
   * Transpile cnx source code
   */
  async transpile(
    source: string,
    filePath?: string,
  ): Promise<ITranspileResult> {
    const params: Record<string, unknown> = { source };
    if (filePath) {
      params.filePath = filePath;
    }
    const result = (await this.sendRequest(
      "transpile",
      params,
    )) as ITranspileResult;
    return result;
  }

  /**
   * Parse symbols from cnx source
   */
  async parseSymbols(
    source: string,
    filePath?: string,
  ): Promise<IParseSymbolsResult> {
    const params: Record<string, unknown> = { source };
    if (filePath) {
      params.filePath = filePath;
    }
    const result = (await this.sendRequest(
      "parseSymbols",
      params,
    )) as IParseSymbolsResult;
    return result;
  }

  /**
   * Parse symbols from C/C++ header source
   */
  async parseCHeader(
    source: string,
    filePath?: string,
  ): Promise<IParseCHeaderResult> {
    const params: Record<string, unknown> = { source };
    if (filePath) {
      params.filePath = filePath;
    }
    const result = (await this.sendRequest(
      "parseCHeader",
      params,
    )) as IParseCHeaderResult;
    return result;
  }

  /**
   * Find the cnx binary
   */
  private findServerBinary(): string {
    const config = vscode.workspace.getConfiguration("cnx");
    return resolveServerBinary({
      customPath: config.get<string>("serverPath", ""),
      workspaceFolderPaths: (vscode.workspace.workspaceFolders ?? []).map(
        (folder) => folder.uri.fsPath,
      ),
      platform: process.platform,
      fileExists: fs.existsSync,
    });
  }

  /**
   * Send a JSON-RPC request
   */
  private sendRequest(
    method: string,
    params: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (!this.process?.stdin) {
        reject(new Error("Server not running"));
        return;
      }

      const id = ++this.requestId;
      const config = vscode.workspace.getConfiguration("cnx");
      const timeout = timeoutMs ?? config.get<number>("serverTimeout", 30000);

      // Set up timeout
      const timer = setTimeout(() => {
        const pending = this.pendingRequests.get(id);
        if (pending) {
          this.pendingRequests.delete(id);
          reject(new Error(`Request ${method} timed out after ${timeout}ms`));
        }
      }, timeout);

      // Store pending request
      this.pendingRequests.set(id, { resolve, reject, timer });

      // Send request
      const request = JSON.stringify({ id, method, params });
      this.process.stdin.write(request + "\n");
    });
  }

  /**
   * Handle a response line from the server
   */
  private handleResponse(line: string): void {
    try {
      const response = JSON.parse(line) as {
        id: number;
        result?: unknown;
        error?: { code: number; message: string };
      };

      const pending = this.pendingRequests.get(response.id);
      if (!pending) {
        this.outputChannel.appendLine(
          `Received response for unknown request: ${response.id}`,
        );
        return;
      }

      this.pendingRequests.delete(response.id);
      clearTimeout(pending.timer);

      if (response.error) {
        pending.reject(new Error(response.error.message));
      } else {
        pending.resolve(response.result);
      }
    } catch {
      this.outputChannel.appendLine(`Failed to parse response: ${line}`);
    }
  }

  /**
   * Clean up resources
   */
  private cleanup(): void {
    // Reject all pending requests
    for (const [id, pending] of this.pendingRequests) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Server stopped"));
      this.pendingRequests.delete(id);
    }

    if (this.readline) {
      this.readline.close();
      this.readline = null;
    }

    this.process = null;
    this.isStarting = false;
  }
}

export default CnxServerClient;
