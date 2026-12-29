// The timeline's keys, in its own view, the `timeline` scope: moving between its rows, and to
// what's come since they were read, opening the row the keyboard is on on GitHub, and going through
// its links and buttons with `Tab`, `Esc` going back to the list. `c` puts focus in the box at the
// timeline's end, which comments on the pull request itself; on one of your comments, `i` edits it
// and `dd` deletes it, after asking; on a review or a thread under it, `⏎` shows it in the diff;
// and on a thread, its own keys: `r` replies, `x` resolves it, and `i` and `dd` are for the comment
// its line shows, where that's yours. `r` and `i` write in the diff, which shows the thread first.
// What a row's buttons do is also on the row's right-click menu, and in the palette for the row the
// keyboard is on, without a key of its own where it has none.

import { defineCommands, type When } from '@lo/ui/commands';

/** In the timeline. */
const timeline: When = { scope: 'timeline' };

export default defineCommands(
  'timeline',
  {
    /**
     * Shows the timeline in the middle of the pull request's tab on screen: the last of the three
     * views the header's switch lists, so the app menu has it beside the other two, checked while it
     * shows.
     */
    show: {
      label: 'Timeline',
      control: 'Timeline in the pull request’s header',
      group: 'View',
      keys: ['g 3'],
      when: { except: ['menu', 'dialog', 'palette', 'box'], mode: 'normal' },
      bar: { menu: 'View', section: 'views', order: 30 },
      toggle: 'choice',
    },
    down: {
      label: 'Next event',
      group: 'Go',
      keys: ['j', 'down'],
      when: timeline,
      repeat: true,
      control: 'a click on the event',
    },
    up: {
      label: 'Previous event',
      group: 'Go',
      keys: ['k', 'up'],
      when: timeline,
      repeat: true,
      control: 'a click on the event',
    },
    top: {
      label: 'Go to top',
      group: 'Go',
      keys: ['g g', 'home'],
      when: timeline,
      control: 'a click on the event',
    },
    bottom: {
      label: 'Go to bottom',
      group: 'Go',
      keys: ['G', 'end'],
      when: timeline,
      control: 'a click on the event',
    },
    /** A page on, the keyboard going to a row in it. */
    pageDown: {
      label: 'Page down',
      group: 'Go',
      keys: ['pagedown'],
      when: timeline,
      repeat: true,
      control: 'a click on the event',
    },
    pageUp: {
      label: 'Page up',
      group: 'Go',
      keys: ['pageup'],
      when: timeline,
      repeat: true,
      control: 'a click on the event',
    },
    /**
     * The first event that came and hasn't been on screen, shown if it's held, which the button at
     * the events' end says and goes to.
     */
    nextNew: {
      label: 'Next new event',
      group: 'Go',
      keys: ['] n'],
      when: timeline,
      control: 'the button at the timeline’s end that says what’s new',
    },
    /**
     * In the row the keyboard is on, its next link or button, round through the list itself: it
     * never leaves the row. `Esc` goes back to the list, as in any middle view.
     */
    nextLink: {
      label: 'Next link',
      description: 'Stops at the event’s buttons too.',
      group: 'Go',
      keys: ['tab'],
      when: timeline,
      control: 'a click on the link or button itself',
    },
    previousLink: {
      label: 'Previous link',
      description: 'Stops at the event’s buttons too.',
      group: 'Go',
      keys: ['shift+tab'],
      when: timeline,
      control: 'a click on the link or button itself',
    },
    /** Focus in the box at the timeline's end, which comments on the pull request itself. */
    comment: {
      label: 'Comment on pull request',
      group: 'Comments',
      keys: ['c'],
      opensField: true,
      when: timeline,
      control: 'the comment box at the timeline’s end',
    },
    /**
     * A box with your comment's text, in its card, to edit it and save it over GitHub's text; or, on
     * a thread under a review, in the diff, for the comment its line shows.
     */
    editComment: {
      label: 'Edit comment',
      group: 'Comments',
      keys: ['i'],
      targets: ['row'],
      opensField: 'edit the comment',
      when: timeline,
      menu: { on: 'row', order: 13 },
    },
    /** Deletes your comment, or the one a thread's line under a review shows, once you say so. */
    deleteComment: {
      label: 'Delete comment…',
      group: 'Comments',
      keys: ['d d'],
      targets: ['row'],
      when: timeline,
      menu: { on: 'row', order: 14 },
    },
    /** Shows the hidden comment or review, as its "Show comment" does. */
    showComment: {
      label: 'Show comment',
      group: 'Comments',
      keys: [],
      targets: ['row'],
      when: timeline,
      menu: { on: 'row', order: 0 },
    },
    /**
     * Shows a thread under a review in the diff, as a click on it does, or a review's first. On the
     * line that stands for the rest of a review's threads, `⏎` shows them, on comments that couldn't
     * be read, it reads them again, and on a force-push, it compares, as its "Compare" does. On a
     * link or button in the row, it's the link's or button's own.
     */
    showInDiff: {
      label: 'Show in diff',
      group: 'Comments',
      keys: ['enter'],
      targets: ['row'],
      when: timeline,
      menu: { on: 'row', order: 10 },
      control: 'a click on a thread under a review',
    },
    /** A reply box in the thread under a review the keyboard is on, in the diff, as `r` there opens. */
    reply: {
      label: 'Reply',
      group: 'Comments',
      keys: ['r'],
      targets: ['row'],
      opensField: 'reply',
      when: timeline,
      menu: { on: 'row', order: 11 },
    },
    /** Resolves the thread under a review the keyboard is on, or unresolves it, as in the diff. */
    resolveThread: {
      label: 'Resolve thread',
      group: 'Comments',
      keys: ['x'],
      targets: ['row'],
      when: timeline,
      // As a thread's own menu calls it: "Unresolve" on one that's resolved.
      menu: { on: 'row', order: 12, label: 'Resolve' },
    },
    /**
     * Lists each of the force-pushes an event stands for under it, or shows the rest of a review's
     * threads, or puts them away, as its chevron does. The handler names it by what it would do:
     * "Collapse event" on one expanded.
     */
    expand: {
      label: 'Expand event',
      group: 'View',
      keys: ['z a'],
      targets: ['row'],
      when: timeline,
      menu: { on: 'row', order: 15 },
      control: 'the chevron on force-pushes one after another, and under a review’s first threads',
    },
    /**
     * Compares the revisions before and after a force-push, and shows the diff, as its "Compare"
     * does.
     */
    compare: {
      label: 'Compare',
      group: 'View',
      keys: [],
      targets: ['row'],
      when: timeline,
      menu: { on: 'row', order: 20 },
    },
    /**
     * Opens the row on GitHub: a comment or review where it is, a thread under a review at what the
     * review said there, a push's commit, a force-push's comparison, a mention's source, and
     * anything else, the older events Lo didn't read among them, the pull request.
     */
    openOnGithub: {
      label: 'Open on GitHub',
      description: 'The event, where it happened.',
      group: 'Tabs',
      keys: ['g x'],
      targets: ['row'],
      when: timeline,
      menu: { on: 'row', order: 40 },
    },
    /** Copies the link to where `openOnGithub` goes, but where that's only the pull request. */
    copyLink: {
      label: 'Copy link',
      description: 'To the comment or the event.',
      group: 'Tabs',
      keys: ['y l'],
      targets: ['row'],
      when: timeline,
      menu: { on: 'row', order: 35 },
    },
  },
  { scopes: ['timeline'] },
);
