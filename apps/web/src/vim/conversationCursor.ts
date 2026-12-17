import { readLocalApi } from "../localApi";
import { runMainWindowCommand } from "../shortcuts/dispatcher";
import { type Box, playFocusSmear } from "./focusSmear";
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

/**
 * A Vim cursor over the conversation as a read-only buffer; `v`/`V` use a real selection so the
 * selection toolbar still works. The timeline is virtualized, so motions that leave the rendered
 * rows (`gg`, `G`, Ctrl+D/U) scroll first and place the cursor once rows render.
 */

interface Pos {
  readonly node: Text;
  readonly offset: number;
}

type Mode = "normal" | "visual" | "visual-line";

const AREA = '[data-workspace-area="conversation"]';
const ROW = "[data-timeline-row-id]";
const SKIP =
  'button, [role="button"], svg, script, style, textarea, input, select, [aria-hidden="true"], [hidden], [contenteditable]';
// Keys typed here belong to the control, not to the cursor.
const OWNS_KEYS =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"], [role="combobox"], [role="menu"], [role="menuitem"], [role="listbox"], [role="option"], [role="slider"], [role="spinbutton"], [role="dialog"], [role="alertdialog"]';
const BLOCK =
  "p, li, pre, h1, h2, h3, h4, h5, h6, blockquote, td, th, dt, dd, summary, figcaption, " + ROW;
const URL_PATTERN = /https?:\/\/[^\s<>"'`]+[^\s<>"'`.,;:!?)\]}]/g;
const SCROLL_OFF_LINES = 3;
const PENDING_MS = 1000;

function timelineScroller(area: HTMLElement): HTMLElement | undefined {
  const view = area.ownerDocument.defaultView;
  let element = area.querySelector<HTMLElement>("[data-timeline-root]")?.parentElement ?? null;
  while (element && view && area.contains(element)) {
    const { overflowY } = view.getComputedStyle(element);
    if (overflowY === "auto" || overflowY === "scroll") return element;
    element = element.parentElement;
  }
  return undefined;
}

/**
 * Whether text is on screen for the reader: screen-reader headings and labels faded out until
 * hover (timestamps) are skipped, so the cursor never lands somewhere invisible.
 */
function isShown(element: HTMLElement): boolean {
  if (element.closest(".sr-only")) return false;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 1 || rect.height <= 1) return false;
  const view = element.ownerDocument.defaultView;
  for (let current: HTMLElement | null = element, depth = 0; current && depth < 3; depth += 1) {
    if (view?.getComputedStyle(current).opacity === "0") return false;
    current = current.parentElement;
  }
  return true;
}

/** The rendered message text, in reading order. */
function collectText(scroller: HTMLElement): Text[] {
  const doc = scroller.ownerDocument;
  const walker = doc.createTreeWalker(scroller, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || !/\S/u.test((node as Text).data)) return NodeFilter.FILTER_REJECT;
      if (!parent.closest(ROW) || parent.closest(SKIP)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (isShown(node.parentElement!)) nodes.push(node);
  }
  return nodes;
}

function comparePos(a: Pos, b: Pos): number {
  if (a.node === b.node) return a.offset - b.offset;
  return a.node.compareDocumentPosition(b.node) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
}

/** Steps through the rendered text; rebuilt for each key, as rows mount and unmount. */
class TextIndex implements TextStepper<Pos> {
  readonly nodes: Text[];
  private readonly indexOf = new Map<Text, number>();
  private readonly pre = new Map<Text, boolean>();
  private readonly blocks = new Map<Text, Element | null>();

  constructor(readonly scroller: HTMLElement) {
    this.nodes = collectText(scroller);
    this.nodes.forEach((node, index) => this.indexOf.set(node, index));
  }

  has(pos: Pos | undefined): pos is Pos {
    return pos !== undefined && this.indexOf.has(pos.node) && pos.offset < pos.node.data.length;
  }

  first(node: Text): Pos {
    return { node, offset: 0 };
  }

  last(node: Text): Pos {
    return { node, offset: Math.max(0, node.data.length - 1) };
  }

  readonly next = (pos: Pos): Pos | null => {
    if (pos.offset + 1 < pos.node.data.length) return { node: pos.node, offset: pos.offset + 1 };
    const node = this.nodes[(this.indexOf.get(pos.node) ?? -2) + 1];
    return node ? this.first(node) : null;
  };

  readonly prev = (pos: Pos): Pos | null => {
    if (pos.offset > 0) return { node: pos.node, offset: pos.offset - 1 };
    const node = this.nodes[(this.indexOf.get(pos.node) ?? 0) - 1];
    return node ? this.last(node) : null;
  };

  private isPre(node: Text): boolean {
    let value = this.pre.get(node);
    if (value === undefined) {
      const view = node.ownerDocument.defaultView;
      value = view
        ? view.getComputedStyle(node.parentElement!).whiteSpace.startsWith("pre")
        : false;
      this.pre.set(node, value);
    }
    return value;
  }

  private blockOf(node: Text): Element | null {
    let block = this.blocks.get(node);
    if (block === undefined) {
      block = node.parentElement?.closest(BLOCK) ?? null;
      this.blocks.set(node, block);
    }
    return block;
  }

  readonly char = (pos: Pos): string => {
    const char = pos.node.data[pos.offset] ?? " ";
    return char === "\n" && !this.isPre(pos.node) ? " " : char;
  };

  readonly sameLine = (a: Pos, b: Pos): boolean =>
    a.node === b.node || this.blockOf(a.node) === this.blockOf(b.node);

  /** The text position at a DOM boundary point, or the nearest one in `direction`. */
  normalize(container: Node, offset: number, direction: 1 | -1 = 1): Pos | undefined {
    if (container instanceof Text && this.indexOf.has(container)) {
      return { node: container, offset: Math.max(0, Math.min(offset, container.data.length - 1)) };
    }
    const point = this.scroller.ownerDocument.createRange();
    try {
      point.setStart(container, offset);
    } catch {
      return undefined;
    }
    const after = this.nodes.find((node) => point.comparePoint(node, 0) > 0);
    if (direction === 1 || !after) return after ? this.first(after) : this.lastNode();
    const index = this.nodes.indexOf(after);
    const before = this.nodes[index - 1];
    return before ? this.last(before) : this.first(after);
  }

  lastNode(): Pos | undefined {
    const node = this.nodes.at(-1);
    return node ? this.last(node) : undefined;
  }
}

/** The box of the character at a position; blanks and line ends get a narrow block. */
function charBox(pos: Pos): Box | undefined {
  if (!pos.node.isConnected) return undefined;
  const range = pos.node.ownerDocument.createRange();
  range.setStart(pos.node, pos.offset);
  range.setEnd(pos.node, Math.min(pos.offset + 1, pos.node.data.length));
  const rects = Array.from(range.getClientRects()).filter((rect) => rect.height > 0);
  const rect = rects.find((candidate) => candidate.width > 0) ?? rects[0];
  if (!rect) return undefined;
  return {
    left: rect.left,
    top: rect.top,
    width: Math.max(rect.width, rect.height * 0.5),
    height: rect.height,
  };
}

function caretPosAt(doc: Document, x: number, y: number, index: TextIndex): Pos | undefined {
  const hit = doc.caretRangeFromPoint?.(x, y);
  return hit ? index.normalize(hit.startContainer, hit.startOffset) : undefined;
}

function overlay(doc: Document, style: Partial<CSSStyleDeclaration>): HTMLDivElement {
  const element = doc.createElement("div");
  element.setAttribute("aria-hidden", "true");
  Object.assign(element.style, {
    position: "fixed",
    left: "0",
    top: "0",
    pointerEvents: "none",
    zIndex: "40",
    ...style,
  });
  element.hidden = true;
  doc.body.append(element);
  return element;
}

function flashRange(doc: Document, range: Range): void {
  for (const rect of Array.from(range.getClientRects())) {
    if (rect.width === 0 || rect.height === 0) continue;
    const flash = overlay(doc, {
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      borderRadius: "2px",
      background: "color-mix(in oklab, var(--primary) 40%, transparent)",
    });
    flash.hidden = false;
    flash
      .animate([{ opacity: 1 }, { opacity: 1, offset: 0.4 }, { opacity: 0 }], { duration: 350 })
      .finished.finally(() => flash.remove());
  }
}

async function copyText(doc: Document, text: string): Promise<void> {
  try {
    await doc.defaultView!.navigator.clipboard.writeText(text);
  } catch {
    doc.execCommand("copy");
  }
}

function openUrl(url: string): void {
  void readLocalApi()
    ?.shell.openExternal(url)
    .catch(() => undefined);
}

/** The bare URL in a text node that covers `offset`, for `gx` on unlinked text. */
function urlAt(text: string, offset: number): string | undefined {
  for (const match of text.matchAll(URL_PATTERN)) {
    if (offset >= match.index && offset < match.index + match[0].length) return match[0];
  }
  return undefined;
}

export function registerVimConversationCursor(view: Window = window): () => void {
  const doc = view.document;
  const cursor = overlay(doc, {
    background: "white",
    mixBlendMode: "difference",
    borderRadius: "1px",
    willChange: "transform",
  });
  const status = overlay(doc, {
    padding: "1px 8px",
    borderRadius: "6px",
    font: "600 11px/18px ui-monospace, SFMono-Regular, Menlo, monospace",
    letterSpacing: "0.04em",
    color: "var(--primary-foreground)",
    background: "var(--primary)",
  });

  let mode: Mode = "normal";
  let head: Pos | undefined;
  let anchor: Pos | undefined;
  let goalX: number | undefined;
  let count = "";
  let pending = "";
  let pendingAt = 0;
  let animate = false;
  let frame = 0;
  let lastBox: Box | undefined;

  const activeArea = () => {
    const active = doc.activeElement;
    return active instanceof HTMLElement ? active.closest<HTMLElement>(AREA) : null;
  };

  const viewportOf = (scroller: HTMLElement) => {
    const rect = scroller.getBoundingClientRect();
    return { top: rect.top, bottom: rect.top + scroller.clientHeight, left: rect.left };
  };

  // Programmatic scrolling bypasses the wheel the timeline listens to before it stops following
  // the live end; tell it the reader is moving up.
  const releaseFollow = (scroller: HTMLElement) =>
    scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -1, bubbles: true }));

  const scrollBy = (scroller: HTMLElement, top: number) => {
    if (top < 0) releaseFollow(scroller);
    scroller.scrollBy({ top });
  };

  /** Scrolls so the cursor keeps a few lines of context above and below, like 'scrolloff'. */
  const keepVisible = (scroller: HTMLElement, pos: Pos) => {
    const box = charBox(pos);
    if (!box) return;
    const viewport = viewportOf(scroller);
    const margin = Math.min(box.height * SCROLL_OFF_LINES, scroller.clientHeight / 4);
    if (box.top < viewport.top + margin) scrollBy(scroller, box.top - viewport.top - margin);
    else if (box.top + box.height > viewport.bottom - margin)
      scrollBy(scroller, box.top + box.height - viewport.bottom + margin);
  };

  const render = () => {
    frame = 0;
    const area = activeArea();
    const scroller = area && timelineScroller(area);
    const box = scroller && head ? charBox(head) : undefined;
    const viewport = scroller ? viewportOf(scroller) : undefined;
    const visible =
      box && viewport && box.top + box.height > viewport.top && box.top < viewport.bottom;
    cursor.hidden = !visible;
    if (visible) {
      const moved =
        !lastBox ||
        Math.abs(lastBox.top - box.top) > box.height * 2 ||
        Math.abs(lastBox.left - box.left) > box.height * 6;
      if (animate && moved && lastBox)
        playFocusSmear(doc, lastBox, box, { glow: false, radius: "3px", blur: 3 });
      cursor.style.transition = animate ? "transform 70ms cubic-bezier(0.2, 0.8, 0.2, 1)" : "none";
      cursor.style.transform = `translate(${box.left}px, ${box.top}px)`;
      cursor.style.width = `${box.width}px`;
      cursor.style.height = `${box.height}px`;
      lastBox = box;
    }
    animate = false;
    const label = mode === "visual" ? "VISUAL" : mode === "visual-line" ? "VISUAL LINE" : "";
    const typed = `${count}${pending}`;
    const text = [label, typed].filter(Boolean).join("  ");
    status.hidden = !viewport || text === "";
    if (viewport && text) {
      status.textContent = text;
      status.style.transform = `translate(${viewport.left + 12}px, ${viewport.bottom - 28}px)`;
    }
    if (area) frame = view.requestAnimationFrame(render);
  };

  const startRendering = () => {
    if (!frame) frame = view.requestAnimationFrame(render);
  };

  const applySelection = (index: TextIndex) => {
    const selection = doc.getSelection();
    if (!selection) return;
    if (mode === "normal" || !head || !anchor) return;
    let [start, end] = comparePos(anchor, head) <= 0 ? [anchor, head] : [head, anchor];
    if (mode === "visual-line") {
      start = lineSpan(index, start).start;
      end = lineSpan(index, end).end;
    }
    const forward = comparePos(anchor, head) <= 0;
    const endOffset = Math.min(end.offset + 1, end.node.data.length);
    if (forward) selection.setBaseAndExtent(start.node, start.offset, end.node, endOffset);
    else selection.setBaseAndExtent(end.node, endOffset, start.node, start.offset);
  };

  const moveTo = (index: TextIndex, pos: Pos | undefined, keepGoal = false) => {
    if (!pos) return;
    head = pos;
    if (!keepGoal) goalX = undefined;
    keepVisible(index.scroller, pos);
    applySelection(index);
    animate = true;
    startRendering();
  };

  /** A cursor already on screen, else one placed at the top (or bottom) of what is visible. */
  const ensureHead = (index: TextIndex, prefer: "top" | "bottom" = "top"): Pos | undefined => {
    const viewport = viewportOf(index.scroller);
    const box = head && index.has(head) ? charBox(head) : undefined;
    if (head && box && box.top + box.height > viewport.top && box.top < viewport.bottom)
      return head;
    const above = box ? box.top < viewport.top : prefer === "top";
    const visible = index.nodes.filter((node) => {
      const rect = node.parentElement!.getBoundingClientRect();
      return rect.bottom > viewport.top && rect.top < viewport.bottom;
    });
    const node = above ? visible[0] : visible.at(-1);
    head = node ? index.first(node) : index.nodes[0] ? index.first(index.nodes[0]) : undefined;
    return head;
  };

  const afterLayout = (callback: () => void) =>
    view.requestAnimationFrame(() => view.requestAnimationFrame(callback));

  /** Moves a screen line with the browser's own line motion, keeping the column like Vim. */
  const vertical = (index: TextIndex, from: Pos, direction: 1 | -1): Pos => {
    const selection = doc.getSelection();
    const box = charBox(from);
    if (!selection || !box) return from;
    goalX ??= box.left + 1;
    selection.collapse(from.node, from.offset);
    selection.modify("move", direction === 1 ? "forward" : "backward", "line");
    let moved =
      selection.focusNode && index.normalize(selection.focusNode, selection.focusOffset, direction);
    if (!moved || comparePos(moved, from) === 0) {
      // The browser found no line that way inside message text; try the row geometry instead.
      const y = direction === 1 ? box.top + box.height * 1.5 : box.top - box.height * 0.5;
      moved = caretPosAt(doc, goalX, y, index);
      if (!moved || comparePos(moved, from) * direction <= 0) return from;
    }
    keepVisible(index.scroller, moved);
    const landed = charBox(moved);
    if (!landed) return moved;
    const column = caretPosAt(doc, goalX, landed.top + landed.height / 2, index);
    const columnBox = column && charBox(column);
    return column && columnBox && Math.abs(columnBox.top - landed.top) < landed.height / 2
      ? column
      : moved;
  };

  /** `0` and `$` on the screen line, via the browser's line boundaries. */
  const lineEdge = (index: TextIndex, from: Pos, direction: 1 | -1): Pos => {
    const selection = doc.getSelection();
    if (!selection) return from;
    selection.collapse(from.node, from.offset);
    selection.modify("move", direction === 1 ? "forward" : "backward", "lineboundary");
    if (!selection.focusNode) return from;
    let edge = index.normalize(selection.focusNode, selection.focusOffset, direction) ?? from;
    const fromBox = charBox(from);
    const edgeBox = charBox(edge);
    // The boundary after a wrapped line is the start of the next one.
    if (direction === 1 && fromBox && edgeBox && edgeBox.top > fromBox.top + fromBox.height / 2)
      edge = index.prev(edge) ?? edge;
    return edge;
  };

  const yank = (index: TextIndex, start: Pos, end: Pos) => {
    const range = doc.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, Math.min(end.offset + 1, end.node.data.length));
    const selection = doc.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    // The selection's text keeps the line breaks between paragraphs that the range's drops.
    const text = selection?.toString() ?? range.toString();
    selection?.removeAllRanges();
    flashRange(doc, range);
    void copyText(doc, text);
    moveTo(index, start);
  };

  const exitVisual = () => {
    mode = "normal";
    anchor = undefined;
    doc.getSelection()?.removeAllRanges();
    startRendering();
  };

  const openLink = () => {
    if (!head) return;
    const selection = doc.getSelection();
    const range = mode !== "normal" && selection?.rangeCount ? selection.getRangeAt(0) : undefined;
    const container = range?.commonAncestorContainer;
    const scope =
      container instanceof Element
        ? container
        : (container?.parentElement ?? head.node.parentElement);
    const link =
      (range
        ? Array.from(scope?.querySelectorAll<HTMLAnchorElement>("a[href]") ?? []).find((anchor) =>
            range.intersectsNode(anchor),
          )
        : undefined) ?? head.node.parentElement?.closest<HTMLAnchorElement>("a[href]");
    if (link) {
      link.click();
      return;
    }
    const url = range
      ? range.toString().match(URL_PATTERN)?.[0]
      : urlAt(head.node.data, head.offset);
    if (url) openUrl(url);
  };

  const repeat = (times: number, step: (pos: Pos) => Pos, from: Pos) => {
    let pos = from;
    for (let i = 0; i < times; i += 1) pos = step(pos);
    return pos;
  };

  /** The first character of the line after the one holding `pos`. */
  const lineAfter = (index: TextIndex, pos: Pos): Pos => {
    const { end } = lineSpan(index, pos);
    return index.next(end) ?? end;
  };

  const handleKey = (event: KeyboardEvent, area: HTMLElement): boolean => {
    const scroller = timelineScroller(area);
    if (!scroller) return false;
    const index = new TextIndex(scroller);
    if (index.nodes.length === 0) return false;
    const key = event.key;
    const now = view.performance.now();
    if (pending && now - pendingAt > PENDING_MS) pending = "";

    if (event.ctrlKey) {
      if (event.shiftKey || (key !== "d" && key !== "u")) return false;
      const from = ensureHead(index);
      const box = from && charBox(from);
      const viewport = viewportOf(scroller);
      const x = goalX ?? (box ? box.left + 1 : viewport.left + 24);
      const y = box ? box.top + box.height / 2 - viewport.top : scroller.clientHeight / 2;
      scrollBy(scroller, ((key === "d" ? 1 : -1) * scroller.clientHeight) / 2);
      afterLayout(() => {
        const fresh = new TextIndex(scroller);
        moveTo(fresh, caretPosAt(doc, x, viewportOf(scroller).top + y, fresh) ?? ensureHead(fresh));
      });
      count = "";
      return true;
    }

    // An existing mouse selection becomes the visual selection, so `y` and `gx` act on it.
    const native = doc.getSelection();
    let adopted = false;
    if (
      mode === "normal" &&
      native &&
      !native.isCollapsed &&
      native.anchorNode &&
      native.focusNode &&
      scroller.contains(native.anchorNode) &&
      (key === "y" || key === "v" || key === "o" || key === "g")
    ) {
      anchor = index.normalize(native.anchorNode, native.anchorOffset);
      const focus = index.normalize(native.focusNode, native.focusOffset, -1);
      if (anchor && focus) {
        mode = "visual";
        head = focus;
        adopted = true;
      }
    }

    const from = ensureHead(index, key === "k" || key === "G" ? "bottom" : "top");
    if (!from) return false;
    const times = Math.max(1, Number.parseInt(count || "1", 10));

    if (/^[1-9]$/.test(key) || (key === "0" && count !== "")) {
      count += key;
      startRendering();
      return true;
    }

    if (pending) {
      const sequence = pending + key;
      pending = "";
      count = "";
      switch (sequence) {
        case "gg": {
          releaseFollow(scroller);
          scroller.scrollTo({ top: 0 });
          afterLayout(() => {
            const fresh = new TextIndex(scroller);
            head = undefined;
            moveTo(fresh, ensureHead(fresh, "top"));
          });
          return true;
        }
        case "gx":
          openLink();
          return true;
        case "yy": {
          const { start } = lineSpan(index, from);
          const { end } = lineSpan(
            index,
            repeat(times - 1, (pos) => lineAfter(index, pos), from),
          );
          yank(index, start, end);
          return true;
        }
        case "yiw":
        case "yaw":
        case "yiW":
        case "yaW": {
          const span = wordObject(index, from, sequence[1] === "a", sequence[2] === "W");
          yank(index, span.start, span.end);
          return true;
        }
        case "yw":
        case "yW": {
          const next = wordStart(index, from, key === "W");
          const end = index.sameLine(from, next)
            ? (index.prev(next) ?? next)
            : lineSpan(index, from).end;
          yank(index, from, end);
          return true;
        }
        case "ye":
          yank(index, from, wordEnd(index, from));
          return true;
        case "y$":
          yank(index, from, lineSpan(index, from).end);
          return true;
        case "yi":
        case "ya":
          pending = sequence;
          pendingAt = now;
          startRendering();
          return true;
        default:
          startRendering();
          return true;
      }
    }

    const motion = (step: (pos: Pos) => Pos, keepGoal = false) => {
      moveTo(index, repeat(times, step, from), keepGoal);
      count = "";
      return true;
    };

    switch (key) {
      case "h":
        return motion((pos) => charLeft(index, pos));
      case "l":
        return motion((pos) => charRight(index, pos));
      case "j":
        return motion((pos) => vertical(index, pos, 1), true);
      case "k":
        return motion((pos) => vertical(index, pos, -1), true);
      case "w":
      case "W":
        return motion((pos) => wordStart(index, pos, key === "W"));
      case "b":
      case "B":
        return motion((pos) => wordBack(index, pos, key === "B"));
      case "e":
      case "E":
        return motion((pos) => wordEnd(index, pos, key === "E"));
      case "0":
        return motion((pos) => lineEdge(index, pos, -1));
      case "$":
        return motion((pos) => lineEdge(index, pos, 1));
      case "^": {
        return motion((pos) => {
          let first = lineEdge(index, pos, -1);
          while (/\s/u.test(index.char(first))) {
            const next = index.next(first);
            if (!next || !index.sameLine(first, next)) break;
            first = next;
          }
          return first;
        });
      }
      case "{":
      case "}":
        return motion((pos) =>
          key === "}" ? paragraphForward(index, pos) : paragraphBackward(index, pos),
        );
      case "H":
      case "M":
      case "L": {
        const viewport = viewportOf(scroller);
        const box = charBox(from);
        const line = box?.height ?? 20;
        const y =
          key === "H"
            ? viewport.top + line * (SCROLL_OFF_LINES + 0.5)
            : key === "L"
              ? viewport.bottom - line * (SCROLL_OFF_LINES + 0.5)
              : (viewport.top + viewport.bottom) / 2;
        const x = goalX ?? (box ? box.left + 1 : viewport.left + 24);
        moveTo(index, caretPosAt(doc, x, y, index) ?? from);
        count = "";
        return true;
      }
      case "G": {
        count = "";
        scroller.scrollTo({ top: scroller.scrollHeight });
        afterLayout(() => {
          scroller.scrollTo({ top: scroller.scrollHeight });
          const fresh = new TextIndex(scroller);
          const last = fresh.nodes.at(-1);
          moveTo(fresh, last ? lineSpan(fresh, fresh.last(last)).start : undefined);
        });
        return true;
      }
      case "g":
      case "y":
        if (key === "y" && mode !== "normal" && anchor) {
          const [start, end] = comparePos(anchor, from) <= 0 ? [anchor, from] : [from, anchor];
          const lines = mode === "visual-line";
          const yankStart = lines ? lineSpan(index, start).start : start;
          const yankEnd = lines ? lineSpan(index, end).end : end;
          mode = "normal";
          anchor = undefined;
          yank(index, yankStart, yankEnd);
          return true;
        }
        pending = key;
        pendingAt = now;
        startRendering();
        return true;
      case "Y": {
        count = "";
        if (mode !== "normal" && anchor) {
          const [start, end] = comparePos(anchor, from) <= 0 ? [anchor, from] : [from, anchor];
          mode = "normal";
          anchor = undefined;
          yank(index, lineSpan(index, start).start, lineSpan(index, end).end);
          return true;
        }
        yank(index, from, lineSpan(index, from).end);
        return true;
      }
      case "v":
      case "V": {
        count = "";
        const next: Mode = key === "v" ? "visual" : "visual-line";
        if (adopted) {
          moveTo(index, from, true);
          return true;
        }
        if (mode === next) {
          exitVisual();
          return true;
        }
        if (mode === "normal") anchor = from;
        mode = next;
        moveTo(index, from, true);
        return true;
      }
      case "o":
        if (mode === "normal" || !anchor) return false;
        [anchor, head] = [from, anchor];
        moveTo(index, head);
        return true;
      case "Escape":
        if (mode === "normal" && !count && !pending) return false;
        count = "";
        pending = "";
        if (mode !== "normal") exitVisual();
        startRendering();
        return true;
      case "/":
        count = "";
        return runMainWindowCommand("chat.find", event);
      case "i":
      case "a": {
        if (mode !== "normal") return false;
        const composer = doc.querySelector<HTMLElement>(
          '[data-workspace-area="composer"] [contenteditable="true"]',
        );
        if (!composer) return false;
        composer.focus();
        return true;
      }
      default:
        return false;
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    if (event.metaKey || event.altKey) return;
    const target = event.target;
    if (!(target instanceof HTMLElement) || target.closest(OWNS_KEYS)) return;
    const area = target.closest<HTMLElement>(AREA);
    if (!area) return;
    if (!handleKey(event, area)) return;
    event.preventDefault();
    event.stopPropagation();
  };

  // Clicking message text leaves focus on the page body; hand it to the conversation so the
  // keys reach it, and put the cursor where the click landed.
  const onClick = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const area = target.closest<HTMLElement>(AREA);
    const scroller = area && timelineScroller(area);
    if (!area || !scroller || !scroller.contains(target)) return;
    if (doc.activeElement === doc.body) area.focus({ preventScroll: true });
    const selection = doc.getSelection();
    if (!selection?.isCollapsed || !selection.focusNode || !scroller.contains(selection.focusNode))
      return;
    const index = new TextIndex(scroller);
    head = index.normalize(selection.focusNode, selection.focusOffset) ?? head;
    goalX = undefined;
    if (mode !== "normal") exitVisual();
    startRendering();
  };

  const onFocusIn = (event: FocusEvent) => {
    const area = event.target instanceof Element ? event.target.closest<HTMLElement>(AREA) : null;
    const scroller = area && timelineScroller(area);
    if (!scroller) return;
    lastBox = undefined;
    // Arriving from the composer below, start near the latest message when reading at the end.
    const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 8;
    ensureHead(new TextIndex(scroller), atEnd ? "bottom" : "top");
    startRendering();
  };

  const onFocusOut = (event: FocusEvent) => {
    const next = event.relatedTarget;
    if (next instanceof Element && next.closest(AREA)) return;
    if (mode !== "normal") {
      mode = "normal";
      anchor = undefined;
    }
    count = "";
    pending = "";
    cursor.hidden = true;
    status.hidden = true;
  };

  view.addEventListener("keydown", onKeyDown, true);
  doc.addEventListener("click", onClick, true);
  doc.addEventListener("focusin", onFocusIn);
  doc.addEventListener("focusout", onFocusOut);
  return () => {
    view.removeEventListener("keydown", onKeyDown, true);
    doc.removeEventListener("click", onClick, true);
    doc.removeEventListener("focusin", onFocusIn);
    doc.removeEventListener("focusout", onFocusOut);
    if (frame) view.cancelAnimationFrame(frame);
    cursor.remove();
    status.remove();
  };
}
