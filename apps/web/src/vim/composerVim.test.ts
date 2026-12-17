import { Schema } from "@tiptap/pm/model";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vite-plus/test";

import { createVimPlugin, vimPluginKey } from "./vendor/vim-prosemirror";

const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: { content: "text*", toDOM: () => ["p", 0] },
    text: {},
  },
});

function setup(text: string, cursor = 1 + text.length) {
  const plugin = createVimPlugin(
    { undo: () => false, redo: () => false },
    { initialMode: "insert", modeAfterExternalClear: "insert" },
  );
  const doc = schema.node("doc", null, [
    schema.node("paragraph", null, text ? [schema.text(text)] : []),
  ]);
  let state = EditorState.create({ schema, doc, plugins: [plugin] });
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, cursor)));
  const view = {
    get state() {
      return state;
    },
    dispatch(tr: Transaction) {
      state = state.apply(tr);
    },
    serializeForClipboard: () => ({ text: "", dom: null }),
  };
  const press = (key: string, mods: { metaKey?: boolean; isComposing?: boolean } = {}) =>
    plugin.props.handleKeyDown!.call(
      plugin,
      view as never,
      {
        key,
        ctrlKey: false,
        metaKey: mods.metaKey ?? false,
        altKey: false,
        shiftKey: false,
        isComposing: mods.isComposing ?? false,
        keyCode: 0,
      } as KeyboardEvent,
    );
  return {
    press,
    view,
    mode: () => vimPluginKey.getState(state)?.mode,
    text: () => state.doc.textContent,
    cursor: () => state.selection.head,
  };
}

describe("composer vim mode", () => {
  it("starts in insert mode and lets typing through", () => {
    const vim = setup("hello");
    expect(vim.mode()).toBe("insert");
    expect(vim.press("j")).toBe(false);
  });

  it("Escape enters normal mode, and normal-mode keys never type", () => {
    const vim = setup("hello");
    expect(vim.press("Escape")).toBe(true);
    expect(vim.mode()).toBe("normal");
    expect(vim.press("q")).toBe(true);
    expect(vim.text()).toBe("hello");
  });

  it("a second Escape with nothing pending falls through to the app", () => {
    const vim = setup("hello");
    vim.press("Escape");
    expect(vim.press("Escape")).toBe(false);
  });

  it("Escape cancels a pending operator before falling through", () => {
    const vim = setup("hello");
    vim.press("Escape");
    vim.press("d");
    expect(vim.press("Escape")).toBe(true);
    expect(vim.press("Escape")).toBe(false);
  });

  it("leaves Cmd shortcuts and IME composition alone", () => {
    const vim = setup("hello");
    vim.press("Escape");
    expect(vim.press("c", { metaKey: true })).toBe(false);
    expect(vim.press("Escape", { isComposing: true })).toBe(false);
  });

  it("Backspace in normal mode moves left instead of deleting", () => {
    const vim = setup("hello");
    vim.press("Escape");
    const before = vim.cursor();
    expect(vim.press("Backspace")).toBe(true);
    expect(vim.cursor()).toBe(before - 1);
    expect(vim.text()).toBe("hello");
  });

  it("returns to insert mode when sending clears the composer", () => {
    const vim = setup("hello");
    vim.press("Escape");
    vim.view.dispatch(vim.view.state.tr.delete(1, 6));
    expect(vim.mode()).toBe("insert");
  });

  it("stays in normal mode when a Vim edit empties the line", () => {
    const vim = setup("hello", 1);
    vim.press("Escape");
    vim.press("d");
    vim.press("d");
    expect(vim.text()).toBe("");
    expect(vim.mode()).toBe("normal");
  });
});
