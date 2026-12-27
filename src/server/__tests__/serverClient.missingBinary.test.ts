import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import CnxServerClient from "../CnxServerClient";
import { SERVER_INSTALL_HINT } from "../resolveServerBinary";

vi.mock("../resolveServerBinary", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../resolveServerBinary")>()),
  default: () => path.join(os.tmpdir(), "no-cnx-installed-here", "cnx"),
}));

describe("CnxServerClient without a cnx command", () => {
  it("tells the user how to install cnx", async () => {
    const warning = vi.spyOn(vscode.window, "showWarningMessage");
    const client = new CnxServerClient(vscode.createMockOutputChannel());

    const started = await client.start();

    expect(started).toBe(false);
    expect(warning).toHaveBeenCalledWith(SERVER_INSTALL_HINT);
  });
});
