import { describe, expect, it } from "vite-plus/test";

import { nearestAreaToward, type WorkspaceDirection } from "../lib/workspaceFocus";
import { vimWindowDirection } from "./windowNavigation";

// The chat layout: sidebar | conversation over composer over terminal | right panel.
const rects = {
  sidebar: { left: 0, right: 250, top: 0, bottom: 1000 },
  conversation: { left: 250, right: 900, top: 0, bottom: 700 },
  composer: { left: 250, right: 900, top: 700, bottom: 820 },
  terminal: { left: 250, right: 900, top: 820, bottom: 1000 },
  panel: { left: 900, right: 1400, top: 0, bottom: 1000 },
};
type Area = keyof typeof rects;

const center = (area: Area) => ({
  x: (rects[area].left + rects[area].right) / 2,
  y: (rects[area].top + rects[area].bottom) / 2,
});

function move(
  from: Area,
  direction: WorkspaceDirection,
  point = center(from),
  areas: readonly Area[] = Object.keys(rects) as Area[],
) {
  return nearestAreaToward(
    direction,
    rects[from],
    point,
    areas.filter((area) => area !== from).map((area) => ({ area, rect: rects[area] })),
  );
}

describe("nearestAreaToward", () => {
  it("moves between columns like Ctrl+W h/l", () => {
    expect(move("conversation", "left")).toBe("sidebar");
    expect(move("conversation", "right")).toBe("panel");
    expect(move("panel", "left")).toBe("conversation");
  });

  it("moves within the chat column like Ctrl+W j/k", () => {
    expect(move("conversation", "down")).toBe("composer");
    expect(move("composer", "down")).toBe("terminal");
    expect(move("composer", "up")).toBe("conversation");
    expect(move("terminal", "up")).toBe("composer");
  });

  it("picks the area level with the focused control", () => {
    expect(move("sidebar", "right", { x: 100, y: 50 })).toBe("conversation");
    expect(move("sidebar", "right", { x: 100, y: 760 })).toBe("composer");
    expect(move("panel", "left", { x: 1000, y: 900 })).toBe("terminal");
  });

  it("does not wrap around at the edges", () => {
    expect(move("sidebar", "left")).toBeUndefined();
    expect(move("panel", "right")).toBeUndefined();
    expect(move("conversation", "up")).toBeUndefined();
    expect(move("sidebar", "down")).toBeUndefined();
  });

  it("tolerates neighbours that overlap by a border", () => {
    const overlapping = { ...rects.panel, left: 898 };
    expect(
      nearestAreaToward("right", rects.conversation, center("conversation"), [
        { area: "panel", rect: overlapping },
      ]),
    ).toBe("panel");
  });

  it("moves to the adjacent area rather than a farther one level with the focus point", () => {
    // Without the conversation, the top of the sidebar reaches the composer, not the panel beyond.
    expect(
      move("sidebar", "right", { x: 100, y: 50 }, ["sidebar", "composer", "terminal", "panel"]),
    ).toBe("composer");
  });
});

function key(init: Partial<KeyboardEvent>) {
  return { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, key: "", ...init };
}

describe("vimWindowDirection", () => {
  it("maps Ctrl+H/J/K/L to directions", () => {
    expect(vimWindowDirection(key({ ctrlKey: true, key: "h" }) as KeyboardEvent)).toBe("left");
    expect(vimWindowDirection(key({ ctrlKey: true, key: "j" }) as KeyboardEvent)).toBe("down");
    expect(vimWindowDirection(key({ ctrlKey: true, key: "k" }) as KeyboardEvent)).toBe("up");
    expect(vimWindowDirection(key({ ctrlKey: true, key: "l" }) as KeyboardEvent)).toBe("right");
  });

  it("ignores other modifiers and keys", () => {
    expect(vimWindowDirection(key({ key: "h" }) as KeyboardEvent)).toBeUndefined();
    expect(
      vimWindowDirection(key({ ctrlKey: true, metaKey: true, key: "h" }) as KeyboardEvent),
    ).toBeUndefined();
    expect(
      vimWindowDirection(key({ ctrlKey: true, shiftKey: true, key: "L" }) as KeyboardEvent),
    ).toBeUndefined();
    expect(vimWindowDirection(key({ ctrlKey: true, key: "x" }) as KeyboardEvent)).toBeUndefined();
  });
});
