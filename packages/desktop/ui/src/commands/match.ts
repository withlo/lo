// Matching, as a pure function of the pending sequence, the key, the focused scope and a code
// view's state, so the listener is a thin adapter around it.
//
// - A command for what the key acts on (`when.on`) beats one for the focused scope, which beats
//   one for anywhere; at each level a keymap binding beats a default one, and a later binding an
//   earlier one.
// - A key that starts one of Lo's sequences is held, though it starts none that works there, and the
//   next completes it, however long it takes, as Vim's own `y` and `g` wait. If it doesn't, no
//   command runs: the last key of a sequence that's another view's, or nobody's, never means what it
//   does alone, so `] x` resolves no thread.
//   In a code view with Vim, the held keys go back to it and the key goes on after them, so `y w`
//   still yanks a word; anywhere else both are dropped, but for a view's own `g g` with Vim keys off,
//   which goes back to it the same way. A chord Lo runs drops the held keys, so Vim isn't left in the
//   middle of a command it never sees finished. One sequence is pending for the window, never one per
//   editor. Keys held in a scope go on only there; those held with focus nowhere in particular (in
//   `window`, on no control) go on wherever Lo has moved focus since.
// - In a code view in insert mode or in the middle of a command (a count, an operator), only chords
//   are Lo's: the rest go to Vim. In Vim's visual mode an operator acts on what's selected as it's
//   pressed, so no sequence of Lo's starts with one: `y` yanks, never waiting for `y y`. Vim's own
//   keys (`vim: 'own'`) are never taken, nor the comment box editor's (`editor`), and Lo's motions
//   (`vim: 'motion'`) are Vim's to run in a code view.
// - With Vim keys off a code view has no Vim (`plain`): Lo's motions run as any command does, a
//   count is Lo's to keep, the keys documented as Vim's own are the view's plain keys', and a
//   comment box is always typed in, so only chords are Lo's there.
// - A count is Vim's in a code view: in normal mode, when it's all Vim holds, the keys of a command
//   that takes one (`count`) are Lo's, and the command gets it. Elsewhere, digits before a key are
//   held as its count where the focused scope has a command of its own that takes one.
// - A text field keeps typing and moving through its text. One inside a code view, such as Vim's
//   `/` and `:` prompt, is typed into as insert mode is: only chords are Lo's.
// - An editable field, a comment box's text among them, keeps the keys that edit text
//   (`textEditingKeys`), chords too, but for a command that edits that field itself (`editsField`).
// - On Linux, in a box in insert mode or a code view's text field, Ctrl+C, X, V, A, Z and W are
//   never taken.
// - Keys during IME composition go to the text.

import { isOwned, listOf, type Command } from './declare.ts';
import {
  isChord,
  isTyping,
  parseKeys,
  systemStrokes,
  type Stroke,
  type System,
} from './notation.ts';
import type { Mode } from './scopes.ts';
import type { TargetKind } from './targets.ts';

/** A key binding: a command and the strokes that run it. */
export interface Binding {
  readonly command: Command;
  readonly strokes: readonly Stroke[];
}

/** The keys held back, waiting for the rest of a sequence, and a count typed before them. */
export interface Pending {
  readonly strokes: readonly Stroke[];
  /** A count typed before them, outside a code view: Vim keeps its own. */
  readonly count?: number | undefined;
  /** The scope they were typed in. */
  readonly scope: string;
}

/** A keydown, as matching sees it. */
export interface Press {
  readonly stroke: Stroke;
  /** The system's auto-repeat of a held key. */
  readonly repeat: boolean;
  /** Part of an IME composition. */
  readonly composing: boolean;
}

/** Where the key was pressed. */
export interface Focus {
  readonly scope: string;
  /** The scopes that one is in, as a box's is in a dialog's: a command kept out of any is out here. */
  readonly within?: readonly string[] | undefined;
  /** A text field has focus: outside a code view, or a field inside one, such as Vim's prompt. */
  readonly text: boolean;
  /**
   * A code view's state, when the scope is one: `count` is Vim's, when that's all it holds. A field
   * inside one is in insert mode.
   */
  readonly view?: {
    readonly mode: Mode;
    readonly pending: boolean;
    readonly count?: number | undefined;
    /** The view has no Vim, as with Vim keys off: Lo's motions are the registry's to run. */
    readonly plain?: boolean | undefined;
    /** Something is selected in it, which `Esc` ends there before it's Lo's. */
    readonly selects?: boolean | undefined;
  };
  /**
   * Whether the key acts on a target of a kind, or a thread's card, for a command's `when.on`.
   * Without it, as where the checks ask of every scope, a command's `on` holds.
   */
  readonly on?: ((kind: TargetKind | 'card') => boolean) | undefined;
  /**
   * Focus is in an editable field (`isEditable`): an input or text area that isn't read-only, or
   * editable content, as a comment box's text is and a code view's read-only text isn't. The keys
   * that edit text are its own there.
   */
  readonly editable?: boolean | undefined;
}

/** What becomes of a key. */
export type Outcome =
  /** Not Lo's: the event goes on, to the widget or the code view. */
  | { readonly kind: 'pass' }
  /** The start of a sequence: the event is stopped, and the key waits for the rest. */
  | { readonly kind: 'hold' }
  /** The event is stopped and `command` runs, with the count typed before it if it takes one. */
  | { readonly kind: 'run'; readonly command: Command; readonly count?: number | undefined }
  /** The event is stopped and nothing runs: a held key repeating, or `Esc` ending a sequence. */
  | { readonly kind: 'stop' }
  /**
   * The key doesn't go on with the pending sequence in a code view that may have a use for both:
   * `strokes`, those held, go back to it, and the event goes on after them.
   */
  | { readonly kind: 'replay'; readonly strokes: readonly Stroke[] }
  /** `strokes`, those held and the key, are no sequence here: the event is stopped, and nothing runs. */
  | { readonly kind: 'none'; readonly strokes: readonly Stroke[] }
  /** In a menu, `j` and `k` are `↓` and `↑`: the event is stopped and the arrow sent instead. */
  | { readonly kind: 'arrow'; readonly key: 'ArrowDown' | 'ArrowUp' };

export interface Step {
  readonly pending: Pending | undefined;
  readonly outcome: Outcome;
}

/** The largest count Lo keeps: more than any list it counts through has. */
export const COUNT_LIMIT = 99_999;

/**
 * Keys Linux's text boxes keep for editing in insert mode, in Lo's notation: copy, cut, paste,
 * all, undo, a word back.
 */
export const linuxEditingKeys: readonly string[] = ['c', 'x', 'v', 'a', 'z', 'w'].map(
  (key) => `ctrl+${key}`,
);
const linuxEditing = new Set(linuxEditingKeys);

/** Each of `moves`, and the same with Shift, which selects as it moves. */
function selecting(moves: readonly string[]): string[] {
  return moves.flatMap((move) => [move, `shift+${move}`]);
}

/**
 * The keys that edit text in a field, on each system, in Lo's notation: deleting a word, or to the
 * line's start, selecting everything, undoing and redoing, and moving the caret by word, line,
 * paragraph and document, with Shift to select. On macOS they include the Control keys every text
 * field takes from Emacs: `⌃A` and `⌃E` to the line's start and end, `⌃B`, `⌃F`, `⌃P` and `⌃N` a
 * letter or a line at a time (with Shift to select), `⌃H` and `⌃D` to delete a letter, `⌃K` to cut
 * to the line's end, `⌃T` to swap two letters and `⌃O` to open a line. In an editable field
 * they're the field's, and run no command but one that edits that field itself (`editsField`).
 */
export const textEditingKeys: Readonly<Record<System, readonly string[]>> = {
  mac: [
    'alt+backspace',
    'cmd+backspace',
    'alt+delete',
    'cmd+a',
    'cmd+z',
    'cmd+shift+z',
    ...selecting(['alt+left', 'alt+right', 'alt+up', 'alt+down']),
    ...selecting(['cmd+left', 'cmd+right', 'cmd+up', 'cmd+down']),
    ...selecting(['home', 'end']),
    ...selecting(['ctrl+a', 'ctrl+e', 'ctrl+b', 'ctrl+f', 'ctrl+p', 'ctrl+n']),
    'ctrl+h',
    'ctrl+d',
    'ctrl+k',
    'ctrl+t',
    'ctrl+o',
  ],
  linux: [
    'ctrl+backspace',
    'ctrl+delete',
    'ctrl+a',
    'ctrl+z',
    'ctrl+shift+z',
    'ctrl+y',
    ...selecting(['ctrl+left', 'ctrl+right', 'ctrl+up', 'ctrl+down', 'ctrl+home', 'ctrl+end']),
    ...selecting(['home', 'end']),
  ],
};

/** The strokes of `textEditingKeys`, by system. */
const textEditing: Readonly<Record<System, ReadonlySet<string>>> = {
  mac: strokeIds(textEditingKeys.mac, 'mac'),
  linux: strokeIds(textEditingKeys.linux, 'linux'),
};

function strokeIds(keys: readonly string[], system: System): ReadonlySet<string> {
  return new Set(
    keys.flatMap((each) => systemStrokes(parseKeys(each), system).map(({ id }) => id)),
  );
}

/** Whether `stroke` is one of the keys that edit text in a field on `system`. */
export function isTextEditing(stroke: Stroke, system: System): boolean {
  return textEditing[system].has(stroke.id);
}

/**
 * The keys the engine takes in a menu, before any command: `j` and `k` move as `↓` and `↑` do, so a
 * command for menus can't start with them.
 */
export const menuArrows: Readonly<Record<string, 'ArrowDown' | 'ArrowUp' | undefined>> = {
  j: 'ArrowDown',
  k: 'ArrowUp',
};

/** The bindings `commands` declare for `system`, in their order: their default keys. */
export function declaredBindings(commands: readonly Command[], system: System): Binding[] {
  const bindings: Binding[] = [];
  for (const command of commands) {
    if (command.when?.system !== undefined && command.when.system !== system) continue;
    for (const spec of command.keys) {
      if (typeof spec !== 'string' && spec.on !== system) continue;
      const keys = parseKeys(typeof spec === 'string' ? spec : spec.keys);
      bindings.push({ command, strokes: systemStrokes(keys, system) });
    }
  }
  return bindings;
}

/** The bindings in effect on one system, in the order they take precedence. */
export class Bindings {
  readonly system: System;
  /** Each binding, by its first stroke, in order of precedence. */
  private readonly byFirst = new Map<string, Binding[]>();
  /** The bindings of commands that take a count. */
  private readonly counting: Binding[] = [];

  constructor(system: System, bindings: readonly Binding[]) {
    this.system = system;
    for (const binding of bindings) {
      if (binding.command.count !== undefined) this.counting.push(binding);
      const first = binding.strokes[0];
      if (first === undefined) continue;
      const list = this.byFirst.get(first.id);
      if (list) list.push(binding);
      else this.byFirst.set(first.id, [binding]);
    }
  }

  /**
   * What `strokes` run where `focus` is: the command bound to exactly them, if any, else whether
   * a longer sequence starts with them, looking at the bindings for what the key acts on, then the
   * focused scope's, before those for anywhere. A first key that runs nothing there starts one
   * wherever its sequences work, so what follows it is never pressed alone.
   */
  find(strokes: readonly Stroke[], focus: Focus): { command?: Command; longer: boolean } {
    const first = strokes[0];
    const candidates = first === undefined ? undefined : this.byFirst.get(first.id);
    if (!candidates) return { longer: false };
    for (const level of [2, 1, 0]) {
      let longer = false;
      for (const binding of candidates) {
        if (precedence(binding.command) !== level) continue;
        if (!startsWith(binding.strokes, strokes) || !applies(binding, focus, this.system)) {
          continue;
        }
        if (binding.strokes.length === strokes.length)
          return { command: binding.command, longer: false };
        longer = true;
      }
      if (longer) return { longer: true };
    }
    return { longer: strokes.length === 1 && this.begins(candidates, focus) };
  }

  /**
   * Whether any of `candidates`, whose first key was pressed where `focus` is, is a sequence, and the
   * key is Lo's to hold there: not where keys type, nor in a menu, which has its own use for them, nor
   * in a code view with Vim, which waits on its own.
   */
  private begins(candidates: readonly Binding[], { scope, text, view }: Focus): boolean {
    if (text || scope === 'menu' || (view && (!view.plain || view.mode === 'insert'))) return false;
    return candidates.some(({ strokes: [first, second] }) => second && isTyping(first!));
  }

  /**
   * Whether `strokes` are keys the code view `focus` is in runs itself in Vim's place, as `g g` is
   * with Vim keys off: its first is held for Lo's sequences, so both go back to it.
   */
  isViews(strokes: readonly Stroke[], focus: Focus): boolean {
    const first = strokes[0];
    const candidates = first === undefined ? undefined : this.byFirst.get(first.id);
    return (
      focus.view?.plain === true &&
      candidates?.some(
        (binding) =>
          binding.command.vim === 'own' &&
          binding.strokes.length === strokes.length &&
          startsWith(binding.strokes, strokes) &&
          holds(binding, focus, this.system),
      ) === true
    );
  }

  /**
   * Whether digits typed where `focus` is are a count Lo keeps: outside text and a code view's Vim,
   * which keeps its own, where a command of the focused scope's own takes one. A command for
   * anywhere doesn't make digits a count everywhere.
   */
  counts(focus: Focus): boolean {
    if (focus.text) return false;
    if (focus.view && (!focus.view.plain || focus.view.mode === 'insert')) return false;
    return this.counting.some(
      (binding) =>
        listOf(binding.command.when?.scope).includes(focus.scope) &&
        applies(binding, focus, this.system),
    );
  }
}

/**
 * How far `command`'s keys win over others on the same keys: one for what the key acts on (2),
 * for a scope (1), or for anywhere (0).
 */
export function precedence(command: Command): number {
  if (command.when?.on !== undefined) return 2;
  return command.when?.scope !== undefined ? 1 : 0;
}

/**
 * Whether `binding` can be matched where `focus` is, on `system`: never one Vim's own, or an
 * editor's, handles itself, which the registry leaves alone, nor one of Lo's motions where Vim
 * runs it.
 */
function applies(binding: Binding, focus: Focus, system: System): boolean {
  const { command } = binding;
  if (isOwned(command) || (command.vim === 'motion' && focus.view && !focus.view.plain)) {
    return false;
  }
  return holds(binding, focus, system);
}

/** Vim's operators of one key, each of which acts at once on what's selected in visual mode. */
const operators: ReadonlySet<string> = new Set(['y', 'd', 'c', '=', '>', '<']);

/** Whether `strokes`, a sequence, starts with one of them, so in Vim's visual mode it's Vim's. */
export function startsOperator(strokes: readonly Stroke[]): boolean {
  const [first] = strokes;
  return strokes.length > 1 && first !== undefined && operators.has(first.id);
}

/**
 * Whether `binding` takes its keys where `focus` is, on `system`: its scope, mode and system
 * hold, and the rules for code views and text let it. It ignores `vim`: a motion holds in a code
 * view, where Vim runs it with the keys the registry hands it, so the clash check counts it there.
 */
export function holds(binding: Binding, focus: Focus, system: System): boolean {
  const { command, strokes } = binding;
  const { when } = command;
  const { view } = focus;
  if (when?.scope !== undefined && !listOf(when.scope).includes(focus.scope)) return false;
  // A menu is open over the window, and no other command runs under it: key help or the palette
  // would open over it, and each `Esc` would go back into the menu. Only a command that names the
  // menu, as a menu's own does, takes keys there.
  if (focus.scope === 'menu' && !listOf(when?.scope).includes('menu')) return false;
  if (when?.except?.some((each) => each === focus.scope || focus.within?.includes(each))) {
    return false;
  }
  if (when?.system !== undefined && when.system !== system) return false;
  if (when?.on !== undefined && focus.on !== undefined && !focus.on(when.on)) return false;
  const first = strokes[0];
  if (first === undefined) return false;
  // An editable field keeps the keys that edit its text, but for a command that edits it itself.
  if (
    focus.editable === true &&
    command.editsField !== true &&
    strokes.some((each) => isTextEditing(each, system))
  ) {
    return false;
  }
  if (view) {
    if (when?.mode !== undefined && !listOf(when.mode).includes(view.mode)) return false;
    if (view.mode === 'visual' && !view.plain && startsOperator(strokes)) return false;
    if ((view.mode === 'insert' || view.pending) && !isChord(first) && !counted(command, view)) {
      return false;
    }
    if (
      system === 'linux' &&
      (focus.scope === 'box' || focus.text) &&
      view.mode === 'insert' &&
      strokes.some((each) => linuxEditing.has(each.id))
    ) {
      return false;
    }
  } else if (focus.text && isTyping(first)) {
    return false;
  }
  return true;
}

/**
 * Whether `command` takes the count Vim in `view` holds: one that takes a count, in normal mode,
 * when the count is all Vim holds.
 */
function counted(command: Command, view: NonNullable<Focus['view']>): boolean {
  return command.count !== undefined && view.mode === 'normal' && view.count !== undefined;
}

/** Whether `strokes` begin with `prefix`, or are the same keys. */
export function startsWith(strokes: readonly Stroke[], prefix: readonly Stroke[]): boolean {
  return (
    prefix.length <= strokes.length && prefix.every((each, index) => strokes[index]?.id === each.id)
  );
}

const PASS: Outcome = { kind: 'pass' };
const HOLD: Outcome = { kind: 'hold' };
const STOP: Outcome = { kind: 'stop' };

/** Matches one keydown: what becomes of it, and what's pending after it. */
export function match(
  bindings: Bindings,
  pending: Pending | undefined,
  press: Press,
  focus: Focus,
): Step {
  if (press.composing) return { pending, outcome: PASS };
  const { stroke } = press;
  if (!pending && stroke.id === 'esc' && focus.view?.selects) return { pending, outcome: PASS };
  // Keys held in another scope can't be completed here: focus leaving it drops them before this.
  // Those held with focus nowhere in particular can, once Lo has moved focus to where they go on.
  if (pending && pending.scope !== focus.scope && pending.scope !== 'window') pending = undefined;
  // Digits before a key are its count, where Lo keeps one; one bound to a command is that command.
  const counting = pending !== undefined && pending.strokes.length === 0;
  const digit = pending === undefined || counting ? digitOf(stroke, counting) : undefined;
  if (digit !== undefined && (counting || bindings.counts(focus))) {
    if (counting || !isTaken(bindings.find([stroke], focus))) {
      // A held digit repeating counts once.
      if (press.repeat) return { pending, outcome: STOP };
      const count = Math.min(COUNT_LIMIT, (pending?.count ?? 0) * 10 + digit);
      return { pending: { strokes: [], count, scope: focus.scope }, outcome: HOLD };
    }
  }
  if (pending) {
    // The held key repeating: it's still one press.
    if (press.repeat && pending.strokes.at(-1)?.id === stroke.id) return { pending, outcome: STOP };
    // `Esc` after a count drops it, and does nothing else, as in Vim.
    if (counting && stroke.id === 'esc') return { pending: undefined, outcome: STOP };
    const strokes = [...pending.strokes, stroke];
    const found = bindings.find(strokes, focus);
    if (found.command) {
      return { pending: undefined, outcome: run(found.command, press, countOf(pending, focus)) };
    }
    if (found.longer) {
      return {
        pending: { strokes, count: pending.count, scope: focus.scope },
        outcome: HOLD,
      };
    }
    // A count before a key with no use for one is dropped.
    if (counting) return match(bindings, undefined, press, focus);
    if (stroke.id === 'esc') return { pending: undefined, outcome: STOP };
    // A chord Lo takes drops the held keys: gone back, they'd leave Vim mid-command.
    const chord = isChord(stroke) ? match(bindings, undefined, press, focus) : undefined;
    if (chord && chord.outcome.kind !== 'pass') return chord;
    const { view } = focus;
    // Focus has moved since to where keys type, and this one is text.
    if (focus.text || view?.mode === 'insert') return { pending: undefined, outcome: PASS };
    if ((view && !view.plain) || bindings.isViews(strokes, focus)) {
      return { pending: undefined, outcome: { kind: 'replay', strokes: pending.strokes } };
    }
    return { pending: undefined, outcome: chord?.outcome ?? { kind: 'none', strokes } };
  }
  const arrow =
    focus.scope === 'menu' && !focus.text && Object.hasOwn(menuArrows, stroke.id)
      ? menuArrows[stroke.id]
      : undefined;
  if (arrow !== undefined) return { pending: undefined, outcome: { kind: 'arrow', key: arrow } };
  const found = bindings.find([stroke], focus);
  if (found.command) {
    return { pending: undefined, outcome: run(found.command, press, countOf(undefined, focus)) };
  }
  if (found.longer) {
    // A held key never starts a sequence by repeating.
    if (press.repeat) return { pending: undefined, outcome: STOP };
    return { pending: { strokes: [stroke], scope: focus.scope }, outcome: HOLD };
  }
  return { pending: undefined, outcome: PASS };
}

/** What a digit adds to a count: 1 to 9 start one, and 0 goes on with one, as in Vim. */
function digitOf(stroke: Stroke, counting: boolean): number | undefined {
  if (!/^[0-9]$/.test(stroke.id)) return undefined;
  const digit = Number(stroke.id);
  return digit === 0 && !counting ? undefined : digit;
}

/** Whether a key has a use for Lo where it was found: a command, or the start of one. */
function isTaken(found: { command?: Command; longer: boolean }): boolean {
  return found.command !== undefined || found.longer;
}

/** The count typed before a command: the one held, or, in a code view, Vim's. */
function countOf(pending: Pending | undefined, focus: Focus): number | undefined {
  return pending?.count ?? (focus.view?.mode === 'normal' ? focus.view.count : undefined);
}

/**
 * Runs `command`, with `count` if it takes one, unless the press is a held key repeating and the
 * command doesn't repeat.
 */
function run(command: Command, press: Press, count: number | undefined): Outcome {
  if (press.repeat && !command.repeat) return STOP;
  return command.count !== undefined && count !== undefined
    ? { kind: 'run', command, count }
    : { kind: 'run', command };
}

/** A keydown that can be read as more than one stroke, as `eventStrokes` reads layouts. */
export interface Presses extends Omit<Press, 'stroke'> {
  /** The readings, the likelier first. */
  readonly strokes: readonly Stroke[];
}

/**
 * Matches a keydown read more than one way: the first reading Lo has a use for wins, and if none
 * has, the first stands. Where text is typed, only the first counts, so typing a character never
 * runs a chord that the same keys could also mean.
 */
export function matchAny(
  bindings: Bindings,
  pending: Pending | undefined,
  press: Presses,
  focus: Focus,
): Step | undefined {
  const [first, ...others] = press.strokes;
  if (first === undefined) return undefined;
  const step = match(bindings, pending, { ...press, stroke: first }, focus);
  if (focus.text || focus.view?.mode === 'insert' || taken(step)) return step;
  for (const stroke of others) {
    const other = match(bindings, pending, { ...press, stroke }, focus);
    if (taken(other)) return other;
  }
  return step;
}

/** Whether Lo has a use for the key: it isn't passed on, nor does it end the pending keys. */
function taken({ outcome: { kind } }: Step): boolean {
  return kind !== 'pass' && kind !== 'replay' && kind !== 'none';
}
