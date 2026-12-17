/**
 * A smear-cursor style trail for workspace moves: a soft blurred streak stretches from where
 * focus was to the area it landed in, then the area's edge glows briefly so it is easy to spot.
 */

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

const TRAIL_MS = 240;
const GLOW_MS = 650;

export function boxOf(rect: DOMRectReadOnly): Box {
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

/** Maps the target box onto `box` with a transform, so the animation stays on the compositor. */
function transformInto(target: Box, box: Box): string {
  const sx = Math.max(box.width, 1) / Math.max(target.width, 1);
  const sy = Math.max(box.height, 1) / Math.max(target.height, 1);
  return `translate(${box.left - target.left}px, ${box.top - target.top}px) scale(${sx}, ${sy})`;
}

/** The streak: the source, then both boxes stretched into one like a smear, then the target. */
export function smearKeyframes(from: Box, to: Box): Keyframe[] {
  const left = Math.min(from.left, to.left);
  const top = Math.min(from.top, to.top);
  const stretched: Box = {
    left,
    top,
    width: Math.max(from.left + from.width, to.left + to.width) - left,
    height: Math.max(from.top + from.height, to.top + to.height) - top,
  };
  return [
    { transform: transformInto(to, from), opacity: 0.55 },
    { transform: transformInto(to, stretched), opacity: 0.4, offset: 0.45 },
    { transform: "none", opacity: 0 },
  ];
}

function overlay(doc: Document, box: Box, style: Partial<CSSStyleDeclaration>): HTMLDivElement {
  const element = doc.createElement("div");
  element.setAttribute("aria-hidden", "true");
  Object.assign(element.style, {
    position: "fixed",
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
    pointerEvents: "none",
    zIndex: "2147483647",
    ...style,
  });
  doc.body.append(element);
  return element;
}

export function playFocusSmear(
  doc: Document,
  from: Box | undefined,
  to: Box,
  options: { readonly glow?: boolean; readonly radius?: string; readonly blur?: number } = {},
): void {
  const view = doc.defaultView;
  if (!view || typeof doc.body.animate !== "function") return;
  const reduceMotion = view.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

  if (from && !reduceMotion) {
    const trail = overlay(doc, to, {
      transformOrigin: "0 0",
      borderRadius: options.radius ?? "12px",
      background: "color-mix(in oklab, var(--primary) 70%, transparent)",
      filter: `blur(${options.blur ?? 10}px)`,
      willChange: "transform, opacity",
    });
    trail
      .animate(smearKeyframes(from, to), {
        duration: TRAIL_MS,
        easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
        fill: "forwards",
      })
      .finished.finally(() => trail.remove());
  }

  if (options.glow === false) return;
  const glow = overlay(doc, to, {
    borderRadius: "10px",
    boxShadow:
      "inset 0 0 0 2px var(--primary), inset 0 0 24px color-mix(in oklab, var(--primary) 35%, transparent)",
  });
  glow
    .animate([{ opacity: 1 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }], {
      duration: GLOW_MS,
      easing: "ease-out",
      fill: "forwards",
    })
    .finished.finally(() => glow.remove());
}
