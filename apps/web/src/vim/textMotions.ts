/**
 * Vim's character-wise motions over any text that can be stepped one character at a time.
 * Positions sit on a character. A change of block (paragraph, list item, code line) counts as a
 * line break, the way Vim treats the end of a line.
 */
export interface TextStepper<P> {
  readonly next: (position: P) => P | null;
  readonly prev: (position: P) => P | null;
  /** The character at a position; line breaks read as "\n". */
  readonly char: (position: P) => string;
  /** Whether two neighbouring positions are on the same line. */
  readonly sameLine: (a: P, b: P) => boolean;
}

/** 0 blank, 1 punctuation, 2 word characters; a WORD (`big`) is anything but blanks. */
export function charClass(char: string, big = false): 0 | 1 | 2 {
  if (char === "" || /\s/u.test(char)) return 0;
  if (big) return 2;
  return /[\p{L}\p{N}_]/u.test(char) ? 2 : 1;
}

const lineBreak = <P>(s: TextStepper<P>, a: P, b: P) =>
  !s.sameLine(a, b) || s.char(a) === "\n" || s.char(b) === "\n";

/** `w` / `W`: the start of the next word, crossing lines. */
export function wordStart<P>(s: TextStepper<P>, from: P, big = false): P {
  const cls = (p: P) => charClass(s.char(p), big);
  let current = from;
  const start = cls(current);
  for (let next = s.next(current); ; next = s.next(current)) {
    if (next === null) return current;
    const crossed = lineBreak(s, current, next);
    current = next;
    if (crossed || cls(current) !== start) break;
  }
  while (cls(current) === 0) {
    const next = s.next(current);
    if (next === null) return current;
    current = next;
  }
  return current;
}

function wordEdge<P>(s: TextStepper<P>, from: P, big: boolean, step: (p: P) => P | null): P {
  const cls = (p: P) => charClass(s.char(p), big);
  let current = step(from);
  if (current === null) return from;
  while (cls(current) === 0) {
    const next = step(current);
    if (next === null) return current;
    current = next;
  }
  const word = cls(current);
  for (;;) {
    const next = step(current);
    if (next === null || lineBreak(s, current, next) || cls(next) !== word) return current;
    current = next;
  }
}

/** `e` / `E`: the end of this word, or of the next one when already at an end. */
export const wordEnd = <P>(s: TextStepper<P>, from: P, big = false): P =>
  wordEdge(s, from, big, s.next);

/** `b` / `B`: the start of this word, or of the previous one when already at a start. */
export const wordBack = <P>(s: TextStepper<P>, from: P, big = false): P =>
  wordEdge(s, from, big, s.prev);

/** `l`: one character right, stopping at the end of the line. */
export function charRight<P>(s: TextStepper<P>, from: P): P {
  const next = s.next(from);
  return next !== null && !lineBreak(s, from, next) ? next : from;
}

/** `h`: one character left, stopping at the start of the line. */
export function charLeft<P>(s: TextStepper<P>, from: P): P {
  const prev = s.prev(from);
  return prev !== null && !lineBreak(s, prev, from) ? prev : from;
}

/** The first and last characters of the line (block, or code line) holding `at`. */
export function lineSpan<P>(s: TextStepper<P>, at: P): { start: P; end: P } {
  let start = at;
  for (let prev = s.prev(start); prev !== null && !lineBreak(s, prev, start); prev = s.prev(start))
    start = prev;
  let end = at;
  for (let next = s.next(end); next !== null && !lineBreak(s, end, next); next = s.next(end))
    end = next;
  return { start, end };
}

/** `iw` / `aw`: the word (or run of blanks) under `at`; `around` adds the blanks after it. */
export function wordObject<P>(
  s: TextStepper<P>,
  at: P,
  around = false,
  big = false,
): { start: P; end: P } {
  const cls = (p: P) => charClass(s.char(p), big);
  const word = cls(at);
  let start = at;
  for (let prev = s.prev(start); prev !== null && !lineBreak(s, prev, start) && cls(prev) === word;)
    [start, prev] = [prev, s.prev(prev)];
  let end = at;
  for (let next = s.next(end); next !== null && !lineBreak(s, end, next) && cls(next) === word;)
    [end, next] = [next, s.next(next)];
  if (around && word !== 0) {
    for (let next = s.next(end); next !== null && !lineBreak(s, end, next) && cls(next) === 0;)
      [end, next] = [next, s.next(next)];
  }
  return { start, end };
}

/** Whether `b`, right after `a`, opens a new paragraph: a new block, or text after a blank line. */
function paragraphBreak<P>(s: TextStepper<P>, a: P, b: P): boolean {
  if (!s.sameLine(a, b)) return true;
  if (s.char(a) !== "\n" || s.char(b) === "\n") return false;
  const before = s.prev(a);
  return before !== null && s.sameLine(before, a) && s.char(before) === "\n";
}

function skipBlanks<P>(s: TextStepper<P>, from: P): P {
  let current = from;
  while (charClass(s.char(current)) === 0) {
    const next = s.next(current);
    if (next === null) return current;
    current = next;
  }
  return current;
}

function paragraphStart<P>(s: TextStepper<P>, from: P): P {
  let current = from;
  for (let prev = s.prev(current); prev !== null; prev = s.prev(current)) {
    if (paragraphBreak(s, prev, current)) break;
    current = prev;
  }
  return current;
}

/** `}`: the start of the next paragraph. */
export function paragraphForward<P>(s: TextStepper<P>, from: P): P {
  let current = from;
  for (let next = s.next(current); next !== null; next = s.next(current)) {
    const crossed = paragraphBreak(s, current, next);
    current = next;
    if (crossed) return skipBlanks(s, current);
  }
  return current;
}

/** `{`: the start of this paragraph, or of the previous one when already there. */
export function paragraphBackward<P>(s: TextStepper<P>, from: P): P {
  let current = from;
  let textBefore = false;
  for (let prev = s.prev(current); prev !== null; prev = s.prev(current)) {
    if (paragraphBreak(s, prev, current)) break;
    current = prev;
    if (charClass(s.char(current)) !== 0) textBefore = true;
  }
  if (textBefore) return skipBlanks(s, current);
  const prev = s.prev(current);
  return prev === null ? from : skipBlanks(s, paragraphStart(s, prev));
}
