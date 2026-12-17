import { describe, expect, it } from "vite-plus/test";
import { smearKeyframes } from "./focusSmear";

describe("smearKeyframes", () => {
  const from = { left: 0, top: 500, width: 200, height: 20 };
  const to = { left: 250, top: 700, width: 650, height: 120 };

  it("starts on the source, stretches across both boxes, and ends on the target", () => {
    const [start, middle, end] = smearKeyframes(from, to);
    expect(start!.transform).toBe(`translate(-250px, -200px) scale(${200 / 650}, ${20 / 120})`);
    expect(middle!.transform).toBe(`translate(-250px, -200px) scale(${900 / 650}, ${320 / 120})`);
    expect(end!.transform).toBe("none");
    expect(end!.opacity).toBe(0);
  });
});
