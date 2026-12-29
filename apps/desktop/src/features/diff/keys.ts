// The diff view's keys, and the whole-file view's. Lo's jumps run in Vim, under the keys the
// registry gives it, so counts and visual mode work; the rest act on the cursor's line, or the
// lines `v` selected, or the header the cursor is on, or the thread under the line, and `e` on the
// file, or in the whole-file view on the file while it shows a note. In a popover over the code,
// those on the file, and the jumps, act as from the line under it. With the cursor scrolled out of
// sight, those on a file (`acts`) take the one on screen, and the rest bring back what they act on
// first. Vim's own moves and search are listed too, for key help: they're never taken.

import { defineCommands, type When } from '@lo/ui/commands';

const diff: When = { scope: 'diff' };
const normal: When = { scope: 'diff', mode: 'normal' };
/** In the diff, or in a popover over it, for the line or the file that's open at. */
const inCode: When = { scope: ['diff', 'thread'] };
const inCodeNormal: When = { scope: ['diff', 'thread'], mode: 'normal' };
/** In either code view: the diff, or a file whole. */
const code: When = { scope: ['diff', 'file'] };
const codeNormal: When = { scope: ['diff', 'file'], mode: 'normal' };

export default defineCommands('diff', {
  /**
   * Shows the diff in the middle of the pull request's tab on screen: the second of the three views
   * the header's switch lists, so the app menu has it beside the other two, checked while it shows.
   */
  show: {
    label: 'Diff',
    control: 'Diff in the pull request’s header',
    group: 'View',
    keys: ['g 2'],
    when: { except: ['menu', 'dialog', 'palette', 'box'], mode: 'normal' },
    bar: { menu: 'View', section: 'views', order: 20 },
    toggle: 'choice',
  },
  nextChange: {
    label: 'Next change',
    group: 'Go',
    control: 'the arrows in a file’s header',
    bar: { menu: 'Go', section: 'steps', order: 10 },
    keys: ['] c'],
    // From the line, as Vim's motion; from a popover over the code, as a key of its own; from a
    // file's header, as its arrow; and from anywhere, as a menu row.
    targets: ['line', 'header', 'thread', 'note', 'none'],
    vim: 'motion',
    when: inCode,
  },
  previousChange: {
    label: 'Previous change',
    group: 'Go',
    control: 'the arrows in a file’s header',
    bar: { menu: 'Go', section: 'steps', order: 20 },
    keys: ['[ c'],
    // As Next change.
    targets: ['line', 'header', 'thread', 'note', 'none'],
    vim: 'motion',
    when: inCode,
  },
  nextFile: {
    label: 'Next file',
    group: 'Go',
    bar: { menu: 'Go', section: 'steps', order: 30 },
    keys: ['] f'],
    // As Next change.
    targets: ['line', 'thread', 'note'],
    vim: 'motion',
    when: inCode,
  },
  previousFile: {
    label: 'Previous file',
    group: 'Go',
    bar: { menu: 'Go', section: 'steps', order: 40 },
    keys: ['[ f'],
    // As Next change.
    targets: ['line', 'thread', 'note'],
    vim: 'motion',
    when: inCode,
  },
  /**
   * Goes where `e` would, to the next file that isn't viewed, round the end, and marks nothing: past
   * one to come back to. From the file `e` would mark.
   */
  nextUnviewed: {
    label: 'Next unviewed file',
    group: 'Go',
    bar: { menu: 'Go', section: 'steps', order: 43 },
    keys: ['] e'],
    targets: ['line', 'header'],
    acts: 'file',
    jump: true,
    when: inCodeNormal,
  },
  previousUnviewed: {
    label: 'Previous unviewed file',
    group: 'Go',
    bar: { menu: 'Go', section: 'steps', order: 46 },
    keys: ['[ e'],
    // As Next unviewed file.
    targets: ['line', 'header'],
    acts: 'file',
    jump: true,
    when: inCodeNormal,
  },
  /**
   * The next review thread under a line, in the files' order, a closed file opening for it, and then
   * those the threads panel lists that the diff doesn't show, as the panel shows them. Beside lines
   * its popover is pinned, focus staying where it was, and a line's threads, in one popover, are one
   * stop.
   */
  nextThread: {
    label: 'Next thread',
    group: 'Go',
    bar: { menu: 'Go', section: 'steps', order: 50 },
    keys: ['] t'],
    // From the line, as Vim's motion; from the popover, beside lines, as a key of its own.
    targets: ['line', 'thread', 'note'],
    vim: 'motion',
    when: inCode,
  },
  previousThread: {
    label: 'Previous thread',
    group: 'Go',
    bar: { menu: 'Go', section: 'steps', order: 60 },
    keys: ['[ t'],
    targets: ['line', 'thread', 'note'],
    vim: 'motion',
    when: inCode,
  },
  /**
   * The next of the overview's notes, by its ball, in the files' order: the cursor goes to the
   * line it ends on, with Land, and it opens, with the others that end there. Beside lines its
   * popover is pinned, focus staying where it was; between them it opens under the line.
   */
  nextNote: {
    label: 'Next overview note',
    group: 'Go',
    bar: { menu: 'Go', section: 'steps', order: 70 },
    keys: ['] o'],
    // From the line, as Vim's motion; from the popover, beside lines, as a key of its own.
    targets: ['line', 'thread', 'note'],
    vim: 'motion',
    when: inCode,
  },
  previousNote: {
    label: 'Previous overview note',
    group: 'Go',
    bar: { menu: 'Go', section: 'steps', order: 80 },
    keys: ['[ o'],
    targets: ['line', 'thread', 'note'],
    vim: 'motion',
    when: inCode,
  },
  /**
   * From moved code on the cursor's line to the same line at the other end, where the code went or
   * came from, its file opened if it's closed; a moved label's click goes to the other end's first
   * line. `⌃o` comes back. The code views' Vim has no `gm` (Vim's middle of the screen line) for it
   * to be over.
   */
  otherEnd: {
    label: 'Go to moved code',
    description: 'From moved code, goes to where it went or came from.',
    group: 'Go',
    control: 'the place on a moved-code label',
    keys: ['g m'],
    targets: ['line'],
    jump: true,
    when: normal,
  },
  /**
   * Marks the file viewed, or clears its mark. Marking closes it and goes to the next file that
   * isn't viewed, round the end. A count marks that many, and clears none: `3e`. `e` is Vim's "end
   * of word", which `w` and `b` stand in for.
   */
  markViewed: {
    label: 'Mark viewed',
    description: 'Collapses the file and goes to the next one not viewed.',
    group: 'Review',
    control: 'the viewed ball in a file’s header',
    keys: ['e'],
    targets: ['line', 'header'],
    acts: 'file',
    overVim: true,
    count: 'files',
    when: inCodeNormal,
    menu: { on: 'header', order: 5 },
  },
  /** The cursor's row on the other side: of two, the next one and the one before. */
  otherSide: {
    label: 'Go to other side',
    control: 'a line on the other side',
    group: 'Go',
    keys: ['tab', 'shift+tab'],
    when: normal,
  },
  /** Sets the diff side by side, as the setting: with `diff.inline`, a choice of two. */
  sideBySide: {
    label: 'Side by side',
    group: 'View',
    // `g i` is the switch's, which comes back side by side.
    keys: [],
    when: diff,
    bar: { menu: 'View', section: 'diff', order: 10 },
    toggle: 'choice',
  },
  /** A switch, as the setting: draws the diff in one column, or side by side again. */
  inline: {
    label: 'Inline',
    group: 'View',
    keys: ['g i'],
    overVim: true,
    when: normal,
    bar: { menu: 'View', section: 'diff', order: 20 },
    toggle: 'choice',
  },
  whitespace: {
    label: 'Hide whitespace changes',
    group: 'View',
    keys: ['g w'],
    overVim: true,
    when: normal,
    bar: { menu: 'View', section: 'shows', order: 10 },
    toggle: 'switch',
  },
  /**
   * Shows 20 more of the unchanged lines at the line, from the end of them it's nearer, or of those
   * above and below the change it's in.
   */
  openRun: {
    label: 'Show more unchanged lines',
    group: 'View',
    control: 'a fold of unchanged lines',
    keys: ['z o'],
    targets: ['line'],
    when: normal,
  },
  /** Shows all of them, up to the next change. */
  openAll: {
    label: 'Show all unchanged lines here',
    group: 'View',
    control: '“All” in a fold of unchanged lines',
    keys: ['z O'],
    targets: ['line'],
    when: normal,
  },
  closeRun: {
    label: 'Hide unchanged lines',
    group: 'View',
    keys: ['z c'],
    targets: ['line'],
    when: normal,
  },
  openFile: {
    label: 'Show all unchanged lines in file',
    group: 'View',
    keys: ['z R'],
    targets: ['line', 'header'],
    acts: 'file',
    when: normal,
    menu: { on: 'header', order: 12 },
  },
  /**
   * Collapses the file into its header, or expands it again; on a file too large to draw unasked,
   * or whose lines couldn't be read, shows its lines. The header's menu names what it does there.
   * On a thread's card, `z a` is the thread's (`diff.toggleThread`).
   */
  toggleFile: {
    label: 'Collapse file',
    group: 'View',
    control: 'the row under a file’s header',
    keys: ['z a'],
    targets: ['line', 'header'],
    acts: 'file',
    when: inCodeNormal,
    // Named by what it would do: the handler says "Expand" on a file collapsed.
    menu: { on: 'header', order: 10, label: 'Collapse' },
  },
  /** The same from the file's header, which opens and closes as a folder does in the tree. */
  enterFile: {
    label: 'Collapse file',
    group: 'View',
    control: 'the row under a file’s header',
    keys: ['enter'],
    targets: ['header'],
    overVim: true,
    when: { scope: 'diff', mode: 'normal', on: 'header' },
  },
  /**
   * Collapses the review thread the key is on, the one `]t` landed on or the only one on the
   * cursor's line, or expands it again. Its bubble's click does it to the bubble's thread. Beside
   * lines a thread has no card to collapse, as it opens in its popover: `z a` is the file's there.
   */
  toggleThread: {
    label: 'Collapse thread',
    group: 'Comments',
    control: 'the bubble beside a thread’s last line, between lines',
    keys: ['z a'],
    targets: ['thread'],
    when: { scope: 'diff', mode: 'normal', on: 'card' },
    // Named by what it would do: the handler says "Expand" on a thread collapsed.
    menu: { on: 'thread', order: 30, label: 'Collapse' },
  },
  /**
   * The file the cursor is in, whole and read-only, at the cursor's line, in the version on the
   * cursor's side; with the cursor out of sight, the file on screen, at what's at the top of it.
   * `⌃o` comes back.
   */
  wholeFile: {
    label: 'Open whole file',
    group: 'Code',
    keys: ['g f'],
    targets: ['line', 'header'],
    acts: 'file',
    jump: true,
    when: inCodeNormal,
    menu: { on: 'line', order: 30 },
  },
  /** In the whole-file view, a file larger than Lo loads at once, loaded anyway. */
  loadWhole: {
    label: 'Show large file',
    group: 'Code',
    control: 'the button in the whole file’s note on a large file',
    keys: ['z a'],
    targets: ['header', 'line'],
    acts: 'file',
    when: { scope: 'file', mode: 'normal' },
  },
  /**
   * The cursor's line, or the lines selected, across files and sides too, onto the clipboard. A count
   * copies that many from the cursor's, as Vim's `2yy` yanks two. With Vim keys on, `y` copies what
   * `v` selected, at once ({@link yank}).
   */
  copyLines: {
    label: 'Copy lines',
    group: 'Code',
    keys: ['y y'],
    targets: ['line'],
    overVim: true,
    count: 'lines',
    when: { scope: ['diff', 'file'], mode: ['normal', 'visual'] },
    menu: { on: 'line', order: 10 },
  },
  /**
   * GitHub's link to the cursor's line, in the revision on screen: in the pull request's changes, or
   * where GitHub shows none that have it, in the file itself.
   */
  copyLink: {
    label: 'Copy link to line',
    group: 'Code',
    keys: ['y l'],
    targets: ['line'],
    overVim: true,
    when: codeNormal,
    menu: { on: 'line', order: 20 },
  },
  copyPath: {
    label: 'Copy path',
    group: 'Code',
    keys: ['y p'],
    targets: ['line', 'header'],
    acts: 'file',
    overVim: true,
    when: codeNormal,
    menu: { on: 'header', order: 20 },
  },
  /**
   * The cursor's line, or the file, on GitHub, in the revision on screen: in the pull request's
   * changes, or where GitHub shows none that have it, the file itself.
   */
  openOnGithub: {
    label: 'Open on GitHub',
    description: 'The line or file, in the pull request’s changes.',
    group: 'Code',
    keys: ['g x'],
    targets: ['line', 'header'],
    when: codeNormal,
    menu: { on: 'header', order: 30 },
  },
  /**
   * The overview's note on the line: what the overview says of it, those that end there, else the
   * one with the shortest range over it. Beside lines it opens in the popover, pinned, focus going
   * into it; between them, under its last line. `⏎` opens it where no thread or draft takes `⏎`.
   * In the diff alone, which draws the marks, and on the menu of a line with one only; a click on
   * its ball opens it too.
   */
  overviewNote: {
    label: 'Show overview note',
    control: 'the ball beside an overview note’s lines',
    group: 'Code',
    keys: ['enter'],
    targets: ['note', 'line'],
    overVim: true,
    when: { scope: 'diff', mode: 'normal', on: 'note' },
    menu: { on: 'line', order: 40 },
  },
  /**
   * The overview at what explains the open note on the line, as its "Show in overview" does: with
   * several open from one ball, the first's. A jump: `⌃o` comes back.
   */
  showInOverview: {
    label: 'Show in overview',
    control: 'Show in overview on an overview note',
    group: 'Code',
    keys: ['g o'],
    // From the line, or from the popover, beside lines.
    targets: ['line', 'note'],
    when: inCode,
  },
  down: { label: 'Next line', group: 'Go', keys: ['j'], vim: 'own', when: code },
  up: { label: 'Previous line', group: 'Go', keys: ['k'], vim: 'own', when: code },
  top: { label: 'Go to top', group: 'Go', keys: ['g g'], vim: 'own', when: code },
  bottom: { label: 'Go to bottom', group: 'Go', keys: ['G'], vim: 'own', when: code },
  select: { label: 'Select lines', group: 'Go', keys: ['v'], vim: 'own', when: code },
  /** As any yank of Vim's in code, `yw` or `y$`, onto the clipboard as well as in a register. */
  yank: {
    label: 'Copy selected text',
    group: 'Code',
    keys: ['y'],
    vim: 'own',
    when: { scope: ['diff', 'file'], mode: 'visual' },
  },
  /** Vim's own search, or with Vim keys off, the find bar (`features/find`). */
  search: { label: 'Find…', group: 'Go', keys: ['/'], vim: 'own', when: code },
  nextMatch: { label: 'Next match', group: 'Go', keys: ['n'], vim: 'own', when: code },
  previousMatch: { label: 'Previous match', group: 'Go', keys: ['N'], vim: 'own', when: code },
});
