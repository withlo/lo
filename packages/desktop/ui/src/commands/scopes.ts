// Scopes are names on the DOM: the nearest `[data-lo-scope]` around the focused element says which
// commands its keys can run. A scope's element can also have a source: a code view's `KeySource`,
// which reports Vim's state, or a `TargetSource` for what a key there acts on.

import type { Away, Target } from './targets.ts';

/** The attribute that names a scope. */
export const SCOPE_ATTRIBUTE = 'data-lo-scope';

/**
 * The engine's own scopes. `window` is wherever no other scope is; `dialog` keeps the browser's
 * `Tab`; in `menu`, `j` and `k` move as `↓` and `↑` do. `notice` is an offer's, whose Dismiss asks
 * where: its keys are the window's, and what they act on is the offer (a `notice` target), so
 * `⇧F10` on its Dismiss opens the same menu.
 */
export const engineScopes = ['window', 'menu', 'dialog', 'palette', 'notice'] as const;

/** The code views' scopes, whose elements have a `KeySource`. */
export const codeScopes = ['diff', 'file', 'peek', 'box'] as const;

/**
 * The attribute that gives a scope the browser's `Tab`, as `data-lo-tab="browser"`: a form, such
 * as Settings', whose fields `Tab` moves between.
 */
export const TAB_ATTRIBUTE = 'data-lo-tab';

/** A code view's Vim mode, or what a view with no Vim is as to Lo's keys. */
export type Mode = 'normal' | 'visual' | 'insert';

/** What the registry asks of every code view. */
export interface KeySource {
  /**
   * Vim's state: its mode, whether it's in the middle of a command (after a count or an
   * operator), the count when that's all Vim holds, and what a key there acts on: the cursor's
   * line, the lines `v` selected, a thread. `plain` says the view has no Vim, as with Vim keys off:
   * it's in normal mode to Lo's keys, in visual mode while lines are selected, or, where every key
   * types, in insert mode; nothing is pending but a key of its own it was handed back (the first
   * `g` of `g g`), and Lo's motions are the registry's to run. `selects` says something is selected
   * in such a view, even a word, so `Esc` is the view's, to end that. `away` says what of the target
   * is out of sight, and what a key does then.
   */
  keyState(): {
    mode: Mode;
    pending: boolean;
    count?: number | undefined;
    target: Target;
    away?: Away | undefined;
    plain?: boolean | undefined;
    selects?: boolean | undefined;
  };
  /**
   * Where the line a key acts on is drawn, from the cursor on, if it's drawn: what the menu key
   * opens a menu at.
   */
  atCursor?(): DOMRect | undefined;
  /** Keys the registry held back, replayed into Vim, in Vim's key notation (`y`, `<C-o>`). */
  passKeys(keys: readonly string[]): void;
  /**
   * Drops whatever Vim is waiting on: a count, an operator, a key replayed into it. The registry
   * calls it when focus leaves the view, the window loses focus or the tab changes, so no key
   * typed before then completes a command after, and when one of Lo's commands takes Vim's count.
   */
  clearPending(): void;
  /** The keys Vim runs Lo's motions with and the keymap's `vim` lines: after a remap, and at first. */
  setVimKeys(keys: readonly VimKey[]): void;
  /**
   * Gives the view focus where its keys go: its text, in the pane that had focus last, the cursor
   * where it was. Focus the view's scope catches as the focused element leaves the page
   * (`catchFocus`) goes here rather than to the scope's own element. Focusing the text directly
   * would let the editor take the caret the browser puts there for its cursor.
   */
  focus?(): void;
}

/** What a key acts on in a scope that isn't a code view: the tree's focused file, say. */
export interface TargetSource {
  target(): Target;
}

export type ScopeSource = KeySource | TargetSource;

/**
 * A key Vim takes in a code view, in Vim's key notation: one of Lo's motions (`vim: 'motion'`)
 * under its current keys, which Vim runs so that counts and visual mode work, or a line of the
 * keymap file's that maps Vim's own keys.
 */
export type VimKey =
  | { readonly kind: 'motion'; readonly command: string; readonly keys: string }
  | { readonly kind: 'map'; readonly mode: Mode; readonly keys: string; readonly to: string };

const sources = new WeakMap<Element, ScopeSource>();

/**
 * Makes `source` answer for the scope `element` names. Returns a function that takes it back,
 * for when the view goes. The element keeps its `data-lo-scope`, which the caller sets.
 */
export function setScopeSource(element: Element, source: ScopeSource): () => void {
  sources.set(element, source);
  return () => {
    if (sources.get(element) === source) sources.delete(element);
  };
}

export function isKeySource(source: ScopeSource | undefined): source is KeySource {
  return source !== undefined && 'keyState' in source;
}

/** The scope around `element`: the nearest one named on the DOM, or `window`. */
export interface FoundScope {
  readonly name: string;
  readonly element: Element | undefined;
  readonly source: ScopeSource | undefined;
}

export function findScope(element: Element | null | undefined): FoundScope {
  const found = element?.closest(`[${SCOPE_ATTRIBUTE}]`) ?? undefined;
  const name = found?.getAttribute(SCOPE_ATTRIBUTE);
  if (!found || !name) return { name: 'window', element: undefined, source: undefined };
  return { name, element: found, source: sources.get(found) };
}

/** The names of the scopes `scope` is in, the nearest first: a dialog's, for a box in a dialog. */
export function scopesOver(scope: FoundScope): readonly string[] {
  const names: string[] = [];
  let over = scope.element;
  while (over) {
    over = over.parentElement?.closest(`[${SCOPE_ATTRIBUTE}]`) ?? undefined;
    const name = over?.getAttribute(SCOPE_ATTRIBUTE);
    if (name) names.push(name);
  }
  return names;
}

/** What a key in `scope` acts on, saying itself what of it is out of sight (`away`). */
export function scopeTarget(scope: FoundScope): Target {
  const { source } = scope;
  if (source === undefined) return { kind: 'none' };
  return isKeySource(source) ? sighted(source.keyState()) : source.target();
}

/** What a key acts on in a code view in the state it says, saying itself what's out of sight. */
export function sighted({ target, away }: ReturnType<KeySource['keyState']>): Target {
  if (away === undefined) return target;
  return target.kind === 'line' || target.kind === 'header' ? { ...target, away } : target;
}

/** Input types that don't take text. */
const notText = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

/**
 * What kind of text `element` takes, if any: a form `field` (an input that takes text, or a text
 * area) or `editable` content. A code view's own text is editable content; a field inside one,
 * such as Vim's `/` and `:` prompt, is a field.
 */
export type TextKind = 'field' | 'editable';

export function textKind(element: Element | null | undefined): TextKind | undefined {
  if (!element) return undefined;
  const tag = element.tagName.toLowerCase();
  if (tag === 'textarea') return 'field';
  if (tag === 'input') {
    return notText.has((element.getAttribute('type') ?? 'text').toLowerCase())
      ? undefined
      : 'field';
  }
  const editable = element.closest('[contenteditable]');
  return editable !== null && editable.getAttribute('contenteditable') !== 'false'
    ? 'editable'
    : undefined;
}

/**
 * Whether focus on `element` is nowhere in particular: on nothing, on the page itself, or on the
 * middle of the window (`data-lo-middle`) while it waits for a view. A view that draws takes focus
 * from there by itself, so keys typed there go on in it. Focus on a control, a button say, is
 * somewhere: a key typed there was typed there.
 */
export function isNowhere(element: Element | null | undefined): boolean {
  if (!element) return true;
  const { body, documentElement } = element.ownerDocument;
  return element === body || element === documentElement || element.hasAttribute('data-lo-middle');
}

/** Whether `element` takes typed text: an input, a text area or editable content. */
export function isTextField(element: Element | null | undefined): boolean {
  return textKind(element) !== undefined;
}

/**
 * Whether `element` is an editable field, whose text the keys that edit text change: an input that
 * takes text, or a text area, that isn't read-only, or editable content, as `isContentEditable`
 * has it, such as a comment box's text. Content that says it's read-only (`aria-readonly`) isn't
 * one, so a code view's own text, which CodeMirror marks so, isn't.
 */
export function isEditable(element: Element | null | undefined): boolean {
  const kind = textKind(element);
  if (!element || kind === undefined) return false;
  if (kind === 'field') return !element.hasAttribute('readonly');
  return element.closest('[contenteditable]')?.getAttribute('aria-readonly') !== 'true';
}

/**
 * Whether the system's Edit menu (cut, copy, paste, spelling) is `element`'s right-click menu,
 * rather than Lo's: a form field (an input that takes text, or a text area), and editable content
 * outside a code view, such as a comment box's text. A code view's own text is editable content
 * too, but it is code: in a diff, a file or a peek, and in CodeMirror's text wherever it is, a
 * right-click gets Lo's menu for the line.
 */
export function hasEditMenu(element: Element | null | undefined): boolean {
  const kind = textKind(element);
  if (kind === undefined) return false;
  if (kind === 'field') return true;
  const scope = findScope(element).name;
  if (scope === 'box') return true;
  return !readingScopes.includes(scope) && element?.closest('.cm-content') === null;
}

/** The code views that are read, not written in. A comment box is the one that's written in. */
const readingScopes: readonly string[] = codeScopes.filter((scope) => scope !== 'box');

/**
 * Whether an unhandled `Tab` pressed on `element`, in `scope`, is ended rather than moving focus:
 * focus moves through Lo's scopes only by commands, so a box can't hand its next letters to the
 * diff, nor the tree its keys to whatever follows it. A `dialog`, a scope marked
 * `data-lo-tab="browser"` and a form field outside any other scope keep the browser's `Tab`.
 */
export function endsTab(scope: FoundScope, element: Element | null | undefined): boolean {
  if (scope.name === 'dialog') return false;
  if (scope.element?.getAttribute(TAB_ATTRIBUTE) === 'browser') return false;
  return !(scope.name === 'window' && isFormField(element));
}

/** Whether `element` is a form field: an input, a list to choose from or a text area. */
function isFormField(element: Element | null | undefined): boolean {
  const tag = element?.tagName.toLowerCase();
  if (tag === 'select' || tag === 'textarea') return true;
  return tag === 'input' && element?.getAttribute('type')?.toLowerCase() !== 'hidden';
}
