// The keys of what a glossary's term offers, wherever a term is: in an overview's text, its card,
// its row in the overview's Glossary section, and its row in the repo's glossary's tab: Edit term,
// first in its menu and in its card's foot, which adds one the glossary doesn't have to it. `D`
// makes a term of the text selected in an overview. `⏎` on its row expands it, where on the term in
// the text it goes to the row, and `a` and `x` there accept and dismiss its oldest suggestion. `d
// d` on its row in the glossary's tab, or on the overview's of one that waits for the pull request,
// deletes it, once confirmed. Going to its history from the text, to its row in the glossary's tab
// from an overview, and its menu's switches, which show it as plain text in the repo it's read in
// or in every repo, have none.

import { defineCommands, type When } from '@lo/ui/commands';

/** In the overview, where its terms are. */
const overview: When = { scope: 'overview' };

/** Where a term is: in the overview, or in the glossary's tab. */
const anywhere: When = { scope: ['overview', 'glossary'] };

export default defineCommands('terms', {
  /**
   * Edit term, for the term's definition and the other forms it's written as, saved to the repo's
   * definitions as the tab's account, which takes push access to the repo. The handler names it "Add
   * to glossary…" on one only the overview defines, which it adds, for when the pull request merges,
   * or now, and on one that didn't join as it merged, which it adds now.
   */
  edit: {
    label: 'Edit term…',
    group: 'Review',
    keys: ['i'],
    targets: ['term'],
    opensField: 'edit the term',
    when: anywhere,
    control: 'Edit… in a term’s card',
    menu: { on: 'term', order: 10 },
  },
  /**
   * Add to glossary on the text selected in an overview's prose, or Edit term, where it's a term
   * already.
   */
  define: {
    label: 'Define…',
    group: 'Review',
    keys: ['D'],
    targets: ['selection', 'none'],
    opensField: true,
    when: overview,
    menu: { on: 'selection', order: 10 },
  },
  /**
   * Makes a suggestion a merged pull request offered the term's definition, under its own byline,
   * the one it replaces going to its history; or drops it. A suggestion's own buttons act on it;
   * `a` and `x`, on a term's row, on its oldest.
   */
  accept: {
    label: 'Accept suggestion',
    control: 'Accept on a suggestion in a term’s row',
    group: 'Review',
    keys: ['a'],
    targets: ['term'],
    when: { scope: ['overview', 'glossary'], on: 'row' },
  },
  dismiss: {
    label: 'Dismiss suggestion',
    control: 'Dismiss on a suggestion in a term’s row',
    group: 'Review',
    keys: ['x'],
    targets: ['term'],
    when: { scope: ['overview', 'glossary'], on: 'row' },
  },
  /**
   * Goes from a term in the text, or its card, to its row in the overview's Glossary section, and
   * expands the row and the section, to show its suggestions and its earlier definitions, or with
   * no row there, to its row in the repo's glossary's tab: a place in the tab's history, so `⌃o`
   * comes back.
   */
  history: {
    label: 'Show history',
    control: 'History in a term’s card',
    group: 'Review',
    keys: [],
    targets: ['term'],
    when: overview,
    menu: { on: 'term', order: 30 },
  },
  /**
   * Expands a term's row to show who its definition is by, its other names, its suggestions and its
   * earlier definitions, or collapses it. The handler names it by what it would
   * do: "Collapse term" on one expanded. On a row, `⏎` is its, where on a term in the text it goes
   * to the term's row.
   */
  expand: {
    label: 'Expand term',
    control: 'the chevron at the end of a term’s row',
    group: 'Review',
    keys: ['enter'],
    targets: ['term'],
    when: { scope: ['overview', 'glossary'], on: 'row' },
    // Where a use of the term has Show history.
    menu: { on: 'term', order: 31 },
  },
  /**
   * Shows the term's row in the repo's glossary's tab, as the tab's account: its filter cleared, the
   * row expanded and landed on. A place in that tab's history, so `⌃o` comes back.
   */
  inGlossary: {
    label: 'Show in glossary',
    group: 'Review',
    keys: [],
    targets: ['term'],
    when: overview,
    menu: { on: 'term', order: 40 },
  },
  /**
   * Whether the term is in the list of terms the reader ignores in this repo
   * (`overview.ignored`): on, it's plain text at once, wherever it's used, and its row moves to the
   * Glossary section's Ignored group.
   */
  ignoreHere: {
    label: 'Ignore in this repo',
    group: 'Review',
    keys: [],
    targets: ['term'],
    when: anywhere,
    toggle: 'switch',
    // After what's done to the term itself, set apart from it.
    menu: { on: 'term', order: 60, apart: true },
  },
  /** As `ignoreHere`, for every repo's list and each repo's own. */
  ignoreAll: {
    label: 'Ignore in every repo',
    group: 'Review',
    keys: [],
    targets: ['term'],
    when: anywhere,
    toggle: 'switch',
    menu: { on: 'term', order: 61 },
  },
  /**
   * Deletes the term from the repo's definitions, with its other names, its suggestions and its
   * earlier definitions, once its dialog is confirmed, as the tab's account: on its row in the
   * glossary's tab; and on the row, in an overview, of one that waits for the pull request, so it
   * joins none.
   */
  remove: {
    label: 'Delete term…',
    group: 'Review',
    keys: ['d d'],
    targets: ['term'],
    when: { scope: ['overview', 'glossary'], on: 'row' },
    // Last, set apart from the switches.
    menu: { on: 'term', order: 90, apart: true },
  },
});
