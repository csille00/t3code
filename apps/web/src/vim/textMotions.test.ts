import { describe, expect, it } from "vite-plus/test";

import {
  charLeft,
  charRight,
  lineSpan,
  paragraphBackward,
  paragraphForward,
  type TextStepper,
  wordBack,
  wordEnd,
  wordObject,
  wordStart,
} from "./textMotions";

// Each string is one block (a separate line); positions are absolute character indexes.
function stepper(blocks: string[]): { s: TextStepper<number>; at: (needle: string) => number } {
  const text = blocks.join("");
  const lineOf: number[] = [];
  blocks.forEach((block, line) => {
    for (const _ of block) lineOf.push(line);
  });
  return {
    s: {
      next: (p) => (p + 1 < text.length ? p + 1 : null),
      prev: (p) => (p > 0 ? p - 1 : null),
      char: (p) => text[p]!,
      sameLine: (a, b) => lineOf[a] === lineOf[b],
    },
    at: (needle) => text.indexOf(needle),
  };
}

describe("word motions", () => {
  const { s, at } = stepper(["foo.bar baz", "next line", "code\nmore"]);

  it("w stops at punctuation and word starts, and crosses lines", () => {
    expect(wordStart(s, at("foo"))).toBe(at(".bar"));
    expect(wordStart(s, at(".bar"))).toBe(at("bar"));
    expect(wordStart(s, at("baz"))).toBe(at("next"));
    expect(wordStart(s, at("code"))).toBe(at("more"));
  });

  it("W treats punctuation as part of the word", () => {
    expect(wordStart(s, at("foo"), true)).toBe(at("baz"));
  });

  it("e goes to word ends and b back to word starts", () => {
    expect(wordEnd(s, at("foo"))).toBe(at(".bar") - 1);
    expect(wordEnd(s, at("baz"))).toBe(at("baz") + 2);
    expect(wordEnd(s, at("baz") + 2)).toBe(at("next") + 3);
    expect(wordBack(s, at("baz"))).toBe(at("bar"));
    expect(wordBack(s, at("next"))).toBe(at("baz"));
    expect(wordBack(s, at("next") + 2)).toBe(at("next"));
  });
});

describe("line-bound motions", () => {
  const { s, at } = stepper(["one two", "three"]);

  it("h and l stop at the ends of the line", () => {
    expect(charRight(s, at("two") + 2)).toBe(at("two") + 2);
    expect(charLeft(s, at("three"))).toBe(at("three"));
    expect(charRight(s, at("one"))).toBe(at("one") + 1);
  });

  it("finds the line around a position", () => {
    expect(lineSpan(s, at("two"))).toEqual({ start: 0, end: at("two") + 2 });
  });

  it("selects inner and around words", () => {
    expect(wordObject(s, at("one") + 1)).toEqual({ start: 0, end: 2 });
    expect(wordObject(s, at("one") + 1, true)).toEqual({ start: 0, end: 3 });
  });
});

describe("paragraph motions", () => {
  const { s, at } = stepper(["First para here.", "Second para.", "code a\ncode b\n\ncode c"]);

  it("} goes to the start of the next block, or past a blank line in code", () => {
    expect(paragraphForward(s, at("para here"))).toBe(at("Second"));
    expect(paragraphForward(s, at("Second"))).toBe(at("code a"));
    expect(paragraphForward(s, at("code a"))).toBe(at("code c"));
  });

  it("{ goes to the start of this paragraph, then the previous one", () => {
    expect(paragraphBackward(s, at("para."))).toBe(at("Second"));
    expect(paragraphBackward(s, at("Second"))).toBe(at("First"));
    expect(paragraphBackward(s, at("code c"))).toBe(at("code a"));
    expect(paragraphBackward(s, at("code b"))).toBe(at("code a"));
  });
});
