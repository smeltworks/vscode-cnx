import { describe, expect, it } from "vitest";
import WorkspaceScanner from "../WorkspaceScanner";

/** Access to the private glob matcher used for indexing exclusions */
const glob = WorkspaceScanner as unknown as {
  expandBraces: (pattern: string) => string[];
  matchesSegments: (segments: string[], pattern: string[]) => boolean;
};

const excluded = (relativePath: string, pattern: string): boolean => {
  const segments = relativePath.split("/");
  return glob.expandBraces(pattern).some((expanded) => {
    const patternSegments = expanded.split("/").filter(Boolean);
    return glob.matchesSegments(segments, patternSegments);
  });
};

describe("WorkspaceScanner indexing exclusion globs", () => {
  it.each(["build/output.cnx", "dist/output.cnx"])(
    "excludes %s with a brace alternative",
    (path) => {
      expect(excluded(path, "**/{build,dist}/**")).toBe(true);
    },
  );

  it("does not exclude a file outside the brace alternatives", () => {
    expect(excluded("other/output.cnx", "**/{build,dist}/**")).toBe(false);
  });

  it("supports nested brace alternatives", () => {
    expect(excluded("dist/output.cnx", "**/{build,{dist,tmp}}/**")).toBe(true);
  });

  it.each(["out1/output.cnx", "out9/output.cnx"])(
    "excludes %s with a bracket class range",
    (path) => {
      expect(excluded(path, "**/out[0-9]/**")).toBe(true);
    },
  );

  it("does not exclude a file outside the bracket class", () => {
    expect(excluded("outbox/output.cnx", "**/out[0-9]/**")).toBe(false);
  });

  it("supports negated bracket classes", () => {
    expect(excluded("out1/output.cnx", "**/out[!a-z]/**")).toBe(true);
    expect(excluded("outbox/output.cnx", "**/out[!a-z]/**")).toBe(false);
  });

  it("matches a directory segment so its whole subtree is skipped", () => {
    expect(excluded("dist", "**/dist/**")).toBe(true);
    expect(excluded("node_modules/pkg/a.cnx", "**/node_modules/**")).toBe(true);
  });

  it("keeps a comma inside a bracket class within a brace alternative", () => {
    const pattern = "**/{dist,out[!,.]}/**";
    expect(excluded("dist/output.cnx", pattern)).toBe(true);
    expect(excluded("out1/output.cnx", pattern)).toBe(true);
    expect(excluded("out,/output.cnx", pattern)).toBe(false);
    expect(excluded("out./output.cnx", pattern)).toBe(false);
  });

  it("keeps a brace inside a bracket class within a brace alternative", () => {
    const pattern = "**/{dist,[{]}/**";
    expect(excluded("dist/output.cnx", pattern)).toBe(true);
    expect(excluded("{/output.cnx", pattern)).toBe(true);
    expect(excluded("a/output.cnx", pattern)).toBe(false);
  });

  it("does not let an unmatched bracket span path segments", () => {
    const pattern = "**/{reports[,dist}/out[0-9]/**";
    expect(excluded("reports[/out1/file.cnx", pattern)).toBe(true);
    expect(excluded("dist/out1/file.cnx", pattern)).toBe(true);
    expect(excluded("other/out1/file.cnx", pattern)).toBe(false);
  });

  it("matches star and question-mark wildcards within a segment", () => {
    expect(excluded("src/file.cnx", "**/*.cnx")).toBe(true);
    expect(excluded("src/a1.cnx", "**/a?.cnx")).toBe(true);
    expect(excluded("src/a12.cnx", "**/a?.cnx")).toBe(false);
  });
});
