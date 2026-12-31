import { describe, expect, it } from "vitest";
import { findInitializerTarget, isFollowedByName } from "../structInitializer";

/** The target for the first `word` found at or after `after` in the source */
const targetOf = (lines: string[], word: string, after: string = word) => {
  const line = lines.findIndex((each) => each.includes(after));
  const column = lines[line].indexOf(word, lines[line].indexOf(after));
  return findInitializerTarget(lines.join("\n"), line, column, word.length);
};

describe("findInitializerTarget", () => {
  it("names the declared variable of a one-line initializer", () => {
    expect(
      targetOf(["Motor.Config settings <- {speed: 10};"], "speed"),
    ).toEqual({ chain: ["settings"], line: 0, character: 13 });
  });

  it("finds every label of an initializer, not only the first", () => {
    expect(
      targetOf(["Config settings <- {speed: 10, limit: 20};"], "limit"),
    ).toEqual({ chain: ["settings"], line: 0, character: 7 });
  });

  it("finds a label on a later line than the `<-`", () => {
    const lines = [
      "void run(u32 speed) {",
      "  Config chosen <- {",
      "    speed: speed,",
      "    limit: 4",
      "  };",
      "}",
    ];

    expect(targetOf(lines, "speed", "speed: speed")).toEqual({
      chain: ["chosen"],
      line: 1,
      character: 9,
    });
    expect(targetOf(lines, "limit")).toEqual({
      chain: ["chosen"],
      line: 1,
      character: 9,
    });
  });

  it("is not a label for the value beside one", () => {
    expect(
      targetOf(["Config chosen <- {speed: speed};"], "speed", ": speed"),
    ).toBeUndefined();
  });

  it.each([
    ["global.settings <- {speed: 15};", ["global", "settings"], 0],
    ["  this.settings <- {speed: 15};", ["this", "settings"], 2],
    ["  motor.settings <- {speed: 15};", ["motor", "settings"], 2],
    ["  settings <- {speed: 15};", ["settings"], 2],
  ])("keeps the whole target of `%s`", (line, chain, character) => {
    expect(targetOf([line], "speed")).toEqual({ chain, line: 0, character });
  });

  it.each([
    ["a space before the dot", "  this .settings <- {speed: 15};"],
    ["a space after the dot", "  this. settings <- {speed: 15};"],
    [
      "a comment beside the dot",
      "  this /* member */ . settings <- {speed: 15};",
    ],
  ])("reads a target with %s", (_name, line) => {
    expect(targetOf([line], "speed")).toEqual({
      chain: ["this", "settings"],
      line: 0,
      character: 2,
    });
  });

  it("reads a target whose chain runs over two lines", () => {
    expect(
      targetOf(["  motor", "    .settings <- {speed: 15};"], "speed"),
    ).toEqual({ chain: ["motor", "settings"], line: 0, character: 2 });
  });

  it("has no chain when a part of the target is not a name", () => {
    expect(
      targetOf(["  items[0].settings <- {speed: 1};"], "speed")?.chain,
    ).toEqual([]);
  });

  it("adds the outer label for a struct inside a struct", () => {
    const lines = [
      "Config chosen <- {",
      "  speed: 1,",
      "  limits: {maximum: 5, minimum: 1}",
      "};",
    ];

    expect(targetOf(lines, "maximum")).toEqual({
      chain: ["chosen", "limits"],
      line: 0,
      character: 7,
    });
    expect(targetOf(lines, "minimum")).toEqual({
      chain: ["chosen", "limits"],
      line: 0,
      character: 7,
    });
  });

  it("finds a label after an inner initializer has closed", () => {
    expect(
      targetOf(["Config chosen <- {limits: {maximum: 5}, speed: 1};"], "speed"),
    ).toEqual({ chain: ["chosen"], line: 0, character: 7 });
  });

  it("has no chain when the target is not a chain of names", () => {
    expect(targetOf(["  items[0] <- {speed: 1};"], "speed")?.chain).toEqual([]);
  });

  it.each([
    ["a comment before the label", "Config chosen <- { /* note */ speed: 1};"],
    ["a comment before the colon", "Config chosen <- {speed /* rpm */: 1};"],
    ["a brace in a comment", "Config chosen <- { /* } */ speed: 1};"],
    ["a brace in a string", 'Config chosen <- {name: "}", speed: 1};'],
  ])("reads past %s", (_name, line) => {
    expect(targetOf([line], "speed")?.chain).toEqual(["chosen"]);
  });

  it.each([
    [
      "a register's member",
      ["register GPIO7 @ 0x42004000 {", "  DR: u32 rw,", "}"],
      "DR",
    ],
    ["a ternary's first value", ["u32 x <- (a = 1) ? speed : other;"], "speed"],
    ["a name outside any braces", ["speed: 1"], "speed"],
    ["a statement in a block", ["void run() {", "  speed <- 1;", "}"], "speed"],
  ])("is not a label for %s", (_name, lines, word) => {
    expect(targetOf(lines, word)).toBeUndefined();
  });

  it("is undefined for a line the source does not have", () => {
    expect(findInitializerTarget("u32 x <- 1;", 3, 0, 1)).toBeUndefined();
  });
});

describe("isFollowedByName", () => {
  it.each([
    ["Config settings <- {speed: 2};", "Config", true],
    ["void apply(Config settings) {", "Config", true],
    ["  mut Config\tsettings;", "Config", true],
    ["  return picked.speed + Config;", "Config", false],
    ["  u32 total <- Config + 1;", "Config", false],
    ["  u32 typed(u32 Config) {", "Config", false],
    ["  items[index] <- 2;", "index", false],
    ["  Config", "Config", false],
    ["  wait 5;", "wait", false],
  ])("for `%s` at `%s` is %s", (line, word, expected) => {
    expect(isFollowedByName(line, line.indexOf(word) + word.length)).toBe(
      expected,
    );
  });
});
