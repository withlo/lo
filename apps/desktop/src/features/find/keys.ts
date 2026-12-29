// Finding text in the view on screen, through the find bar over it. `⌘F` opens it wherever focus is
// in a pull request's tab, on the text selected in the view, or on what was searched for last. In
// the bar, `⏎` and `⇧⏎` step, and `Esc` closes it, which from the view itself is Go to view's. Search
// fields of other tabs keep `⌘F` for themselves. In code, `/`, `n` and `N` are the code view's own
// (`features/diff/keys.ts`): Vim's, or with Vim keys off, the bar's.

import { defineCommands, type When } from '@lo/ui/commands';

/** In the find bar. */
const inBar: When = { scope: 'find' };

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
