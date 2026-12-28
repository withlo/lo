// A code view's plain keys: what its editors have in Vim's place while Vim keys are off, which is
// how Lo starts. The code is read with a caret, as text anywhere is: a click puts it, the arrows
// move it, Shift selects with either, and the system's copy takes the selection. Lo's own keys go
// on working, since the registry (`@lo/ui/commands`) runs them before a key reaches the editor, its
// jumps among them. Here are the few keys Lo documents as the code view's own, which Vim runs
// while it's on: `j` and `k` move by a line, `g g` and `G` go to the top and the end, `/` and `⌘F`
// search the code, and `n` and `N` go between the matches. Those four are jumps, as Vim's are, so
// `⌃o` comes back from them. A search that finds nothing says so at the end of its field, or how
// many of a diff's files are still to come, which it waits for (`search.ts`). A page goes by the
// box that scrolls (`screen.ts`), as Vim's does, since an editor here is as tall as its document.
// `Esc` ends a selection.

import { cursorDocEnd, cursorDocStart, standardKeymap } from '@codemirror/commands';
import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  search,
  SearchQuery,
  searchPanelOpen,
  setSearchQuery,
} from '@codemirror/search';
import { type Extension, StateEffect, StateField } from '@codemirror/state';
import { type EditorView, keymap, type Panel } from '@codemirror/view';

import { plainKeys } from './api.ts';
import { noteJump } from './jumps.ts';
import { pageBy } from './screen.ts';
import { stillToCome, waitsForFiles } from './search.ts';

/** What the search says of a match it hasn't found, until it's for something else. */
const setNoMatch = StateEffect.define<string>();
const noMatch = StateField.define<string>({
  create: () => '',
  update(words, transaction) {
    let next = words;
    for (const effect of transaction.effects) {
      if (effect.is(setSearchQuery)) next = '';
      else if (effect.is(setNoMatch)) next = effect.value;
    }
    return next;
  },
});

/** The search's field, at the foot of the code it searches. */
function searchPanel(view: EditorView): Panel {
  const dom = document.createElement('div');
  dom.className = 'lo-codesearch';
  const field = document.createElement('input');
  field.className = 'lo-codesearch__field';
  field.type = 'text';
  field.name = 'search';
  field.placeholder = 'Find';
  field.setAttribute('aria-label', 'Find');
  field.setAttribute('main-field', 'true');
  field.autocomplete = 'off';
  field.spellcheck = false;
  field.value = getSearchQuery(view.state).search;
  const ask = (): void => {
    const query = new SearchQuery({ search: field.value, literal: true });
    view.dispatch({ effects: setSearchQuery.of(query) });
  };
  field.addEventListener('input', ask);
  field.addEventListener('keydown', (event) => {
    if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      if (event.shiftKey) previousMatch(view);
      else nextMatch(view);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeSearchPanel(view);
      view.focus();
    }
  });
  const words = document.createElement('span');
  words.className = 'lo-codesearch__nomatch';
  words.setAttribute('role', 'status');
  words.textContent = view.state.field(noMatch);
  dom.append(field, words);
  return {
    dom,
    mount() {
      field.select();
    },
    // What the search is for can change under the field, as when it opens on the selection.
    update(update) {
      words.textContent = update.state.field(noMatch);
      for (const transaction of update.transactions) {
        for (const effect of transaction.effects) {
          if (effect.is(setSearchQuery) && effect.value.search !== field.value) {
            field.value = effect.value.search;
          }
        }
      }
    },
  };
}

/**
 * `move` as a jump: where the caret was and where `move` took it go to the editor's jumps, as they
 * do when Vim makes the move, so `⌃o` comes back.
 */
function jump(move: (view: EditorView) => boolean): (view: EditorView) => boolean {
  return (view) => {
    const from = view.state.selection.main.head;
    const moved = move(view);
    const to = view.state.selection.main.head;
    if (moved && to !== from) noteJump(view, from, to);
    return moved;
  };
}

/**
 * Says `words` of the search in `view`, or nothing, at the end of its field: closed, it opens to say
 * them, focus staying where it is.
 */
function sayNoMatch(view: EditorView, words: string): void {
  const said = view.state.field(noMatch, false);
  if (said === undefined || said === words) return;
  const query = getSearchQuery(view.state);
  const focused = view.hasFocus;
  const opens = words !== '' && !searchPanelOpen(view.state);
  if (opens) openSearchPanel(view);
  // Opening it takes what's selected for the search.
  const effects = [...(opens ? [setSearchQuery.of(query)] : []), setNoMatch.of(words)];
  view.dispatch({ effects });
  if (opens && focused) view.focus();
}

/** `text` as a search compares it, whatever its case. */
const folded = (text: string): string => text.normalize('NFKD').toLowerCase();

/**
 * Goes to the next match, or, `back`, to the one before. Where there's none, it waits for the files
 * still to come, or says so.
 */
function toMatch(view: EditorView, back: boolean): boolean {
  if (jump(back ? findPrevious : findNext)(view)) {
    sayNoMatch(view, '');
    return true;
  }
  const sought = folded(getSearchQuery(view.state).search);
  const waits = waitsForFiles(view, {
    matches: (line) => folded(line).includes(sought),
    still: (coming) => sayNoMatch(view, stillToCome(coming)),
    again: () => void toMatch(view, back),
    drop: () => sayNoMatch(view, ''),
  });
  if (!waits) sayNoMatch(view, 'No matches');
  return true;
}

const nextMatch = (view: EditorView): boolean => toMatch(view, false);
const previousMatch = (view: EditorView): boolean => toMatch(view, true);

/** Opens the search, or puts focus back in its field. */
export function openSearch(view: EditorView): boolean {
  return openSearchPanel(view);
}

/** Closes the search, and ends a selection, leaving the caret at its head: nothing else is `Esc`'s. */
function leave(view: EditorView): boolean {
  const { main } = view.state.selection;
  if (main.empty && !searchPanelOpen(view.state)) return false;
  if (searchPanelOpen(view.state)) closeSearchPanel(view);
  if (!main.empty) view.dispatch({ selection: { anchor: main.head } });
  return true;
}

/**
 * Moves the caret a line down or up, at the column it's at where the line is that long, as Vim's
 * `j` and `k` do: a line that wraps is one line, and so are a file's header and collapsed lines,
 * which `k` comes to at the last of them. The arrows move by the rows on screen, as they do in text
 * anywhere.
 */
function lineBy(view: EditorView, down: boolean): boolean {
  const { doc, selection } = view.state;
  const { head } = selection.main;
  const from = doc.lineAt(head);
  const drawn = view.lineBlockAt(head);
  const to = doc.lineAt(down ? Math.min(doc.length, drawn.to + 1) : Math.max(0, drawn.from - 1));
  if (to.number !== from.number || !selection.main.empty) {
    view.dispatch({
      selection: { anchor: Math.min(to.to, to.from + (head - from.from)) },
      scrollIntoView: true,
      userEvent: 'select',
    });
  }
  return true;
}

/** The keys of `g g`: the registry holds the first for Lo's sequences, as it does `g d`'s. */
const [topHeld, topLast] = plainKeys.top.split(' ');

/** The editor whose held `g` came back to it, until the key pressed after it has run. */
let handed: EditorView | undefined;

/**
 * Takes `keys` in `view` with Vim keys off: keys the registry held for one of Lo's sequences that
 * the key being pressed doesn't go on with, which comes to the editor itself next. `g` is the one
 * such key a code view has a use for: before another `g`, it goes to the top.
 */
export function passPlain(view: EditorView, keys: readonly string[]): void {
  if (keys.length !== 1 || keys[0] !== topHeld) return;
  handed = view;
  // Only the key being pressed goes on with it.
  setTimeout(() => {
    if (handed === view) handed = undefined;
  });
}

/**
 * Whether `view` is in the middle of `g g`: its `g` came back, so the key being pressed is the
 * editor's, not the start of another of Lo's sequences.
 */
export function plainPending(view: EditorView): boolean {
  return handed === view;
}

/** Goes to the top on the `g` after a `g` handed back. */
function top(view: EditorView): boolean {
  if (handed !== view) return false;
  handed = undefined;
  return cursorDocStart(view);
}

/** What one of a code view's own editors has while Vim keys are off. */
export function plainCode(): Extension {
  return [
    noMatch,
    search({ createPanel: searchPanel }),
    keymap.of([
      { key: plainKeys.down, run: (view) => lineBy(view, true) },
      { key: plainKeys.up, run: (view) => lineBy(view, false) },
      { key: plainKeys.search, run: openSearch },
      { key: 'Mod-f', run: openSearch, preventDefault: true },
      { key: plainKeys.nextMatch, run: nextMatch },
      { key: plainKeys.previousMatch, run: previousMatch },
      { key: topLast, run: jump(top) },
      { key: plainKeys.bottom, run: jump(cursorDocEnd) },
      { key: 'PageDown', run: (view) => pageBy(view, true) },
      { key: 'PageUp', run: (view) => pageBy(view, false) },
      { key: 'Escape', run: leave },
      ...standardKeymap,
    ]),
  ];
}
