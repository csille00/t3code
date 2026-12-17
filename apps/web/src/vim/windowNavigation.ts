import { isInsideKeybindingCapture } from "../shortcuts/dispatcher";
import { isTerminalFocused } from "../lib/terminalFocus";
import { moveWorkspaceFocusToward, type WorkspaceDirection } from "../lib/workspaceFocus";
import { boxOf, playFocusSmear } from "./focusSmear";

/**
 * Vim-style window moves: Ctrl+H/J/K/L focus the workspace area to the left, below, above or to
 * the right, like Ctrl+W h/j/k/l (or LazyVim's Ctrl+h/j/k/l).
 *
 * These keys live here rather than in keybindings.json: the server validates that file against
 * its own command list, so an installed backend would drop commands only this frontend knows.
 */
const DIRECTION_BY_KEY: Readonly<Record<string, WorkspaceDirection>> = {
  h: "left",
  j: "down",
  k: "up",
  l: "right",
};

export function vimWindowDirection(event: KeyboardEvent): WorkspaceDirection | undefined {
  if (!event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return undefined;
  return DIRECTION_BY_KEY[event.key.toLowerCase()];
}

/** Listens in the capture phase, ahead of text fields that bind Ctrl+H and Ctrl+K themselves. */
export function registerVimWindowNavigation(view: Window = window): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    const direction = vimWindowDirection(event);
    if (direction === undefined) return;
    // The shell keeps these keys: Ctrl+L clears, and Vim inside the terminal wants them too.
    // Rebinding a shortcut in Settings records the keys instead of acting on them.
    if (isTerminalFocused(view.document) || isInsideKeybindingCapture(event.target)) return;
    // The key is consumed even when there is no area that way, so text fields never act on it.
    event.preventDefault();
    event.stopImmediatePropagation();
    const doc = view.document;
    const before = doc.activeElement;
    const from = before && before !== doc.body ? boxOf(before.getBoundingClientRect()) : undefined;
    if (!moveWorkspaceFocusToward(direction, doc)) return;
    // Areas can focus a remembered control a frame later, so look once layout has settled.
    view.requestAnimationFrame(() => {
      const area = doc.activeElement?.closest<HTMLElement>("[data-workspace-area]");
      if (area && doc.activeElement !== before)
        playFocusSmear(doc, from, boxOf(area.getBoundingClientRect()));
    });
  };
  view.addEventListener("keydown", onKeyDown, true);
  return () => view.removeEventListener("keydown", onKeyDown, true);
}
