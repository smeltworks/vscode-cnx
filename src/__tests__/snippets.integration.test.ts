/**
 * Every snippet, expanded and transpiled by the real cnx server.
 * A snippet that inserts code cnx rejects fails here.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import CnxServerClient from "../server/CnxServerClient";
import { describeIntegration, startServerClient } from "./helpers";

interface ISnippet {
  prefix: string;
  body: string | string[];
}

/** What makes one expanded snippet a whole cnx program */
interface ISnippetHost {
  /** Text for a placeholder the user is meant to overwrite, by its default */
  fill?: Record<string, string>;
  /** The code a fragment sits in */
  wrap?: (body: string) => string;
  /** True when the snippet names the target itself */
  namesTarget?: boolean;
}

const SNIPPETS_DIR = path.resolve(__dirname, "fixtures", "snippets");

const snippets = Object.entries(
  JSON.parse(
    fs.readFileSync(
      path.resolve(__dirname, "../../snippets/cnx.json"),
      "utf-8",
    ),
  ) as Record<string, ISnippet>,
);

const inFunction = (body: string): string =>
  `void host(u32 count) {\n${body}\n}`;
const COMPARISON = { condition: "count < 10" };

const HOSTS: Record<string, ISnippetHost> = {
  scope: {},
  scopep: {},
  register: {},
  regmem: { wrap: (body) => `register Host {\n${body}\n}` },
  struct: {},
  enum: {},
  bitmap: {},
  fn: {},
  pfn: { wrap: (body) => `scope Host {\n${body}\n}` },
  main: {},
  mainret: {},
  for: { wrap: inFunction },
  forr: {
    wrap: (body) => `void host() {\nu8[4] array <- [0*];\n${body}\n}`,
  },
  while: { wrap: inFunction, fill: COMPARISON },
  dowhile: { wrap: inFunction, fill: COMPARISON },
  forever: { wrap: inFunction },
  if: { wrap: inFunction, fill: COMPARISON },
  ife: { wrap: inFunction, fill: COMPARISON },
  ifei: {
    wrap: inFunction,
    fill: { condition1: "count < 10", condition2: "count > 20" },
  },
  switch: { wrap: (body) => `void host(u32 value) {\n${body}\n}` },
  case: {
    wrap: (body) =>
      `void host(u32 count) {\nswitch (count) {\n${body}\ncase 2 { }\ndefault { }\n}\n}`,
    fill: { value: "1" },
  },
  var: {},
  mut: {},
  arr: {},
  arri: {},
  incl: { fill: { filename: "included" } },
  incs: {},
  isr: {},
  tern: {
    wrap: (body) =>
      `u32 host(u32 count, u32 limit) {\nu32 larger <- ${body};\nreturn larger;\n}`,
    fill: {
      condition: "count > limit",
      trueValue: "count",
      falseValue: "limit",
    },
  },
  clamp: {},
  wrap: {},
  target: { namesTarget: true },
};

/** A choice placeholder: `${3|rw,ro,wo|}` */
const CHOICE = /\$\{\d+\|([^|}]*)\|\}/;

/**
 * A snippet body as the editor inserts it, before the user types anything:
 * once for each choice the user can pick.
 */
function expandSnippet(
  snippet: ISnippet,
  fill: Record<string, string>,
): string[] {
  const body = Array.isArray(snippet.body)
    ? snippet.body.join("\n")
    : snippet.body;
  const choices = CHOICE.exec(body)?.[1].split(",") ?? [""];

  return choices.map((choice) =>
    body
      .replace(CHOICE, choice)
      .replace(/\$\{\d+:([^}]*)\}/g, (_all, text: string) => fill[text] ?? text)
      .replace(/\$\{\d+\}|\$\d+/g, ""),
  );
}

describeIntegration("snippets", () => {
  let client: CnxServerClient;

  beforeAll(async () => {
    client = await startServerClient();
    await client.initialize(SNIPPETS_DIR);
  });

  afterAll(async () => {
    await client.stop();
  });

  it.each(snippets)(
    "%s inserts code cnx accepts, whichever choice is picked",
    async (_name, snippet) => {
      const host = HOSTS[snippet.prefix];
      expect(host, `no host for the '${snippet.prefix}' snippet`).toBeDefined();

      for (const expanded of expandSnippet(snippet, host.fill ?? {})) {
        const program = host.wrap ? host.wrap(expanded) : expanded;
        const source = host.namesTarget
          ? program
          : `#pragma target host\n${program}`;

        const result = await client.transpile(
          source,
          path.join(SNIPPETS_DIR, "snippet.cnx"),
        );

        expect(
          result.errors.map((error) => error.message),
          expanded,
        ).toEqual([]);
        expect(result.success).toBe(true);
      }
    },
  );

  it("has a snippet for every host", () => {
    const prefixes = snippets.map(([, snippet]) => snippet.prefix);
    expect(Object.keys(HOSTS).filter((key) => !prefixes.includes(key))).toEqual(
      [],
    );
  });
});
