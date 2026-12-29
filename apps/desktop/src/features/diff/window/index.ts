// The diff feature in the window: the diff in the middle of each pull request's tab, and beside it
// the whole-file view, their keys, and what the diff says in the status bar. Each tab's diff loads
// as main says what changed, and is drawn while it's on screen; a file opens whole from the diff,
// the tree and the file finder.

import { copyYanks, type FileFold, type Fold } from '@lo/ui/code';
import type { HeaderTarget, LineTarget, NoteTarget, Place, Span, Target } from '@lo/ui/commands';
import { handlers } from '@lo/ui/commands';
import { createElement } from 'react';

import type { WindowFeature } from '../../../window/features.ts';
import { registry } from '../../../window/commands/registry.ts';
import { defineView } from '../../../window/slots.tsx';
import { takeFileOffer } from '../../comments/window/shared.ts';
import { blockWithFocus, followOverviews } from '../../overview/window/shared.ts';
import { linkTo, unchangedLink } from '../../revisions/window/shared.ts';
import { changeSetting, settingNow, settingRow } from '../../settings/window/shared.ts';
import { viewIds } from '../../tab/contract.ts';
import {
  activeTab,
  besideNow,
  middle,
  showingMiddle,
  sizeInView,
  status,
  type PullTab,
} from '../../tab/window/shared.ts';
import type { TreePath } from '../../tree/contract.ts';
import keys from '../keys.ts';
import { layout, whitespace } from '../settings.ts';
import { Diff } from './Diff.tsx';
import { nearbyShown } from './carried.ts';
import { commitOf } from './code.ts';
import { copy, copyLoaded, copyYank, LINES, PATH, type Said } from './copied.ts';
import { spotOf } from './drawing.ts';
import { drawnElsewhere, linesElsewhere } from './elsewhere.ts';
import { followLayout, setLayout, shownLayout } from './layout.ts';
import { main, tabs } from './main.ts';
import { fromMoved, movedNow } from './moved.ts';
import { keepPlaces, openWhole, showTreeFiles } from './places.ts';
import { DiffStatus } from './Status.tsx';
import { drawnFor, keepOnly, loaderOf, takeState, type Drawn } from './tabs.ts';
import { threader } from './threads.ts';
import { goToUnviewed, markViewed, unviewedLeft, viewedAt, viewedEnabled } from './viewed.ts';
import { sidesEdge } from './sides.ts';
import { spansOf } from './spans.ts';
import { WholeFile } from './WholeFile.tsx';
import {
  DIFF_VIEW,
  inPull,
  type InPull,
  inPullNow,
  opened,
  type Opened,
  pathIn,
  type Read,
  reads,
  readWhole,
  WHOLE_VIEW,
  wholeDrawn,
  wholeFrom,
  wholeWork,
} from './whole.ts';

/** The diff on screen, or why a key can't run. */
function onScreen(): Drawn | string {
  const tab = activeTab();
  if (tab?.kind !== 'pull') return 'Open a pull request first';
  if (wholeDrawn(tab.id)) return 'Go to the diff first';
  return drawnFor(tab.id) ?? 'Reading changed files…';
}

/** Runs `act` on the diff on screen. */
function withDiff<T = undefined>(
  act: (drawn: Drawn, target: T, count: number | undefined, asKey: boolean) => unknown,
) {
  return (target: T, count?: number, asKey = false): void => {
    const drawn = onScreen();
    if (typeof drawn !== 'string') void act(drawn, target, count, asKey);
  };
}

/** Goes to the change `by` on from the cursor, or from the file whose header's arrow was pressed. */
function changeJump(by: 1 | -1) {
  return ({ view }: Drawn, target: Target): void =>
    view.jump('change', by, target.kind === 'header' ? target.file : undefined);
}

/** `]e`, or `[e` with `back`: to the next file that isn't viewed, marking none. */
function unviewed(back: boolean) {
  return {
    run: withDiff((drawn, target: LineTarget | HeaderTarget) => goToUnviewed(drawn, target, back)),
    enabled: (target: LineTarget | HeaderTarget): true | string => {
      const drawn = onScreen();
      return typeof drawn === 'string' ? drawn : unviewedLeft(drawn, target, back);
    },
  };
}

function drawnNow(): true | string {
  const drawn = onScreen();
  return typeof drawn === 'string' ? drawn : true;
}

/**
 * Whether `]t`, `]f` and their like go on in the diff: not from a code block's threads' popover, whose
 * block has only its own.
 */
function jumpsNow(target: Target): true | string {
  const tab = activeTab();
  if (target.kind === 'thread' && tab?.kind === 'pull' && blockWithFocus(tab.id)) {
    return 'Go to the diff first';
  }
  return drawnNow();
}

/** The whole file on screen, as the keys act on it. */
interface WholeOn {
  readonly tab: PullTab;
  readonly open: Opened;
  /** What it is to the pull request, at the push it's on screen at. */
  readonly inPull: InPull;
  /** The path of the version shown. */
  readonly path: TreePath;
  /** The head it's read at, or is to be. */
  readonly head: string | undefined;
  /** Where the version shown is read from, as {@link wholeFrom} says. */
  readonly from: string | null;
  readonly read: Read | undefined;
}

/** The whole file on screen in the tab on screen, if there is one. */
function wholeOnScreen(): WholeOn | undefined {
  const tab = activeTab();
  if (tab?.kind !== 'pull' || !wholeDrawn(tab.id)) return undefined;
  const open = opened.get(tab.id);
  if (!open) return undefined;
  const { state } = loaderOf(tab.id).snapshot();
  const there = inPull.get(tab.id) ?? inPullNow(tab.id, open.key);
  const path = pathIn(there.change, open.version, () => open.path);
  return {
    tab,
    open,
    inPull: there,
    path,
    head: state?.at ?? undefined,
    from: wholeFrom(state, open.version),
    read: reads.get(tab.id),
  };
}

/** The lines of the whole file on screen, if it shows them. */
function wholeLines(whole: WholeOn): readonly string[] | undefined {
  const content = whole.read?.content;
  return content?.kind === 'text' ? content.lines : undefined;
}

/** Runs `act` on the whole file on screen, if there is one, or on the diff on screen. */
function inCode<T>(
  onWhole: (whole: WholeOn, target: T, count: number | undefined) => unknown,
  onDiff: (drawn: Drawn, target: T, count: number | undefined) => unknown,
) {
  return (target: T, count?: number): void => {
    const whole = wholeOnScreen();
    if (whole) void onWhole(whole, target, count);
    else withDiff(onDiff)(target, count);
  };
}

/** Why a key for the code on screen can't run, or `true`: a whole file's, or the diff's. */
function codeNow(): true | string {
  const tab = activeTab();
  if (tab?.kind === 'pull' && wholeDrawn(tab.id)) {
    return opened.get(tab.id) ? true : 'No whole file open';
  }
  return drawnNow();
}

/** A file's path, by its id in the view. */
function pathOfId(drawn: Drawn, id: string): TreePath | undefined {
  const entry = drawn.loader.snapshot().ready?.entries.find((each) => each.id === id);
  return entry?.versions.path;
}

/** The line a line target names: the cursor's, or the last of the lines `v` selected. */
function placeOf(at: Place | Span): Place {
  return 'line' in at ? at : { file: at.file, side: at.side, line: Math.max(at.from, at.to) };
}

/** Whether the diff on screen has an overview's note on the target's line. */
function hasNote(target: LineTarget | NoteTarget): boolean {
  return noteNow(target) === true;
}

/** Whether "Overview note" can open a note on the target's line, or why not. */
function noteNow(target: LineTarget | NoteTarget): true | string {
  const drawn = onScreen();
  if (typeof drawn === 'string') return drawn;
  return drawn.view.hasNote(placeOf(target.at)) || 'No overview note on this line';
}

/** Whether `] o` and `[ o` have a note to go to, or why not. */
function noteStops(target: Target): true | string {
  const stops = jumpsNow(target);
  const drawn = onScreen();
  if (stops !== true || typeof drawn === 'string') return stops;
  return drawn.view.hasNotes() || 'No overview notes in this diff';
}

/** Whether "Show in overview" has an open note on the target's line, or why not. */
function shownNote(target: LineTarget | NoteTarget): true | string {
  // The note's own button, which shows with it, whatever comes over the diff.
  if (target.kind === 'note' && target.note !== undefined) return true;
  const drawn = onScreen();
  if (typeof drawn === 'string') return drawn;
  const at = placeOf(target.at);
  if (drawn.view.noteOpenAt(at)) return true;
  return drawn.view.hasNote(at) ? 'Show the overview note first' : 'No overview note on this line';
}

/** Whether `gm` can go from the target's line, in moved code, to the other end, or why not. */
function otherEndNow(target: LineTarget): true | string {
  const drawn = onScreen();
  if (typeof drawn === 'string') return drawn;
  return movedNow(drawn, placeOf(target.at));
}

/** The line a target is on, for a link: the cursor's, or the last of the lines selected. */
function lineOf(target: LineTarget | HeaderTarget) {
  if (target.kind === 'header') return { file: target.file, line: undefined };
  const { at } = target;
  const line = 'line' in at ? at.line : Math.max(at.from, at.to);
  return { file: at.file, line: { side: at.side, line } };
}

/** What gives GitHub's link to `target`, in the code on screen, or nothing where it has none. */
type Linked = (() => Promise<string>) | undefined;

/** The link to the whole file on screen, at `target`'s line: in the changes, for a changed file. */
function wholeLink(whole: WholeOn, target: LineTarget | HeaderTarget): Linked {
  const { tab, open, path } = whole;
  const { change, ...list } = whole.inPull;
  const at = whole.read?.at ?? whole.head;
  if (at === undefined) return undefined;
  const line = lineOf(target).line?.line;
  if (!change) return () => Promise.resolve(unchangedLink(tab, at, path, line));
  // Its older version is where the comparison starts, though the diff shows it from where it was viewed.
  const file = { ...change, since: null };
  return linkTo(tab.id, tab, { at, ...list }, file, { side: open.version, line });
}

/** The link to `target`'s file in the diff on screen, at its line. */
function diffLink({ loader, tab, pull }: Drawn, target: LineTarget | HeaderTarget): Linked {
  const { file, line } = lineOf(target);
  const { ready } = loader.snapshot();
  const versions = ready?.entries.find((entry) => entry.id === file)?.versions;
  if (!ready || !versions) return undefined;
  const list = { at: ready.at, whole: ready.comparison === null, start: ready.start };
  return linkTo(tab, pull, list, versions, line);
}

/** The link to `target` in the code on screen, or why there's none. */
function linkNow(target: LineTarget | HeaderTarget): NonNullable<Linked> | string {
  const now = codeNow();
  if (now !== true) return now;
  const whole = wholeOnScreen();
  const drawn = onScreen();
  let link: Linked;
  if (whole) link = wholeLink(whole, target);
  else if (typeof drawn !== 'string') link = diffLink(drawn, target);
  return link ?? (target.kind === 'header' ? 'No link to this file' : 'No link to this line');
}

/** Whether there's a link to `target` in the code on screen, or why not. */
function linked(target: LineTarget | HeaderTarget): true | string {
  const link = linkNow(target);
  return typeof link === 'string' ? link : true;
}

/** Whether `zo` and kin have lines to show or hide around the target, or why not. */
function foldNow(how: 'open' | 'all' | 'close') {
  return (target: LineTarget): true | string => {
    const drawn = onScreen();
    if (typeof drawn === 'string') return drawn;
    if (drawn.view.canFold(target, how)) return true;
    return how === 'close' ? 'No unchanged lines to hide here' : 'No hidden lines here';
  };
}

/** Whether `zR` has lines to show in the file `target` is in, or why not. */
function fileFoldNow(target: LineTarget | HeaderTarget): true | string {
  const drawn = onScreen();
  if (typeof drawn === 'string') return drawn;
  if (drawn.view.canFold(target, 'file')) return true;
  const now = drawn.view.foldOf(lineOf(target).file);
  if (now === 'expand') return 'Expand the file first';
  return now === 'show' ? 'Show the file first' : 'No hidden lines here';
}

/** Opens or closes what a target is on, the reader's own say over how its file shows. */
function fold(how: Fold) {
  return (drawn: Drawn, target: LineTarget | HeaderTarget): void => {
    drawn.acted(target.kind === 'header' ? target.file : target.at.file);
    drawn.view.fold(target, how);
  };
}

/** What the header's menu calls `za` on a file, by what it would do there: "Collapse" by default. */
const foldNames: Record<FileFold, string | undefined> = {
  collapse: undefined,
  expand: 'Expand',
  show: 'Show large file',
};

/**
 * Whether the diff on screen can change its layout: code beside a reading view is inline, and so is
 * a diff with no room for two sides, until the window is wider.
 */
function layoutNow(): true | string {
  const drawn = onScreen();
  if (typeof drawn === 'string') return drawn;
  if (besideNow()) return 'Code beside is inline';
  // As the header's toggles say of a panel there's no room for.
  return drawn.view.room !== 'none' || 'Widen the window first';
}

/** Whether the diff on screen has two sides to go between, or why not. */
function sidesNow(): true | string {
  const drawn = onScreen();
  if (typeof drawn === 'string') return drawn;
  return drawn.view.probe.layout === 'split' || 'The diff is inline';
}

/** How the diff on screen is laid out, or before it's drawn, as Settings says. */
function layoutShown(): 'split' | 'inline' {
  if (besideNow()) return 'inline';
  const drawn = onScreen();
  return typeof drawn === 'string' ? shownLayout.shownNow() : drawn.view.probe.layout;
}

const LINK: Said = { done: 'Copied link to line', failed: 'Couldn’t copy the link' };

/** `yy` in the whole file on screen, or in the diff on screen. */
const copyCode = inCode<LineTarget>(
  async (whole, target, count) => {
    const all = wholeLines(whole);
    if (!all) return;
    const lines = spansOf(target, count).flatMap((span) =>
      all.slice(Math.min(span.from, span.to) - 1, Math.max(span.from, span.to)),
    );
    await copy(lines.join('\n'), LINES);
  },
  async ({ view }, target, count) => {
    const { lines, without } = view.loaded(spansOf(target, count));
    const files = target.unloaded ?? 0;
    const none = lines.length === 0 && without + files > 0;
    await copyLoaded(lines.join('\n'), { lines: without, files, none }, LINES);
  },
);

export default {
  commands: handlers(keys, {
    show: showingMiddle(DIFF_VIEW),
    nextChange: { run: withDiff(changeJump(1)), enabled: jumpsNow },
    previousChange: { run: withDiff(changeJump(-1)), enabled: jumpsNow },
    nextFile: { run: withDiff(({ view }) => view.jump('file', 1)), enabled: jumpsNow },
    previousFile: { run: withDiff(({ view }) => view.jump('file', -1)), enabled: jumpsNow },
    nextUnviewed: unviewed(false),
    previousUnviewed: unviewed(true),
    nextThread: { run: withDiff(({ view }) => view.jump('thread', 1)), enabled: jumpsNow },
    previousThread: { run: withDiff(({ view }) => view.jump('thread', -1)), enabled: jumpsNow },
    nextNote: { run: withDiff(({ view }) => view.jump('note', 1)), enabled: noteStops },
    previousNote: { run: withDiff(({ view }) => view.jump('note', -1)), enabled: noteStops },
    otherEnd: {
      run: withDiff((drawn, target: LineTarget) => fromMoved(drawn, placeOf(target.at))),
      enabled: otherEndNow,
    },
    markViewed: {
      run: withDiff(markViewed),
      enabled: (target) => {
        const drawn = onScreen();
        return typeof drawn === 'string' ? drawn : viewedEnabled(drawn, target);
      },
      // Named for what it does now: on a viewed file, its menu row unmarks it.
      named: (target) => {
        const drawn = onScreen();
        return typeof drawn !== 'string' && viewedAt(drawn, target) ? 'Unmark viewed' : undefined;
      },
    },
    otherSide: { run: withDiff(({ view }) => view.otherSide()), enabled: sidesNow },
    // Checked as the diff is drawn: inline beside a reading view, or where two sides are tight and
    // weren't asked for there, whatever Settings says.
    sideBySide: {
      run: withDiff(({ view }) => setLayout(view, 'split')),
      enabled: layoutNow,
      checked: () => layoutShown() === 'split',
    },
    inline: {
      run: withDiff(({ view }) =>
        setLayout(view, view.probe.layout === 'split' ? 'inline' : 'split'),
      ),
      enabled: layoutNow,
      checked: () => layoutShown() === 'inline',
    },
    whitespace: {
      run: withDiff(async ({ tab }) => {
        await changeSetting(whitespace, loaderOf(tab).whitespaceShown() ? 'hide' : 'show');
      }),
      enabled: drawnNow,
      checked: () => settingNow(whitespace) === 'hide',
    },
    openRun: { run: withDiff(fold('open')), enabled: foldNow('open') },
    openAll: { run: withDiff(fold('all')), enabled: foldNow('all') },
    closeRun: { run: withDiff(fold('close')), enabled: foldNow('close') },
    openFile: { run: withDiff(fold('file')), enabled: fileFoldNow },
    toggleFile: {
      run: withDiff(fold('toggle')),
      enabled: drawnNow,
      named: (target) => {
        const drawn = onScreen();
        if (typeof drawn === 'string') return undefined;
        const now = drawn.view.foldOf(target.kind === 'header' ? target.file : target.at.file);
        return now === undefined ? undefined : foldNames[now];
      },
    },
    enterFile: {
      run: withDiff((drawn, target: HeaderTarget) => {
        // `⏎` just after `c` was refused takes the toast's offer of a comment on the file.
        const tab = activeTab();
        if (tab?.kind === 'pull' && takeFileOffer(tab)) return;
        fold('toggle')(drawn, target);
      }),
      enabled: drawnNow,
    },
    toggleThread: {
      run: withDiff(({ view }, target) => void view.openThread(target.thread, 'toggle')),
      // Beside lines a thread opens in its popover, and doesn't collapse.
      enabled: () => (threader()?.mode?.() === 'beside' ? '' : drawnNow()),
      named: (target) => (target.collapsed ? 'Expand' : undefined),
      // Its card's, not its row's in a list.
      listed: (target) => target.row !== true,
    },
    wholeFile: {
      run: withDiff((drawn, target) => {
        const tab = activeTab();
        const file = target.kind === 'header' ? target.file : target.at.file;
        const key = drawn.loader.ids.keyOf(file);
        if (tab?.kind !== 'pull' || key === undefined) return;
        const path = pathOfId(drawn, file);
        if (!path) return;
        const side = target.kind === 'header' ? target.side : target.at.side;
        const at: Target = target.kind === 'header' ? target : { kind: 'line', at: target.at };
        // It opens at what main shows, which may be a newer push than the diff on screen's.
        const spot = spotOf(at);
        const near =
          spot?.kind === 'line'
            ? nearbyShown(drawn.shownAs?.(file), side, spot.at.line)
            : undefined;
        const of = commitOf(tab.id, side, drawn.loader);
        openWhole(tab.id, { key, path, version: side, at, near, of, focus: true });
      }),
      enabled: drawnNow,
    },
    loadWhole: {
      run: () => {
        const whole = wholeOnScreen();
        if (whole?.head === undefined || whole.read?.content.kind !== 'large') return;
        const file = { key: whole.open.key, version: whole.open.version, path: whole.path };
        readWhole(whole.tab.id, file, whole.head, whole.from, true, wholeWork(whole.tab.id));
      },
      enabled: () => {
        const whole = wholeOnScreen();
        if (!whole) return 'No whole file open';
        return whole.read?.content.kind === 'large' || 'This file is already shown';
      },
    },
    overviewNote: {
      run: withDiff(({ view }, target: LineTarget | NoteTarget) => {
        // `⏎` just after `c` was refused here takes the toast's offer of a comment on the file.
        const tab = activeTab();
        if (tab?.kind === 'pull' && takeFileOffer(tab)) return;
        view.openNote(placeOf(target.at));
      }),
      enabled: noteNow,
      listed: hasNote,
    },
    showInOverview: {
      run: withDiff(({ view }, target: LineTarget | NoteTarget) => {
        view.showInOverview(placeOf(target.at), target.kind === 'note' ? target.note : undefined);
      }),
      enabled: shownNote,
    },
    copyLines: {
      // Code another feature draws, such as an overview's code block, copies from what it draws.
      run: (target, count) => {
        const elsewhere = linesElsewhere(spansOf(target, count));
        if (elsewhere) void copy(elsewhere.join('\n'), LINES);
        else copyCode(target, count);
      },
      enabled: (target) => drawnElsewhere(target.at.file) || codeNow(),
    },
    copyLink: {
      run: async (target) => {
        const link = linkNow(target);
        if (typeof link !== 'string') await copy(await link(), LINK);
      },
      enabled: linked,
    },
    copyPath: {
      run: inCode(
        async (whole) => {
          await copy(whole.path.text, PATH);
        },
        async (drawn, target) => {
          const path = pathOfId(drawn, lineOf(target).file);
          if (path) await copy(path.text, PATH);
        },
      ),
      enabled: codeNow,
    },
    openOnGithub: {
      run: async (target) => {
        const link = linkNow(target);
        if (typeof link !== 'string') await tabs().openExternal({ url: await link() });
      },
      enabled: linked,
    },
  }),
  views: [
    defineView(middle, {
      id: DIFF_VIEW,
      order: 20,
      label: 'Diff',
      command: 'diff.show',
      kind: 'code',
      render: ({ tab, shown }) => createElement(Diff, { tab, shown }),
    }),
    // After the diff. With no label, it's not one of the views `` ` `` steps through: a file opens
    // in it, and `⌃o` goes back.
    defineView(middle, {
      id: WHOLE_VIEW,
      order: 25,
      kind: 'code',
      render: ({ tab, shown }) => createElement(WholeFile, { tab, shown }),
    }),
    defineView(status, {
      id: 'diff.status',
      order: 20,
      render: ({ tab }) => createElement(DiffStatus, { tab }),
    }),
    // Settings › Pull requests, after how a pull request opens.
    settingRow(layout, { order: 20, command: 'diff.inline' }),
    settingRow(whitespace, { order: 30, command: 'diff.whitespace' }),
  ],
  start() {
    // An overview's note has nothing to show while overviews are off.
    followOverviews((on) =>
      registry().setOff(
        ['diff.overviewNote', 'diff.nextNote', 'diff.previousNote', 'diff.showInOverview'],
        !on,
      ),
    );
    main().subscribe('state', takeState);
    followLayout();
    showTreeFiles();
    // In any code view, the overview's too: `yy` is a key of Lo's, and the rest are Vim's.
    copyYanks((yank) => void copyYank(yank));
    // `>`, `<` and `=` size the side the cursor is on, in a side-by-side diff with focus.
    sizeInView(sidesEdge);
    // Each view of a pull request's tab keeps its diff until the tab closes.
    tabs().subscribe('tabs', ({ tabs: open }) => {
      const ids = new Set(viewIds(open));
      keepOnly(ids);
      keepPlaces(ids);
    });
  },
} satisfies WindowFeature;
