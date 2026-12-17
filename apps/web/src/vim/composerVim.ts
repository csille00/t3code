import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

import { createVimPlugin, vimPluginKey } from "./vendor/vim-prosemirror";
import "./vendor/vim-prosemirror/vim-mode.css";

const MODE_LABEL: Record<string, string> = {
  normal: "NORMAL",
  visual: "VISUAL",
  "visual-line": "VISUAL LINE",
  replace: "REPLACE",
};

/** A badge above the composer naming the Vim mode; insert mode shows only the bar caret. */
function modeBadgePlugin() {
  return new Plugin({
    view(view: EditorView) {
      const doc = view.dom.ownerDocument;
      const badge = doc.createElement("div");
      badge.setAttribute("aria-hidden", "true");
      Object.assign(badge.style, {
        position: "fixed",
        left: "0",
        top: "0",
        zIndex: "40",
        pointerEvents: "none",
        padding: "1px 8px",
        borderRadius: "6px",
        font: "600 11px/18px ui-monospace, SFMono-Regular, Menlo, monospace",
        letterSpacing: "0.04em",
        color: "var(--primary-foreground)",
        background: "var(--primary)",
      });
      badge.hidden = true;
      doc.body.append(badge);

      const update = () => {
        const state = vimPluginKey.getState(view.state);
        const label = state ? (MODE_LABEL[state.mode] ?? "") : "";
        const text = [label, state?.statusMessage ?? ""].filter(Boolean).join("  ");
        badge.hidden = !view.hasFocus() || text === "";
        if (badge.hidden) return;
        badge.textContent = text;
        const anchor = view.dom.closest("[data-chat-composer-stack]") ?? view.dom;
        const rect = anchor.getBoundingClientRect();
        badge.style.transform = `translate(${rect.left + 12}px, ${rect.top - 24}px)`;
      };
      const onFocusChange = () => update();
      view.dom.addEventListener("focus", onFocusChange);
      view.dom.addEventListener("blur", onFocusChange);
      doc.defaultView?.addEventListener("resize", onFocusChange);
      update();
      return {
        update,
        destroy() {
          view.dom.removeEventListener("focus", onFocusChange);
          view.dom.removeEventListener("blur", onFocusChange);
          doc.defaultView?.removeEventListener("resize", onFocusChange);
          badge.remove();
        },
      };
    },
  });
}

/**
 * Vim keys in the composer: a block cursor in normal and visual mode, the usual bar caret in
 * insert mode. It starts in insert mode and returns there after a message is sent, so typing
 * right away always types. Enter still sends from any mode.
 */
export const ComposerVimMode = Extension.create({
  name: "composerVimMode",
  addProseMirrorPlugins() {
    const editor = this.editor;
    const tryCommand = (run: () => boolean) => {
      try {
        return run();
      } catch {
        return false;
      }
    };
    return [
      createVimPlugin(
        {
          undo: () => tryCommand(() => editor.commands.undo()),
          redo: () => tryCommand(() => editor.commands.redo()),
          indent: () => tryCommand(() => editor.commands.sinkListItem("listItem")),
          outdent: () => tryCommand(() => editor.commands.liftListItem("listItem")),
        },
        { initialMode: "insert", modeAfterExternalClear: "insert" },
      ),
      modeBadgePlugin(),
    ];
  },
});
