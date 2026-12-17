# vim-prosemirror (vendored)

Vim keybindings for the composer, copied from
[vim-prosemirror](https://github.com/KevinChristian30/vim-prosemirror) 0.2.1
(commit `e8b4eb69213012d5611a26b42cc940450217c9f6`), MIT licensed (see `LICENSE`).

Changes for T3 Code, each marked `T3 Code:` in the source:

- Imports use `@tiptap/pm/*`; index access is checked for the repo's stricter compiler settings.
- Keys are ignored while an IME is composing and when Cmd or Option is held.
- Escape in normal mode with nothing to cancel falls through to the app (stop a running turn).
- Backspace and Delete in normal mode act as `h` and `x`.
- `createVimPlugin` takes an initial mode and a mode to return to when the document is cleared
  by something other than a Vim key (sending a message).
- Theme colors in `vim-mode.css`; the Tiptap wrapper is replaced by `src/vim/composerVim.ts`.

This folder is excluded from the repo's lint and format rules so it stays close to upstream.
