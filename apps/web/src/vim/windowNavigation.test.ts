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

describe("nearestAreaToward with overlapping areas", () => {
  // The composer floats over the bottom of the conversation; a details card floats top right.
  const conversation = { left: 250, top: 0, right: 1150, bottom: 900 };
  const composer = { left: 250, top: 760, right: 1150, bottom: 900 };
  const details = { left: 900, top: 20, right: 1130, bottom: 300 };
  const terminal = { left: 250, top: 900, right: 1150, bottom: 1000 };
  const all = [
    { area: "conversation", rect: conversation },
    { area: "composer", rect: composer },
    { area: "details", rect: details },
    { area: "terminal", rect: terminal },
  ];
  const others = (from: string) => all.filter(({ area }) => area !== from);

  it("goes up from the composer into the conversation, not the card above it", () => {
    expect(nearestAreaToward("up", composer, { x: 1000, y: 830 }, others("composer"))).toBe(
      "conversation",
    );
  });

  it("goes down from the conversation's text into the composer before the terminal", () => {
    expect(
      nearestAreaToward("down", conversation, { x: 600, y: 400 }, others("conversation")),
    ).toBe("composer");
  });

  it("does not treat a small floating card as a split of the area under it", () => {
    expect(
      nearestAreaToward("up", conversation, { x: 1000, y: 600 }, others("conversation")),
    ).toBeUndefined();
  });
});
