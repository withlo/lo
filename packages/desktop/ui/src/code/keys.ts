// Vim in code views, from CodeMirror's Vim package, for those who turn Vim keys on (`setVim`): off,
// as it is until it's turned on, an editor has its plain keys in Vim's place (`switchVim`), and
// everything here that asks Vim something answers as an editor with no Vim does. The registry
// (`@lo/ui/commands`) sees every key first, runs Lo's commands, and hands the rest on to the focused
// editor: its Vim, or its plain keys. Here is what Lo changes in that Vim, once for the window,
// since its keymap and much of its state are global:
//
// - Lo's jumps are Vim motions, under the keys the registry gives (`setVimKeys`), so counts, visual
//   mode and operators work with them, and the keymap file's `vim` lines are Vim mappings.
// - A code view's own editors are read-only: no key changes their text, and none enters insert or
//   replace mode. Vim refuses most such keys itself in a read-only editor, but `o` and `O` would
//   leave it in insert mode, and a refused edit still moves the cursor, so what such a key, or an Ex
//   command from Vim's prompt, started is undone, the cursor back where it was.
// - Vim's jumplist goes (`jumps.ts`), and the keys that go by the screen go by the box that scrolls
//   (`screen.ts`).
// - A search that finds nothing waits for a diff's files still on their way (`search.ts`).
// - What it yanks in a code view goes to the window to copy, as well as in a register (`yank.ts`).
// - Each editor says its mode while it has focus, for the status bar (`mode.ts`).

import {
  Annotation,
  Compartment,
  EditorSelection,
  EditorState,
  type Extension,
  findClusterBreak,
  type Text,
} from '@codemirror/state';
import { EditorView, ViewPlugin } from '@codemirror/view';
import { CodeMirror, type CodeMirrorV, getCM, vim, Vim } from '@replit/codemirror-vim';

import type { JumpTo, Mode, Unloaded, VimKey } from './api.ts';
import { diffMotions } from './api.ts';
import { installJumps, type JumpSink, sendJumps } from './jumps.ts';
import { type ModeName, onVim, sayMode, switchWith, vimOn } from './mode.ts';
import { passPlain, plainPending } from './plain.ts';
import { defineScreenKeys } from './screen.ts';
import { stillToCome, waitsForFiles } from './search.ts';
import { yanked } from './yank.ts';

export { onVim, setVim, vimOn } from './mode.ts';

/** What one of a code view's own editors does for Vim. */
export interface CodeEditor {
  /** The document line `count` stops of `to` after (or before) line `line`, if there's one. */
  jump(to: JumpTo, forward: boolean, line: number, count: number): number | undefined;
  /** Hears the jumps Vim makes in it. */
  jumped: JumpSink;
  /** Vim finished with a key, and anything it tried that a read-only editor refuses is undone. */
  settled(): void;
  /** What `⌘C` takes of what's selected in `state`, its own, where it draws more than code. */
  copied?(state: EditorState): Copied;
}

/** What `⌘C` takes of what's selected in a view that draws more than code. */
export interface Copied {
  /** The code alone: none where nothing is selected, or no code that's loaded. */
  readonly text: string | undefined;
  /** What of it isn't loaded. */
  readonly without: Unloaded;
  /** Files' headers are all that's selected. */
  readonly headers: boolean;
}

/** Where each editor has Vim, or its plain keys in Vim's place. */
const switched = new Compartment();
/** Every editor on the page that can switch, with the plain keys it has while Vim is off. */
const switching = new Map<EditorView, Extension>();

// Vim keys go on or off (`setVim` in `mode.ts`) in every editor open: one leaves insert or visual
// mode while Vim is still there to leave it, and then has its plain keys, or Vim, in the other's
// place.
switchWith((on, flip) => {
  if (on) installVim();
  else for (const view of switching.keys()) leaveToNormal(view);
  flip();
  for (const [view, plain] of switching) {
    view.dispatch({ effects: switched.reconfigure(on ? vimKeys() : plain) });
  }
});

/** What an editor has while Vim keys are on: Vim, saying its mode. */
function vimKeys(): Extension {
  return [vim(), showMode];
}

/**
 * Vim while Vim keys are on, and `plain`, the editor's own plain keys, while they're off: first in
 * an editor's extensions, where Vim goes, so its keys come before any other's.
 */
export function switchVim(plain: Extension): Extension {
  return [
    switched.of(vimOn() ? vimKeys() : plain),
    ViewPlugin.define((view) => {
      switching.set(view, plain);
      return {
        destroy() {
          switching.delete(view);
        },
      };
    }),
  ];
}

/** Vim's state in `view`, while Vim keys are on and Vim has started there. */
function vimOf(view: EditorView): CodeMirrorV['state']['vim'] | undefined {
  return vimOn() ? (getCM(view)?.state.vim ?? undefined) : undefined;
}

const editors = new WeakMap<EditorView, CodeEditor>();
/** The editors Vim is handling a key in, whose state is passing until it's done. */
const busy = new WeakSet<EditorView>();
/** The one Vim is handling a key in now, or its prompt's `Enter`: what it yanks is from there. */
let current: EditorView | undefined;

/**
 * Vim's jumps by what's around the cursor: a paragraph's ends, a bracket's other one, and lines on
 * screen. Each by the last of its keys.
 */
const AROUND = new Set(['{', '}', '(', ')', '%', 'H', 'M', 'L']);

/** The key Vim is handling in each editor: of a command of several, the last. */
const handling = new WeakMap<EditorView, string>();

/** Whether the jump Vim makes in `view` now reads about where the cursor is, rather than leaves it. */
export function readsAround(view: EditorView): boolean {
  return AROUND.has(handling.get(view) ?? '');
}

/** Whether Vim is in the middle of handling a key in `view`, after which it settles. */
export function handlingKey(view: EditorView): boolean {
  return busy.has(view);
}

/** Marks a change a code view makes to its own editor's text, which no key may make. */
export const ownChange = Annotation.define<boolean>();

/**
 * What a code view's own editors have: their text changes only by the view, which marks the
 * change, and is read-only to Vim.
 */
export function readOnly(): Extension {
  return [
    EditorState.readOnly.of(true),
    EditorState.changeFilter.of((transaction) => transaction.annotation(ownChange) === true),
    noCompositions,
    selectionFollows,
  ];
}

/**
 * Vim keeps the ends of the lines or text it has selected by line number, and hears of the editor's
 * selection only as one is set: as lines come in above, its own ends move with the lines they're
 * on, as the editor's do, so the next key goes on from there, in the mode it was in.
 */
const selectionFollows = EditorView.updateListener.of((update) => {
  if (!update.docChanged || update.selectionSet) return;
  const state = vimOf(update.view);
  if (!state?.visualMode) return;
  const { doc } = update.startState;
  const moved = ({ line, ch }: { line: number; ch: number }): { line: number; ch: number } => {
    const from = update.changes.mapPos(doc.line(Math.min(line + 1, doc.lines)).from);
    return { line: update.state.doc.lineAt(from).number - 1, ch };
  };
  state.sel = { anchor: moved(state.sel.anchor), head: moved(state.sel.head) };
});

const compositionEvents = ['compositionstart', 'compositionupdate', 'compositionend'] as const;

/**
 * Cancels an input method's composition in a read-only editor's text, before CodeMirror sees it:
 * CodeMirror would follow the composed text, which the editor refuses, and a later focus change
 * would then fail on text no longer in the page. Moving focus out and back ends the composition.
 * Vim's prompt, outside the text, composes as any field does, and so does a comment's box drawn
 * between its lines.
 */
const noCompositions = ViewPlugin.define((view) => {
  const cancel = (event: Event): void => {
    if (event.target !== view.contentDOM) return;
    event.stopPropagation();
    if (event.type !== 'compositionstart') return;
    view.contentDOM.blur();
    view.focus();
  };
  for (const type of compositionEvents) view.dom.addEventListener(type, cancel, true);
  return {
    destroy() {
      for (const type of compositionEvents) view.dom.removeEventListener(type, cancel, true);
    },
  };
});

/** Makes `view` one of a code view's own editors, before any key is typed in it. */
export function addCodeEditor(view: EditorView, editor: CodeEditor): void {
  installVim();
  editors.set(view, editor);
  sendJumps(view, editor.jumped);
  // Vim's prompt does what was typed there as its `Enter` is pressed, outside `handleKey`.
  view.dom.addEventListener('keydown', (event) => atPrompt(view, editor, event), { capture: true });
}

/**
 * The Ex commands that would edit text or enter insert mode, by their names and the shortest each
 * is written: refused in a read-only editor, they still move the cursor, so it goes back.
 */
const editingEx: readonly { name: string; shortest: string }[] = [
  { name: 'delete', shortest: 'd' },
  { name: 'global', shortest: 'g' },
  { name: 'join', shortest: 'j' },
  { name: 'normal', shortest: 'norm' },
  { name: 'put', shortest: 'pu' },
  { name: 'redo', shortest: 'red' },
  { name: 'sort', shortest: 'sor' },
  { name: 'startinsert', shortest: 'start' },
  { name: 'substitute', shortest: 's' },
  { name: 'undo', shortest: 'u' },
  { name: 'vglobal', shortest: 'v' },
];

/** A range before an Ex command's name: lines, marks, patterns and offsets, joined by `,` or `;`. */
const exRange =
  /^(?:\s*(?:\d+|[.$%]|'.|\/(?:\\.|[^\\/])*\/?|\?(?:\\.|[^\\?])*\??)?(?:\s*[+-]\s*\d*)*\s*[,;]?)*\s*/;

/** Whether the Ex command `input`, as typed at Vim's `:` prompt, would edit text or insert. */
export function editsText(input: string): boolean {
  const word = /^[a-z]+/i.exec(input.replace(/^[\s:]*/, '').replace(exRange, ''))?.[0];
  if (!word) return false;
  return editingEx.some(
    ({ name, shortest }) => name.startsWith(word) && word.length >= shortest.length,
  );
}

/**
 * As `Enter` in one of Vim's prompts in `view` runs an Ex command, or searches, which ends a yank
 * waiting on where to, as `y/text`: what's yanked is from `view`.
 */
function atPrompt(view: EditorView, editor: CodeEditor, event: KeyboardEvent): void {
  const input = event.target;
  if (!vimOn()) return;
  if (event.key !== 'Enter' || !(input instanceof HTMLInputElement) || busy.has(view)) return;
  const prompt = input.previousSibling?.textContent ?? '';
  if (![':', '/', '?'].includes(prompt) || view.contentDOM.contains(input)) return;
  const settle = prompt === ':' ? guardEx(view, editor, input.value) : undefined;
  current = view;
  let done = false;
  const after = (): void => {
    if (done) return;
    done = true;
    current = undefined;
    settle?.();
  };
  // Vim's own listener on the prompt does it; this one, added later, runs after it.
  input.addEventListener('keydown', after, { once: true });
  setTimeout(after, 0);
}

/**
 * Before `command`, an Ex command, runs in `view`: what to do after it, so that the cursor is where
 * it was if the command would edit, and insert mode is never left on, as `handleKey` does for a key.
 */
function guardEx(view: EditorView, editor: CodeEditor, command: string): () => void {
  const before = view.state.selection;
  const edits = editsText(command);
  busy.add(view);
  return () => {
    busy.delete(view);
    const cm = getCM(view);
    if (cm && hasVim(cm) && cm.state.vim.insertMode) {
      delete cm.state.vim.insertModeRepeat;
      Vim.exitInsertMode(cm, true);
    }
    if (edits) view.dispatch({ selection: before, scrollIntoView: true });
    editor.settled();
  };
}

function viewOf(cm: unknown): EditorView | undefined {
  const view: unknown = typeof cm === 'object' && cm !== null ? Reflect.get(cm, 'cm6') : undefined;
  return view instanceof EditorView ? view : undefined;
}

/** What Vim's motion of Lo's stops at, by the word its keys are given with. */
const STOPS: Readonly<Record<JumpTo, true>> = {
  change: true,
  file: true,
  thread: true,
  note: true,
};
const isStop = (to: unknown): to is JumpTo => typeof to === 'string' && Object.hasOwn(STOPS, to);

/**
 * Keys no keyboard has, by which a search that waited goes on, to the next match and the one
 * before, as `n` and `N` do, which the keymap file can map to something else.
 */
const nextMatch = '<LoNextMatch>';
const previousMatch = '<LoPreviousMatch>';
/** Another, by which Vim selects what it had selected in a view this one took the place of. */
const selectsAgain = '<LoSelectsAgain>';

let installed = false;

/** Changes Vim for code views, once. */
export function installVim(): void {
  if (installed) return;
  installed = true;
  installJumps();
  defineScreenKeys();
  for (const [key, forward] of [
    [nextMatch, true],
    [previousMatch, false],
  ] as const) {
    Vim.mapCommand(key, 'motion', 'findNext', { forward, toJumplist: true }, {});
  }
  Vim.mapCommand(selectsAgain, 'action', 'reselectLastSelection', {}, {});
  Vim.defineMotion('loJump', (cm, head, motionArgs) => {
    const view = viewOf(cm);
    const editor = view && editors.get(view);
    const to: unknown = Reflect.get(motionArgs, 'to');
    if (!editor || !isStop(to)) return head;
    const line = editor.jump(to, motionArgs.forward ?? true, head.line + 1, motionArgs.repeat);
    return line === undefined ? head : { line: line - 1, ch: 0 };
  });
  const registers = Vim.getRegisterController();
  const push = registers.pushText.bind(registers);
  registers.pushText = (name, operator, text, linewise, blockwise) => {
    const view = current;
    if (view === undefined || operator !== 'yank' || name === '_') {
      push(name, operator, text, linewise, blockwise);
      return;
    }
    // `"+` is the clipboard, which the window has none of its own of: Vim would try to write there.
    push(name === '+' ? undefined : name, operator, text, linewise, blockwise);
    yankedIn(view, text, linewise === true);
  };
  // Every key Vim handles passes through here, typed, mapped, replayed or repeated with `.`.
  const handleKey = Vim.handleKey.bind(Vim);
  Vim.handleKey = (cm, key, origin) => {
    const view = viewOf(cm);
    const editor = view && editors.get(view);
    if (!view || !editor) return handleKey(cm, key, origin);
    handling.set(view, key);
    if (busy.has(view)) return handleKey(cm, key, origin);
    if (!adapted.has(cm)) {
      adapted.add(cm);
      stopAtFolds(view, cm);
      searchOn(view, cm);
    }
    busy.add(view);
    const outer = current;
    current = view;
    try {
      return refuseEdits(view, cm, () => handleKey(cm, key, origin));
    } finally {
      busy.delete(view);
      current = outer;
      handling.delete(view);
      editor.settled();
    }
  };
}

/**
 * Has the window copy what Vim yanks in `view`, one of a code view's own editors, whole `lines` or
 * not: what's selected there meanwhile, or from `:y`, which selects nothing, `text`. Files' headers
 * alone are their paths, as `⌘C` has them, which is what `text` is there.
 */
function yankedIn(view: EditorView, text: string, lines: boolean): void {
  const { selection } = view.state;
  const taken = selection.ranges.every(({ empty }) => empty)
    ? undefined
    : editors.get(view)?.copied?.(lines ? withoutBreak(view.state) : view.state);
  const kind = lines ? 'lines' : 'text';
  if (taken && !taken.text && taken.without.lines > 0) {
    yanked({ kind, text: '', without: { ...taken.without, none: true } });
  } else if (taken?.text !== undefined) {
    if (taken.text === '' && !lines) return;
    yanked({ kind, text: taken.text, without: { ...taken.without, none: false } });
  } else {
    // A blank line by itself too, which has nothing to select.
    const all = lines ? text.replace(/\n$/, '') : text;
    if (all === '' && !lines) return;
    const paths = all.includes('\n') ? 'paths' : 'path';
    const without = { lines: 0, files: 0, none: false };
    yanked({ kind: taken?.headers === true && lines ? paths : kind, text: all, without });
  }
}

/** `state` with what's selected in it, whole lines, without the last one's break. */
function withoutBreak(state: EditorState): EditorState {
  const { doc, selection } = state;
  const ranges = selection.ranges.map(({ from, to }) =>
    EditorSelection.range(from, to > from && doc.lineAt(to).from === to ? to - 1 : to),
  );
  return state.update({ selection: EditorSelection.create(ranges, selection.mainIndex) }).state;
}

/** The editors whose Vim stops at folds, and whose searches wait. */
const adapted = new WeakSet<object>();

/** What Vim says where a search finds nothing starts with. */
const NO_MATCH = 'No match found ';

/** What Vim says of a yank: how many lines, however little it took of them. The window says its own. */
const YANKED = /^\d+ lines yanked/;

/**
 * Has a search of Vim's that finds nothing wait for the files still to come to `view`, where some
 * are, and say so, in place of saying there's no match: which is where Vim lets it be heard. A yank
 * it says nothing of.
 */
function searchOn(view: EditorView, cm: Parameters<typeof Vim.handleKey>[0]): void {
  const say = cm.openNotification.bind(cm);
  cm.openNotification = (template, options) => {
    if (YANKED.test(template.textContent ?? '')) return () => {};
    if (!template.textContent?.startsWith(NO_MATCH)) return say(template, options);
    // oxlint-disable-next-line no-underscore-dangle -- Vim's own name for it.
    const query = vimOf(view)?.searchState_?.getQuery();
    const back = [previousMatch, 'N'].includes(handling.get(view) ?? '');
    const words = document.createElement('div');
    words.className = 'cm-vim-message';
    let close: (() => void) | undefined;
    const waits = waitsForFiles(view, {
      matches: (line) => query === undefined || line.search(query) !== -1,
      still(coming) {
        words.textContent = stillToCome(coming);
      },
      again() {
        close?.();
        Vim.handleKey(cm, back ? previousMatch : nextMatch, 'mapping');
      },
      drop: () => close?.(),
    });
    if (!waits) return say(template, options);
    // It stays for as long as the search waits.
    close = say(words, { bottom: true, duration: 0 });
    return close;
  };
}

/**
 * Has Vim's `j`, `k` and kin come to lines drawn as one row, as collapsed ones are, as they come to
 * any line: Vim passes over what it takes for hidden text. Down, the cursor is on the first of
 * them, and up, on the last.
 */
function stopAtFolds(view: EditorView, cm: Parameters<typeof Vim.handleKey>[0]): void {
  const find = cm.findPosV.bind(cm);
  cm.findPosV = (start, amount, unit, goal) => {
    if (unit !== 'line') return find(start, amount, unit, goal);
    const by = Math.sign(amount);
    let at = start;
    for (let left = Math.round(Math.abs(amount)); left > 0; left--) {
      const next = find(at, by, unit, goal);
      const fold = rowBeside(view, at.line + 1, by);
      const passed = fold !== undefined && by * (next.line + 1 - fold) > 0;
      at = passed ? { line: fold - 1, ch: 0 } : next;
      if (!passed && next.hitSide) return next;
    }
    return at;
  };
}

/**
 * The document line `j`, or `k` with `by` below 0, comes to from line `line` where the next row
 * draws several lines as one, or nothing where it draws one.
 */
function rowBeside(view: EditorView, line: number, by: number): number | undefined {
  const { doc } = view.state;
  const own = view.lineBlockAt(doc.line(Math.min(line, doc.lines)).from);
  const pos = by > 0 ? own.to + 1 : own.from - 1;
  if (pos < 0 || pos > doc.length) return undefined;
  const { from, to } = view.lineBlockAt(pos);
  const [first, last] = [doc.lineAt(from).number, doc.lineAt(to).number];
  if (first === last) return undefined;
  return by > 0 ? first : last;
}

/**
 * Runs `handle`, Vim handling a key in `view`, one of a code view's own editors, and undoes what
 * it started that a read-only editor can't finish: insert or replace mode, and the cursor's move
 * for an edit, whose text never changed. A yank isn't an edit.
 */
function refuseEdits<T>(
  view: EditorView,
  cm: Parameters<typeof Vim.handleKey>[0],
  handle: () => T,
): T {
  const before = view.state.selection;
  const state = hasVim(cm) ? cm.state.vim : undefined;
  const edit = { input: state?.lastEditInputState, action: state?.lastEditActionCommand };
  const handled = handle();
  if (!hasVim(cm)) return handled;
  const after = cm.state.vim;
  const inserting = after.insertMode;
  const edited =
    (after.lastEditInputState !== edit.input || after.lastEditActionCommand !== edit.action) &&
    after.lastEditInputState?.operator !== 'yank';
  if (inserting) {
    // Not as many times as a count asked.
    delete after.insertModeRepeat;
    Vim.exitInsertMode(cm, true);
  }
  if (inserting || edited) view.dispatch({ selection: before });
  return handled;
}

/** Whether Vim has started in `cm`, as it has in any editor a key reached. */
function hasVim(cm: Parameters<typeof Vim.handleKey>[0]): cm is CodeMirrorV {
  return Boolean(cm.state.vim);
}

/** The Vim key mappings `setVimKeys` made, to take back before the next. */
let mapped: { keys: string; context: Mode | undefined }[] = [];

/**
 * Maps Lo's motions to the keys the registry gives them, and the keymap file's `vim` lines, in
 * place of the last ones. Vim's keymap is global, so every code view has the same: a motion moves
 * only in a code view's own editors.
 */
export function setVimKeys(keys: readonly VimKey[]): void {
  installVim();
  for (const key of keys) {
    if (key.kind === 'motion' && !Object.hasOwn(diffMotions, key.command)) {
      throw new Error(`No code view runs ${key.command} as a motion: diffMotions doesn’t list it.`);
    }
  }
  for (const { keys: lhs, context } of mapped.toReversed()) {
    // Vim's types want a mode, but a mapping made for every mode has none.
    Reflect.apply(Vim.unmap, Vim, [lhs, context]);
  }
  mapped = [];
  for (const key of keys) {
    if (key.kind === 'motion') {
      const motion = diffMotions[key.command]!;
      const args = { forward: motion.forward, to: motion.to, linewise: true, toJumplist: true };
      Vim.mapCommand(key.keys, 'motion', 'loJump', args, {});
      mapped.push({ keys: key.keys, context: undefined });
    } else {
      Vim.map(key.keys, key.to, key.mode);
      mapped.push({ keys: key.keys, context: key.mode });
    }
  }
}

/**
 * Vim's mode in `view`. With Vim keys off an editor has no modes, and is as Vim's normal mode is to
 * Lo's keys, or, while its selection covers more than one line, as visual mode is: a key that takes
 * the lines `v` selected takes those.
 */
export function vimMode(view: EditorView): Mode {
  if (!vimOn()) {
    const lines = selectedLines(view);
    return lines.anchor === lines.head ? 'normal' : 'visual';
  }
  const state = vimOf(view);
  if (state?.insertMode) return 'insert';
  return state?.visualMode ? 'visual' : 'normal';
}

/**
 * Whether anything is selected in `view`, which has no Vim: a word even, which leaves it in normal
 * mode to Lo's other keys. With Vim, `Esc` out of visual mode is Vim's anyway.
 */
export function plainSelects(view: EditorView): boolean {
  return !vimOn() && !view.state.selection.main.empty;
}

/** Whether anything is selected in `view`, by Vim or without it. */
export function hasSelected(view: EditorView): boolean {
  return plainSelects(view) || vimMode(view) === 'visual';
}

/**
 * The first and last of `doc`'s lines that what's selected from `from` to `to` takes. With Vim keys
 * off, a selection that ends at a line's start, as one of whole lines does, ends with the line
 * before, which is the last it covers.
 */
export function linesTaken(
  doc: Text,
  { from, to }: { readonly from: number; readonly to: number },
): { readonly first: number; readonly last: number } {
  const first = doc.lineAt(from).number;
  const end = doc.lineAt(to);
  const before = !vimOn() && end.from === to && end.number > first;
  return { first, last: before ? end.number - 1 : end.number };
}

/**
 * The document lines `view`'s selection starts and ends on: its anchor's and its head's, of those it
 * takes ({@link linesTaken}).
 */
export function selectedLines(view: EditorView): { anchor: number; head: number } {
  const { doc, selection } = view.state;
  const { anchor, head } = selection.main;
  const { first, last } = linesTaken(doc, selection.main);
  return head >= anchor ? { anchor: first, head: last } : { anchor: last, head: first };
}

/**
 * Whether Vim in `view` is in the middle of a command: after a count, an operator, a register, or
 * the first keys of a longer one. With Vim keys off, whether its plain keys are, as after the first
 * `g` of `g g`.
 */
export function vimPending(view: EditorView): boolean {
  if (!vimOn()) return plainPending(view);
  const input = vimOf(view)?.inputState;
  if (!input) return false;
  return (
    input.keyBuffer.length > 0 ||
    input.prefixRepeat.length > 0 ||
    input.motionRepeat.length > 0 ||
    Boolean(input.operator) ||
    Boolean(input.motion) ||
    input.registerName !== undefined
  );
}

/**
 * The count Vim in `view` holds when that's all it holds: `3` before a key, as in `3e`. Vim keeps
 * the digits with the keys it has buffered until a command takes them.
 */
export function vimCount(view: EditorView): number | undefined {
  const input = vimOf(view)?.inputState;
  if (!input || input.motionRepeat.length > 0) return undefined;
  if (input.operator || input.motion || input.registerName !== undefined) return undefined;
  const digits = [...input.prefixRepeat, ...input.keyBuffer].join('');
  if (!/^[1-9]\d*$/.test(digits)) return undefined;
  const count = Number(digits);
  return Number.isSafeInteger(count) ? count : undefined;
}

/** Drops whatever Vim in `view` is in the middle of, leaving its mode. */
export function clearVim(view: EditorView): void {
  const cm = getCM(view);
  const state = vimOf(view);
  if (!cm || !state || !vimPending(view)) return;
  const InputState: unknown = Object.getPrototypeOf(state.inputState)?.constructor;
  if (typeof InputState !== 'function') return;
  state.inputState = Reflect.construct(InputState, []);
  state.expectLiteralNext = false;
  CodeMirror.signal(cm, 'vim-command-done', 'clear');
}

/**
 * Hands `keys`, in Vim's notation, to Vim in `view`, as if they were typed there: only while its
 * editor has focus. Typed keys reach Vim only there, so with focus elsewhere in the view, on its
 * scroller say, Vim would wait for keys that never come, and every key after would go to it.
 */
export function passToVim(view: EditorView, keys: readonly string[]): void {
  if (!view.contentDOM.contains(view.root.activeElement)) return;
  if (!vimOn()) {
    // A box is typed in: the registry holds no key there.
    if (view.state.readOnly) passPlain(view, keys);
    return;
  }
  const cm = getCM(view);
  if (!cm) return;
  for (const key of keys) Vim.handleKey(cm, key, 'user');
}

/**
 * Whether Vim in `view` is in normal mode with nothing typed towards a command: always, with Vim
 * keys off.
 */
export function idle(view: EditorView): boolean {
  return vimMode(view) === 'normal' && !vimPending(view);
}

/** What's selected in an editor: its anchor and its head, by document line, from 1, and column. */
export interface Selection {
  readonly anchor: { readonly line: number; readonly column: number };
  readonly head: { readonly line: number; readonly column: number };
  /** How Vim has it, where it's Vim's. */
  readonly vim?: 'characters' | 'lines' | 'block' | undefined;
}

/** An end of what Vim has selected, as {@link Selection} says it. */
function endOf({ line, ch }: { line: number; ch: number }): Selection['head'] {
  return { line: line + 1, column: ch };
}

/** What's selected in `view`, if anything is. */
export function selectionOf(view: EditorView): Selection | undefined {
  const state = vimOf(view);
  if (state?.visualMode) {
    const { anchor, head } = state.sel;
    const as = state.visualLine ? 'lines' : state.visualBlock ? 'block' : 'characters';
    return { anchor: endOf(anchor), head: endOf(head), vim: as };
  }
  const { doc, selection } = view.state;
  const { anchor, head, empty } = selection.main;
  if (empty) return undefined;
  const end = (at: number) => {
    const line = doc.lineAt(at);
    return { line: line.number, column: at - line.from };
  };
  return { anchor: end(anchor), head: end(head) };
}

/** Selects `selection` in `view`, as it was in another, and scrolls nothing. */
export function selectAgain(view: EditorView, { anchor, head, vim: as }: Selection): void {
  const cm = getCM(view);
  const state = vimOf(view);
  // Up to a line's start or from it, as a drag leaves it, Vim has that end before the first letter,
  // where only the editor can put it: it takes the end after the letter Vim has it on. By whole
  // lines it's the line alone that counts.
  const before = as !== 'lines' && (anchor.column < 0 || head.column < 0);
  if (as && cm && state && !before) {
    // Vim's own way back to what was selected last, once it has that.
    const marked = ({ line, column }: Selection['head']) => {
      const at = { line: line - 1, ch: Math.max(column, 0) };
      return { at, mark: cm.setBookmark(at) };
    };
    const [from, to] = [marked(anchor), marked(head)];
    state.lastSelection = {
      anchor: from.at,
      head: to.at,
      anchorMark: from.mark,
      headMark: to.mark,
      visualMode: true,
      visualLine: as === 'lines',
      visualBlock: as === 'block',
    };
    Vim.handleKey(cm, selectsAgain, 'mapping');
    return;
  }
  const { doc } = view.state;
  // A column past a line's end is its line break's, which goes with it.
  const at = ({ line, column }: Selection['head']) => {
    const { from, to } = doc.line(line);
    return Math.min(from + Math.max(column, 0), to + 1, doc.length);
  };
  view.dispatch({ selection: { anchor: at(anchor), head: at(head) } });
}

/**
 * Ends the selection in `view`, where there's one, wherever focus is, and scrolls nothing. The caret
 * goes to its end, on the last line it covers. In Vim's visual mode it goes where `Esc` puts it, and
 * Vim, which follows the caret, is in normal mode again.
 */
export function endSelection(view: EditorView): void {
  const { selection, doc } = view.state;
  const state = vimOf(view);
  if (state?.visualMode) {
    clearVim(view);
    // By whole lines the selection goes past the column Vim keeps.
    const { from, text } = doc.lineAt(selection.main.head);
    const last = findClusterBreak(text, text.length, false);
    view.dispatch({ selection: { anchor: from + Math.min(state.sel.head.ch, last) } });
    return;
  }
  if (selection.ranges.every(({ empty }) => empty)) return;
  const line = doc.line(selectedLines(view).head);
  const { head } = selection.main;
  view.dispatch({ selection: { anchor: Math.max(line.from, Math.min(head, line.to)) } });
}

/** Leaves insert or visual mode in `view`, as `Esc` would, wherever focus is. */
export function leaveToNormal(view: EditorView): void {
  const cm = getCM(view);
  if (!vimOn() || !cm || !hasVim(cm)) return;
  if (cm.state.vim.insertMode) Vim.exitInsertMode(cm, true);
  else if (cm.state.vim.visualMode) Vim.exitVisualMode(cm, true);
}

/**
 * Calls `listener` with Vim's mode in `view` each time it changes, and as Vim keys go on or off
 * there. Returns a function that stops.
 */
export function onVimMode(view: EditorView, listener: (mode: Mode) => void): () => void {
  const changed = (): void => listener(vimMode(view));
  let heard: ReturnType<typeof getCM> = null;
  let stopped = false;
  const hear = (): void => {
    if (heard) CodeMirror.off(heard, 'vim-mode-change', changed);
    heard = vimOn() && !stopped ? getCM(view) : null;
    if (heard) CodeMirror.on(heard, 'vim-mode-change', changed);
  };
  hear();
  const stop = onVim(() => {
    // One stopped as Vim went, by what switched before it, hears nothing of the switch.
    if (stopped) return;
    hear();
    changed();
  });
  return () => {
    stopped = true;
    stop();
    hear();
  };
}

/** Vim's mode in `view`, as the status bar names it. */
export function modeName(view: EditorView): ModeName {
  const state = vimOf(view);
  if (state?.insertMode) return 'INSERT';
  if (!state?.visualMode) return 'NORMAL';
  if (state.visualLine) return 'V-LINE';
  return state.visualBlock ? 'V-BLOCK' : 'VISUAL';
}

/**
 * What an editor has, after Vim and only with it, to say its mode while it has focus, and that it
 * has none once focus leaves it, or Vim goes.
 */
const showMode: Extension = ViewPlugin.define((view) => {
  const tell = (): void => {
    sayMode(view, view.hasFocus ? modeName(view) : undefined);
  };
  // A key Vim is in the middle of can pass through modes: what it left is said once it's done.
  const stop = onVimMode(view, () => {
    if (handlingKey(view)) queueMicrotask(tell);
    else tell();
  });
  return {
    update(update) {
      if (update.focusChanged) tell();
    },
    destroy() {
      stop();
      sayMode(view, undefined);
    },
  };
});
