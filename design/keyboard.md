# Keyboard and focus

Lo is keyboard first, not keyboard only: every action has a key and a visible control, and you can
reach and open every block, row, link and control without a mouse. Lo's keys are single keys that
act on what has focus. They work with Vim keys off, the default, and on. Nothing may depend on Vim.
Every key can be remapped in `~/.config/lo/keymap`.

## Vim keys

"Vim keys" in the command palette and Settings › Keyboard switches the `editor.vim` setting, and
every code view and comment box follows at once.

- **Off, as Lo starts,** code has a caret, as text anywhere does: click to place it, arrows to move
  it, Shift with either to select, `⌘C` to copy, and `/` or `⌘F` to search. A comment box is typed
  in from the moment it has focus, and one `Esc` closes it and keeps the draft. No mode shows
  anywhere.
- **On,** code views and comment boxes run CodeMirror's Vim package: modes, counts, operators, its
  own `/` search and visual mode. A box opens in insert mode; `Esc` leaves it, and `Esc` again
  closes the box.
- **Lo's own keys are the same either way:** `j` `k`, `g d`, `] c`, `c`, `e` and the rest. A key
  that acts on the lines `v` selected acts on the lines a selection covers with Vim keys off.
- **A new command must run with Vim keys off.** A test runs every command's keys that way and fails
  on one only a Vim mode could reach. The keys documented as Vim's own are `j`, `k`, `g g`, `G`,
  `/`, `n` and `N`, which a code view runs itself while Vim keys are off, and `v` and the box's
  `Esc` out of insert mode, which only Vim has.

## Rules

- **Every action gets a key before it ships,** and appears in the command palette (`⌘⇧P`), Keyboard
  shortcuts (`?`) and the right-click menu where one makes sense.
- **Every action gets a control too,** drawn where its target is, which runs the command as its key
  does. Its command says where in `keys.ts` (`control`, `menu` or `bar`), and a check fails on one
  that doesn't. "Every action has a control" in [`README.md`](README.md#every-action-has-a-control)
  has the pieces: `HintButton`, `MoreButton` and the controls a code view draws.
- **Show the key where it works now.** Main buttons, dialog buttons, menu items, segmented controls
  and hint rows carry `lo-kbd` (one key) or `lo-keys` (a sequence such as `] b`), after the label. A
  control repeated on every card or row shows its key only on the one the keyboard is on, and in its
  tooltip on the others. Chords are one key (`⌘⇧P`); sequences are separate keys with no plus sign.
- **Write keys in their macOS form in docs.** On Linux, Ctrl replaces `⌘`; the app shows each
  platform its own. The exceptions are under Linux, below.
- **Don't take a key that's already used,** by Lo or by Vim habits people bring with them
  (`j k w b gg G v / n`). Check [`docs/keys.md`](../docs/keys.md) before adding one.
- **Copying is `y` plus a letter** (`yy`, `yl`, `yp`, `ya`). There is no single-key `y`, so none
  collides with them. With Vim keys on, what Vim yanks in code is copied too, and in visual mode `y`
  is Vim's, at once.
- **Families stay families.** `]`/`[` jump forward and back, `g` goes somewhere, `z` folds, `⌘` acts
  on the window or the review. `\` is the row: `⌘\` and `⌘⇧\` its panels, `\` the other view. `<`,
  `>` and `=` size what has focus.
- **Two keys are one shortcut or nothing.** The first is held, in the status bar, for as long as it
  takes, and the second never means what it does alone. Where the two are no shortcut, neither acts,
  and the status bar says where they work, or that they're none. In a code view with Vim keys on
  both go to Vim, and only to Vim. A test presses every first key and every second one in each scope
  (`window/commands/sequences.test.ts`). With Vim keys off, one key of the diff's pressed in other
  code, a file shown whole or an overview's, says where it works as well (`noKey`).
- **A key that scrolls a list moves the keyboard's row with it:** `gg`, `G`, `PgUp` and `PgDn` never
  leave it out of sight (`pageList` in `@lo/ui`).
- **Single letters act on what has focus.** In the file tree, `t`, `f`, `l` and `h` mean tree
  things; in the diff, the table's meanings hold.
- **One act has one key, wherever it is.** `gx` opens what has focus on GitHub, and the pull request
  itself where nothing smaller has focus; `i` edits; `dd` deletes, or removes what loses its place,
  and asks first; `⌘⏎` only sends; `⌥⏎` is the other way, in a comment box as in a palette; and `/`
  searches wherever `⌘F` does. So a thing's keys go wherever it's listed: a thread's work in the
  threads panel and the timeline too, and a line's and its file's in a popover open at that line
  (`on` in the popover's target).
- **A right-click menu lists what its target can do, with the keys,** and greys what can't run
  there, with the reason. `Menu` or `⇧F10` opens the menu of what has focus, a link's own on a link,
  at it: under a list's row or the cursor's line, wherever the view is scrolled; `j`/`k` or the
  arrows move, `⏎` runs, and `Esc` closes it and gives focus back where it was. A menu runs the same
  command a key does, on what was clicked.
- **A key that edits text never runs a command in a field that can be edited.** The keys are those
  that delete a word or to the line's start (`⌥⌫`, `⌘⌫`, `⌥⌦`; Ctrl+Backspace and Ctrl+Delete on
  Linux), select all, undo and redo, and move the caret or the selection by word, line, paragraph
  and document (`⌥←` `⌥→` `⌥↑` `⌥↓`, `⌘←` `⌘→` `⌘↑` `⌘↓`, Home and End, with and without `⇧`; Ctrl
  with the arrows, Home and End on Linux). On macOS they also take in the `⌃` keys every text field
  has from Emacs: `⌃A` `⌃E` `⌃B` `⌃F` `⌃P` `⌃N` (with and without `⇧`), `⌃H` `⌃D` `⌃K` `⌃T` and
  `⌃O`. `textEditingKeys` in the command engine lists each system's. A field that can be edited is
  an input or text area that isn't read-only, or editable content, such as a comment box's text, in
  any mode; a code view's read-only text isn't one. There the keys are the field's, whatever the
  scope. A command on one of them goes in a scope that holds no field, as Clear filter's `⌘⌫` works
  in Recent's list and not in the filter field above it. Only a command that changes the text of the
  field it's pressed in says `editsField`, which gives it the keys there. `checkEditingKeys` fails
  on any other, naming it, but those the app lists as leaving their key to a field: Back's `⌃O` goes
  back everywhere but in a field on macOS, which opens a line with it. The app lists both in
  `window/commands/fieldless.ts`, and the window logs an error when a field has focus in a scope
  listed as holding none, as the check is wrong then.

## Groups, the palette and Keyboard shortcuts

- **Every command is in one of eight groups,** in this order, the same in the command palette,
  Keyboard shortcuts and the menu bar: Go, Review, Comments, Code, View, Merge, Tabs and App.
  `groups` in the command engine is the list, and a command's `group` can only be one of them.
- **Keyboard shortcuts opens on "Here":** the keys that work in what has focus, now. Every other
  area of the window is a tab, one focus scope each. A command with no key shows only with "Show all
  commands" on, and Vim's tags only with Vim keys on.
- **A command's description is one line in the reader's words,** for what its label can't say. The
  palette and Keyboard shortcuts show it under the label. Code in a label or a description is in
  backticks, and both draw it as code.

## The menu bar

The menu bar holds actions on the window and the pull request. Preferences and one-time set-up live
in Settings.

- **The menus are a fixed list,** in this order: Lo, File, Edit, View, Go, Review, Window and Help.
  `barMenus` in `apps/desktop/src/platform/menu.ts` gives each its sections, and a command joins one
  by name in its `bar`: the menu, the section and its order there. A test fails on a command that
  names a menu or a section the list doesn't have.
- **A switch shows a check, and a choice a radio mark,** for what's on now. A command declared a
  `toggle` says when it's checked, and a test fails on one that doesn't. The window sends the menu
  again after every command that runs and every click in the page, and a click on a check or radio
  item in the menu has main draw it again from what the window last sent, so the mark never drifts.
- **Each choice is a section of its own.** Electron makes one choice of every radio item between two
  separators, so two choices in one section would check one item of the two. A test lists the
  choices in the menu by section, and fails on a new one until it's listed there.
- **Full screen on macOS is the system's own item,** which says "Enter Full Screen" or "Exit Full
  Screen" for what a click does, so it shows no check. Linux's Full screen is Lo's, and checked.
- **Linux gets the same tree,** from the menu button at the end of the tab strip, or `F10`. It acts
  on what has focus, as a menu bar does: opened from the strip by the keyboard, it acts on what had
  focus before the strip, which gets focus back.

## Focus

- Keyboard focus shows `--lo-ring`: a 1.5 px Powder edge and a soft halo. Rows in lists, tabs and
  summaries use `--lo-ring-inset`. A list or tree shows it on its row, and nowhere while it has
  none.
- Focus only shows for the keyboard (`:focus-visible`). Pointer clicks don't draw a ring.
- Focus is where the keyboard is. **Current** (a Powder ball, `lo-current` behind) is what's on
  screen. Both can show at once, on different rows.
- A focused overview block shows its keys in a hint chip at its bottom right.
- In code, the cursor glows while the view has focus and goes hollow when it loses it.
- The mode (`NORMAL`, `V-LINE`, `INSERT`) shows only with Vim keys on, and then once in the status
  bar and in the focused box.
- `Esc` always returns focus to the view that had it last and closes the nearest popover.
- **Keys act on the view on screen.** A click on the window's chrome, such as a tab, a switch or a
  toggle, leaves focus where it was, and a key pressed on a control there, or on nothing, goes to
  what's in front: the view, or a dialog, menu or popover that's open. Chrome is what can't be
  selected (`user-select: none`), so anything in it to type in or copy still takes a click.
- **A box keeps its keys until you click away from it.** A click on the edge of the comment box
  you're writing in, on its heading or between its buttons, leaves focus in it. One on nothing in a
  view, in that box's or in the one beside it, takes the keys to that view, so no letter goes in the
  box.
- **A key never acts on what you can't see.** Sight is asked of what the key acts on: some of the
  line, or of the thread's own card, has to be on screen, clear of the pinned header and of anything
  over it. A key on what's hidden brings it back, so the next press acts. Where nothing moves for
  that, it's as much in sight as it gets, and the same press acts, so no key is dead. One on a file
  takes the file the tree marks. A command on a line or a header that acts on its thread or its file
  says so in its `keys.ts` (`acts`).
- **Words meant for a field are never commands.** People type on as soon as they've pressed `c`, so
  when a command that opens a field can't, the letters that follow at once do nothing, but for the
  key that asked, which asks again. It's the same after a key that only brought its line back, and
  the status bar then says to press it again. Such a command says `opensField` in its `keys.ts`.
- **A view, a tab and a popup give focus back where it was.** A tab or a view comes back with focus
  on what had it there, a half-written comment first of all; a click on nothing in a view leaves
  that behind. A popover or menu gives it back to what had it as it opened, or else to its trigger.
- **Focus never falls to the page with what had it.** When the focused element leaves the page, as a
  Try again does that goes once pressed, the browser drops focus on the body, where none of the
  view's keys work. Instead focus goes to the nearest part of the view still there: the nearest
  scope (`data-lo-scope`) around that element that's still on the page, but never the window's own,
  so the view's keys work at once. One handler on the window does it (`catchFocus` in the command
  engine), a frame after the element goes, once React, Base UI and a closing popup have done their
  own focus work, and only while focus is still on the body. Focus that went anywhere by then, as a
  dialog giving it back to its trigger, stays there, and so does focus that left an element still on
  the page, by a click on nothing or the window losing focus. Should focus fall without a word, the
  next key pressed on the body catches it, before the key is matched. A code view's scope gives it
  to the view (its source's `focus`), which puts it in its text, where its cursor and Vim keys are,
  in the pane that had focus last, the cursor where it was. Any other scope takes it itself, made
  focusable (`tabIndex = -1`) if it can't be, and drawing no ring, until focus leaves it, for
  anywhere but the window losing focus.
- **A better place than the scope is the view's to give.** Where one exists, such as the field a
  button was beside, the stack's tree above the note that held a Try again, or a dialog's main
  button, the view moves focus there itself as the element goes, and the window's handler finds
  focus taken. `handOffFocus` in `@lo/ui` does it: given what's leaving and where focus goes, it
  acts only if focus was inside what's leaving, and a microtask on, once React has drawn what
  replaces it, only if focus fell to the page or stays on what can no longer hold it, as a button in
  a row that closes. Focus that went anywhere else by then stays. A row or other element made to
  take focus this way draws no ring (`data-lo-caught`) and is no stop for `Tab`. So a banner's "+1"
  hands focus to the next banner's "+1", or its action where it has none; Dismiss to the same button
  on the banner that takes its place, else its action, else its "+1"; and a banner that leaves while
  it holds focus for any other reason, as its own action takes it away or a more urgent one takes
  its place, to the next banner's action, else its "+1", else its Dismiss. Once the last banner
  goes, focus goes to the middle view. A status item's details, or the header chip's, ending while
  they hold focus, hand it to their item or chip as it's drawn now, else to the next control beside
  it (`besideIn`), else the one before it, else the row.

## Linux

Ctrl takes the place of `⌘` in every key. Vim's `⌃` keys keep their meanings, so two keys differ
from what that rule would give, on both systems, and two on Linux alone:

- **`⌘L` opens a PR,** the browser's "type an address" key. `⌘O` would become Ctrl+O, which is `⌃o`
  (back), and `⌘T` Ctrl+T, which is `⌃t` (indent, in a comment box in insert mode), so they stay
  macOS aliases only.
- **`⌥⏎` is a palette's second way:** the command palette shows an action's key, and the file finder
  opens the file whole. `⌃⏎` would be the same as `⌘⏎`, which only sends.
- **Find… is Ctrl+Shift+F,** as in a terminal, whose program keeps Ctrl+F. Ctrl+F is Vim's `⌃f`, a
  page down. With Vim keys off, a code view's own Ctrl+F opens the find bar, as `/` does.
- **Refresh is `F5`,** as in browsers on Linux. `⌘R` would become Ctrl+R, which is `⌃r` (redo), so
  it stays a macOS alias only, beside `F5`.

`⌃⇥` and `⌃⇧⇥` also move to the next and previous tab, on both systems, beside `⌘⇧]` and `⌘⇧[`.

In a comment box that's being typed in (always, with Vim keys off; in insert mode with them on),
Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+A and Ctrl+Z keep their usual editing meanings, and Ctrl+W deletes the
previous word, as in Vim and terminals. It doesn't close the tab there; anywhere else, Ctrl+W does.
