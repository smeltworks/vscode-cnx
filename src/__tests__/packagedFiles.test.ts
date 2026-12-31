/**
 * What the VSIX holds: the extension, and nothing else from the repository
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { listFiles } from "@vscode/vsce";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");

/** Folders that ship whole. `dist/` is there only after a build. */
const SHIPPED_FOLDERS = ["dist/", "images/", "snippets/", "syntaxes/"];

/** Files at the root that ship */
const SHIPPED_FILES = [
  "LICENSE",
  "README.md",
  "language-configuration.json",
  "package.json",
];

const manifest = JSON.parse(
  fs.readFileSync(path.join(ROOT, "package.json"), "utf-8"),
) as {
  icon: string;
  contributes: {
    languages: Array<{ configuration: string }>;
    grammars: Array<{ path: string }>;
    snippets: Array<{ path: string }>;
  };
};

/** The files `vsce package` would put in the VSIX, with `/` on every platform */
async function packagedFiles(): Promise<string[]> {
  const files = await listFiles({ cwd: ROOT });
  return files.map((file) => file.replaceAll("\\", "/"));
}

describe("packaged files", () => {
  it("are only the extension's own: no hooks, workflows, plans or tool configs", async () => {
    const strays = (await packagedFiles()).filter(
      (file) =>
        !SHIPPED_FILES.includes(file) &&
        !SHIPPED_FOLDERS.some((folder) => file.startsWith(folder)),
    );

    expect(strays).toEqual([]);
  });

  it("include every file package.json points at outside the build", async () => {
    const { contributes } = manifest;
    const pointedAt = [
      manifest.icon,
      ...contributes.languages.map((language) => language.configuration),
      ...contributes.grammars.map((grammar) => grammar.path),
      ...contributes.snippets.map((snippets) => snippets.path),
    ].map((file) => path.posix.normalize(file));

    expect(await packagedFiles()).toEqual(
      expect.arrayContaining([...SHIPPED_FILES, ...pointedAt]),
    );
  });
});
