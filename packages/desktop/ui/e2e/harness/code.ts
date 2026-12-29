// The page the code view's spec drives: a diff of one file, a line in every four changed, or the
// file's new version whole, in a box 600 px tall, its threads drawn as cards as tall as the spec
// says, or beside lines as marks that open a popover, with Lo's key listener, as the window runs
// it, which tells the view of each key once it's the reader's input. The first lines can run on
// past the box's width, so they wrap. The spec works it through `window.harness`.

import { diffText } from '@lo/diff';

import {
  createDiffView,
  createExcerptView,
  createFileView,
  type Anchor,
  type Composer,
  type DiffLayout,
  type DiffView,
  type DraftMark,
  type ExcerptView,
  type FileView,
  type PassStats,
  type PeekFrame,
  type PeekView,
  type Place,
  type RenderPopover,
  type RenderThread,
  type Side,
  type Span,
  type ThreadsMode,
  type ThreadView,
} from '../../src/code/index.ts';
import {
  commandsOf,
  defineCommands,
  type HeaderTarget,
  holdRegistry,
  KEY_EVENT,
  type KeySource,
  type LineTarget,
  listen,
  Registry,
  type Target,
} from '../../src/commands/index.ts';
import { setVim } from '../../src/vim.ts';

/** What the next key does first, before Lo's key listener, or anything else, hears of it. */
let beforeKey: (() => void) | undefined;
window.addEventListener(
  'keydown',
  () => {
    const run = beforeKey;
    beforeKey = undefined;
    run?.();
  },
  { capture: true },
);

// No command of Lo's: every key is the editor's, and the reader's input as it comes. The scene
// that picks lines listens with its comment command instead.
let unlisten = listen(window, new Registry({ system: 'linux', commands: [] }));

let old: string[] = [];
let changed: string[] = [];

/**
 * The file's lines: `line 1` to `line 300`, the first `wrapped` of them with words after that wrap,
 * onto more rows the narrower the view; and `added` lines that wrap the same, `added 1` and on,
 * only on the new side, before line `before`. With `mixed`, every third of all of them wraps, each
 * onto another number of rows.
 */
function setLines(wrapped: number, added = 0, before = 20, mixed = false): void {
  const more = (nth: number) => {
    const words = nth % 3 === 0 ? 20 + ((nth * 7) % 30) : 0;
    return ' and more words'.repeat(mixed ? words : 20);
  };
  old = Array.from({ length: 300 }, (_, index) =>
    mixed || index < wrapped ? `line ${index + 1}${more(index + 1)}` : `line ${index + 1}`,
  );
  // Lines 1, 5, 9 and on: three unchanged lines between changes, which none collapse.
  changed = old.map((text, index) => (index % 4 === 0 ? `${text}, changed` : text));
  changed.splice(
    before - 1,
    0,
    ...Array.from({ length: added }, (_, index) => `added ${index + 1}${more(index + 1)}`),
  );
}

const textOf = (lines: readonly string[]): string => lines.map((line) => `${line}\n`).join('');

/** `count` lines: `name` and the line's number on each. */
const linesOf = (name: string, count: number): string[] =>
  Array.from({ length: count }, (_, index) => `${name} ${index + 1}`);

/** Files of a diff by their paths: the numbers of the first and the last line of each. */
type Numbered = Readonly<Record<string, readonly [first: number, last: number]>>;

/** The files `openNumbered` drew last. */
let numbered: Numbered = {};

/** `at`, a line of a file of `was`, in `files`, which have the file: its line, or the nearest left. */
function numberedIn(files: Numbered, was: Numbered, at: Place): Place {
  const [first, last] = files[at.file]!;
  const number = was[at.file]![0] + at.line - 1;
  return { ...at, line: Math.min(Math.max(number, first), last) - first + 1 };
}

/** How tall each thread's card is drawn, by its id. */
const heights = new Map<string, number>();
/** The threads whose card is drawn two frames after it's asked for, as a component may be. */
const lateCards = new Set<string>();
const cards = new Map<string, HTMLElement>();

const render: RenderThread = (host, thread) => {
  const card = document.createElement('div');
  card.className = 'card';
  card.textContent = thread.id;
  card.style.height = `${heights.get(thread.id) ?? 60}px`;
  if (lateCards.has(thread.id)) {
    requestAnimationFrame(() => requestAnimationFrame(() => host.append(card)));
  } else host.append(card);
  cards.set(thread.id, card);
  return {
    // Closed, it's its header alone.
    update({ open }) {
      card.style.height = `${open ? (heights.get(thread.id) ?? 60) : 30}px`;
    },
    destroy() {
      card.remove();
      cards.delete(thread.id);
    },
  };
};

const ignore = (): void => {};

/**
 * The threads' popover, beside lines, as a caller draws it, scrolling as Lo's does (`thread-pop`): a
 * card 120 px tall for each thread, and the slot a new comment's box goes in, where one is open in
 * it.
 */
const popover: RenderPopover = (host, shown) => {
  const pane = document.createElement('div');
  pane.setAttribute('data-thread-pop', '');
  pane.className = 'thread-pop';
  pane.tabIndex = -1;
  const list = document.createElement('div');
  pane.append(list);
  const slot = document.createElement('div');
  slot.setAttribute('data-new-slot', '');
  const draw = (now: typeof shown): void => {
    // What's drawn already stays where it is, as a component keeps it.
    const had = new Map(
      [...list.querySelectorAll<HTMLElement>('.card')].map((each) => [each.dataset.threadId, each]),
    );
    const drawn = now.threads.map(({ id }) => {
      const kept = had.get(id);
      if (kept) return kept;
      const card = document.createElement('div');
      card.className = 'card';
      card.dataset.threadId = id;
      card.textContent = id;
      card.style.height = '120px';
      return card;
    });
    const all = [...drawn, ...(now.box && now.box.thread === undefined ? [slot] : [])];
    for (const each of list.querySelectorAll(':scope > *')) {
      if (!all.some((one) => one === each)) each.remove();
    }
    all.forEach((each, at) => {
      if (list.children[at] !== each) list.insertBefore(each, list.children[at] ?? null);
    });
  };
  host.replaceChildren(pane);
  draw(shown);
  return { update: draw, destroy: () => host.replaceChildren() };
};

/**
 * A peek's frame, as the caller draws it: its head and foot at once, and its list of answers a
 * frame later, as when a component draws it, longer than the list has room for.
 */
const frame: PeekFrame = (parts, peek) => {
  parts.head.textContent = peek.label;
  parts.foot.textContent = `${peek.shown + 1} of ${peek.answers.length}`;
  requestAnimationFrame(() => {
    for (const answer of Array.from({ length: 10 }, () => peek.answers).flat()) {
      const item = document.createElement('div');
      item.className = 'answer';
      item.textContent = `${answer.path}:${answer.line}`;
      parts.list.append(item);
    }
  });
  return { update: ignore, destroy: ignore };
};

/** A peek at two answers, the first shown, its code `lines` lines long, or with none still to come. */
function peekOf(lines: number | undefined): PeekView {
  const answers = [
    { path: 'src/b.ts', line: 5, source: 'syntax' as const },
    { path: 'src/c.ts', line: 2, source: 'syntax' as const },
  ];
  if (lines === undefined)
    return { label: 'Definitions of line', answers, shown: 0, waiting: true };
  const code = { first: 1, lines: Array.from({ length: lines }, (_, index) => `b ${index + 1}`) };
  return { label: 'Definitions of line', answers, shown: 0, code };
}

/** The mark beside lines of an unresolved thread on line `line`. */
const markOf = (line: number): NonNullable<ThreadView['mark']> => ({
  resolved: false,
  from: undefined,
  words: { lines: `line ${line}`, line: `line ${line}` },
});

/** Each word the pointer rested on, and none as it left it. */
const rests: (Place | undefined)[] = [];

/** Each share the view said to keep as the edge between the sides moved, or none put back. */
const shares: (number | undefined)[] = [];
/** The room for two sides the view said its box came to have, each time. */
const rooms: string[] = [];

let shown: DiffView | undefined;
let whole: FileView | undefined;
let excerpt: ExcerptView | undefined;
/** How often the box in the scene of a large diff was sent. */
let sends = 0;
/** The file the view had the tree follow last, in the scene with a deleted file. */
let followed: string | undefined;

/** The comment commands the `+` runs, in the diff and in a block of code. */
const commenting = defineCommands('comments', {
  comment: {
    label: 'Comment',
    control: 'the + beside a line',
    group: 'Comments',
    keys: ['c'],
    targets: ['line', 'header'],
    when: { scope: 'diff' },
  },
  commentOnBlock: {
    label: 'Comment on lines',
    control: 'the + beside a line of a block',
    group: 'Comments',
    keys: ['c'],
    targets: ['line'],
    when: { scope: 'file' },
  },
  // Lo's keys that change a box's lines, which a handle's tip names.
  ...Object.fromEntries(
    (
      [
        ['lineAbove', 'Add line above', 'cmd+alt+shift+up'],
        ['dropFirst', 'Remove first line', 'cmd+alt+shift+down'],
        ['lineBelow', 'Add line below', 'cmd+alt+down'],
        ['dropLast', 'Remove last line', 'cmd+alt+up'],
      ] as const
    ).map(([name, label, key]) => [
      name,
      {
        label,
        control: 'a handle',
        group: 'Comments',
        keys: [key],
        targets: ['lines'] as const,
        when: { scope: 'box' },
      },
    ]),
  ),
});
const comments: Target[] = [];

/** Has the comment commands heard, by the `+` and by key, each noted in `comments`. */
function hearComments(): void {
  const registry = new Registry({
    system: 'linux',
    commands: commandsOf(commenting).map((command) => ({
      ...command,
      handler: { run: (target: Target) => void comments.push(target) },
    })),
  });
  holdRegistry(registry);
  // `c` comments, as in Lo, the key listener taking it before the view hears it.
  unlisten();
  unlisten = listen(window, registry);
}
/** What each right-click menu was opened on, in the scene that picks lines. */
const menus: Target[] = [];
/** The lines each new comment's box asked to move to, in the scene that picks lines, in order. */
const relined: Span[] = [];
/** The box `composeLines` opened last, and its draft's mark as it is now. */
let composing: { composer: Composer; mark: (at: Span) => DraftMark } | undefined;

/**
 * The lines of the scene that picks lines that take a comment: on each side, those of its file's
 * hunks, named as a box names them. Where `known` is false, the caller can't tell yet.
 */
let hunks: Record<string, { old: [number, number][]; new: [number, number][] }> = {};
let known = true;
const takes = (id: string, side: 'old' | 'new', line: number): boolean =>
  (hunks[id]?.[side] ?? []).some(([first, last]) => line >= first && line <= last);

function view(): DiffView {
  if (!shown) throw new Error('The page has no view yet.');
  return shown;
}

/** The whole-file view. */
function file(): FileView {
  if (!whole) throw new Error('The page has no whole-file view yet.');
  return whole;
}

/** Has the whole file, whose lines were `was`, take those a push has it with. */
function pushedFrom(was: readonly string[]): void {
  const { changes } = diffText(textOf(was), textOf(changed));
  file().setFile({ lines: changed, changes, marks: [] });
}

/** Draws the file's new version whole, in place of any drawn before. */
function drawFile(): void {
  whole?.destroy();
  whole = createFileView(
    root(),
    { id: 'a', path: 'src/a.ts', lines: changed, vimKeys: [], nonce: 'harness' },
    { cursor: ignore, mode: ignore, jumped: ignore, menu: ignore },
  );
}

/** The code view on the page, whichever it is. */
function codeOnPage(): KeySource {
  const found = excerpt ?? whole ?? shown;
  if (!found) throw new Error('The page has no code view yet.');
  return found;
}

/** The file `spot` is in. */
const fileOf = (spot: HeaderTarget | LineTarget): string =>
  spot.kind === 'header' ? spot.file : spot.at.file;

/** The scrolling box, whose top is the top of the screen. */
function screen(): DOMRect {
  const box = document.querySelector('.lo-diffview, .lo-fileview');
  if (!box) throw new Error('The page has no view yet.');
  return box.getBoundingClientRect();
}

/**
 * The editor showing the new side: the one on the right side by side, the inline one, or the
 * whole file's.
 */
function newSide(): Element {
  const found = [
    ...document.querySelectorAll(
      '.cm-content[aria-label="After"], .cm-content[aria-label="Changes"], .lo-fileview .cm-content',
    ),
  ].find((content) => content.getClientRects().length > 0);
  if (!found) throw new Error('No editor shows the new side.');
  return found;
}

/** How wide side `side` is drawn. */
function sideWidth(side: 'old' | 'new'): number {
  return document.querySelector(`.cm-editor[data-side="${side}"]`)!.getBoundingClientRect().width;
}

/** Where unchanged line `line`'s text starts, down from the top of the screen, long or not. */
function lineTop(line: number): number | undefined {
  const text = `line ${line}`;
  const found = [...newSide().querySelectorAll('.cm-line')].find(
    (each) => each.textContent === text || each.textContent?.startsWith(`${text} `),
  );
  return found && found.getBoundingClientRect().top - screen().top;
}

/** The box the view is drawn in. */
function root(): HTMLElement {
  const found = document.getElementById('root');
  if (!found) throw new Error('The page has no root.');
  return found;
}

/** A block `down` px down the page, which scrolls. */
function blockAt(down: number): HTMLElement {
  // As the overview's scroll is, so the popover's layer in it moves with what it scrolls.
  root().style.cssText = 'position: relative; overflow-y: auto';
  const block = document.createElement('div');
  block.style.margin = `${down}px 0 1500px`;
  root().append(block);
  return block;
}

/** New lines 20 to `to` of the file's diff, drawn in `block`. */
function excerptIn(block: HTMLElement, to: number, threads: ThreadsMode): ExcerptView {
  return createExcerptView(
    block,
    {
      id: 'a',
      path: 'src/a.ts',
      lines: { old, new: changed },
      diff: diffText(textOf(old), textOf(changed)),
      range: { side: 'new', from: 20, to },
      vimKeys: [],
      nonce: 'harness',
      threads,
    },
    { cursor: ignore, mode: ignore, jumped: ignore, menu: ignore },
  );
}

const harness = {
  /**
   * Draws the view in `layout`, its first `wrapped` lines long enough to wrap, and `added` lines
   * the new side alone has before line 20, as long.
   */
  open(layout: DiffLayout, wrapped = 0, added = 0): void {
    setLines(wrapped, added);
    shown = createDiffView(
      root(),
      {
        files: [
          {
            id: 'a',
            path: 'src/a.ts',
            change: 'modified',
            lines: { old, new: changed },
            header: { additions: 75, deletions: 75 },
          },
        ],
        layout,
        vimKeys: [],
        nonce: 'harness',
      },
      {
        cursor: ignore,
        mode: ignore,
        file: ignore,
        jumped: ignore,
        load: ignore,
        menu: ignore,
        rested: (at) => rests.push(at),
        sides: (share) => shares.push(share),
        roomed: (room) => rooms.push(room),
      },
    );
    shown.setDiff('a', diffText(textOf(old), textOf(changed)));
  },
  /**
   * Draws three files side by side: `src/a.ts` and `src/c.ts` each end with three lines added, the
   * second last in the diff, and `src/b.ts` between them is added whole, three lines long. With
   * `addedLast`, `src/d.ts`, added whole as `src/b.ts` is, comes last.
   */
  openFiles(addedLast = false): void {
    const ends = { old: ['one', 'two'], new: ['one', 'two', 'three', 'four', 'five'] };
    const added = { old: [], new: ['one', 'two', 'three'] };
    const header = { additions: 3, deletions: 0 };
    const files = [
      { id: 'a', path: 'src/a.ts', change: 'modified' as const, lines: ends, header },
      { id: 'b', path: 'src/b.ts', change: 'added' as const, lines: added, header },
      { id: 'c', path: 'src/c.ts', change: 'modified' as const, lines: ends, header },
      ...(addedLast
        ? [{ id: 'd', path: 'src/d.ts', change: 'added' as const, lines: added, header }]
        : []),
    ];
    shown = createDiffView(
      root(),
      { files, layout: 'split', vimKeys: [], nonce: 'harness' },
      {
        cursor: ignore,
        mode: ignore,
        file: ignore,
        jumped: ignore,
        load: ignore,
        menu: ignore,
      },
    );
    for (const { id, lines } of files) {
      const before = lines.old.length === 0 ? undefined : textOf(lines.old);
      shown.setDiff(id, diffText(before, textOf(lines.new)));
    }
  },
  /**
   * Draws two files side by side, every one of `src/a.ts`'s 300 lines wrapped, and in `src/b.ts`, a
   * comment box under its header holding `words`, with focus in it: a new comment's, or with `reply`,
   * one in a thread on the file. The cursor is on a line below it.
   */
  openOnFile(reply: boolean): void {
    setLines(300);
    const b = linesOf('b', 60);
    const header = { additions: 1, deletions: 1 };
    shown = createDiffView(
      root(),
      {
        files: [
          { id: 'a', path: 'src/a.ts', change: 'modified', lines: { old, new: changed }, header },
          { id: 'b', path: 'src/b.ts', change: 'added', lines: { old: [], new: b }, header },
        ],
        layout: 'split',
        vimKeys: [],
        nonce: 'harness',
      },
      { cursor: ignore, mode: ignore, file: ignore, jumped: ignore, load: ignore, menu: ignore },
    );
    shown.setDiff('a', diffText(textOf(old), textOf(changed)));
    shown.setDiff('b', diffText(undefined, textOf(b)));
    const at = { file: 'b' };
    if (reply) shown.setThreads([{ id: 't', at, open: true, version: 1 }], render, { now: true });
    const on = { change: ignore, submit: ignore, close: ignore };
    shown.scrollTo({ at: { kind: 'header', file: 'b', side: 'new' }, offset: 0 });
    shown.compose(reply ? { thread: 't' } : at, 'words', on);
    shown.reveal({ kind: 'line', at: { file: 'b', side: 'new', line: 9 } });
    document.querySelector<HTMLElement>('.lo-diffcomposer .cm-content')!.focus();
  },
  /**
   * Draws `count` files side by side, `src/1.ts` and on, each with a line changed and a thread open
   * under it, whose height puts the header after it a part of a pixel further down than the one
   * before, with focus on the first header. `c` comments, and `commented` gives on what.
   */
  openMany(count: number): void {
    hearComments();
    const lines = { old: ['one', 'two'], new: ['one', 'too'] };
    const ids = Array.from({ length: count }, (_, index) => `${index + 1}`);
    shown = createDiffView(
      root(),
      {
        files: ids.map((id) => ({
          id,
          path: `src/${id}.ts`,
          change: 'modified',
          lines,
          header: { additions: 1, deletions: 1 },
        })),
        layout: 'split',
        vimKeys: [],
        nonce: 'harness',
      },
      {
        cursor: ignore,
        mode: ignore,
        file: ignore,
        jumped: ignore,
        load: ignore,
        menu: ignore,
      },
    );
    for (const id of ids) {
      shown.setDiff(id, diffText(textOf(lines.old), textOf(lines.new)));
      heights.set(id, 60.3);
    }
    shown.setThreads(
      ids.map((id) => ({
        id,
        at: { file: id, side: 'new', line: 2 },
        open: true,
        version: 1,
      })),
      render,
      { now: true },
    );
    shown.reveal({ kind: 'header', file: '1', side: 'new' });
    shown.focus();
  },
  /**
   * Draws three files side by side: `src/a.ts`, 40 lines, deleted, and `src/b.ts` and `src/c.ts`, 60
   * lines each, added, with focus in the code and the cursor on `src/c.ts`'s line 30.
   */
  openDeleted(): void {
    const files = [
      { id: 'a', change: 'deleted' as const, lines: { old: linesOf('a', 40), new: [] } },
      { id: 'b', change: 'added' as const, lines: { old: [], new: linesOf('b', 60) } },
      { id: 'c', change: 'added' as const, lines: { old: [], new: linesOf('c', 60) } },
    ];
    shown = createDiffView(
      root(),
      {
        files: files.map((each) => ({
          ...each,
          path: `src/${each.id}.ts`,
          header: { additions: each.lines.new.length, deletions: each.lines.old.length },
        })),
        layout: 'split',
        vimKeys: [],
        nonce: 'harness',
      },
      {
        cursor: ignore,
        mode: ignore,
        file: (id) => void (followed = id),
        jumped: ignore,
        load: ignore,
        menu: ignore,
      },
    );
    for (const { id, lines: sides } of files) {
      const [before, after] = [sides.old, sides.new].map((side) =>
        side.length === 0 ? undefined : textOf(side),
      );
      shown.setDiff(id, diffText(before, after));
    }
    shown.reveal({ kind: 'line', at: { file: 'c', side: 'new', line: 30 } });
    shown.focus();
  },
  /**
   * Draws two files in `layout`, both added: `src/a.ts`, whose lines are on their way, its header at
   * the top of the screen, and `src/b.ts` under it, with a comment box open on its line 3 and focus
   * in it, threads shown `mode`.
   */
  openComing(layout: DiffLayout, mode: ThreadsMode): void {
    shown?.destroy();
    const b = linesOf('b', 60);
    const header = { additions: 60, deletions: 0 };
    shown = createDiffView(
      root(),
      {
        files: [
          { id: 'a', path: 'src/a.ts', change: 'added', coming: true, header },
          { id: 'b', path: 'src/b.ts', change: 'added', lines: { old: [], new: b }, header },
        ],
        layout,
        vimKeys: [],
        nonce: 'harness',
        threads: mode,
      },
      { cursor: ignore, mode: ignore, file: ignore, jumped: ignore, load: ignore, menu: ignore },
    );
    shown.setDiff('b', diffText(undefined, textOf(b)));
    shown.setThreads([], render, { popover });
    shown.compose({ file: 'b', side: 'new', line: 3 }, '', {
      change: ignore,
      submit: ignore,
      close: ignore,
    });
  },
  /**
   * Draws a large diff in `layout`, its files' lines on their way, `f0` to `f11`, 400 lines each, but
   * for `src/b.ts` in the middle of them: threads shown `mode`, a thread on its line 2, whose card
   * takes focus and holds a video that plays, and a comment box on its line 3, with focus in `words`.
   */
  async openLarge(layout: DiffLayout, mode: ThreadsMode): Promise<void> {
    shown?.destroy();
    const b = linesOf('b', 60);
    const coming = Array.from({ length: 12 }, (_, index) => `f${index}`);
    const files = [...coming.slice(0, 6), 'b', ...coming.slice(6)].map((id) => ({
      id,
      path: `src/${id}.ts`,
      change: 'added' as const,
      header: { additions: id === 'b' ? 60 : 400, deletions: 0 },
      ...(id === 'b' ? { lines: { old: [], new: b } } : { coming: true }),
    }));
    shown = createDiffView(
      root(),
      { files, layout, vimKeys: [], nonce: 'harness', threads: mode },
      { cursor: ignore, mode: ignore, file: ignore, jumped: ignore, load: ignore, menu: ignore },
    );
    const at = { file: 'b', side: 'new' as const, line: 2 };
    shown.setThreads([{ id: 't1', at, open: true, version: 1 }], render, { popover, now: true });
    shown.setDiff('b', diffText(undefined, textOf(b)));
    // What's under the cursor's line is drawn wherever the screen is.
    shown.reveal({ kind: 'line', at: { file: 'b', side: 'new', line: 1 } });
    if (mode === 'between') {
      await window.waits.frames('the thread to be drawn', 2);
      const card = cards.get('t1')!;
      card.tabIndex = -1;
      const video = document.createElement('video');
      video.muted = true;
      video.srcObject = new MediaStream();
      video.height = 40;
      card.append(video);
      // Plays from the call, though this one never has a picture to show.
      void video.play().catch(ignore);
    }
    sends = 0;
    shown.compose({ file: 'b', side: 'new', line: 3 }, 'words', {
      change: ignore,
      submit: () => (sends += 1),
      close: ignore,
    });
  },
  /** The 400 lines of file `id` of that scene come, as the app has them come. */
  comes(id: string): void {
    const text = linesOf(id, 400);
    const diff = diffText(undefined, textOf(text));
    view().keepStill(() => view().setLines([{ id, lines: { old: [], new: text }, diff }]));
  },
  /**
   * What the box between lines holds, its text and what's selected in it, where it and the scene's line
   * 3 are on screen, how often it was sent, what has focus, and whether the thread's video plays.
   */
  written() {
    const text = document.querySelector<HTMLElement>('.lo-diffcomposer .cm-content')!;
    const { activeElement } = document;
    const box = text.closest('.lo-diffcomposer')!;
    const line = [...document.querySelectorAll('.cm-line')].find(
      (each) => each.textContent === 'b 3' && each.getClientRects().length > 0,
    );
    return {
      text: text.textContent,
      selected: getSelection()?.toString(),
      sends,
      top: box.closest('.lo-away') ? undefined : box.getBoundingClientRect().top,
      line: line?.getBoundingClientRect().top,
      focus:
        activeElement === text
          ? 'text'
          : activeElement === cards.get('t1')
            ? 'card'
            : (activeElement?.closest('[data-lo-scope]')?.getAttribute('data-lo-scope') ??
              undefined),
      plays: cards.get('t1')?.querySelector('video')?.paused === false,
    };
  },
  /** Gives the thread's card of that scene focus, its video playing. */
  toCard(): void {
    const card = cards.get('t1')!;
    card.focus({ preventScroll: true });
    void card.querySelector('video')!.play().catch(ignore);
  },
  /**
   * Draws the diff anew in `layout`, threads shown `mode`, as the next one is drawn in place of the
   * last, under a note 38 px tall: new line `line` 100 px down from the top of the screen, the cursor
   * on it, and the comment box under it open as it was, with focus back in it, or in the code.
   */
  openAnew(layout: DiffLayout, mode: ThreadsMode, line: number, focus: 'box' | 'code'): void {
    shown?.destroy();
    document.body.style.cssText = 'display: flex; flex-direction: column; height: 638px';
    root().style.cssText = 'flex: 1; min-height: 0; width: 1000px';
    harness.note(38);
    harness.open(layout);
    harness.threadsMode(mode);
    harness.cursor(line);
    harness.scrollTo(line, 100);
    harness.composeLines(line, line, mode, 'words', 'new', true);
    if (focus === 'code') view().focus();
    else document.querySelector<HTMLElement>('.lo-diffcomposer .cm-content')!.focus();
  },
  /**
   * Draws two files in `layout`, threads shown `mode`, as a push of them comes: `src/a.ts`, `lines`
   * lines long, with the cursor on its line 2, and under it `src/b.ts`, with a comment box open on its
   * line 3, with focus. With `push`, it's drawn anew in place of the last, whose box is where it was.
   */
  openTwo(layout: DiffLayout, mode: ThreadsMode, lines: number, push = false): void {
    const was = push ? view().writing() : undefined;
    shown?.destroy();
    const files = [
      { id: 'a', path: 'src/a.ts', text: linesOf('a', lines) },
      { id: 'b', path: 'src/b.ts', text: linesOf('b', 60) },
    ];
    shown = createDiffView(
      root(),
      {
        files: files.map(({ id, path, text }) => ({
          id,
          path,
          change: 'added',
          lines: { old: [], new: text },
          header: { additions: text.length, deletions: 0 },
        })),
        layout,
        vimKeys: [],
        nonce: 'harness',
        threads: mode,
      },
      { cursor: ignore, mode: ignore, file: ignore, jumped: ignore, load: ignore, menu: ignore },
    );
    for (const { id, text } of files) shown.setDiff(id, diffText(undefined, textOf(text)));
    shown.setThreads([], render, { popover });
    harness.cursor(2);
    if (was) shown.scrollTo(was, Infinity);
    const on = { change: ignore, submit: ignore, close: ignore };
    const kept = push ? { text: 'words', editor: undefined } : undefined;
    shown.compose({ file: 'b', side: 'new', line: 3 }, 'words', on, undefined, { kept });
    document.querySelector<HTMLElement>('.lo-diffcomposer .cm-content')!.focus();
  },
  /**
   * Draws `files` in `layout`, all their lines added, each its file's path and its number: `a 1`.
   * With `push`, that's in place of the last ones drawn, as the app draws a push: the cursor on its
   * line, and that where it was on the screen, or, with it off the screen, what was at the top.
   */
  openNumbered(files: Numbered, push = false, layout: DiffLayout = 'split'): void {
    const [was, last] = [numbered, shown];
    const { target } = last?.keyState() ?? {};
    const cursor = push && target?.kind === 'line' && 'line' in target.at ? target.at : undefined;
    const top = push ? last?.viewport() : undefined;
    const empty = last?.emptyUnder();
    const { top: over, bottom: under } = root().getBoundingClientRect();
    const drawn = cursor && last?.probe.spotTop({ kind: 'line', at: cursor });
    const sees = drawn !== undefined && drawn >= over && drawn < under;
    last?.destroy();
    numbered = files;
    const drawing = Object.entries(files).map(([path, [first, end]]) => ({
      path,
      text: linesOf(path, end).slice(first - 1),
    }));
    shown = createDiffView(
      root(),
      {
        files: drawing.map(({ path, text }) => ({
          id: path,
          path,
          change: 'added',
          lines: { old: [], new: text },
          header: { additions: text.length, deletions: 0 },
        })),
        layout,
        vimKeys: [],
        nonce: 'harness',
      },
      { cursor: ignore, mode: ignore, file: ignore, jumped: ignore, load: ignore, menu: ignore },
    );
    for (const { path, text } of drawing) shown.setDiff(path, diffText(undefined, textOf(text)));
    if (cursor && files[cursor.file]) {
      const at = { kind: 'line', at: numberedIn(files, was, cursor) } as const;
      shown.reveal(at);
      if (sees) {
        shown.scrollTo({ at, offset: over - drawn }, empty);
        return;
      }
    }
    if (!top) return;
    const at = top.at.kind === 'line' ? top.at.at : { ...top.at, line: 0 };
    if (!files[at.file]) return;
    const spot =
      top.at.kind === 'line' ? ({ kind: 'line', at: numberedIn(files, was, at) } as const) : top.at;
    shown.scrollTo({ at: spot, offset: top.offset }, empty);
  },
  /** Puts line `line` of the file `id`, or its header for line 0, `below` pixels under the top of the screen. */
  putAt(id: string, line: number, below = 0): void {
    const at =
      line === 0
        ? ({ kind: 'header', file: id, side: 'new' } as const)
        : ({ kind: 'line', at: { file: id, side: 'new', line } } as const);
    view().reveal(at);
    view().scrollTo({ at, offset: -below });
  },
  /** Scrolls line `line` of the file `id` to the top of the screen, as the reader's wheel does. */
  wheelTo(id: string, line: number): void {
    const box = document.querySelector('.lo-diffview')!;
    const at = { kind: 'line', at: { file: id, side: 'new', line } } as const;
    for (let turn = 0; turn < 3; turn += 1) {
      const top = view().probe.spotTop(at);
      if (top === undefined) throw new Error(`Line ${line} of ${id} isn’t drawn.`);
      box.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
      box.scrollTop += top - screen().top;
    }
  },
  /** The lines on screen that say something, by what they say, and where each starts on it. */
  linesSeen(): Record<string, number> {
    const { top, bottom } = screen();
    const lines = [...document.querySelectorAll('.cm-content[aria-label="After"] .cm-line')];
    return Object.fromEntries(
      lines.flatMap((line) => {
        const box = line.getBoundingClientRect();
        const isSeen = box.top < bottom - 1 && box.bottom > top + 1 && line.textContent !== '';
        return isSeen ? [[line.textContent, box.top - top]] : [];
      }),
    );
  },
  /** Makes the note over the view `height` pixels tall, which the view gives room, or takes it back. */
  note(height: number): void {
    const note = document.getElementById('note') ?? document.createElement('div');
    note.id = 'note';
    note.style.cssText = `flex: none; height: ${height}px`;
    root().before(note);
  },
  /**
   * `src/a.ts`'s lines come, `count` of them, in the scene where they're on their way, as the app has
   * them come.
   */
  come(count = 60): void {
    const a = linesOf('a', count);
    const lines = { old: [], new: a };
    const diff = diffText(undefined, textOf(a));
    view().keepStill(() => view().setLines([{ id: 'a', lines, diff }]));
  },
  /**
   * The file a key on a file acts on, the one the view had the tree follow last, and with the cursor
   * out of sight, the one it says such a key takes, in the scene with a deleted file.
   */
  keysOn(): { key: string; tree: string | undefined; away: string | undefined } {
    const spot = view().keyState().away?.file;
    return { key: view().keysFile(), tree: followed, away: spot && fileOf(spot) };
  },
  /**
   * What the code view says is out of sight of what a key at the cursor acts on, if anything is: its
   * line, its thread, and the file a key on a file takes in place of the cursor's.
   */
  away(): { line: boolean; thread: boolean; file: string | undefined } | undefined {
    const away = codeOnPage().keyState().away;
    return (
      away && {
        line: away.line !== undefined,
        thread: away.thread !== undefined,
        file: away.file && fileOf(away.file),
      }
    );
  },
  /**
   * Brings `what` at the cursor back in sight, as the first press of a key on it does, and says
   * whether anything moved for that, or nothing where it's in sight.
   */
  bringBack(what: 'line' | 'thread'): boolean | undefined {
    return codeOnPage().keyState().away?.[what]?.();
  },
  /** Draws something over the whole of the box the view is in, as a panel over a narrow window is. */
  cover(on: boolean): void {
    if (!on) {
      document.getElementById('cover')?.remove();
      return;
    }
    const cover = document.createElement('div');
    cover.id = 'cover';
    const { left, top, width, height } = root().getBoundingClientRect();
    Object.assign(cover.style, {
      position: 'fixed',
      left: `${left}px`,
      top: `${top}px`,
      width: `${width}px`,
      height: `${height}px`,
      zIndex: '1000',
      background: 'white',
    });
    document.body.append(cover);
  },
  /**
   * Draws two files in `layout` for picking lines with the `+`: `src/a.ts`, 80 lines, line 6 and
   * line 50 changed, the unchanged lines between their hunks in a fold, and `src/b.ts` after it,
   * with a line added. The `+` runs a comment command, whose runs `commented` gives, and only the
   * lines of a hunk take a comment, unless `unknown`: the caller can't tell yet.
   */
  openPicking(layout: DiffLayout, unknown = false): void {
    hearComments();
    known = !unknown;
    const a = Array.from({ length: 80 }, (_, index) => `a ${index + 1}`);
    const changedA = a.map((text, index) =>
      index === 5 || index === 49 ? `${text}, changed` : text,
    );
    const b = ['b 1', 'b 2', 'b 3'];
    const changedB = ['b 1', 'b 2', 'b 2.5', 'b 3'];
    const files = [
      { id: 'a', path: 'src/a.ts', change: 'modified' as const, lines: { old: a, new: changedA } },
      { id: 'b', path: 'src/b.ts', change: 'modified' as const, lines: { old: b, new: changedB } },
    ];
    const diffs = files.map(({ lines }) => diffText(textOf(lines.old), textOf(lines.new)));
    hunks = Object.fromEntries(
      files.map(({ id }, index) => [
        id,
        {
          old: diffs[index]!.hunks.map((hunk) => [hunk.old.start, hunk.old.end - 1]),
          new: diffs[index]!.hunks.map((hunk) => [hunk.new.start, hunk.new.end - 1]),
        },
      ]),
    );
    shown = createDiffView(
      root(),
      {
        files: files.map((each) => ({ ...each, header: { additions: 1, deletions: 1 } })),
        layout,
        vimKeys: [],
        nonce: 'harness',
      },
      {
        cursor: ignore,
        mode: ignore,
        file: ignore,
        jumped: ignore,
        load: ignore,
        menu: (target) => void menus.push(target),
        commentLines: (id) =>
          known
            ? {
                on: ({ side, from, to }) =>
                  takes(id, side, from) && takes(id, side, to)
                    ? `${from === to ? `Line ${to}` : `Lines ${from}–${to}`}${side === 'old' ? ', removed' : ''}`
                    : undefined,
              }
            : undefined,
      },
    );
    files.forEach(({ id }, index) => shown!.setDiff(id, diffs[index]!));
  },
  /** What the `+` ran a comment command on, in order. */
  commented(): Target[] {
    return comments;
  },
  /** What each right-click menu was opened on, in the scene that picks lines, in order. */
  menus(): Target[] {
    return menus;
  },
  /** Which lines the caller says take a comment, in the scene that picks lines, from now on. */
  know(): void {
    known = true;
  },
  /**
   * In the scene that picks lines, threads shown `mode`, opens a new comment's box on `src/a.ts`'s
   * lines `from` to `to` of `side`, holding `text`, focus in it, with its draft's mark. As Lo does,
   * the box goes to the lines it asks for (`ComposerEvents.lines`), its mark with it, where they
   * take a comment: `relined` says which it asked for. With `kept`, it's one opened as it was, in a
   * view drawn anew.
   */
  composeLines(
    from: number,
    to: number,
    mode: ThreadsMode,
    text = '',
    side: Side = 'new',
    kept = false,
  ): void {
    const diff = view();
    diff.setThreads([], render, { popover });
    diff.setThreadsMode(mode);
    const mark = (at: Span): DraftMark => ({
      at: at.from === at.to ? { file: at.file, side: at.side, line: at.to } : at,
      words: at.from === at.to ? `line ${at.to}` : `lines ${at.from}–${at.to}`,
      shown: true,
      open: ignore,
    });
    const at: Span = { file: 'a', side, from, to };
    const composer: Composer = diff.compose(
      at.from === at.to ? mark(at).at : at,
      text,
      {
        change: ignore,
        submit: ignore,
        close: ignore,
        lines: (asked) => {
          const span =
            'from' in asked
              ? asked
              : { file: asked.file, side: asked.side, from: asked.line, to: asked.line };
          relined.push(span);
          if (takes(span.file, span.side, span.from) && takes(span.file, span.side, span.to)) {
            if (composer.move(asked)) diff.setDrafts([mark(span)]);
          }
        },
      },
      undefined,
      kept ? { kept: { text, editor: undefined } } : {},
    );
    diff.setDrafts([mark(at)]);
    composing = { composer, mark };
  },
  /**
   * Moves the box `composeLines` opened to lines `from` to `to` of `side`, as a key in it does in
   * Lo, its draft's mark with it: whether the view moved it, its element the same one.
   */
  moveLines(from: number, to: number, side: Side = 'new'): { moved: boolean; same: boolean } {
    const was = document.querySelector('.lo-diffcomposer');
    const at: Span = { file: 'a', side, from, to };
    const moved = composing?.composer.move(at) ?? false;
    if (moved) view().setDrafts([composing!.mark(at)]);
    return { moved, same: was !== null && document.querySelector('.lo-diffcomposer') === was };
  },
  /** Takes the text of the box `composeLines` opened, as its comment is sent. */
  freezeLines(): void {
    composing?.composer.freeze(true);
  },
  /** The lines each new comment's box asked to move to, in the scene that picks lines. */
  relined(): Span[] {
    return relined;
  },
  /** The lines picked in each editor, by their text. */
  picked(): Record<string, string[]> {
    const found: Record<string, string[]> = {};
    for (const editor of document.querySelectorAll<HTMLElement>('.cm-editor')) {
      if (editor.getClientRects().length === 0) continue;
      const name = editor.querySelector('.cm-content')?.getAttribute('aria-label') ?? '';
      found[name] = [...editor.querySelectorAll('.cm-line.lo-picked')].map(
        (line) => line.textContent ?? '',
      );
    }
    return found;
  },
  /** Each spacer on the old side, by the file it's in or at the end of, with its look. */
  spacers(): { path: string; look: 'hatched' | 'under' | 'flat'; height: number }[] {
    const found: { path: string; look: 'hatched' | 'under' | 'flat'; height: number }[] = [];
    let path = '';
    const content = document.querySelector('.cm-content[aria-label="Before"]');
    for (const child of content?.children ?? []) {
      const head = child.matches('.lo-diffhead')
        ? child
        : child.querySelector<HTMLElement>('.lo-diffhead[data-path]');
      if (head instanceof HTMLElement && head.dataset.path) path = head.dataset.path;
      if (!child.classList.contains('lo-spacer')) continue;
      const look = child.classList.contains('is-hatched')
        ? 'hatched'
        : child.classList.contains('is-under')
          ? 'under'
          : 'flat';
      found.push({ path, look, height: child.getBoundingClientRect().height });
    }
    return found;
  },
  /** Scrolls file `path`'s own header to `below` pixels below the top of the screen. */
  headerAt(path: string, below: number): void {
    const box = document.querySelector('.lo-diffview');
    const head = document.querySelector(`.cm-content[aria-label="After"] [data-path="${path}"]`);
    if (!box || !head) throw new Error(`No header for ${path} on the page.`);
    box.scrollTop += head.getBoundingClientRect().top - screen().top - below;
  },
  /** The file the row pinned over the top names, and how it's moved, or nothing while it's hidden. */
  pinned(): { path: string | undefined; transform: string } | undefined {
    const pin = document.querySelector<HTMLElement>('.lo-diffpin');
    if (!pin || pin.hidden) return undefined;
    const head = pin.querySelector<HTMLElement>('[data-path]');
    return { path: head?.dataset.path, transform: pin.style.transform };
  },
  /**
   * Draws the file's new version whole, new line `line` at the top of the screen, with `mixed`, every
   * third of its lines long enough to wrap.
   */
  openFile(line: number, mixed = false): void {
    setLines(0, 0, 20, mixed);
    drawFile();
    file().scrollTo({ line, offset: 0 });
  },
  /**
   * A push has `added` lines that wrap before line `before` of the whole file, in place of any there:
   * with `mixed`, every third of them, as of the file's others.
   */
  pushFile(added: number, before = 20, mixed = false): void {
    const was = changed;
    setLines(0, added, before, mixed);
    pushedFrom(was);
  },
  /** A push leaves the whole file its first `count` lines alone. */
  cutFile(count: number): void {
    const was = changed;
    changed = was.slice(0, count);
    pushedFrom(was);
  },
  /**
   * Draws a file of `lines` whole, one of them short, and says how many rows each takes, which its
   * words start on, and whether all of it is within the view.
   */
  rowsOf(lines: string[]): { rows: number; from: number; inside: boolean }[] {
    changed = lines;
    drawFile();
    const drawn = [...document.querySelectorAll('.cm-line')].map((line) => {
      const texts = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      const first = document.createRange();
      for (let text = texts.nextNode(); text; text = texts.nextNode()) {
        const at = text.textContent!.search(/\S/);
        if (at === -1) continue;
        first.setStart(text, at);
        first.setEnd(text, at + 1);
        break;
      }
      const { top, height } = line.getBoundingClientRect();
      const word = first.getBoundingClientRect();
      const all = document.createRange();
      all.selectNodeContents(line);
      const inside = all.getBoundingClientRect().right <= root().getBoundingClientRect().right;
      return { height, from: word.top + word.height / 2 - top, inside };
    });
    // One of them is short.
    const row = Math.min(...drawn.map(({ height }) => height));
    return drawn.map(({ height, from, inside }) => ({
      rows: Math.round(height / row),
      from: Math.floor(from / row) + 1,
      inside,
    }));
  },
  /**
   * Draws the whole file again, as when its tab is back, with the cursor on line `line` and what was
   * at the top of the screen put back there.
   */
  fileAgain(line: number): void {
    const was = file().viewport();
    drawFile();
    file().reveal({ kind: 'line', at: { file: 'a', side: 'new', line } });
    file().scrollTo(was);
  },
  /**
   * Draws new lines 20 to `to` of the file's diff, `added` lines of it before line 20, in a block, 300
   * px down a page that scrolls, with thread `t` on line 22, `mode` lines, focus in the code and the
   * cursor on that line; beside lines, its popover pinned. The `+` comments, as where lines are picked.
   */
  openExcerpt(
    mode: ThreadsMode,
    { to = 39, added = 0 }: { to?: number; added?: number } = {},
  ): void {
    hearComments();
    setLines(0, added);
    excerpt = excerptIn(blockAt(300), to, mode);
    const at: Place = { file: 'a', side: 'new', line: 22 };
    heights.set('t', 120);
    excerpt.setThreads([{ id: 't', at, open: true, version: 1, mark: markOf(22) }], render, {
      popover,
    });
    excerpt.reveal({ kind: 'line', at });
    excerpt.focus();
    if (mode === 'beside') excerpt.pinThread('t');
  },
  /**
   * Draws new lines 20 to `to` of the file's diff, each long enough to wrap, in a block 6,000 px down a
   * page that scrolls, with a line of words after it.
   */
  openFarExcerpt(to: number): void {
    setLines(300);
    const block = blockAt(6000);
    excerpt = excerptIn(block, to, 'between');
    const after = document.createElement('p');
    after.id = 'after';
    after.textContent = 'What the code is for.';
    block.append(after);
  },
  /** How far down that page the words after its block start, wherever it's scrolled. */
  afterExcerpt(): number {
    return document.getElementById('after')!.getBoundingClientRect().top + root().scrollTop;
  },
  /** Opens a comment box on line `line` of that block, with focus in `words`. */
  excerptBox(line: number): void {
    const on = { change: ignore, submit: ignore, close: ignore };
    excerpt!.compose({ file: 'a', side: 'new', line }, 'words', on);
  },
  /** Puts the whole file's line `line` at the top of the screen, or `below` pixels below it. */
  fileScrollTo(line: number, below = 0): void {
    const box = document.querySelector('.lo-fileview')!;
    box.scrollTop += (lineTop(line) ?? 0) - below;
  },
  /** Puts the whole file's cursor on line `line`, and focus in it. */
  fileCursor(line: number): void {
    file().reveal({ kind: 'line', at: { file: 'a', side: 'new', line } });
    file().focus();
  },
  /** Opens a peek under the whole file's line `line`, or with `open` false closes it. */
  filePeek(line: number, open = true): boolean {
    const at = { file: 'a', side: 'new', line } as const;
    return file().peek(at, open ? peekOf(9) : undefined, frame);
  },
  /** Opens a peek under the whole file's line `line`, its code still to come. */
  filePeekWaiting(line: number): boolean {
    return file().peek({ file: 'a', side: 'new', line }, peekOf(undefined), frame);
  },
  /** Makes the box the view is drawn in `height` pixels tall. */
  setHeight(height: number): void {
    root().style.height = `${height}px`;
  },
  /** Closes files `ids`, as marking them viewed does. */
  closeFiles(...ids: string[]): void {
    for (const id of ids) view().setCollapsed(id, true);
  },
  /** Scrolls the view by `by`, and takes it down before its box says so. */
  destroyScrolling(by: number): void {
    document.querySelector('.lo-diffview')!.scrollTop += by;
    view().destroy();
    shown = undefined;
  },
  /** Puts new line `line` at the top of the screen, or `below` pixels below it. */
  scrollTo(line: number, below = 0): void {
    view().scrollTo({ at: { kind: 'line', at: { file: 'a', side: 'new', line } }, offset: -below });
  },
  /** `count` changes on from the cursor, as `]c` or the menu bar's Next Change, or files. */
  jump(count: number, to: 'change' | 'file' = 'change'): void {
    view().jump(to, count);
  },
  /**
   * Draws a file of 200 lines in `layout`, line 60 and lines 140 to 142 changed, with the unchanged
   * lines around them in folds, and a file of three lines after it.
   */
  openFolds(layout: DiffLayout): void {
    const a = Array.from({ length: 200 }, (_, index) => `a ${index + 1}`);
    const changedA = a.map((text, index) =>
      index === 59 || (index >= 139 && index < 142) ? `${text}, changed` : text,
    );
    const files = [
      { id: 'a', path: 'src/a.ts', change: 'modified' as const, lines: { old: a, new: changedA } },
      { id: 'b', path: 'src/b.ts', change: 'added' as const, lines: { old: [], new: ['b 1'] } },
    ];
    shown = createDiffView(
      root(),
      {
        files: files.map((each) => ({ ...each, header: { additions: 1, deletions: 1 } })),
        layout,
        vimKeys: [],
        nonce: 'harness',
      },
      {
        cursor: ignore,
        mode: ignore,
        file: ignore,
        jumped: ignore,
        load: ignore,
        menu: ignore,
      },
    );
    shown.setDiff('a', diffText(textOf(a), textOf(changedA)));
    shown.setDiff('b', diffText(undefined, 'b 1\n'));
  },
  /** Shows or hides unchanged lines at the cursor, as `zo`, `zO` and `zc` do. */
  fold(how: 'open' | 'all' | 'close'): void {
    const at = view().keyState().target;
    view().fold(at, how);
  },
  /** Searches for `text`, as the find bar does as it's typed, and says how many there are. */
  find(text: string): number | undefined {
    const { finder } = shown ?? file();
    finder.find(text);
    return finder.found?.count;
  },
  /** The new side's line the cursor is on. */
  cursorLine(): number | undefined {
    const { target } = (shown ?? file()).keyState();
    if (target.kind !== 'line') return undefined;
    return 'line' in target.at ? target.at.line : target.at.to;
  },
  /** The column the cursor is at. */
  cursorColumn(): number | undefined {
    const { target } = (shown ?? file()).keyState();
    return target.kind === 'line' && 'line' in target.at ? target.at.column : undefined;
  },
  /** The unchanged lines whose text is all on screen, and how far down it each starts. */
  onScreen(): { line: number; top: number }[] {
    const { height } = screen();
    return old.flatMap((_, index) => {
      const line = index + 1;
      const top = changed[index] === old[index] ? lineTop(line) : undefined;
      return top !== undefined && top >= 0 && top + 30 <= height ? [{ line, top }] : [];
    });
  },
  lineTop,
  /** How far down the screen the new side's first line starting with `text` is drawn, if it is. */
  textTop(text: string): number | undefined {
    const found = [...newSide().querySelectorAll('.cm-line')].find((each) =>
      each.textContent?.startsWith(text),
    );
    return found && found.getBoundingClientRect().top - screen().top;
  },
  /** How far down the screen the top of what `selector` matches is. */
  top(selector: string): number | undefined {
    const found = document.querySelector(selector);
    return found ? found.getBoundingClientRect().top - screen().top : undefined;
  },
  /**
   * Gives the threads, each under a line, of the new side unless said, or on the file, under its
   * header, where it has no line, `height` tall, its card drawn two frames late with `late`; `now`,
   * as for a view not yet seen.
   */
  threads(
    threads: { id: string; line?: number; height: number; side?: 'old' | 'new'; late?: boolean }[],
    now = false,
  ): void {
    lateCards.clear();
    for (const { id, height, late } of threads) {
      heights.set(id, height);
      if (late) lateCards.add(id);
    }
    view().setThreads(
      threads.map(({ id, line, side = 'new' }) => ({
        id,
        at: line === undefined ? { file: 'a' } : { file: 'a', side, line },
        open: true,
        version: 1,
      })),
      render,
      { now },
    );
  },
  /**
   * Gives threads with their marks, each ending on `side`'s line `line`, from line `from` where it
   * covers more, or on the file, under its header, where it has no line, in `src/a.ts` unless said;
   * beside lines they open in the popover.
   */
  markedThreads(
    threads: {
      id: string;
      file?: string;
      side?: 'old' | 'new';
      line?: number;
      from?: number;
      resolved?: boolean;
    }[],
  ): void {
    view().setThreads(
      threads.map(({ id, file: on = 'a', side = 'new', line, from, resolved = false }) => ({
        id,
        at: line === undefined ? { file: on } : { file: on, side, line },
        open: true,
        version: 1,
        mark: {
          ...markOf(line ?? 0),
          resolved,
          from: from === undefined ? undefined : { side, line: from },
        },
      })),
      render,
      // Those on lines on screen come at once too, so nothing waits to be measured.
      { popover, now: true },
    );
  },
  /** Closes thread `id`, between lines, as the reader had it in the view this one comes in place of. */
  goOnClosed(id: string): void {
    view().goOn({ threads: new Map([[id, false]]), pinned: undefined });
  },
  /** Shows threads beside lines or between them, as the setting does. */
  threadsMode(mode: ThreadsMode): void {
    view().setThreadsMode(mode);
  },
  /**
   * Holds what's at the top of the screen there while the view measures, as a file's lines landing
   * from the local copy do.
   */
  keepStill(): void {
    view().keepStill(() => {});
  },
  /** Goes to thread `id`, as a click on it in the threads panel does. */
  showThread(id: string): boolean {
    return view().showThread(id);
  },
  /** Pins thread `id`'s popover, beside lines, as a key does. */
  pin(id: string): boolean {
    return view().pinThread(id);
  },
  /** Goes back to the thread pinned, or a peek, as the note over a diff that waits for it does. */
  backTo(what: 'threads' | 'peek'): void {
    view().backTo(what);
  },
  /** The number of the words selected in a card, while there are any. */
  words(): number | undefined {
    return view().inHand().words;
  },
  /** Closes the threads' popover, as `Esc` does. */
  closePopover(): boolean {
    return view().closePopover();
  },
  /**
   * How each editor the diff shows lays out its rows: each line drawn, its text, where it starts
   * below the top of what the diff's scroll holds, so a shift of the whole diff shows too, and how
   * tall it is, what's drawn between lines counted in where the next starts; and how tall the
   * editor's text is in all, lines not drawn too.
   */
  rows(): { editor: string; lines: string[]; height: number }[] {
    const scroller = document.querySelector<HTMLElement>('.lo-diffview');
    if (!scroller) throw new Error('The page has no diff yet.');
    const top = scroller.getBoundingClientRect().top - scroller.scrollTop;
    return [...scroller.querySelectorAll<HTMLElement>('.cm-content[aria-label]')]
      .filter(
        (content) =>
          ['Before', 'After', 'Changes'].includes(content.getAttribute('aria-label') ?? '') &&
          content.getClientRects().length > 0,
      )
      .map((content) => {
        const text = content.getBoundingClientRect();
        const lines = [...content.querySelectorAll(':scope > .cm-line')].map((line) => {
          const drawn = line.getBoundingClientRect();
          return `${line.textContent} ${(drawn.top - top).toFixed(1)} ${drawn.height.toFixed(1)}`;
        });
        return {
          editor: content.getAttribute('aria-label') ?? '',
          lines,
          height: Math.round(text.height * 10) / 10,
        };
      });
  },
  /** What thread `id` shows grows to `height`, as when an image in it loads. */
  grow(id: string, height: number): void {
    heights.set(id, height);
    const card = cards.get(id);
    if (card) card.style.height = `${height}px`;
  },
  /** The view narrows, or widens, to `width`, as when a panel opens or closes beside it. */
  narrow(width: number): void {
    root().style.width = `${width}px`;
  },
  /** The window narrows, or widens, and the view with it, to `width`. */
  narrowWindow(width: number): void {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    harness.narrow(width);
  },
  /**
   * The view narrows to `width` as the next key comes, before anything on the page hears of it, so
   * what the key does is done at the new width.
   */
  narrowOnKey(width: number): void {
    beforeKey = () => harness.narrow(width);
  },
  /** The view narrows to `width` as the next wheel comes, before the view hears of it. */
  narrowOnWheel(width: number): void {
    window.addEventListener('wheel', () => harness.narrow(width), {
      capture: true,
      once: true,
      passive: true,
    });
  },
  /**
   * Thread `id` grows to `height` with no input, as `grow` has it, and the view narrows to `width`
   * at the start of the frame that takes the thread's change, before it's taken, as when a panel
   * opens beside the diff just then. The next frame lays the thread out, and the view takes its
   * change in the one after.
   */
  growAsItNarrows(id: string, height: number, width: number): void {
    harness.grow(id, height);
    // Asked for in the next frame before it lays the thread out, and so before the view asks for
    // the frame after, this runs there ahead of the view's own.
    requestAnimationFrame(() => requestAnimationFrame(() => harness.narrow(width)));
  },
  /** Puts the cursor on new line `line`, and focus in the view. */
  cursor(line: number): void {
    view().reveal({ kind: 'line', at: { file: 'a', side: 'new', line } });
    view().focus();
  },
  /** Whether the cursor's row is drawn wholly on screen. */
  cursorOnScreen(): boolean {
    return view().probe.cursor()?.onScreen ?? false;
  },
  /**
   * Shows the view in `layout`, and in `tight` where two sides are tight, `layout` unless given, as
   * when the setting changes, with no input.
   */
  layout(layout: DiffLayout, tight?: DiffLayout): void {
    view().setLayout(layout, { tight });
  },
  /** Shows the view in `layout`, as `gi` does: a key of Lo's, which the view hears of first. */
  layoutOnKey(layout: DiffLayout): void {
    document.activeElement?.dispatchEvent(new Event(KEY_EVENT, { bubbles: true }));
    view().setLayout(layout);
  },
  /**
   * The layout drawn, the room for two sides the view says its box has, and that room each time it
   * said it or the layout changed.
   */
  drawn(): { layout: DiffLayout; room: string; said: string[] } {
    return { layout: view().probe.layout, room: view().room, said: [...rooms] };
  },
  /** How far down the screen the top of the cursor's row is. */
  cursorTop(): number | undefined {
    const cursor = view().probe.cursor();
    return cursor && cursor.top - screen().top;
  },
  /** Turns Vim keys on or off, as the setting does: they're off as the page opens. */
  vim(on: boolean): void {
    setVim(on);
  },
  /**
   * Opens a comment box under `side`'s line `line`, holding `text`, with focus in it: `kept`, as one
   * already open elsewhere that goes on here.
   */
  compose(line: number, text = '', side: 'old' | 'new' = 'new', kept = false): void {
    const on = { change: ignore, submit: ignore, close: ignore };
    const options = kept ? { kept: { text, editor: undefined } } : {};
    view().compose({ file: 'a', side, line }, text, on, undefined, options);
  },
  /** Opens a peek under new line `line`, its code `lines` lines long, in its frame. */
  peek(line: number, lines = 9): boolean {
    return view().peek({ file: 'a', side: 'new', line }, peekOf(lines), frame);
  },
  /** Opens a peek under new line `line`, its code still to come. */
  peekWaiting(line: number): boolean {
    return view().peek({ file: 'a', side: 'new', line }, peekOf(undefined), frame);
  },
  /** Closes the peek under new line `line`. */
  unpeek(line: number): boolean {
    return view().peek({ file: 'a', side: 'new', line }, undefined);
  },
  /** Where the word at `column` of new line `line` is drawn, as the view says. */
  anchor(line: number, column: number): Anchor | undefined {
    return view().anchor({ file: 'a', side: 'new', line, column });
  },
  /** Where the first word of unchanged new line `line`, `line`, is drawn. */
  wordBox(line: number): Anchor | undefined {
    const text = `line ${line}`;
    const found = [...newSide().querySelectorAll('.cm-line')].find(
      (each) => each.textContent === text,
    );
    const node = found?.firstChild;
    if (!node) return undefined;
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, 'line'.length);
    const { left, top, right, bottom } = range.getBoundingClientRect();
    return { left, top, right, bottom };
  },
  /** Each word the pointer rested on, and none as it left it, since the page opened. */
  rests(): (Place | undefined)[] {
    return rests;
  },
  /** Where focus is: `peek` in the peek, an editor's label in its code, or the element's tag. */
  focused(): string {
    const active = document.activeElement;
    if (active?.closest('.lo-diffpeek')) return 'peek';
    const editor = active?.closest('.cm-content');
    return editor?.getAttribute('aria-label') ?? active?.tagName.toLowerCase() ?? 'none';
  },
  /** How far the peek's code is scrolled. */
  peekScroll(): number | undefined {
    return document.querySelector('.lo-diffpeek__code')?.scrollTop;
  },
  /** How far apart the rows on screen are drawn side by side, at most. */
  misalignment(): number {
    return view().probe.misalignment().worst;
  },
  /** What the spacer pass has done so far. */
  passStats(): PassStats {
    return { ...view().probe.passStats };
  },
  /** Shares the width between the sides as the window's layout hands it: the old side `share`. */
  sides(share: number | undefined): void {
    view().setSides(share);
  },
  /** Each share the view said to keep since the page opened, or none for even again. */
  shares(): (number | undefined)[] {
    return shares;
  },
  /** How wide each side is drawn. */
  sideWidths(): { old: number; new: number } {
    return { old: sideWidth('old'), new: sideWidth('new') };
  },
  /** Where the edge between the sides is, across the page, and how far down it reaches, if shown. */
  seam(): { x: number; top: number; bottom: number } | undefined {
    const grip = document.querySelector<HTMLElement>('.lo-diffseam:not([hidden]) > .splitter');
    if (!grip) return undefined;
    const { left, top, bottom } = grip.getBoundingClientRect();
    return { x: left, top, bottom };
  },
};

declare global {
  interface Window {
    /** What the code view's spec works the page through. */
    harness: typeof harness;
  }
}

window.harness = harness;
