// Opening pull requests: the open box, from anywhere but a dialog or a palette; the Recent list's
// keys, in its own scope, with those that act on a row in its right-click menu; what a link's menu
// does; and installing the `lo` command.

import { defineCommands } from '@lo/ui/commands';

export default defineCommands(
  'open',
  {
    /**
     * The open box, which finds a pull request by its number, its title or its link. `⌘L` is the
     * browser's key for an address, on both systems. On macOS so is `⌘T`, the browser's for a new
     * tab, and `⌘O`: on Linux they would be Vim's `⌃t`, which indents as you write, and `⌃o`.
     */
    box: {
      label: 'Open pull request…',
      group: 'Tabs',
      keys: ['cmd+l', { keys: 'cmd+t', on: 'mac' }, { keys: 'cmd+o', on: 'mac' }],
      when: { except: ['dialog', 'palette'] },
      bar: { menu: 'File', section: 'open', order: 10 },
    },
    /** In Recent, opens the pull request link on the clipboard. */
    paste: {
      label: 'Paste link',
      control: 'Paste link in Recent, before any pull request’s listed',
      group: 'Tabs',
      keys: ['cmd+v'],
      when: { scope: 'recent' },
    },
    /** In Recent, to the box that filters it. */
    filter: {
      label: 'Filter pull requests…',
      control: 'The filter field at the top of Recent',
      group: 'Tabs',
      keys: ['/'],
      when: { scope: 'recent' },
    },
    /**
     * In Recent's list, empties the filter, so every pull request shows again: the button where the
     * filter matches nothing. `⌘⌫` is what empties a line of text on macOS. The filter field is
     * outside the list's scope, so it keeps the key for its own editing, as Ctrl+Backspace on Linux.
     */
    clearFilter: {
      label: 'Clear filter',
      control: 'Clear filter in Recent, where the filter matches nothing',
      group: 'Tabs',
      keys: ['cmd+backspace'],
      when: { scope: 'recent' },
    },
    /** In Recent, opens the pull request chosen, or the one right-clicked. */
    openRecent: {
      label: 'Open pull request',
      control: 'A click on a row of Recent',
      group: 'Tabs',
      keys: ['enter'],
      targets: ['row', 'none'],
      when: { scope: 'recent' },
      menu: { on: 'row', order: 0 },
    },
    /** In Recent, the page on GitHub of the pull request chosen, or the one right-clicked. */
    openOnGithub: {
      label: 'Open on GitHub',
      description: 'The pull request’s page.',
      group: 'Tabs',
      keys: ['g x'],
      targets: ['row', 'none'],
      when: { scope: 'recent' },
      menu: { on: 'row', order: 10 },
    },
    nextRecent: {
      label: 'Next pull request',
      control: 'The rows of Recent, each opened by a click',
      group: 'Tabs',
      keys: ['j', 'down'],
      when: { scope: 'recent' },
      repeat: true,
    },
    previousRecent: {
      label: 'Previous pull request',
      control: 'The rows of Recent, each opened by a click',
      group: 'Tabs',
      keys: ['k', 'up'],
      when: { scope: 'recent' },
      repeat: true,
    },
    /**
     * A link's menu, which any link to a web page has in a post, an event or an overview: over code
     * shown in place of a link to it, to those lines where the diff on screen has them, as a click
     * goes.
     */
    showLink: {
      label: 'Show in diff',
      group: 'Tabs',
      keys: [],
      targets: ['link'],
      menu: { on: 'link', order: 0 },
    },
    /**
     * The link's page in the browser, a pull request's too, which a click opens in Lo. One on GitHub
     * says so.
     */
    openLink: {
      label: 'Open in browser',
      group: 'Tabs',
      keys: [],
      targets: ['link'],
      menu: { on: 'link', order: 10 },
    },
    /** The address the link's writer gave. */
    copyLink: {
      label: 'Copy link',
      group: 'Tabs',
      keys: [],
      targets: ['link'],
      menu: { on: 'link', order: 20 },
    },
    /**
     * Installs `lo`, which reviews a pull request from a terminal: done once, so it has no key. It's
     * in the app's own menu on macOS, in Settings, and in the command palette.
     */
    installCommand: {
      label: 'Install `lo` command',
      control: 'Install on the lo command row of Settings',
      group: 'App',
      keys: [],
    },
  },
  { scopes: ['recent'] },
);
