// The keys of a repo's glossary, in a tab of its own. `g l` opens it for the base repo of the pull
// request on screen, as its account, or shows it where it's open: anywhere in a tab, code views in
// Vim's normal mode among them, where `gl` is none of Vim's. In the glossary's tab, `j` and `k`
// move between its terms, `g g` and `G` to the first and the last, PgDn and PgUp a page; `l`
// expands the term the keyboard is on and `h` collapses it, as `⏎` does either; `/` goes to the
// field that filters them and `⌘⌫` empties it; and `I` adds a term. The count of suggestions in its
// header goes to the next term that has one. What's done to a term itself is the terms', wherever
// it is.

import { defineCommands, type When } from '@lo/ui/commands';

/** In the glossary's tab, its list of terms. */
const glossary: When = { scope: 'glossary' };

/** On the row the keyboard is on in the glossary's list. */
const onRow: When = { scope: 'glossary', on: 'row' };

export default defineCommands(
  'glossary',
  {
    /**
     * Shows the glossary of the repo the tab on screen is of, in a tab of its own, as the tab's
     * account: a pull request's base repo's, the tab open for them, else a new one.
     */
    show: {
      label: 'Glossary',
      control: 'Glossary at the foot of an overview’s Glossary section',
      group: 'Go',
      keys: ['g l'],
      when: { except: ['menu', 'dialog', 'palette', 'box'], mode: 'normal' },
      // After Stack overview.
      bar: { menu: 'Go', section: 'find', order: 30 },
    },
    down: {
      label: 'Next term',
      control: 'Next in the glossary’s status bar',
      group: 'Go',
      keys: ['j', 'down'],
      when: glossary,
      repeat: true,
    },
    up: {
      label: 'Previous term',
      control: 'Previous in the glossary’s status bar',
      group: 'Go',
      keys: ['k', 'up'],
      when: glossary,
      repeat: true,
    },
    top: {
      label: 'First term',
      control: 'the glossary’s scroll bar',
      group: 'Go',
      keys: ['g g', 'home'],
      when: glossary,
    },
    bottom: {
      label: 'Last term',
      control: 'the glossary’s scroll bar',
      group: 'Go',
      keys: ['G', 'end'],
      when: glossary,
    },
    /** A page of terms on, as many as the list shows. */
    pageDown: {
      label: 'Page down',
      control: 'the glossary’s scroll bar',
      group: 'Go',
      keys: ['pagedown'],
      when: glossary,
      repeat: true,
    },
    pageUp: {
      label: 'Page up',
      control: 'the glossary’s scroll bar',
      group: 'Go',
      keys: ['pageup'],
      when: glossary,
      repeat: true,
    },
    /** Expands the row the keyboard is on, as Expand term does on one collapsed. */
    open: {
      label: 'Expand term',
      control: 'the chevron at the end of a term’s row',
      group: 'Review',
      keys: ['l', 'right'],
      targets: ['term'],
      when: onRow,
    },
    /** Collapses the row the keyboard is on, as Collapse term does on one expanded. */
    close: {
      label: 'Collapse term',
      control: 'the chevron at the end of a term’s row',
      group: 'Review',
      keys: ['h', 'left'],
      targets: ['term'],
      when: onRow,
    },
    /** To the field at the top of the list, which filters its terms by name, alias and definition. */
    filter: {
      label: 'Filter terms…',
      control: 'the filter field at the top of the glossary',
      group: 'Review',
      keys: ['/', 'cmd+f'],
      opensField: true,
      when: glossary,
    },
    /**
     * Empties the filter, so every term shows again: the button where it matches none. The field is
     * outside the list's scope, so it keeps `⌘⌫` for its own editing.
     */
    clearFilter: {
      label: 'Clear filter',
      control: 'Clear filter in the glossary, where the filter matches no term',
      group: 'Review',
      keys: ['cmd+backspace'],
      when: glossary,
    },
    /** Add to glossary, on a term with no name yet, which joins at once. */
    new: {
      label: 'New term…',
      control: 'New term… at the top of the glossary',
      group: 'Review',
      keys: ['I'],
      opensField: true,
      when: glossary,
    },
    /** Expands the next term after the keyboard's that has a suggestion, round the end, and lands it. */
    nextSuggestion: {
      label: 'Next suggestion',
      control: 'the count of suggestions at the top of the glossary',
      group: 'Review',
      keys: [],
      when: glossary,
    },
  },
  { scopes: ['glossary'] },
);
