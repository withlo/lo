// The merge panel's keys. `m` opens it from anywhere in a pull request's tab, over Vim's `m` in
// code views in normal mode, as `gv` does the revision picker: Vim's marks are little use in a
// diff. In it, `j` and `k` move between the reasons, `gx` opens the page of the one the keyboard is
// on, or the pull request's, `Tab` and `⇧Tab` step through the merge methods the repository allows,
// `i` edits the squash commit's title and message, and `]t` goes to the next unresolved thread; each
// has its control in the panel. As in any dialog, `⌘⏎` presses its main button, from its commit's
// fields too, which merges, adds the pull request to the merge queue or turns on auto-merge, and
// `Esc` closes it; from the commit's fields `Esc` goes back to the panel. `a` turns auto-merge on or
// off, at once. A merge past the base branch's rules has no key, only its button. The header's merge
// status has a right-click menu that opens the panel, and each reason one that opens its page: both
// are rows to the menus, which only the merge feature's commands are listed for. When Lo can't tell
// whether a merge it sent went, the status's menu checks again, as the panel's main button does.
// `⌘⇧⏎` opens it on approving first, from anywhere in a pull request's tab but where a box, a dialog,
// the palette or a menu has the keys, and in the panel turns it to that: its main button then approves
// the revision on screen and does what follows. The panel's own button and the status's menu do too.

import { defineCommands, type When } from '@lo/ui/commands';

/** In the merge panel, but not in its commit's fields. */
const panel: When = { scope: 'merge' };

export default defineCommands(
  'merge',
  {
    /** Opens the merge panel under the header's merge status, at the reasons it can't merge. */
    panel: {
      label: 'Merge panel',
      group: 'Merge',
      keys: ['m'],
      targets: ['row', 'none'],
      acts: 'none',
      overVim: true,
      when: { except: ['menu', 'dialog', 'palette', 'box', 'merge', 'commit'], mode: 'normal' },
      menu: { on: 'row', order: 0 },
      bar: { menu: 'Review', section: 'merge', order: 10 },
    },
    down: {
      label: 'Next reason',
      group: 'Merge',
      keys: ['j', 'down'],
      when: panel,
      repeat: true,
      control: 'Next reason under the merge panel’s reasons',
    },
    up: {
      label: 'Previous reason',
      group: 'Merge',
      keys: ['k', 'up'],
      when: panel,
      repeat: true,
      control: 'Previous reason under the merge panel’s reasons',
    },
    /**
     * Opens the page of the reason the keyboard is on, or the one right-clicked, such as a check's
     * run; or the pull request's, where that reason has none.
     */
    open: {
      label: 'Open in browser',
      group: 'Merge',
      keys: ['g x'],
      targets: ['row', 'none'],
      when: panel,
      menu: { on: 'row', order: 0 },
    },
    nextMethod: {
      label: 'Next merge method',
      group: 'Merge',
      keys: ['tab'],
      when: panel,
      control: 'the merge panel’s Method choice',
    },
    previousMethod: {
      label: 'Previous merge method',
      group: 'Merge',
      keys: ['shift+tab'],
      when: panel,
      control: 'the merge panel’s Method choice',
    },
    /** Goes to the squash commit's title, to change what GitHub would write. */
    edit: {
      label: 'Edit commit message',
      group: 'Merge',
      keys: ['i'],
      opensField: true,
      when: panel,
      control: 'the merge panel’s Commit title field',
    },
    /** Closes the panel and goes to the next unresolved thread in the diff. */
    nextThread: {
      label: 'Next unresolved thread',
      group: 'Merge',
      keys: ['] t'],
      when: panel,
      control: 'Next thread on the merge panel’s unresolved threads reason',
    },
    /**
     * Turns on auto-merge when only waits block the merge: GitHub merges it, or adds it to the merge
     * queue, once they clear. With auto-merge on, turns it off.
     */
    autoMerge: {
      label: 'Turn on auto-merge',
      group: 'Merge',
      keys: ['a'],
      when: panel,
      control: 'the merge panel’s auto-merge button',
    },
    /**
     * After Lo couldn't tell whether a merge it sent went: asks GitHub again, as the panel's "Check
     * again" does. A read: nothing is sent again.
     */
    askAgain: {
      label: 'Check merge again',
      group: 'Merge',
      keys: [],
      targets: ['row', 'none'],
      acts: 'none',
      when: { except: ['menu', 'dialog', 'palette', 'box'] },
      menu: { on: 'row', order: 10 },
    },
    /**
     * Opens the panel on approving the revision on screen, then merging it, adding it to the merge
     * queue or turning on auto-merge, as GitHub allows once approved: it lists each step, and its main
     * button does them.
     */
    ship: {
      label: 'Approve and merge…',
      description: 'Approves, then merges, adds to the merge queue or turns on auto-merge.',
      group: 'Review',
      keys: ['cmd+shift+enter'],
      targets: ['row', 'none'],
      acts: 'none',
      when: { except: ['box', 'dialog', 'palette', 'menu'] },
      menu: { on: 'row', order: 5 },
      bar: { menu: 'Review', section: 'merge', order: 20 },
    },
    /** Leaves the commit's fields for the panel, keeping what was typed. */
    leaveCommit: {
      label: 'Go to merge panel',
      group: 'Merge',
      keys: ['esc'],
      when: { scope: 'commit' },
    },
  },
  { scopes: ['merge', 'commit'] },
);
