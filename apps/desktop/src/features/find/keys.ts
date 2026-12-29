// Finding text in the view on screen, through the find bar over it. `⌘F` opens it wherever focus is
// in a pull request's tab, on the text selected in the view, or on what was searched for last. In
// the bar, `⏎` and `⇧⏎` step, and `Esc` closes it, which from the view itself is Go to view's. Search
// fields of other tabs keep `⌘F` for themselves. In code, `/`, `n` and `N` are the code view's own
// (`features/diff/keys.ts`): Vim's, or with Vim keys off, the bar's. Everywhere else in the tab they're
// the bar's too, as from the files or the threads panel.

import { defineCommands, type When } from '@lo/ui/commands';

/** In the find bar. */
const inBar: When = { scope: 'find' };

/** Where a letter searches: around the code, whose own it is there, and where nothing is typed. */
const byLetter: When = {
  scope: ['window', 'tree', 'stack', 'threads', 'thread', 'references', 'timeline', 'overview'],
};

export default defineCommands(
  'find',
  {
    /** On Linux, Ctrl+F is Vim's page down, so it's Ctrl+Shift+F, as in a terminal. */
    open: {
      label: 'Find…',
      group: 'Go',
      keys: [
        { keys: 'cmd+f', on: 'mac' },
        { keys: 'cmd+shift+f', on: 'linux' },
      ],
      opensField: true,
      when: {
        except: [
          'menu',
          'dialog',
          'palette',
          'merge',
          'commit',
          'settings',
          'noMatch',
          'glossary',
          'welcome',
        ],
      },
      bar: { menu: 'Edit', section: 'find', order: 10 },
    },
    next: {
      label: 'Next match',
      control: 'The down arrow in the find bar',
      group: 'Go',
      keys: ['enter'],
      when: inBar,
      repeat: true,
    },
    previous: {
      label: 'Previous match',
      control: 'The up arrow in the find bar',
      group: 'Go',
      keys: ['shift+enter'],
      when: inBar,
      repeat: true,
    },
    /** `⌘F` by the key that searches in code. */
    slash: {
      label: 'Find…',
      control: 'Find… in the Edit menu',
      group: 'Go',
      keys: ['/'],
      opensField: true,
      when: byLetter,
    },
    /** On from what was searched for last, the bar coming back; with nothing yet, it opens. */
    nextAgain: {
      label: 'Next match',
      control: 'The down arrow in the find bar',
      group: 'Go',
      keys: ['n'],
      when: byLetter,
      repeat: true,
    },
    previousAgain: {
      label: 'Previous match',
      control: 'The up arrow in the find bar',
      group: 'Go',
      keys: ['N'],
      when: byLetter,
      repeat: true,
    },
    /** Matches in a diff's collapsed lines and closed files, or in a fold in Markdown. */
    more: {
      label: 'Show collapsed matches',
      control: '“5 more collapsed” in the find bar',
      group: 'Go',
      keys: ['cmd+enter'],
      when: inBar,
    },
    close: {
      label: 'Close find',
      control: 'The × in the find bar',
      group: 'Go',
      keys: ['esc'],
      when: inBar,
    },
  },
  { scopes: ['find'] },
);
