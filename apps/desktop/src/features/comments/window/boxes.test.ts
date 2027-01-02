// @vitest-environment jsdom
// The comment boxes of a view's diff and its overview's code blocks: opened from `c`, `C` and `s`,
// refused where GitHub takes no comment, restored from main's drafts where they were written, saved
// as they're typed in, closed as what they send goes, open again where it doesn't, and, sent while a
// file attached to them is on its way in, waiting for it.

import type {
  BoxFrame,
  Composer,
  ComposerEvents,
  ComposeOptions,
  DraftMark,
  OnFile,
  Place,
  Send,
  Side,
  Span,
} from '@lo/ui/code';
import {
  commandsOf,
  defineCommands,
  type LineTarget,
  listen,
  NO_TARGET,
  Registry,
} from '@lo/ui/commands';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  onTestFinished,
  test,
  vi,
} from 'vitest';

import { runFromBar } from '../../../window/commands/bar.ts';
import { IpcError } from '../../../ipc/contract.ts';
import { notice, notices, withdraw } from '../../../window/commands/notices.tsx';
import { createRegistry } from '../../../window/commands/registry.ts';
import { SAVE_AFTER, SAVE_WITHIN } from '../../../window/saving.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import { goOnWriting } from '../../../window/writing.ts';
import { ACCOUNT_CHANGED } from '../../accounts/contract.ts';
import type { DrawnDiff, WritingDiff } from '../../diff/window/shared.ts';
import type * as OverviewShared from '../../overview/window/shared.ts';
import {
  blockKey,
  type CommentOnHead,
  type DrawnBlock,
  type WritingBlock,
} from '../../overview/window/shared.ts';
import type { LocalState } from '../../tab/contract.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab, PullView } from '../../tab/window/shared.ts';
import type {
  ActOutcome,
  ActRow,
  Commentable,
  DraftHomeRow,
  DraftPlaceRow,
  DraftRow,
  SendOutcome,
  ThreadCommentRow,
  ThreadRow,
  UploadOutcome,
} from '../contract.ts';
import type { PrepareInput, Prepared, Rendered } from '../jobs.ts';
import * as acts from './acts.ts';
import { underWay } from './asked.ts';
import {
  act,
  type Ahead,
  aheadBoxes,
  aheadEvents,
  boxNamed,
  boxOpen,
  boxToWrite,
  canWrite,
  closeAhead,
  comment,
  commentOnBlock,
  crossBoxes,
  filesWritten,
  focusAgainIn,
  frameWith,
  goOnInBox,
  hasBox,
  homeInBlock,
  keepBoxesOf,
  keepOpenAcross,
  keepsDiff,
  keepWords,
  keptAway,
  keptCount,
  knowPull,
  keptList,
  landEdits,
  discardable,
  discarding,
  draftsIn,
  dropStartedEdit,
  lastDiscarded,
  leaveBoxes,
  leavingFrom,
  markDrafts,
  missed,
  undiscard,
  undiscarding,
  UNDO_TIME,
  offering,
  openAt,
  openInBlock,
  openInTimeline,
  placeBeside,
  putInDiff,
  restore,
  restoreBlock,
  restoreSoon,
  SAVE_AGAIN,
  saveAll,
  sayUnsaid,
  seekForNext,
  send,
  sendingNow,
  openKeptDraft,
  showKeptDrafts,
  reopenAll,
  takeDrafts,
  takeEarlyDrafts,
  takeJoined,
  takenDown,
  bringToTimeline,
  drawnAhead,
  drawnInTimeline,
  linesChange,
  linesTaken,
  changingLines,
  movingToFile,
  noteFocusIn,
  takeBack,
  takeOffer,
  drafted,
  editing,
  fileSought,
  replying,
  timelineBox,
  timelineBoxes,
  timelineEvents,
  type Box,
  unsentAmong,
  waitsForFile,
  writeAhead,
} from './boxes.ts';
import { landed } from './landed.ts';
import { onPull } from './onpull.ts';
import { outbox, reviewWaits, sentId } from './outbox.ts';
import type * as Main from './main.ts';
import { showing } from './shared.ts';
import type * as SaidModule from './Said.tsx';
import * as threads from './threads.ts';
import { CHECK_FIRST, NEW_SIDE_ONLY, NO_LINES, NOT_IN_DIFF, notesOf, offersOf } from './writing.ts';

const HEAD = 'a'.repeat(40);
const OLDER = 'b'.repeat(40);
const NEWER = 'c'.repeat(40);
/** Where the pull request's changes start, and where a stack's layer's own do. */
const START = 'd'.repeat(40);
const LAYER = 'e'.repeat(40);
let VIEW = 'v0';

// The background process prepares each file attached as it is.
/** What a screen reader was told, in order. */
const heard = vi.hoisted((): string[] => []);
/** Whether a comment's tree takes longer than a send waits for it, and what ends each that does. */
const trees = vi.hoisted(() => ({ slow: false, ends: new Set<() => void>() }));
vi.mock('./Said.tsx', async (original) => {
  const actual = await original<typeof SaidModule>();
  return {
    ...actual,
    tell: (text: string): void => {
      heard.push(text);
      actual.tell(text);
    },
  };
});

vi.mock('./main.ts', async (original) => ({
  ...(await original<typeof Main>()),
  commentsJobs: () => ({
    // What's sent is drawn from a tree made of its text first, which comes here at once, or, as
    // one that takes too long, not before the test is over.
    written: async (): Promise<Rendered> => {
      if (trees.slow) {
        await new Promise<void>((resolve) => {
          trees.ends.add(resolve);
        });
      }
      return { tree: { blocks: [], notes: [], diagnostics: [] } };
    },
    excerpts: ({ bodies }: { bodies: string[] }): Promise<string[]> => Promise.resolve(bodies),
    prepare: ({ name, bytes }: PrepareInput): Promise<Prepared> =>
      Promise.resolve({
        kind: 'prepared',
        name,
        bytes: new Uint8Array(bytes ?? []),
        metadata: { kind: 'image', removed: { location: false, other: false, embedded: false } },
        paidPlan: false,
      }),
  }),
}));

const said = vi.hoisted(() => ({
  pull: undefined as unknown,
  run: undefined as unknown,
  /** The view on screen. */
  screen: undefined as string | undefined,
  /** Whether its timeline is what's on screen of it. */
  timeline: false,
  /** Its local copy. */
  copy: undefined as unknown,
}));
/** Where the boxes open in each view are, which comes back with the tab's place. */
const openIn = vi.hoisted(() => ({
  state: undefined as { set(view: string, places: unknown): void } | undefined,
}));
vi.mock('../../tab/window/shared.ts', async (original) => {
  const shared = await original<typeof TabShared>();
  return {
    ...shared,
    tabState<T, K = never>(initial: () => T, kept?: TabShared.Saved<T, K>) {
      const state = shared.tabState(initial, kept);
      if (kept?.part === 'box') openIn.state = state;
      return state;
    },
    pullOf: () => said.pull,
    runOf: () => said.run,
    activeTab: () => (said.screen === undefined ? undefined : { kind: 'pull', id: said.screen }),
    insteadShown: () => said.timeline,
    localCopyOf: () => said.copy,
  };
});

/** A box the fake diff drew, with the events it was given. */
interface Drawn {
  at: unknown;
  on: ComposerEvents;
  options: ComposeOptions | undefined;
  composer: Composer & {
    text: string;
    /** Its text was taken, to be sent. */
    frozen: boolean;
    /** Whether the reader sees it. */
    onScreen: boolean;
    /** How many times it was focused. */
    focused: number;
    closed?: 'close' | 'landed' | 'dismiss';
  };
}

/** The rows the diff has of its file as a patch's hunks have them: none until its lines are in. */
const hunks: { current: ReturnType<WritingDiff['hunks']> } = { current: undefined };

/** The diff has the lines of its file, its rows in the pull request's hunks `rows`. */
function hunksIn(rows: NonNullable<ReturnType<WritingDiff['hunks']>>): void {
  hunks.current = rows;
  onTestFinished(() => {
    hunks.current = undefined;
  });
}

/** How threads show in code, as the setting says. */
const threadsShow = vi.hoisted(() => ({ mode: 'between' as 'beside' | 'between' }));
vi.mock('./mode.ts', () => ({ threadsMode: () => threadsShow.mode }));

const diff = vi.hoisted(() => ({
  current: undefined as unknown,
  shown: [] as string[],
  /** Who hears that a view's diff is drawn. */
  listeners: new Set<(view: string) => void>(),
}));
vi.mock('../../diff/window/shared.ts', () => ({
  boxesChanged: () => {},
  writingDiff: () => diff.current,
  diffOnScreen: () => diff.current !== undefined,
  codeOnScreen: () => diff.current !== undefined,
  showDiff: (view: string) => diff.shown.push(view),
  onDiffShown(listener: (view: string) => void) {
    diff.listeners.add(listener);
    return () => diff.listeners.delete(listener);
  },
  diffStateOf: () => undefined,
}));

/** What was asked to show a draft or its thread on another revision, and whether it can. */
const elsewhere = vi.hoisted(() => ({
  asked: [] as string[],
  can: true,
  /** Says that a thread asked for is on screen. */
  shown: undefined as (() => void) | undefined,
}));
vi.mock('./panel.ts', () => ({
  showForDraft(_view: string, head: string) {
    elsewhere.asked.push(head);
    return elsewhere.can;
  },
  showThread(_tab: unknown, thread: string, hears: { shown: () => void }) {
    elsewhere.asked.push(thread);
    elsewhere.shown = hears.shown;
  },
}));

const overview = vi.hoisted(() => ({
  /** The blocks drawn, by their code views' files: two can be drawn the same, with one key. */
  blocks: new Map<string, { block: { key: string } }>(),
  /** Whether the tab's overview has each block, by its key, drawn or not; else, whether it's drawn. */
  has: new Map<string, boolean | 'unknown'>(),
  /** What `c` on a block names: the block and its lines. */
  found: undefined as unknown,
  /** Where the lines are at the head on screen. */
  onHead: undefined as unknown,
  /** Where the lines are at the head on screen, by the lines, where it says. */
  mapping: undefined as
    ((lines: { side: string; from: number; to: number }) => unknown) | undefined,
  /** Whether Lo has yet to work out how the block's file changed, which it then waits for. */
  cold: false,
  /** While it's set, where lines are at the head is said only as the test lets each answer go. */
  held: undefined as (() => void)[] | undefined,
  /** Whether the tab's overview is on screen. */
  onScreen: true,
}));
vi.mock('../../overview/window/shared.ts', async (original) => ({
  ...(await original<typeof OverviewShared>()),
  blockLines: () => overview.found,
  commentOnHead: (
    _tab: string,
    _commit: string,
    _path: string,
    lines: { side: string; from: number; to: number },
  ) => {
    const { held } = overview;
    const answer = () => overview.mapping?.(lines) ?? overview.onHead;
    if (!held) return Promise.resolve(answer());
    return new Promise<unknown>((resolve) => held.push(() => resolve(answer())));
  },
  commentOnHeadNow: (
    _tab: string,
    _commit: string,
    _path: string,
    lines: { side: string; from: number; to: number },
  ) => (overview.cold ? undefined : (overview.mapping?.(lines) ?? overview.onHead)),
  writingBlock: (_tab: string, key: string) =>
    [...overview.blocks.values()].find((each) => each.block.key === key),
  writingBlocks: () => [...overview.blocks.values()],
  overviewOnScreen: () => overview.onScreen,
  blockInOverview: (_tab: string, key: string) =>
    overview.has.get(key) ?? [...overview.blocks.values()].some((each) => each.block.key === key),
  revisionName: (_tab: string, commit: string) =>
    commit === HEAD ? 'r2' : commit === NEWER ? 'r3' : 'r1',
}));

/** Whether the reader sees a box as it's drawn, or it's drawn where they've scrolled away from. */
let drawnInSight = true;

/** Presses letter `key` with nothing focused, as the system would. */
function press(key: string): void {
  const init = { key, code: `Key${key.toUpperCase()}`, bubbles: true, cancelable: true };
  document.body.dispatchEvent(new KeyboardEvent('keydown', init));
}

/** A box drawn in a fake diff or block, which says how it was focused and closed. */
function composerOf(draft: string, on: ComposerEvents): Drawn['composer'] {
  const composer = {
    text: draft,
    mode: 'insert' as const,
    previewing: false,
    focused: 0,
    focus() {
      composer.focused += 1;
    },
    reveal: vi.fn<() => void>(),
    insert: vi.fn<(text: string) => void>(),
    replace(from: number, to: number, text: string) {
      composer.text = composer.text.slice(0, from) + text + composer.text.slice(to);
      on.change(composer.text);
    },
    preview: vi.fn<(on: boolean) => void>(),
    onScreen: drawnInSight,
    frozen: false,
    freeze(taken: boolean) {
      composer.frozen = taken;
    },
    hold() {},
    close(drawn?: boolean) {
      composer.closed = drawn ? 'landed' : 'close';
    },
    leave() {
      on.close(true);
    },
    dismiss() {
      composer.closed = 'dismiss';
    },
    keep: () => ({ text: composer.text, editor: 'as it was' }),
    move: () => false,
  } as Drawn['composer'];
  return composer;
}

/**
 * A diff that draws boxes, as the code view does, but for places `missing` from it: lines it doesn't
 * draw, or its file whole, while its lines are on their way. Its file is `since` a commit other than
 * the base, where it has no older side to comment on.
 */
function fakeDiff(missing: (at: unknown) => boolean = () => false, since = false) {
  const drawn: Drawn[] = [];
  /** The threads claimed. */
  const claimed: string[] = [];
  const toggled: string[] = [];
  /** The threads drawn under each line or header, by `where`. */
  const onScreen = new Map<string, string[]>();
  /** The threads its popover is pinned open on, beside lines. */
  const pinned: string[] = [];
  const vim = vi.fn<(keys: readonly string[]) => void>();
  /** The drafts its marks show beside lines, as last told. */
  const drafts: { current: readonly DraftMark[] } = { current: [] };
  const shown: { -readonly [K in keyof DrawnDiff]: DrawnDiff[K] } = {
    at: HEAD,
    comparison: null,
    compareFrom: null,
    start: START,
    files: [
      {
        id: 'f0',
        key: 'src/backoff.ts',
        path: 'src/backoff.ts',
        old: 'src/backoff.ts',
        since,
      },
    ],
  };
  const writing: WritingDiff = {
    drawn: () => shown,
    held: false,
    hunks: () => hunks.current,
    awaits: (id) => missing({ file: id }),
    lines: (span) =>
      Array.from({ length: span.to - span.from + 1 }, (_, at) => `line ${span.from + at}`),
    compose(at, draft, on, frame?: BoxFrame, options?: ComposeOptions) {
      if (missing(at)) throw new Error('A comment box goes under a line of a file that is shown.');
      // A box named otherwise than one open there is a box of its own.
      const open = drawn.find(
        (each) =>
          JSON.stringify(each.at) === JSON.stringify(at) &&
          each.options?.name === options?.name &&
          !each.composer.closed,
      );
      if (open) return open.composer;
      const composer = composerOf(draft, on);
      drawn.push({ at, on, options, composer });
      return composer;
    },
    toTop: () => true,
    vim,
    openThread: (id) => {
      toggled.push(id);
      return true;
    },
    pinThread: () => false,
    pinned: () => pinned,
    popoverPinned: () => false,
    setDrafts: (given) => {
      drafts.current = given;
    },
    openDraft: () => false,
    closePopover: () => false,
    claimThread: (id) => {
      claimed.push(id);
      return () => {};
    },
    threadsDrawn: (at) => onScreen.get(where(at)) ?? [],
    hasFocus: () => false,
    seen: () => true,
  };
  diff.current = writing;
  return { drawn, writing, vim, claimed, toggled, onScreen, shown, drafts, pinned };
}

/** Whether a box asked for at `at` goes on a line, which a closed file draws none of. */
function onALine(at: unknown): boolean {
  return typeof at === 'object' && at !== null && 'line' in at;
}

/** A line or header, as a key. */
function where(at: Place | OnFile): string {
  return 'line' in at ? `${at.file}:${at.side}:${at.line}` : at.file;
}

const PATH = 'src/backoff.ts';

/**
 * A code block of the overview at `commit`, on `src/backoff.ts`'s lines 3 to 9, that draws boxes as
 * an excerpt does: one under a line, which `c` there again gives; none while it `fails`, as on a
 * line it holds out of sight.
 */
function fakeBlock(commit = OLDER, file = 'x0', start: string | null = null) {
  const drawn: Drawn[] = [];
  /** The drafts its marks show, as it was last told of them. */
  const marks: DraftMark[] = [];
  const state = { fails: false, pinned: [] as string[] };
  const block: DrawnBlock = {
    tab: VIEW,
    key: blockKey(commit, PATH, 3, 9),
    block: `b${file}`,
    file,
    path: PATH,
    commit,
    from: null,
    start,
    lines: { start: 3, end: 9 },
    named: { start: 3, end: 9 },
  };
  const writing: WritingBlock = {
    block,
    compose(at, draft, on, _frame, options) {
      if (state.fails) throw new Error('A comment box goes under a line the excerpt shows.');
      const open = drawn.find(
        (each) =>
          sideOf(each.at) === sideOf(at) &&
          lineOf(each.at) === lineOf(at) &&
          threadIn(each.at) === threadIn(at) &&
          each.options?.name === options?.name &&
          !each.composer.closed,
      );
      if (open) {
        if (options?.focus !== false) open.composer.focus();
        return open.composer;
      }
      const composer = composerOf(draft, on);
      drawn.push({ at, on, options, composer });
      return composer;
    },
    setDrafts(drafts) {
      marks.splice(0, marks.length, ...drafts);
    },
    pinned: () => state.pinned,
    // Lines 3 to 9 on the newer side, and on the older a line the change there removed.
    lines: (side) => (side === 'new' ? [3, 4, 5, 6, 7, 8, 9] : [5]),
    openDraft(at) {
      const mark = marks.find((each) => JSON.stringify(each.at) === JSON.stringify(at));
      mark?.open();
      return mark !== undefined;
    },
  };
  overview.blocks.set(file, writing);
  return { drawn, writing, block, marks, state };
}

/** The thread a box on `at` is written in, a reply's or an edit's. */
function threadIn(at: unknown): unknown {
  return typeof at === 'object' && at !== null && 'thread' in at ? at.thread : undefined;
}

/** The side of a box's line or span. */
function sideOf(at: unknown): unknown {
  return typeof at === 'object' && at !== null && 'side' in at ? at.side : undefined;
}

/** The line a box on `at`, a line or a span, goes under: its last. */
function lineOf(at: unknown): number | undefined {
  if (typeof at !== 'object' || at === null) return undefined;
  if ('line' in at && typeof at.line === 'number') return at.line;
  return 'to' in at && typeof at.to === 'number' ? at.to : undefined;
}

/**
 * `c` on the fake block's line `line`, or lines `from` to `to`, on `side`, which are at `onHead` at
 * the head.
 */
async function onBlock(
  writing: WritingBlock,
  lines: { from: number; to: number; side?: 'old' | 'new' },
  onHead: CommentOnHead,
  how: 'review' | 'now' = 'review',
): Promise<void> {
  const { from, to, side = 'new' } = lines;
  const at: Place | Span =
    from === to ? { file: 'x0', side, line: to } : { file: 'x0', side, from, to };
  overview.found = { writing, at };
  overview.onHead = onHead;
  const target: LineTarget = { kind: 'line', at };
  await commentOnBlock(tab(), target, how);
}

/** `c` on line `line` of the fake block, which is the same line at the head. */
function onBlockLine(writing: WritingBlock, line: number): Promise<void> {
  const only = { from: line, to: line };
  return onBlock(writing, only, sameAtHead({ side: 'new', ...only }));
}

/** The home of a draft written from the fake block's lines `from` to `to`. */
function blockHome(
  from: number,
  to = from,
  why: DraftHomeRow['why'] = null,
  side: 'old' | 'new' = 'new',
): DraftHomeRow {
  return {
    commit: OLDER,
    path: PATH,
    block: { start: 3, end: 9 },
    at: { side, from, to },
    why,
    head: HEAD,
  };
}

/** A box the reader shut with `Esc Esc`, keeping its text, or not. */
function shut(drawn: Drawn, keep: boolean): void {
  drawn.composer.closed = 'close';
  drawn.on.close(keep);
}

const answers: Record<string, (input: unknown) => unknown> = {};
const bridge = installBridge(answers);

function pull(changes: Partial<PullView> = {}): PullView {
  return {
    id: VIEW,
    loading: false,
    acting: { kind: 'account', login: 'rozed-bot' },
    header: null,
    connection: { kind: 'live' },
    problem: null,
    shown: HEAD,
    newer: null,
    ...changes,
  };
}

/** The pull request while GitHub can't be reached. */
function pullOffline(): PullView {
  return pull({
    connection: { kind: 'offline', retryAt: null, cause: { kind: 'offline' }, error: 'down' },
  });
}

function tab(): PullTab {
  return { kind: 'pull', id: VIEW, owner: 'rozed-dev', repo: 'e2e', number: 94 };
}

/** The view's local copy has its head's changes start at `mergeBase`. */
function startsAt(mergeBase: string): void {
  said.copy = {
    kind: 'ready',
    head: HEAD,
    base: mergeBase,
    mergeBase,
    offline: false,
    folder: '/cache/e2e.git',
  } satisfies LocalState;
}

/** What numbers the fake diff's lines, as main is asked of them. */
const NUMBERED = { commit: HEAD, comparison: null, compareFrom: null, start: START };

/** One hunk from line 3: two unchanged, one deleted, two added, one unchanged. */
const IN_DIFF: Commentable = { kind: 'diff', hunks: [{ old: 2, new: 2, kinds: '  -++ ' }] };

function onLines(start: number | null, end: number): DraftPlaceRow {
  return {
    kind: 'thread',
    commit: HEAD,
    path: 'src/backoff.ts',
    lines: {
      start: start === null ? null : { side: 'RIGHT', number: start },
      end: { side: 'RIGHT', number: end },
    },
  };
}

/** A comment on line `end` of `src/backoff.ts`'s older side, at `HEAD`. */
function onOldLine(end: number): DraftPlaceRow {
  return {
    kind: 'thread',
    commit: HEAD,
    path: 'src/backoff.ts',
    lines: { start: null, end: { side: 'LEFT', number: end } },
  };
}

/** A comment on `src/backoff.ts` as a whole, at `HEAD`. */
function onTheFile(): DraftPlaceRow {
  return { kind: 'thread', commit: HEAD, path: 'src/backoff.ts', lines: null };
}

function row(place: DraftPlaceRow, text: string, changes: Partial<DraftRow> = {}): DraftRow {
  return {
    place,
    text,
    savedAt: 0,
    restored: false,
    sending: null,
    sent: null,
    sentAt: null,
    base: null,
    home: null,
    ...changes,
  };
}

/** What main was last asked to keep as a draft. */
function lastSaved(): unknown {
  return asked('comments.draft').at(-1);
}

/** The drafts `rows`, whose boxes were open as the tab went, which is back where the reader was. */
function wereOpen(...rows: DraftRow[]): DraftRow[] {
  openIn.state!.set(
    VIEW,
    rows.map(({ place }) => place),
  );
  return rows;
}

/** The requests that keep, drop or send what a box holds, each of which names its account. */
const OF_AN_ACCOUNT = new Set(
  ['draft', 'discard', 'send', 'editing', 'edit', 'resolve', 'remove', 'upload'].map(
    (request) => `comments.${request}`,
  ),
);

/**
 * The requests to `channel` made so far, without the account, which each that names one names as the
 * one the view acted as, nor the name each send has of its own, nor that no draft had moved.
 */
function asked(channel: string): unknown[] {
  const inputs = bridge.calls.filter(([name]) => name === channel).map(([, input]) => input);
  if (!OF_AN_ACCOUNT.has(channel)) return inputs;
  return inputs.map((input) => {
    expect(input).toMatchObject({ as: 'rozed-bot' });
    const named = Object.entries(input ?? {}).filter(([name]) => name !== 'as' && name !== 'send');
    return Object.fromEntries(named.filter(([name, value]) => name !== 'moves' || value !== 0));
  });
}

let views = 0;

/** Each box as it's drawn: the frame it'd get is where its state is read. */
const boxesSeen: Box[] = [];
/** How many times Lo's commands on `e` and `z a` ran, from the window's key listener. */
let commanded = 0;
let stopKeys: () => void = () => {};

// The window's registry and key listener, as they start before anything else listens for keys: a
// key one of Lo's commands takes goes no further than its `keydown`.
beforeAll(() => {
  const keys = defineCommands('test', {
    act: { label: 'Act', group: 'Review', keys: ['e'] },
    fold: { label: 'Fold', group: 'Review', keys: ['z a'] },
  });
  const handler = {
    run() {
      commanded += 1;
    },
  };
  const commands = commandsOf(keys).map((command) => ({ ...command, handler }));
  stopKeys = listen(window, createRegistry(commands, 'mac'));
});

afterAll(() => stopKeys());

frameWith((box) => {
  boxesSeen.push(box);
  return undefined;
});

beforeEach(() => {
  VIEW = `v${++views}`;
  said.pull = pull();
  said.run = undefined;
  said.screen = VIEW;
  said.timeline = false;
  startsAt(START);
  bridge.calls.length = 0;
  answers['comments.commentable'] = () => IN_DIFF;
  answers['comments.draft'] = () => undefined;
  answers['comments.discard'] = () => undefined;
  overview.blocks.clear();
  overview.has.clear();
  overview.onScreen = true;
  threadsShow.mode = 'between';
  Object.assign(elsewhere, { asked: [], can: true, shown: undefined });
  trees.slow = false;
  // The window makes each text's tree once: the next test asks for its own.
  for (const end of trees.ends) end();
  trees.ends.clear();
  drawnInSight = true;
});

afterEach(() => {
  keepBoxesOf(new Set());
  // A box still waiting to save what was typed in it saves nothing into the tests after.
  for (const box of boxesSeen.splice(0)) box.dropSave();
  vi.useRealTimers();
});

describe('opening a box', () => {
  test('`c` on a line of the diff opens a focused box under it, where GitHub puts the thread', async () => {
    const { drawn } = fakeDiff();
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.at).toEqual({ file: 'f0', side: 'new', line: 5 });
    expect(drawn[0]!.options).toEqual({ focus: true, name: expect.any(String) });
    expect(asked('comments.commentable')).toEqual([
      { id: VIEW, on: NUMBERED, path: 'src/backoff.ts', previous: null },
    ]);
  });

  test('`c` opens it before main says which lines take a comment, on those the diff shows in the pull request’s hunks', async () => {
    const { drawn } = fakeDiff();
    hunksIn([{ old: 2, new: 2, kinds: '  -++ ' }]);
    const say: ((answer: Commentable) => void)[] = [];
    answers['comments.commentable'] = () =>
      new Promise<Commentable>((resolve) => {
        say.push(resolve);
      });
    void comment(tab(), atLine(5), 'review');
    // In the same turn as the key, so the next one is the box's.
    expect(drawn.map((each) => each.at)).toEqual([{ file: 'f0', side: 'new', line: 5 }]);
    expect(boxIn(drawn[0]!).state.place).toEqual(onLines(null, 5));
    // Lines outside the hunks say so in the same turn too. Main has GitHub's own patch: where that
    // has one of them, its box opens after all, but only while the reader has done nothing since.
    const early = comment(tab(), atLine(30), 'review');
    expect(notice()?.title).toBe(NOT_IN_DIFF);
    window.dispatchEvent(new Event('wheel'));
    const outside = comment(tab(), atLine(40), 'review');
    say[0]!({ kind: 'diff', hunks: [{ old: 2, new: 2, kinds: ' '.repeat(50) }] });
    await Promise.all([early, outside]);
    expect(drawn.slice(1).map((each) => each.at)).toEqual([{ file: 'f0', side: 'new', line: 40 }]);
    expect(notice()).toBeUndefined();
    expect(boxIn(drawn[0]!).state.refusal).toBeUndefined();
  });

  test('`c` or `C` on the line of an open box fills its button as it would a new one’s', async () => {
    const { drawn } = fakeDiff();
    await comment(tab(), atLine(5), 'now');
    const box = boxIn(drawn[0]!);
    expect(box.state.primary).toBe('now');
    await comment(tab(), atLine(5), 'review');
    expect(box.state.primary).toBe('review');
    // A range ending there, open on the line, too.
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', from: 3, to: 6 } }, 'now');
    await comment(tab(), atLine(6), 'review');
    expect(drawn).toHaveLength(2);
    expect(boxIn(drawn[1]!).state.primary).toBe('review');
  });

  test('a box opened before main says it takes no comment there says so, and offers the file', async () => {
    const { drawn } = fakeDiff();
    hunksIn([{ old: 2, new: 2, kinds: '  -++ ' }]);
    answers['comments.commentable'] = (): Commentable => ({
      kind: 'diff',
      hunks: [{ old: 0, new: 0, kinds: '+' }],
    });
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
    const box = boxIn(drawn[0]!);
    drawn[0]!.on.change('Mine');
    await vi.waitFor(() => expect(box.state.refusal).toEqual({ kind: 'notInDiff' }));
    expect(offersOf(box.state)).toContain('onFile');
    expect(box.state.text).toBe('Mine');
  });

  describe('once the diff starts elsewhere, at the same head', () => {
    /** What the file's lines from 10 are from each start: line 12 is removed from `START` alone. */
    const fromLayer: Commentable = { kind: 'diff', hunks: [{ old: 9, new: 9, kinds: ' +  ' }] };
    const fromStart: Commentable = { kind: 'diff', hunks: [{ old: 9, new: 9, kinds: '  -+ ' }] };
    const removed: LineTarget = { kind: 'line', at: { file: 'f0', side: 'old', line: 12 } };

    test.each([
      ['a stack’s layer shows the layers below it too', LAYER],
      ['its base branch changed', null],
    ])('`c` on a removed line is on that line, as %s', async (_, compareFrom) => {
      const { drawn, shown } = fakeDiff();
      Object.assign(shown, { compareFrom, start: LAYER });
      answers['comments.commentable'] = () => (shown.start === LAYER ? fromLayer : fromStart);
      await comment(tab(), atLine(13), 'review');
      shut(drawn[0]!, false);
      Object.assign(shown, { compareFrom: null, start: START });
      expect(linesTaken(VIEW, 'f0')).toBeUndefined();
      await comment(tab(), removed, 'review');
      expect(drawn).toHaveLength(2);
      expect(boxIn(drawn[1]!).state.place).toEqual(onOldLine(12));
    });

    test('first drawn from GitHub’s files, then the local copy’s, the next takes a comment on its own lines, and an empty box goes to its line', async () => {
      const fromGithub = { kind: 'diff', hunks: [{ old: 9, new: 9, kinds: ' -  ' }] };
      const first = fakeDiff();
      first.shown.start = null;
      answers['comments.commentable'] = (input) => {
        const start: unknown = Reflect.get(Object(Reflect.get(Object(input), 'on')), 'start');
        return start === LAYER ? fromStart : fromGithub;
      };
      answers['comments.numbered'] = () => foundAt(onOldLine(14), LAYER);
      hunksIn(fromGithub.hunks);
      await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'old', line: 11 } }, 'review');
      const box = boxIn(first.drawn[0]!);
      // The local copy's files, in place of GitHub's, say where they start.
      first.shown.start = START;
      const next = fakeDiff();
      next.shown.start = LAYER;
      takenDown(box, first.drawn[0]!.composer);
      restore(VIEW);
      await vi.waitFor(() => expect(next.drawn).toHaveLength(1));
      const on = { ...NUMBERED, start: null };
      expect(asked('comments.numbered')).toEqual([{ id: VIEW, place: onOldLine(11), on }]);
      expect(next.drawn[0]!.at).toEqual({ file: 'f0', side: 'old', line: 14 });
      expect(box.state.place).toEqual(onOldLine(14));
      hunksIn([{ old: 9, new: 9, kinds: '  -+ ' }]);
      await comment(tab(), removed, 'review');
      expect(boxIn(next.drawn[1]!).state.place).toEqual(onOldLine(12));
      expect(asked('comments.commentable').at(-1)).toEqual({
        id: VIEW,
        on: { ...NUMBERED, start: LAYER },
        path: 'src/backoff.ts',
        previous: null,
      });
    });

    test('what main answers of the start before says nothing', async () => {
      const { drawn, shown } = fakeDiff();
      shown.start = LAYER;
      const says: ((answer: Commentable) => void)[] = [];
      answers['comments.commentable'] = () =>
        new Promise<Commentable>((resolve) => {
          says.push(resolve);
        });
      // Its lines aren't in, so it waits for main; and with them in, a box opens before main says.
      const waits = comment(tab(), removed, 'review');
      hunksIn([{ old: 2, new: 2, kinds: '  -++ ' }]);
      void comment(tab(), atLine(5), 'review');
      expect(drawn).toHaveLength(1);
      shown.start = START;
      for (const say of says) say(fromLayer);
      await waits;
      expect(drawn).toHaveLength(1);
      expect(boxIn(drawn[0]!).state.refusal).toBeUndefined();
    });

    test('while the diff is GitHub’s files, the patch they’re drawn from says, and main isn’t asked', async () => {
      const { drawn, shown } = fakeDiff();
      shown.start = null;
      hunksIn([{ old: 9, new: 9, kinds: '  -+ ' }]);
      // The local copy has them start elsewhere by now, as after a changed base.
      startsAt(LAYER);
      answers['comments.commentable'] = () => fromLayer;
      expect(linesTaken(VIEW, 'f0')).toBeDefined();
      await comment(tab(), removed, 'review');
      await relined();
      const box = boxIn(drawn[0]!);
      expect(box.state).toMatchObject({ place: onOldLine(12), refusal: undefined });
      expect(asked('comments.commentable')).toEqual([]);
      drawn[0]!.composer.replace(0, 0, 'Why?');
      box.saveNow();
      const on = { ...NUMBERED, start: null };
      expect(asked('comments.draft').at(-1)).toMatchObject({ place: onOldLine(12), on });
    });

    test.each<[string, NonNullable<ReturnType<WritingDiff['hunks']>> | undefined, string]>([
      ['has no such line in its patch', [{ old: 30, new: 30, kinds: ' -+ ' }], NOT_IN_DIFF],
      ['came without its patch', undefined, NO_LINES],
    ])('a file of GitHub’s that %s says why, and offers the file', async (_, rows, why) => {
      const { drawn, shown } = fakeDiff();
      shown.start = null;
      if (rows) hunksIn(rows);
      answers['comments.commentable'] = () => ({ kind: 'unknown' });
      await comment(tab(), removed, 'review');
      expect(drawn).toEqual([]);
      expect(notice()?.title).toBe(why);
      expect(takeOffer(tab())).toBe(true);
      await vi.waitFor(() => expect(drawn.map((each) => each.at)).toEqual([{ file: 'f0' }]));
      await relined();
      expect(boxIn(drawn[0]!).state).toMatchObject({ place: onTheFile(), refusal: undefined });
    });
  });

  test('`v` then `c` opens it under the range’s last line; `c` on a header, on the file', async () => {
    const { drawn } = fakeDiff();
    await comment(
      tab(),
      { kind: 'line', at: { file: 'f0', side: 'new', from: 6, to: 4 } },
      'review',
    );
    await comment(tab(), { kind: 'header', file: 'f0', side: 'old' }, 'now');
    expect(drawn.map((each) => each.at)).toEqual([
      { file: 'f0', side: 'new', from: 4, to: 6 },
      { file: 'f0' },
    ]);
  });

  test('a line GitHub takes no comment on says so, and then `⏎` comments on the file', async () => {
    const { drawn, vim } = fakeDiff();
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 40 } }, 'review');
    expect(drawn).toEqual([]);
    expect(notice()?.title).toBe(NOT_IN_DIFF);
    expect(takeOffer(tab())).toBe(true);
    await vi.waitFor(() => expect(drawn.map((each) => each.at)).toEqual([{ file: 'f0' }]));
    // Once taken, `⏎` is Vim's again.
    expect(takeOffer(tab())).toBe(false);
    expect(vim).not.toHaveBeenCalled();
  });

  test('a file whose lines Lo couldn’t read says so, `⏎` comments on the file, and it asks again', async () => {
    const { drawn } = fakeDiff();
    answers['comments.commentable'] = () => ({ kind: 'unknown' });
    const line = { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } } as const;
    await comment(tab(), line, 'review');
    expect(drawn).toEqual([]);
    expect(notice()?.title).toBe(NO_LINES);
    expect(takeOffer(tab())).toBe(true);
    await vi.waitFor(() => expect(drawn.map((each) => each.at)).toEqual([{ file: 'f0' }]));
    // Main can tell now: the line takes its comment.
    await relined();
    answers['comments.commentable'] = () => IN_DIFF;
    await comment(tab(), line, 'review');
    expect(drawn.map((each) => each.at)).toEqual([
      { file: 'f0' },
      { file: 'f0', side: 'new', line: 5 },
    ]);
  });

  test('`s` opens the lines in a suggestion block; on the older side it refuses', async () => {
    const { drawn } = fakeDiff();
    await comment(
      tab(),
      { kind: 'line', at: { file: 'f0', side: 'new', from: 4, to: 5 } },
      'review',
      true,
    );
    expect(drawn[0]!.composer.text).toBe('```suggestion\nline 4\nline 5\n```');
    await comment(
      tab(),
      { kind: 'line', at: { file: 'f0', side: 'old', line: 5 } },
      'review',
      true,
    );
    expect(notice()?.title).toBe(NEW_SIDE_ONLY);
    expect(drawn).toHaveLength(1);
  });

  test('a view acting as nobody, or a run of layers, can’t write', () => {
    expect(canWrite(VIEW)).toBe(true);
    said.pull = pull({ acting: { kind: 'anonymous' } });
    expect(canWrite(VIEW)).toBe('Sign in to comment');
    said.pull = pull();
    said.run = { layers: [1, 2] };
    expect(canWrite(VIEW)).toBe('Show a single layer to comment');
  });
});

/** What main was asked to keep of drafts: as whom, and the text. */
function saved(): unknown[] {
  return bridge.calls
    .filter(([channel]) => channel === 'comments.draft')
    .map(([, input]) => Object.entries(input ?? {}))
    .map((entries) => ['as', 'text'].map((name) => entries.find(([key]) => key === name)?.[1]));
}

/** Main refuses to save drafts, as while its database can't be written, or takes them again. */
function refusing(is: boolean): void {
  answers['comments.draft'] = () => {
    if (is) throw new IpcError('failed', 'The database is locked.');
  };
}

/** The view's repo is switched back to rozed-bot, whose drafts main has as `drafts`. */
function switchedBack(drafts: DraftRow[]): void {
  leaveBoxes(VIEW);
  said.pull = pull();
  takeDrafts({ id: VIEW, login: 'rozed-bot', drafts });
}

describe('a switch of the repo’s account', () => {
  const ELLE = { acting: { kind: 'account', login: 'elle-kzn' } } as const;

  /** The view's repo is switched to elle-kzn, as main says it. */
  function switched(): void {
    leaveBoxes(VIEW);
    said.pull = pull(ELLE);
    takeEarlyDrafts(VIEW);
  }

  test('closes its boxes, each with its text kept as the draft of the account that wrote it', async () => {
    const { drawn } = fakeDiff();
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
    const box = boxIn(drawn[0]!);
    drawn[0]!.on.change('Mine');
    expect(draftsIn(VIEW)).toBe(1);
    switched();
    expect(drawn[0]!.composer.closed).toBe('dismiss');
    expect(saved()).toEqual([['rozed-bot', 'Mine']]);
    expect(draftsIn(VIEW)).toBe(0);
    // Nothing of it goes as the other: the box is gone, and sends nothing.
    await send(box, 'now');
    expect(bridge.calls.filter(([channel]) => channel === 'comments.send')).toEqual([]);
    // A box opened there since is the other's, with a draft of its own.
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
    expect(drawn[1]!.composer.text).toBe('');
    expect(boxIn(drawn[1]!).login).toBe('elle-kzn');
    drawn[1]!.on.change('Hers');
    boxIn(drawn[1]!).saveNow();
    expect(saved().at(-1)).toEqual(['elle-kzn', 'Hers']);
  });

  test('brings each draft back where it was as the account that wrote it is switched back to', async () => {
    const { drawn, drafts } = fakeDiff();
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
    drawn[0]!.on.change('Mine');
    switched();
    takeDrafts({ id: VIEW, login: 'elle-kzn', drafts: [] });
    expect(drawn).toHaveLength(1);
    leaveBoxes(VIEW);
    said.pull = pull();
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [row(onLines(null, 5), 'Mine')] });
    await marked();
    expect(drafts.current).toMatchObject([{ words: 'line 5', shown: false }]);
    drafts.current[0]!.open();
    expect(drawn).toHaveLength(2);
    expect(drawn[1]!.at).toEqual({ file: 'f0', side: 'new', line: 5 });
    expect(drawn[1]!.composer.text).toBe('Mine');
    expect(boxIn(drawn[1]!).login).toBe('rozed-bot');
  });

  test.each([
    ['as the switch came', false],
    ['before it, and as it came', true],
  ])(
    'keeps what main refused to save %s, for its box as its account is back',
    async (_, before) => {
      vi.useFakeTimers();
      const logged = vi.spyOn(console, 'error').mockReturnValue();
      const { drawn, drafts } = fakeDiff();
      await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
      drawn[0]!.on.change('Mine');
      await vi.advanceTimersByTimeAsync(SAVE_AFTER);
      refusing(true);
      drawn[0]!.on.change('Mine, and what I typed since');
      if (before) await vi.advanceTimersByTimeAsync(SAVE_AFTER);
      switched();
      takeDrafts({ id: VIEW, login: 'elle-kzn', drafts: [] });
      await vi.advanceTimersByTimeAsync(0);
      expect(logged).toHaveBeenCalledTimes(before ? 2 : 1);
      logged.mockRestore();
      // A box of the other's there has none of it.
      await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
      expect(drawn[1]!.composer.text).toBe('');
      drawn[1]!.on.close(false);
      refusing(false);
      switchedBack([row(onLines(null, 5), 'Mine')]);
      await marked();
      drafts.current[0]!.open();
      expect(drawn[2]!.at).toEqual({ file: 'f0', side: 'new', line: 5 });
      expect(drawn[2]!.composer.text).toBe('Mine, and what I typed since');
      expect(boxIn(drawn[2]!).login).toBe('rozed-bot');
      await vi.advanceTimersByTimeAsync(SAVE_AFTER);
      expect(saved().at(-1)).toEqual(['rozed-bot', 'Mine, and what I typed since']);
      // Its box has it: nothing else asks main to save it.
      const made = saved().length;
      await vi.advanceTimersByTimeAsync(SAVE_AGAIN);
      expect(saved()).toHaveLength(made);
    },
  );

  test('saves as it closes a box what main refused to while it was open', async () => {
    const logged = vi.spyOn(console, 'error').mockReturnValue();
    vi.useFakeTimers();
    const { drawn } = fakeDiff();
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
    refusing(true);
    drawn[0]!.on.change('Mine');
    await vi.advanceTimersByTimeAsync(SAVE_AFTER);
    refusing(false);
    bridge.calls.length = 0;
    switched();
    expect(saved()).toEqual([['rozed-bot', 'Mine']]);
    // Main has it: it isn't asked again.
    await vi.advanceTimersByTimeAsync(SAVE_AGAIN);
    expect(saved()).toHaveLength(1);
    logged.mockRestore();
  });

  test('asks main again to save what it refused, as the account that wrote it, until it does', async () => {
    const logged = vi.spyOn(console, 'error').mockReturnValue();
    vi.useFakeTimers();
    const { drawn, drafts } = fakeDiff();
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
    refusing(true);
    drawn[0]!.on.change('Mine');
    switched();
    takeDrafts({ id: VIEW, login: 'elle-kzn', drafts: [] });
    await vi.advanceTimersByTimeAsync(SAVE_AGAIN);
    expect(saved()).toEqual([
      ['rozed-bot', 'Mine'],
      ['rozed-bot', 'Mine'],
    ]);
    // As the window goes, too.
    saveAll();
    expect(saved()).toHaveLength(3);
    refusing(false);
    await vi.advanceTimersByTimeAsync(SAVE_AGAIN);
    expect(saved()).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(SAVE_AGAIN);
    expect(saved()).toHaveLength(4);
    // What main has is what comes back.
    switchedBack([row(onLines(null, 5), 'Mine')]);
    await marked();
    drafts.current[0]!.open();
    expect(drawn.at(-1)!.composer.text).toBe('Mine');
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  test('puts what main refused to save in the timeline’s own box, drawn before main’s drafts came', async () => {
    const logged = vi.spyOn(console, 'error').mockReturnValue();
    vi.useFakeTimers();
    const place = { kind: 'conversation' } as const;
    const box = timelineBox(VIEW, place)!;
    knowPull(tab());
    refusing(true);
    void box.rewrite('Mine');
    switched();
    takeDrafts({ id: VIEW, login: 'elle-kzn', drafts: [] });
    await vi.advanceTimersByTimeAsync(0);
    leaveBoxes(VIEW);
    said.pull = pull();
    const back = timelineBox(VIEW, place)!;
    refusing(false);
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [] });
    expect(timelineBox(VIEW, place)).toBe(back);
    expect(back.state.text).toBe('Mine');
    logged.mockRestore();
  });

  test('saves nothing of a comment GitHub took since main refused to save it', async () => {
    const logged = vi.spyOn(console, 'error').mockReturnValue();
    vi.useFakeTimers();
    const { drawn } = fakeDiff();
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
    refusing(true);
    drawn[0]!.on.change('Mine');
    await vi.advanceTimersByTimeAsync(SAVE_AFTER);
    answers['comments.send'] = () => ({
      kind: 'sent',
      pending: false,
      joined: false,
      thread: 'T_1',
      landedOn: null,
    });
    const box = boxIn(drawn[0]!);
    await send(box, 'now');
    expect(box.state.landing).toBe(true);
    bridge.calls.length = 0;
    switched();
    await vi.advanceTimersByTimeAsync(SAVE_AGAIN);
    expect(saved()).toEqual([]);
    logged.mockRestore();
  });

  test('takes the new account’s drafts main said before the switch, and never the old one’s after it', async () => {
    const { drafts } = fakeDiff();
    takeDrafts({
      id: VIEW,
      login: 'elle-kzn',
      drafts: [row(onLines(null, 5), 'Hers', { restored: true })],
    });
    await marked();
    expect(drafts.current).toEqual([]);
    switched();
    await marked();
    expect(drafts.current.map(({ words }) => words)).toEqual(['line 5']);
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onLines(4, 6), 'Mine', { restored: true })],
    });
    await marked();
    expect(drafts.current.map(({ words }) => words)).toEqual(['line 5']);
  });

  test('says of a comment that waits for its file that it didn’t go, and keeps it as a draft with the file', async () => {
    const { sent, uploaded } = await sentUploading();
    expect(reviewWaits(outbox.get(VIEW))).toBe(true);
    switched();
    // The new account's review waits for nothing of the old one's.
    expect(reviewWaits(outbox.get(VIEW))).toBe(false);
    expect(notice()).toMatchObject({
      title: 'Couldn’t send the comment on #94',
      body: ACCOUNT_CHANGED,
      tone: 'danger',
    });
    // Its draft isn't this account's to open.
    expect(notice()?.action).toBeUndefined();
    uploaded();
    await sent;
    expect(asked('comments.send')).toEqual([]);
    await vi.waitFor(() => expect(saved().at(-1)).toEqual(['rozed-bot', `${SHOT}\nShip it?`]));
  });

  test('says of two that wait for their files, at once, that neither went', async () => {
    const { over } = await twoSentUploading();
    switched();
    expect(notice()).toMatchObject({
      title: 'Couldn’t send 2 comments on #94',
      body: ACCOUNT_CHANGED,
    });
    await over;
    expect(asked('comments.send')).toEqual([]);
  });

  test.each<[string, SendOutcome, string]>([
    [
      'is refused',
      { kind: 'refused', refusal: { kind: 'github', message: 'Validation failed' } },
      'Couldn’t send the comment on #94',
    ],
    ['has its answer lost', { kind: 'lost' }, 'Comment not confirmed on #94'],
  ])('a comment on its way that %s after it says so, with no button', async (_, outcome, title) => {
    const { box } = await opened();
    const { answer, done } = await sendLater(box);
    const before = notice();
    switched();
    expect(notice()).toBe(before);
    answer(outcome);
    await done;
    expect(notice()?.title).toBe(title);
    expect(notice()?.action).toBeUndefined();
  });

  test('leaves a comment whose answer was lost with the account that sent it, which has it once as it’s back', () => {
    const place = { kind: 'conversation' } as const;
    const lost = row(place, 'Ship it?', { sending: 'checking', sent: 'Ship it?' });
    knowPull(tab());
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [lost] });
    expect(onPull.get(VIEW)).toMatchObject([{ text: 'Ship it?', state: 'checking' }]);
    const box = boxNamed(onPull.get(VIEW)[0]!.key)!;
    // It stays with the account that wrote it, as any draft does.
    expect(draftsIn(VIEW)).toBe(1);
    switched();
    expect(notice()?.title).toBe('Comment not confirmed on #94');
    takeDrafts({ id: VIEW, login: 'elle-kzn', drafts: [] });
    expect(onPull.get(VIEW)).toEqual([]);
    expect(timelineBox(VIEW, place)!.state.text).toBe('');
    // What its box says late brings nothing back.
    box.set({ sending: 'sending' });
    expect(onPull.get(VIEW)).toEqual([]);
    leaveBoxes(VIEW);
    said.pull = pull();
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [lost] });
    expect(onPull.get(VIEW)).toMatchObject([{ text: 'Ship it?', state: 'checking' }]);
    // Found not to be on GitHub, its box has its text again.
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [{ ...lost, sending: 'notPosted' }] });
    expect(onPull.get(VIEW)).toEqual([]);
    expect(timelineBox(VIEW, place)!.state.text).toBe('Ship it?');
    expect(saved()).toEqual([]);
  });

  test('says of two whose answers were lost, at once, that neither is confirmed', () => {
    const lost = { sending: 'checking', sent: 'Ship it?' } as const;
    fakeDiff();
    knowPull(tab());
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [5, 6].map((line) => row(onLines(null, line), 'Ship it?', lost)),
    });
    switched();
    expect(notice()).toMatchObject({
      title: '2 comments not confirmed on #94',
      body: 'GitHub didn’t respond.',
      tone: 'warning',
    });
  });

  test('lets go of the draft of an edit as the account that started it, with no box of the other’s', () => {
    const edit = { kind: 'edit', thread: 'T1', comment: 'C1' } as const;
    switched();
    takeDrafts({ id: VIEW, login: 'elle-kzn', drafts: [row(edit, 'Hers', { base: 'Mine' })] });
    dropStartedEdit(VIEW, edit, 'rozed-bot');
    expect(
      bridge.calls.filter(([channel]) => channel === 'comments.discard').map(([, input]) => input),
    ).toEqual([{ id: VIEW, as: 'rozed-bot', place: edit, moves: 0 }]);
    expect(draftsIn(VIEW)).toBe(1);
  });

  test('leaves nothing to undo, nor a question to delete a comment', async () => {
    const { drawn } = fakeDiff();
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
    drawn[0]!.composer.replace(0, 0, 'Mine');
    act(boxIn(drawn[0]!), 'discard');
    expect(lastDiscarded()).toBeDefined();
    acts.setAsking({
      tab: tab(),
      as: 'rozed-bot',
      thread: null,
      comment: 'C1',
      body: 'Mine',
      pending: false,
      onlyComment: false,
    });
    acts.leaveAsking('another');
    expect(acts.deleteAsking()).toBeDefined();
    acts.leaveAsking(VIEW);
    switched();
    expect(lastDiscarded()).toBeUndefined();
    expect(acts.deleteAsking()).toBeUndefined();
  });

  test('sends nothing until its tab is read as the account', async () => {
    const { drawn } = fakeDiff();
    said.pull = pull({ ...ELLE, reading: true });
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
    const box = boxIn(drawn[0]!);
    drawn[0]!.on.change('Hers');
    await send(box, 'now');
    expect(bridge.calls.filter(([channel]) => channel === 'comments.send')).toEqual([]);
    said.pull = pull(ELLE);
    answers['comments.send'] = () => ({ kind: 'refused', refusal: { kind: 'signIn' } });
    await send(box, 'now');
    expect(bridge.calls.filter(([channel]) => channel === 'comments.send')).toHaveLength(1);
  });
});

/** The first box of `drawn`, and what it says to it. */
function inDiff(drawn: readonly Drawn[]): { box: Box; on: ComposerEvents } {
  return { box: boxIn(drawn[0]!), on: drawn[0]!.on };
}

/** Box `box` has focus, as its frame says, and what it notes for the window's next page is noted. */
async function writesIn(box: Box): Promise<void> {
  box.set({ focused: true });
  await Promise.resolve();
}

/**
 * The window's next page, as this one goes in a crash: none of its boxes are here, `drafts` is what main
 * has of them, and `typed` is typed before the page has heard so.
 */
async function crash(drafts: DraftRow[], typed = ''): Promise<void> {
  const next = { id: VIEW, login: 'rozed-bot', drafts };
  goOnWriting();
  keepBoxesOf(new Set());
  diff.current = undefined;
  overview.blocks.clear();
  answers['comments.currentDrafts'] = () => next;
  answers['comments.current'] = () => ({});
  goOnInBox();
  for (const key of typed) press(key);
  await marked();
}

describe('the box being written in as the window crashes', () => {
  afterEach(() => {
    sessionStorage.clear();
    window.dispatchEvent(new MouseEvent('mousedown'));
  });

  test.each(['between', 'beside'] as const)(
    'opens again on its lines with focus, and what’s typed meanwhile, threads %s lines',
    async (mode) => {
      threadsShow.mode = mode;
      const { drawn: before } = fakeDiff();
      await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
      before[0]!.on.change('Retry');
      await writesIn(boxIn(before[0]!));
      const ran = commanded;
      const place = onLines(null, 5);
      await crash([row(place, 'Retry'), row(onLines(null, 6), 'Another')], ' lee');
      expect(commanded).toBe(ran);
      let ready = false;
      const { drawn } = fakeDiff(() => !ready);
      restore(VIEW);
      expect(drawn).toEqual([]);
      press('e');
      ready = true;
      restore(VIEW);
      const [box] = drawn.filter(({ composer }) => composer.focused > 0);
      expect(box).toMatchObject({ at: { file: 'f0', side: 'new', line: 5 } });
      expect(box!.composer.text).toBe('Retry leee');
      expect(commanded).toBe(ran);
      // The other, closed, is its mark.
      expect(drawn).toHaveLength(1);
    },
  );

  test('opens empty where nothing typed in it was saved, on its main button’s terms', async () => {
    const { drawn: before } = fakeDiff();
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'now');
    await writesIn(boxIn(before[0]!));
    await crash([], 'the');
    const { drawn } = fakeDiff();
    restore(VIEW);
    expect(drawn.map(({ composer }) => composer.text)).toEqual(['the']);
    expect(boxIn(drawn[0]!).state.primary).toBe('now');
  });

  test('has main asked for the drafts only once it’s known whose view it is, so one on its way is drawn as that one’s', async () => {
    const { drawn } = fakeDiff();
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
    await writesIn(boxIn(drawn[0]!));
    said.pull = undefined;
    await crash([]);
    expect(asked('comments.currentDrafts')).toEqual([]);
  });

  test('opens on its code block as that’s drawn', async () => {
    threadsShow.mode = 'beside';
    const { drawn: before, writing } = fakeBlock();
    await onBlockLine(writing, 5);
    await writesIn(boxIn(before[0]!));
    // The next page has yet to hear of the overview as it has the draft.
    const key = blockKey(OLDER, PATH, 3, 9);
    overview.has.set(key, 'unknown');
    await crash([row(onLines(null, 5), 'Kept', { home: blockHome(5) })], ' on');
    overview.has.set(key, true);
    reopenAll();
    const { drawn, writing: again } = fakeBlock();
    restoreBlock(again);
    await marked();
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.composer).toMatchObject({ text: 'Kept on', focused: 1 });
  });

  test('opens in its thread once the threads are here', async () => {
    const { drawn: before, writing } = withThreads(threadRow('t1', 5));
    openAt(VIEW, writing, { kind: 'diff' }, { kind: 'reply', thread: 't1' }, 'review');
    await writesIn(boxIn(before[0]!));
    await crash([], 'so');
    const { drawn } = fakeDiff();
    restore(VIEW);
    expect(drawn.map(({ at, composer }) => [at, composer.text])).toEqual([
      [{ thread: 't1' }, 'so'],
    ]);
  });

  test('takes focus at the timeline’s end, its draft in it before what’s typed', async () => {
    said.timeline = true;
    const place: DraftPlaceRow = { kind: 'conversation' };
    const drawBox = () => {
      const box = timelineBox(VIEW, place)!;
      const composer = composerOf(
        box.state.text,
        timelineEvents(box, () => {}),
      );
      drawnInTimeline(box, composer, () => {});
      return { box, composer };
    };
    const { box } = drawBox();
    await writesIn(box);
    await crash([row(place, 'Ship')], ' it');
    expect(drawBox().composer).toMatchObject({ text: 'Ship it', focused: 1 });
  });

  test.each(['diff', 'timeline'] as const)(
    'sends nothing pressed in the %s’s box until it’s been back a moment',
    async (drawnIn) => {
      const clock = vi.spyOn(Event.prototype, 'timeStamp', 'get').mockReturnValue(1_000);
      onTestFinished(() => clock.mockRestore());
      const inTimeline = () => {
        const box = timelineBox(VIEW, { kind: 'conversation' })!;
        const on = timelineEvents(box, () => {});
        drawnInTimeline(box, composerOf(box.state.text, on), () => {});
        return { box, on };
      };
      const { drawn: before } = fakeDiff();
      said.timeline = drawnIn === 'timeline';
      if (drawnIn === 'diff') {
        await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'now');
      }
      const { box, on } = drawnIn === 'timeline' ? inTimeline() : inDiff(before);
      answers['comments.send'] = () => ({ kind: 'refused', refusal: { kind: 'signIn' } });
      // Opened by the reader, it sends as soon as they ask.
      on.change('Ship');
      on.submit('main');
      await vi.waitFor(() => expect(box.state.refusal).toEqual({ kind: 'signIn' }));
      expect(asked('comments.send')).toHaveLength(1);
      await writesIn(box);
      await crash([row(box.state.place, 'Ship')]);
      const { drawn } = fakeDiff();
      if (drawnIn === 'diff') restore(VIEW);
      const back = drawnIn === 'timeline' ? inTimeline() : inDiff(drawn);
      for (const ms of [10, 340]) {
        clock.mockReturnValue(1_000 + ms);
        back.on.submit('main');
        back.on.submit('other');
      }
      await marked();
      expect(asked('comments.send')).toHaveLength(1);
      clock.mockReturnValue(1_360);
      back.on.submit('main');
      await vi.waitFor(() => expect(asked('comments.send')).toHaveLength(2));
    },
  );

  test('leaves letters doing nothing until they stop, where its line has gone, its words kept', async () => {
    const { drawn: before } = fakeDiff();
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
    await writesIn(boxIn(before[0]!));
    await crash([row(onLines(null, 5), 'Retry')]);
    const { drawn, shown } = fakeDiff();
    shown.at = NEWER;
    restore(VIEW);
    expect(drawn).toEqual([]);
    await marked();
    expect(keptAway.get(VIEW)).toHaveLength(1);
    const ran = commanded;
    press('e');
    expect(commanded).toBe(ran);
    // It's no longer waited for, and the page after has none to open.
    await marked();
    expect(sessionStorage.getItem('lo.writing')).toBe('{}');
  });

  test('is no box the reader has closed, or left the timeline’s for', async () => {
    const { drawn } = fakeDiff();
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
    await writesIn(boxIn(drawn[0]!));
    drawn[0]!.on.change('Retry');
    shut(drawn[0]!, true);
    await marked();
    said.timeline = true;
    const box = timelineBox(VIEW, { kind: 'conversation' })!;
    drawnInTimeline(
      box,
      composerOf(
        '',
        timelineEvents(box, () => {}),
      ),
      () => {},
    );
    await writesIn(box);
    box.blurred(document.body);
    await marked();
    const ran = commanded;
    await crash([row(onLines(null, 5), 'Retry')], 'e');
    expect(commanded).toBe(ran + 1);
  });
});

/** Box `box`, which says `on` what's done in it, is written in, with `text` in it. */
async function writesAs(box: Box, on: ComposerEvents, text: string): Promise<void> {
  on.change(text);
  await writesIn(box);
}

/** A draft main has kept since before Lo quit, `text` at `place`. */
const stored = (place: DraftPlaceRow, text: string) => [row(place, text, { restored: true })];

/** Draws box `box` in the timeline. */
function drawIn(box: Box) {
  const on = timelineEvents(box, () => {});
  const composer = composerOf(box.state.text, on);
  drawnInTimeline(box, composer, () => {});
  return { on, composer };
}

/**
 * Lo starts again, its tab back where the reader was: main has `drafts`, and `typed` is typed, and
 * `done` after it, before the window has heard so.
 */
async function restart(drafts: DraftRow[], typed = '', done?: Event): Promise<void> {
  sessionStorage.clear();
  goOnWriting();
  keepBoxesOf(new Set());
  diff.current = undefined;
  overview.blocks.clear();
  const next = { id: VIEW, login: 'rozed-bot', drafts };
  answers['comments.currentDrafts'] = () => next;
  answers['comments.current'] = () => ({});
  focusAgainIn(VIEW);
  for (const key of typed) press(key);
  if (done) window.dispatchEvent(done);
  await marked();
  takeDrafts(next);
  await marked();
}

describe('the box being written in as Lo quits', () => {
  const LINE = { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } } as const;
  /** Whether Lo is the app in front. */
  let inFront = true;

  beforeEach(() => {
    inFront = true;
    const focus = vi.spyOn(document, 'hasFocus').mockImplementation(() => inFront);
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [] });
    return () => {
      focus.mockRestore();
      window.dispatchEvent(new MouseEvent('mousedown'));
    };
  });

  test.each(['between', 'beside'] as const)(
    'has the keyboard as it opens again, and what’s typed until then, threads %s lines',
    async (mode) => {
      threadsShow.mode = mode;
      const { drawn: before } = fakeDiff();
      await comment(tab(), LINE, 'review');
      await writesAs(boxIn(before[0]!), before[0]!.on, 'Half a w');
      const ran = commanded;
      await restart(stored(onLines(null, 5), 'Half a w'), 'e');
      const { drawn } = fakeDiff();
      restore(VIEW);
      expect(drawn.map(({ composer }) => [composer.text, composer.focused])).toEqual([
        ['Half a we', 1],
      ]);
      expect(commanded).toBe(ran);
      // Nothing pressed for what was there before sends it.
      drawn[0]!.on.submit('main');
      expect(asked('comments.send')).toEqual([]);
    },
  );

  describe.each([
    ['a click', () => new MouseEvent('mousedown')],
    ['the wheel', () => new WheelEvent('wheel')],
    ['a chord', () => new KeyboardEvent('keydown', { key: 'k', metaKey: true, cancelable: true })],
  ])('after %s', (_, event) => {
    test.each([
      ['before its draft is here', true],
      ['before it’s drawn', false],
    ])('opens without the keyboard, and letters are commands again: %s', async (_when, soon) => {
      threadsShow.mode = 'beside';
      const { drawn: before } = fakeDiff();
      await comment(tab(), LINE, 'review');
      await writesAs(boxIn(before[0]!), before[0]!.on, 'Half a w');
      await restart(stored(onLines(null, 5), 'Half a w'), '', soon ? event() : undefined);
      if (!soon) window.dispatchEvent(event());
      const ran = commanded;
      press('e');
      expect(commanded).toBe(ran + 1);
      const { drawn } = fakeDiff();
      restore(VIEW);
      expect(drawn.map(({ composer }) => [composer.text, composer.focused])).toEqual([
        ['Half a w', 0],
      ]);
    });
  });

  test('opens without the keyboard where that had left it, and has it where another app had', async () => {
    const field = document.createElement('input');
    document.body.append(field);
    onTestFinished(() => field.remove());
    const again = async () => {
      await restart(stored(onLines(null, 5), 'Half a w'));
      const { drawn } = fakeDiff();
      restore(VIEW);
      return drawn[0]!;
    };
    const { drawn: first } = fakeDiff();
    await comment(tab(), LINE, 'review');
    await writesAs(boxIn(first[0]!), first[0]!.on, 'Half a w');
    inFront = false;
    boxIn(first[0]!).blurred(null);
    await marked();
    inFront = true;
    const second = await again();
    expect(second.composer.focused).toBe(1);
    boxIn(second).blurred(field);
    await marked();
    expect((await again()).composer.focused).toBe(0);
  });

  test('is a reply in its thread, once the threads are here', async () => {
    const { drawn: before, writing } = withThreads(threadRow('t1', 5));
    const place = { kind: 'reply', thread: 't1' } as const;
    openAt(VIEW, writing, { kind: 'diff' }, place, 'review');
    await writesAs(boxIn(before[0]!), before[0]!.on, 'So do');
    await restart(stored(place, 'So do'), ' I');
    const { drawn } = fakeDiff();
    restore(VIEW);
    expect(drawn).toMatchObject([
      { at: { thread: 't1' }, composer: { text: 'So do I', focused: 1 } },
    ]);
  });

  test.each([
    ['the one at the timeline’s end', { kind: 'conversation' }],
    ['an edit in the timeline', { kind: 'edit', thread: null, comment: 'C1' }],
  ] as const)('is %s', async (_, place) => {
    said.timeline = true;
    const ends = place.kind === 'conversation';
    const box = ends ? timelineBox(VIEW, place)! : openInTimeline(VIEW, place, 'Shop');
    await writesAs(box, drawIn(box).on, 'Ship');
    await restart(stored(place, 'Ship'), ' it');
    const { own, edits } = timelineBoxes.get(VIEW);
    const { composer } = drawIn((ends ? own : edits.get('C1'))!);
    expect(composer).toMatchObject({ text: 'Ship it', focused: 1 });
  });
});

describe('drafts', () => {
  test('one written before its view was known to act as anyone is the account’s it first acts as, and no other’s', async () => {
    said.pull = undefined;
    const box = timelineBox(VIEW, { kind: 'conversation' })!;
    expect(box.login).toBeUndefined();
    said.pull = pull();
    expect(box.login).toBe('rozed-bot');
    said.pull = pull({ acting: { kind: 'account', login: 'elle-kzn' } });
    expect(box.login).toBe('rozed-bot');
    box.set({ text: 'Mine' });
    answers['comments.send'] = () => ({ kind: 'refused', refusal: { kind: 'signIn' } });
    await send(box, 'now');
    expect(asked('comments.send')).toMatchObject([{ id: VIEW, text: 'Mine' }]);
  });

  test('typing saves 300 ms after it stops; Esc Esc saves at once and keeps the box shut', async () => {
    vi.useFakeTimers();
    const { drawn } = fakeDiff();
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
    const { on } = drawn[0]!;
    on.change('Hel');
    on.change('Hello');
    vi.advanceTimersByTime(SAVE_AFTER - 1);
    expect(asked('comments.draft')).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(asked('comments.draft')).toEqual([
      { id: VIEW, place: onLines(null, 5), text: 'Hello', home: null },
    ]);
    on.change('Hello there');
    on.close(true);
    expect(asked('comments.draft')).toHaveLength(2);
    restore(VIEW);
    expect(drawn).toHaveLength(1);
  });

  test('a box closed with nothing in it takes its draft with it', async () => {
    const { drawn } = fakeDiff();
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
    drawn[0]!.on.close(false);
    expect(asked('comments.draft')).toEqual([
      { id: VIEW, place: onLines(null, 5), text: '', home: null },
    ]);
  });

  describe('a suggestion nobody has changed', () => {
    const SUGGESTED = '```suggestion\nline 4\nline 5\n```';
    const place = onLines(4, 5);

    test('is no draft: closed, it leaves no mark, and main keeps nothing of it', async () => {
      const { drawn, drafts } = await openOn(4, 5, true);
      expect(drawn.composer.text).toBe(SUGGESTED);
      const box = boxIn(drawn);
      box.saveNow();
      // Open, main has it, to move it with its lines, and knows it's what it started from.
      expect(asked('comments.draft')).toEqual([
        { id: VIEW, place, text: SUGGESTED, home: null, base: SUGGESTED },
      ]);
      expect(draftsIn(VIEW)).toBe(0);
      shut(drawn, true);
      await marked();
      expect(drafts.current).toEqual([]);
      expect(hasBox(VIEW, place)).toBe(false);
      expect(asked('comments.draft').at(-1)).toEqual({ id: VIEW, place, text: '', home: null });
      expect(lastDiscarded()).toBeUndefined();
    });

    test('is a draft while there’s a word of the reader’s in it', async () => {
      const { drawn, drafts } = await openOn(4, 5, true);
      drawn.composer.replace(0, 0, 'Shorter:\n');
      expect(draftsIn(VIEW)).toBe(1);
      drawn.composer.replace(0, 'Shorter:\n'.length, '');
      expect(draftsIn(VIEW)).toBe(0);
      drawn.composer.replace(0, 0, 'Shorter:\n');
      shut(drawn, true);
      await marked();
      expect(drafts.current).toHaveLength(1);
      expect(hasBox(VIEW, place)).toBe(true);
    });

    test('is none where a push moved its lines', async () => {
      const { drawn } = await openOn(4, 5, true);
      const to = { ...onLines(6, 7), commit: NEWER };
      takeDrafts({
        id: VIEW,
        login: 'rozed-bot',
        drafts: [row(to, SUGGESTED, { base: SUGGESTED })],
        moved: [{ from: place, to }],
      });
      expect(hasBox(VIEW, to)).toBe(true);
      expect(draftsIn(VIEW)).toBe(0);
      shut(drawn, true);
      expect(hasBox(VIEW, to)).toBe(false);
    });

    test('is none after `s` again on the lines, whose block goes in it twice', async () => {
      const { drawn } = await openOn(4, 5, true);
      await comment(
        tab(),
        { kind: 'line', at: { file: 'f0', side: 'new', from: 4, to: 5 } },
        'review',
        true,
      );
      expect(drawn.composer.text).toBe(`${SUGGESTED}\n\n${SUGGESTED}`);
      expect(draftsIn(VIEW)).toBe(0);
    });

    type Opened = Awaited<ReturnType<typeof openOn>>;

    test.each<[string, (sending: () => Promise<void>, made: Opened) => Promise<void>]>([
      [
        'Lo is offline by the time its text is drawn',
        async (sending) => {
          trees.slow = true;
          const sent = sending();
          said.pull = pullOffline();
          await sent;
        },
      ],
      [
        'Lo is offline by the time main has said which lines take it',
        async (sending, { shown, target }) => {
          let says: ((taken: Commentable) => void) | undefined;
          answers['comments.commentable'] = () =>
            new Promise<Commentable>((resolve) => (says = resolve));
          shown.start = LAYER;
          void changingLines('lineBelow').run(target);
          const sent = sending();
          said.pull = pullOffline();
          await vi.waitFor(() => expect(says).toBeDefined());
          says!(IN_DIFF);
          await sent;
        },
      ],
      [
        'main still has one on its way',
        async (sending) => {
          answers['comments.send'] = () => ({ kind: 'refused', refusal: { kind: 'busy' } });
          await sending();
        },
      ],
      [
        'main can’t tell whether the last one went',
        async (sending) => {
          answers['comments.send'] = () => ({ kind: 'refused', refusal: { kind: 'unconfirmed' } });
          await sending();
        },
      ],
    ])('is the reader’s from the press, though it doesn’t go, as %s', async (_, sendIn) => {
      const made = await openOn(4, 5, true);
      const box = boxIn(made.drawn);
      box.saveNow();
      bridge.calls.length = 0;
      await sendIn(() => send(box, 'review'), made);
      // Main has it as theirs before anything else, so Lo starting again keeps it.
      expect(asked('comments.draft')[0]).toEqual({ id: VIEW, place, text: SUGGESTED, home: null });
      expect(asked('comments.draft')).not.toContainEqual(
        expect.objectContaining({ base: expect.any(String) }),
      );
      expect(draftsIn(VIEW)).toBe(1);
      const { place: goes, text } = box.state;
      shut(made.drawn, true);
      expect(hasBox(VIEW, goes)).toBe(true);
      expect(asked('comments.draft')).not.toContainEqual(
        expect.objectContaining({ place: goes, text: '' }),
      );
      expect(box.state.text).toBe(text);
    });

    test('is the reader’s still once they’ve taken it back as it waits for a file, though only its block is left', async () => {
      answers['comments.attachable'] = () => ({ kind: 'open', login: 'rozed-bot' });
      answers['comments.upload'] = () => new Promise<UploadOutcome>(() => undefined);
      answers['comments.cancelUpload'] = () => undefined;
      const { drawn } = await openOn(4, 5, true);
      const box = boxIn(drawn);
      drawn.composer.insert = (text) => drawn.composer.replace(0, 0, `${text}\n`);
      drawn.on.files?.([png()]);
      await vi.waitFor(() => expect(box.state.text).not.toBe(SUGGESTED));
      const sent = send(box, 'review');
      expect(asked('comments.draft').at(-1)).toMatchObject({ waits: 'review' });
      expect(takeBack(VIEW, sentId(box.send!))).toBe(true);
      await sent;
      box.composer!.replace(0, box.composer!.text.length, SUGGESTED);
      expect(draftsIn(VIEW)).toBe(1);
      box.saveNow();
      // Neither pressed any more, nor what the box started from.
      expect(asked('comments.draft').at(-1)).toEqual({
        id: VIEW,
        place,
        text: SUGGESTED,
        home: null,
      });
    });

    test('goes with its tab, which says nothing', async () => {
      await openOn(4, 5, true);
      const was = notices();
      close();
      await new Promise((resolve) => setTimeout(resolve));
      expect(notices()).toEqual(was);
      expect(asked('comments.draft')).toEqual([{ id: VIEW, place, text: '', home: null }]);
    });
  });

  test('a draft restored as Lo started reopens unfocused once its line is drawn', () => {
    let ready = false;
    const { drawn } = fakeDiff(() => !ready);
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: wereOpen(row(onLines(4, 6), 'Kept', { restored: true, savedAt: 1 })),
    });
    expect(drawn).toEqual([]);
    ready = true;
    restore(VIEW);
    expect(drawn).toHaveLength(1);
    expect(drawn[0]).toMatchObject({
      at: { file: 'f0', side: 'new', from: 4, to: 6 },
      options: { focus: false },
    });
    expect(drawn[0]!.composer.text).toBe('Kept');
  });

  test('“Discard” on a restored draft drops it and its box, which sent nothing', async () => {
    const { drawn, drafts } = fakeDiff();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: wereOpen(row(onLines(null, 5), 'Old', { restored: true, savedAt: 1 })),
    });
    const box = boxIn(drawn[0]!);
    expect(box.state.restored).toBe(1);
    act(box, 'discard');
    expect(drawn[0]!.composer.closed).toBe('dismiss');
    expect(asked('comments.discard')).toEqual([{ id: VIEW, place: onLines(null, 5) }]);
    // Drafts main sent before it heard still hold it; they don't bring it back.
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onLines(null, 5), 'Old', { restored: true, savedAt: 1 })],
    });
    expect(drawn).toHaveLength(1);
    // Once main says it's gone, a draft there later is a new one.
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [] });
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onLines(null, 5), 'New', { restored: true, savedAt: 2 })],
    });
    await marked();
    drafts.current[0]!.open();
    expect(drawn).toHaveLength(2);
    expect(drawn[1]!.composer.text).toBe('New');
  });

  test('“Undo” brings a discarded draft back, in its box where it was, and saves it again', () => {
    vi.useFakeTimers();
    try {
      const { drawn } = fakeDiff();
      takeDrafts({
        id: VIEW,
        login: 'rozed-bot',
        drafts: wereOpen(row(onLines(4, 6), 'Old', { restored: true, savedAt: 1 })),
      });
      act(boxIn(drawn[0]!), 'discard');
      expect(lastDiscarded()).toMatchObject({ view: VIEW, place: onLines(4, 6), text: 'Old' });
      expect(undiscarding.enabled?.(NO_TARGET)).toBe(true);
      undiscard();
      // The box is open again on its lines, focused, with the text, and nothing more to undo.
      expect(drawn).toHaveLength(2);
      expect(drawn[1]).toMatchObject({
        at: { file: 'f0', side: 'new', from: 4, to: 6 },
        options: { focus: true },
      });
      expect(drawn[1]!.composer.text).toBe('Old');
      expect(lastDiscarded()).toBeUndefined();
      expect(undiscarding.enabled?.(NO_TARGET)).toBe('Nothing to undo');
      // Main's drafts from before it heard of either leave the box be, and then it's saved again.
      takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [] });
      expect(drawn[1]!.composer.closed).toBeUndefined();
      vi.advanceTimersByTime(SAVE_AFTER);
      expect(asked('comments.draft').at(-1)).toMatchObject({ place: onLines(4, 6), text: 'Old' });

      // The offer runs out by itself, and a box with no text has nothing to discard.
      act(boxIn(drawn[1]!), 'discard');
      expect(lastDiscarded()?.text).toBe('Old');
      vi.advanceTimersByTime(UNDO_TIME);
      expect(lastDiscarded()).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  test('“Undo” opens a draft whose file was closed since under the file’s header, and one whose lines are on their way there as they come, focused only if the reader did nothing since', () => {
    const { drawn } = fakeDiff();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: wereOpen(row(onLines(null, 5), 'Old', { restored: true, savedAt: 1 })),
    });
    act(boxIn(drawn[0]!), 'discard');
    const closed = fakeDiff(onALine);
    undiscard();
    expect(closed.drawn).toMatchObject([
      { at: { file: 'f0' }, options: { focus: true }, composer: { text: 'Old' } },
    ]);
    act(boxIn(closed.drawn[0]!), 'discard');
    let coming = true;
    const again = fakeDiff(() => coming);
    undiscard();
    expect(again.drawn).toEqual([]);
    expect(fileSought(VIEW)).toBe('src/backoff.ts');
    press('j');
    expect(fileSought(VIEW)).toBeUndefined();
    coming = false;
    restore(VIEW);
    expect(again.drawn).toMatchObject([
      { at: { file: 'f0', side: 'new', line: 5 }, options: { focus: false } },
    ]);
  });

  test('on a removed line, it says what numbered that as it was chosen, then as main found it since', async () => {
    const { drawn, shown } = fakeDiff();
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'old', line: 5 } }, 'review');
    const box = boxIn(drawn[0]!);
    // The diff comes to start elsewhere before anything of it is saved.
    shown.start = LAYER;
    drawn[0]!.composer.replace(0, 0, 'Why?');
    box.saveNow();
    expect(asked('comments.draft').at(-1)).toMatchObject({ place: onOldLine(5), on: NUMBERED });
    drawn[0]!.composer.move = () => true;
    const old = { at: LAYER, base: null };
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onOldLine(7), 'Why?', { old })],
      moved: [{ from: onOldLine(5), to: onOldLine(7) }],
      moves: 1,
    });
    answers['comments.send'] = () => new Promise<SendOutcome>(() => {});
    void send(box, 'review');
    await vi.waitFor(() => expect(asked('comments.send')).toHaveLength(1));
    expect(asked('comments.send')[0]).toMatchObject({ place: onOldLine(7), moves: 1, on: old });
  });

  test('one whose file is uploading as a newer push loads goes there with it, and is one draft still', async () => {
    const { drawn, box, draft, uploaded } = await uploading();
    box.saveNow();
    // The next diff is being drawn, the last still on screen, as main moves the draft.
    diff.current = undefined;
    const there = { ...onLines(null, 5), commit: NEWER };
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(there, draft)],
      moved: [{ from: onLines(null, 5), to: there }],
      moves: 1,
    });
    const now = fakeDiff();
    now.shown.at = NEWER;
    takenDown(box, drawn[0]!.composer);
    await vi.waitFor(() => expect(now.drawn).toHaveLength(1));
    expect(boxIn(now.drawn[0]!)).toBe(box);
    uploaded();
    await vi.waitFor(() => expect(now.drawn[0]!.composer.text).toBe(`${SHOT}\nShip it?`));
    box.saveNow();
    expect(asked('comments.draft').at(-1)).toMatchObject({
      place: there,
      text: `${SHOT}\nShip it?`,
    });
    expect(draftsIn(VIEW)).toBe(1);
  });

  test('one refused for a newer push says so no more once it’s on that', async () => {
    const { box } = await opened();
    box.set({ refusal: { kind: 'headMoved', head: NEWER } });
    const there = { ...onLines(null, 5), commit: NEWER };
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(there, 'Ship it?')],
      moved: [{ from: onLines(null, 5), to: there }],
      moves: 1,
    });
    expect(box.state).toMatchObject({ place: there, refusal: undefined, text: 'Ship it?' });
  });

  test('one discarded or emptied as main moved it is gone, and says what the window had heard', async () => {
    for (const goes of ['discard', 'empty'] as const) {
      const { drawn, box } = await opened();
      takeDrafts({
        id: VIEW,
        login: 'rozed-bot',
        drafts: [row(onLines(null, 5), 'Ship it?')],
        moves: 3,
      });
      if (goes === 'discard') act(box, 'discard');
      else {
        drawn[0]!.on.change('');
        shut(drawn[0]!, true);
      }
      const at = { id: VIEW, place: onLines(null, 5), moves: 3 };
      expect(asked(`comments.${goes === 'discard' ? 'discard' : 'draft'}`).at(-1)).toMatchObject(
        at,
      );
      const there = { ...onLines(null, 5), commit: NEWER };
      const moved = [{ from: onLines(null, 5), to: there }];
      takeDrafts({
        id: VIEW,
        login: 'rozed-bot',
        drafts: [row(there, 'Ship it?')],
        moved,
        moves: 4,
      });
      expect(draftsIn(VIEW)).toBe(0);
      takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [], moves: 4 });
      // One of another tab's there from then on is a draft like any other.
      takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [row(there, 'Mine')], moves: 4 });
      expect(draftsIn(VIEW)).toBe(1);
      takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [], moves: 4 });
    }
  });

  describe('whose lines main found elsewhere in the diff', () => {
    const moved = [{ from: onOldLine(5), to: onOldLine(7) }];
    const says = (text: string) =>
      takeDrafts({
        id: VIEW,
        login: 'rozed-bot',
        drafts: [row(onOldLine(7), text)],
        moved,
      });

    test('an open box goes with it, what’s typed since saved there and nowhere else', async () => {
      const { drawn, first, box } = await onOldFive('Why?');
      box.saveNow();
      const to: unknown[] = [];
      first.composer.move = (at) => {
        to.push(at);
        return true;
      };
      // Typed as main moved it: main has yet to say it saved it, at the line it was on.
      first.composer.replace(0, 4, 'Why was it?');
      box.saveNow();
      says('Why?');
      expect(to).toEqual([{ file: 'f0', side: 'old', line: 7 }]);
      expect(drawn).toHaveLength(1);
      expect(box.state).toMatchObject({ place: onOldLine(7), text: 'Why was it?' });
      expect(asked('comments.draft').slice(-2)).toMatchObject([
        { place: onOldLine(5), text: '' },
        { place: onOldLine(7), text: 'Why was it?' },
      ]);
      // What main made of the save before it heard brings no second box.
      takeDrafts({
        id: VIEW,
        login: 'rozed-bot',
        drafts: [row(onOldLine(5), 'Why was it?'), row(onOldLine(7), 'Why?')],
      });
      expect(draftsIn(VIEW)).toBe(1);
    });

    test('one the diff can’t move there is drawn there anew, and one shut stays shut', async () => {
      const { drawn, first, box } = await onOldFive('Why?');
      says('Why?');
      expect(first.composer.closed).toBe('dismiss');
      expect(drawn[1]).toMatchObject({
        at: { file: 'f0', side: 'old', line: 7 },
        composer: { text: 'Why?' },
      });
      expect(boxIn(drawn[1]!)).toBe(box);
      shut(drawn[1]!, true);
      const back = [{ from: onOldLine(7), to: onOldLine(5) }];
      takeDrafts({
        id: VIEW,
        login: 'rozed-bot',
        drafts: [row(onOldLine(5), 'Why?')],
        moved: back,
      });
      expect(drawn).toHaveLength(2);
      expect(box).toMatchObject({ open: false, state: { place: onOldLine(5) } });
    });

    test('one whose line has the number it had says no more that it may be another', async () => {
      const { first, box } = await onOldFive('Why?');
      box.set({ refusal: { kind: 'baseChanged', gone: false } });
      takeDrafts({
        id: VIEW,
        login: 'rozed-bot',
        drafts: [row(onOldLine(5), 'Why?')],
        moved: [{ from: onOldLine(5), to: onOldLine(5) }],
      });
      expect(box.state).toMatchObject({ place: onOldLine(5), refusal: undefined, text: 'Why?' });
      expect(first.composer.closed).toBeUndefined();
    });

    test('sent just before, it goes from there, and is one comment still', async () => {
      const { drawn, box } = await onOldFive('Why?');
      mainHas();
      let answer!: (outcome: SendOutcome) => void;
      answers['comments.send'] = () => new Promise<SendOutcome>((done) => (answer = done));
      const sent = send(box, 'review');
      await vi.waitFor(() => expect(asked('comments.send')).toHaveLength(1));
      takeDrafts({
        id: VIEW,
        login: 'rozed-bot',
        drafts: [row(onOldLine(7), 'Why?', { sending: 'sending' })],
        moved,
        moves: 3,
      });
      expect(box.state).toMatchObject({ place: onOldLine(7), busy: true });
      expect(shownRows()).toMatchObject([{ id: sentId(box.send!), side: 'LEFT', line: 7 }]);
      // GitHub took it, as main says before it answers.
      takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [], moves: 3 });
      answer({ kind: 'sent', pending: true, joined: false, thread: null, landedOn: null });
      await sent;
      expect(asked('comments.send')).toHaveLength(1);
      expect([drawn.length, draftsIn(VIEW)]).toEqual([1, 0]);
      expect(shownIds()).toEqual([sentId(box.send!)]);
    });

    test('what main said of it there, come after its answer, brings nothing back', async () => {
      const { drawn, box } = await onOldFive('Why?');
      mainHas();
      let answer!: (outcome: SendOutcome) => void;
      answers['comments.send'] = () => new Promise<SendOutcome>((done) => (answer = done));
      const sent = send(box, 'review');
      await vi.waitFor(() => expect(asked('comments.send')).toHaveLength(1));
      const there = [row(onOldLine(7), 'Why?', { sending: 'sending' })];
      takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: there, moved, moves: 3 });
      answer({ kind: 'sent', pending: true, joined: false, thread: null, landedOn: null });
      await sent;
      takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: there, moves: 3 });
      expect([drawn.length, draftsIn(VIEW)]).toEqual([1, 0]);
      expect(shownIds()).toEqual([sentId(box.send!)]);
    });

    test('one open as the diff is taken down is there as it was in the one drawn anew, beside lines too', async () => {
      threadsShow.mode = 'beside';
      onTestFinished(() => {
        threadsShow.mode = 'between';
      });
      const { first, box } = await onOldFive('Why?');
      box.set({ refusal: { kind: 'baseChanged', gone: false } });
      // The one it's in is on screen still, the next on its way: it stays there, on its new line.
      diff.current = undefined;
      says('Why?');
      expect(box.composer).toBe(first.composer);
      expect(box.state).toMatchObject({ place: onOldLine(7), refusal: undefined });
      const { drawn } = fakeDiff();
      takenDown(box, first.composer);
      restore(VIEW);
      expect(drawn).toMatchObject([
        { at: { file: 'f0', side: 'old', line: 7 }, composer: { text: 'Why?' } },
      ]);
      expect(boxIn(drawn[0]!)).toBe(box);
    });

    test('one that went after another, by the repository’s new name, leaves that one as it is', async () => {
      const { first, box } = await onOldFive('Why?');
      first.composer.move = () => true;
      const after = { ...onOldLine(5), nth: 1 };
      takeDrafts({
        id: VIEW,
        login: 'rozed-bot',
        drafts: [row(onOldLine(5), 'Older'), row(after, 'Why')],
        moved: [{ from: onOldLine(5), to: after }],
      });
      expect(box.state).toMatchObject({ place: after, text: 'Why?' });
      // What was typed is saved where it went, and nothing is saved over the other.
      expect(asked('comments.draft')).toMatchObject([{ place: after, text: 'Why?' }]);
      expect(draftsIn(VIEW)).toBe(2);
    });

    test('where the reader has begun another there, that’s a comment of its own', async () => {
      const { drawn, writing, first } = await onOldFive('Why?');
      openAt(VIEW, writing, { kind: 'diff' }, onOldLine(7), 'review');
      drawn[1]!.composer.replace(0, 0, 'And here?');
      first.composer.move = () => true;
      says('Why?');
      const second = { ...onOldLine(7), nth: 1 };
      expect(boxIn(first).state).toMatchObject({ place: onOldLine(7), text: 'Why?' });
      expect(boxIn(drawn[1]!).state).toMatchObject({ place: second, text: 'And here?' });
      expect(asked('comments.draft').slice(-2)).toMatchObject([
        { place: onOldLine(7), text: 'Why?' },
        { place: second, text: 'And here?' },
      ]);
    });
  });

  test('one that wasn’t sent is kept as pressed where it gives way to a draft main moved there', async () => {
    const { drawn, writing, first } = await onOldFive('Why?');
    openAt(VIEW, writing, { kind: 'diff' }, onOldLine(7), 'review');
    drawn[1]!.composer.replace(0, 0, 'And here?');
    const next = boxIn(drawn[1]!);
    answers['comments.send'] = () => ({ kind: 'refused', refusal: { kind: 'quit' } });
    await send(next, 'review');
    await next.saved;
    first.composer.move = () => true;
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onOldLine(7), 'Why?')],
      moved: [{ from: onOldLine(5), to: onOldLine(7) }],
    });
    expect(lastSaved()).toMatchObject({
      place: { ...onOldLine(7), nth: 1 },
      text: 'And here?',
      pressed: 'review',
    });
  });

  describe('with nothing typed in it, on a line of the older side', () => {
    test.each([
      ['a diff that started elsewhere', OLDER],
      ['GitHub’s files, whose start nobody knew', null],
    ])('it opens on its line where the diff drawn anew has that, from %s', async (_, start) => {
      const { box, now } = await drawnAnew(onOldLine(7), start);
      await vi.waitFor(() => expect(now.drawn).toHaveLength(1));
      expect(now.drawn[0]!.at).toEqual({ file: 'f0', side: 'old', line: 7 });
      expect(boxIn(now.drawn[0]!)).toBe(box);
      expect(box).toMatchObject({ state: { place: onOldLine(7) }, numbered: { at: NEWER } });
    });

    test('main is asked once for each start, though it knows of a newer one by then', async () => {
      const { now } = await drawnAnew(onOldLine(7), OLDER, LAYER);
      await vi.waitFor(() => expect(now.drawn).toHaveLength(1));
      expect(asked('comments.numbered')).toHaveLength(1);
    });

    test('it closes where its line is no longer there', async () => {
      const { box, now } = await drawnAnew(null);
      await vi.waitFor(() => expect(box.open).toBe(false));
      expect(now.drawn).toEqual([]);
      expect(keptAway.get(VIEW)).toEqual([]);
    });
  });

  test('a box with no text has nothing to discard, and one being sent is held', async () => {
    const { drawn, box } = await opened();
    const target = { kind: 'box', box: box.id } as const;
    expect(discardable(box.state)).toBe(true);
    drawn[0]!.on.change(' ');
    expect(discardable(box.state)).toBe('Nothing to discard');
    expect(discarding.enabled?.(target)).toBe('Nothing to discard');
    void discarding.run(target);
    expect(drawn[0]!.composer.closed).toBeUndefined();
    expect(discardable({ ...box.state, text: 'Text', busy: true })).toBe('Sending…');
  });

  test('after the window loads again, a draft whose box was open has it open again, unfocused, saying so', () => {
    const { drawn } = fakeDiff();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: wereOpen(row(onLines(null, 5), 'Kept', { savedAt: 1 })),
    });
    expect(drawn).toHaveLength(1);
    expect(drawn[0]).toMatchObject({
      at: { file: 'f0', side: 'new', line: 5 },
      options: { focus: false },
    });
    expect(boxIn(drawn[0]!).state.restored).toBe(1);
    // A draft heard of after, as one kept with `Esc Esc` in another tab, stays shut.
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [
        row(onLines(null, 5), 'Kept', { savedAt: 1 }),
        row(onLines(null, 7), 'Shut', { savedAt: 2 }),
      ],
    });
    expect(drawn).toHaveLength(1);
  });

  test('“Discard draft” is a command on any box, and what its notes offer only while they do', () => {
    const { drawn } = fakeDiff();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: wereOpen(row(onLines(null, 5), 'Old', { restored: true, savedAt: 1 })),
    });
    const target = { kind: 'box', box: boxIn(drawn[0]!).id } as const;
    const discard = discarding;
    const sendAgain = offering('sendAgain');
    expect(discard.listed?.(target)).toBe(true);
    expect(discard.enabled?.(target)).toBe(true);
    expect(sendAgain.listed?.(target)).toBe(false);
    expect(sendAgain.enabled?.(target)).toBe('');
    void discard.run(target);
    expect(drawn[0]!.composer.closed).toBe('dismiss');
    expect(asked('comments.discard')).toEqual([{ id: VIEW, place: onLines(null, 5) }]);
    // The box is gone, and so is what there was to discard.
    expect(discard.listed?.(target)).toBe(false);
  });

  test('a box the diff took down as it was drawn again opens again with it', async () => {
    const first = fakeDiff();
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
    first.drawn[0]!.on.change('Mine');
    const [drawn] = first.drawn;
    takenDown(boxIn(drawn!), drawn!.composer);
    const second = fakeDiff();
    restore(VIEW);
    expect(second.drawn.map((each) => each.composer.text)).toEqual(['Mine']);
  });
});

/** The box behind a box the fake diff drew, through the frame it'd get. */
function boxIn(drawn: Drawn): Box {
  let found: Box | undefined;
  for (const each of boxesSeen) if (each.composer === drawn.composer) found = each;
  if (!found) throw new Error('No box has that composer.');
  return found;
}

/** `VIEW`'s pull request opens in a tab again, as view `id`, main keeping `drafts` on it. */
function openedAgain(id: string, drafts: DraftRow[]): Box {
  const last = VIEW;
  VIEW = id;
  said.pull = pull();
  said.screen = id;
  knowPull(tab());
  takeDrafts({ id, login: 'rozed-bot', drafts });
  VIEW = last;
  return boxesSeen.findLast((box) => box.view === id)!;
}

/** A box opened with `c` on a line, with text in it. */
async function opened() {
  const fake = fakeDiff();
  await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
  fake.drawn[0]!.on.change('Ship it?');
  return { ...fake, box: boxIn(fake.drawn[0]!) };
}

/** One pressed since to go in the review, which was refused as `kind` says. */
async function openedRefused(kind: 'quit' | 'notInDiff' = 'quit') {
  const made = await opened();
  answers['comments.send'] = () => ({ kind: 'refused', refusal: { kind } });
  await send(made.box, 'review');
  expect(missed.get(VIEW)).toEqual([NOT_SENT]);
  await made.box.saved;
  // Main's drafts say how it went too, and what comes after is news of its own.
  standsOnFive({ sending: 'sending', sent: 'Ship it?' });
  standsAs('notPosted');
  return made;
}

/** What a comment shows `shot.png` with, once GitHub has it. */
const SHOT = '![shot](https://example.com/a.png)';

/**
 * A box opened with `c` on a line, with text in it and a file on its way in above that: its text
 * with the file's placeholder, and what ends its upload.
 */
async function uploading() {
  let end!: (outcome: UploadOutcome) => void;
  answers['comments.attachable'] = () => ({ kind: 'open', login: 'rozed-bot' });
  answers['comments.upload'] = () => new Promise<UploadOutcome>((resolve) => (end = resolve));
  const { drawn, box } = await opened();
  const { composer } = drawn[0]!;
  composer.replace(0, 0, 'Ship it?');
  composer.insert = (text) => composer.replace(0, 0, `${text}\n`);
  drawn[0]!.on.files?.([png()]);
  await vi.waitFor(() => expect(asked('comments.upload')).toHaveLength(1));
  const uploaded = () => end({ kind: 'uploaded', markdown: SHOT, viaGh: false });
  return { drawn, box, draft: box.state.text, uploaded, end };
}

/** A box sent with a file still on its way into it. */
async function sentUploading() {
  const made = await uploading();
  made.box.set({ focused: true });
  let answer!: (outcome: SendOutcome) => void;
  answers['comments.send'] = () => new Promise<SendOutcome>((done) => (answer = done));
  const sent = send(made.box, 'review');
  return { ...made, sent, answer: (outcome: SendOutcome) => answer(outcome) };
}

/**
 * One sent with a file still on its way into it, and another on line 6 after it: what settles once
 * both sends are over.
 */
async function twoSentUploading() {
  const { drawn, sent } = await sentUploading();
  await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 6 } }, 'review');
  const { composer, on } = drawn.at(-1)!;
  composer.insert = (text) => composer.replace(0, 0, `${text}\n`);
  composer.replace(0, 0, 'And this?');
  on.files?.([png()]);
  await vi.waitFor(() => expect(composer.text).toContain('lo-upload:'));
  const over = Promise.all([sent, send(boxIn(drawn.at(-1)!), 'review')]);
  expect(outbox.get(VIEW).map(({ state }) => state)).toEqual(['uploading', 'uploading']);
  return { over };
}

/** `c` on old line 5, which the diff has on line 7 once it starts elsewhere, `text` typed. */
async function onOldFive(text: string) {
  const fake = fakeDiff();
  await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'old', line: 5 } }, 'review');
  const [box] = fake.drawn;
  box!.composer.replace(0, 0, text);
  return { ...fake, first: box!, box: boxIn(box!) };
}

/** A comment at `place` on a pull request, which rozed-bot sent, that waited as its window went. */
function unsaidOn(repo: string, number: number, place: DraftPlaceRow) {
  return { pull: { kind: 'pull', owner: 'rozed-dev', repo, number }, as: 'rozed-bot', place };
}

/** Every tab closes, as main says it. */
function close(): void {
  keepBoxesOf(new Set());
}

/**
 * The box `c` on old line `line` of a block opens, `text` typed in it, and the block drawn anew
 * from another start, where main says that line is `answer`.
 */
async function drawnAgain(
  line: number,
  text: string,
  answer: DraftPlaceRow | null,
  at: string = LAYER,
) {
  const was = fakeBlock(HEAD, 'x0', START);
  const on = { from: line, to: line, side: 'old' } as const;
  answers['comments.commentable'] = () => IN_DIFF;
  await onBlock(was.writing, on, sameAtHead(on));
  await relined();
  const [first] = was.drawn;
  const box = boxIn(first!);
  if (text !== '') first!.composer.replace(0, 0, text);
  const { place } = box.state;
  // Asked again, it never says: one asked for without end would hold up the test for good.
  answers['comments.numbered'] = () =>
    asked('comments.numbered').length > 1 ? new Promise(() => {}) : foundAt(answer, at);
  const now = fakeBlock(HEAD, 'x0', LAYER);
  takenDown(box, first!.composer);
  restoreBlock(now.writing);
  await Promise.resolve();
  // Not on a line it may not be on, while main looks where its line is.
  expect(now.drawn).toEqual([]);
  await relined();
  expect(asked('comments.numbered')).toEqual([{ id: VIEW, place: onOldLine(line), on: NUMBERED }]);
  return { box, now, place };
}

/** What main says of a line now at `place`, or gone, in a diff that starts at `at`. */
function foundAt(place: DraftPlaceRow | null, at: string) {
  return place && { place, old: { at, base: null } };
}

/**
 * The box on old line 5 of a diff that starts at `start`, or nobody knows where, as one that starts
 * at `NEWER` is drawn, and main says that line is `answer` in one that starts at `at`.
 */
async function drawnAnew(
  answer: DraftPlaceRow | null,
  start: string | null = OLDER,
  at: string = NEWER,
) {
  const was = fakeDiff();
  was.shown.start = start;
  await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'old', line: 5 } }, 'review');
  const [first] = was.drawn;
  const box = boxIn(first!);
  answers['comments.numbered'] = () => foundAt(answer, at);
  const now = fakeDiff();
  now.shown.start = NEWER;
  takenDown(box, first!.composer);
  restore(VIEW);
  // Not on a line it may not be on, while main looks where its line is.
  expect(now.drawn).toEqual([]);
  const on = { ...NUMBERED, start };
  expect(asked('comments.numbered')).toEqual([{ id: VIEW, place: onOldLine(5), on }]);
  return { box, now };
}

/**
 * What the next diff, ready to take the place of the one on screen, draws: a fake one's, changed.
 */
function nextDiff(change: Partial<DrawnDiff>): DrawnDiff {
  return { ...fakeShown(), ...change };
}

/** What a fake diff draws, with the one on screen left as it is. */
function fakeShown(): DrawnDiff {
  const kept = diff.current;
  const { shown } = fakeDiff();
  diff.current = kept;
  return shown;
}

describe('as another diff takes the place of the one on screen', () => {
  test('a box with focus or words, or being sent, waits for its lines, and one with none of them for none', async () => {
    const { drawn, writing } = fakeDiff();
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
    const box = boxIn(drawn[0]!);
    const same = nextDiff({});
    const pushed = nextDiff({ at: NEWER });
    expect(keepsDiff(VIEW, pushed)).toBe(false);
    box.set({ focused: true });
    expect(keepsDiff(VIEW, same)).toBe(false);
    expect(keepsDiff(VIEW, pushed)).toBe(true);
    expect(filesWritten(VIEW)).toEqual([PATH]);
    // Read elsewhere, with words in it, it's written still.
    box.set({ focused: false });
    drawn[0]!.composer.replace(0, 0, 'Why?');
    expect(keepsDiff(VIEW, pushed)).toBe(true);
    // Main moves its draft to the push, where its file is the same: it stays in its box, on the
    // lines it was written on, until the diff of that is drawn.
    Object.assign(writing, { held: true });
    const there = { ...onLines(null, 5), commit: NEWER };
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(there, 'Why?')],
      moved: [{ from: onLines(null, 5), to: there }],
      moves: 1,
    });
    expect(box.composer).toBe(drawn[0]!.composer);
    expect(drawn[0]!.composer.closed).toBeUndefined();
    expect(box.state.place).toEqual(there);
    expect(keepsDiff(VIEW, pushed)).toBe(false);
    // Being sent, it goes on keeping one without them, until it's in.
    let taken!: (outcome: SendOutcome) => void;
    answers['comments.send'] = () => new Promise<SendOutcome>((resolve) => (taken = resolve));
    const sent = send(box, 'review');
    await vi.waitFor(() => expect(asked('comments.send')).toHaveLength(1));
    expect(keepsDiff(VIEW, pushed)).toBe(false);
    expect(keepsDiff(VIEW, nextDiff({ at: OLDER }))).toBe(true);
    taken({ kind: 'sent', thread: null, landedOn: null, joined: false, pending: true });
    await sent;
    expect(keepsDiff(VIEW, nextDiff({ at: OLDER }))).toBe(false);
  });

  test('one with nothing typed goes to its line in a push that leaves its file as it was', async () => {
    const { drawn, shown } = fakeDiff();
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
    const box = boxIn(drawn[0]!);
    box.set({ focused: true });
    const blobs = { old: 'c'.repeat(40), new: 'd'.repeat(40) };
    const files = (change: Partial<typeof blobs>) =>
      fakeShown().files.map((file) => ({ ...file, blobs: { ...blobs, ...change } }));
    shown.files = files({});
    expect(keepsDiff(VIEW, nextDiff({ at: NEWER, files: files({ new: OLDER }) }))).toBe(true);
    // Its own side alone counts, whatever the other shows, as from where they left off.
    const next = nextDiff({
      at: NEWER,
      files: files({ old: OLDER }).map((file) => ({ ...file, since: true })),
    });
    expect(keepsDiff(VIEW, next)).toBe(false);
    crossBoxes(VIEW, next);
    expect(box.state.place).toEqual({ ...onLines(null, 5), commit: NEWER });
    // Main is told nothing: there's nothing in it to keep.
    expect(asked('comments.draft')).toEqual([]);
  });

  test('one with nothing typed waits for none on a line of a file the push deletes too, or on a whole file', async () => {
    const { shown } = fakeDiff();
    const gone = shown.files.map((file) => ({ ...file, blobs: { old: OLDER, new: undefined } }));
    shown.files = gone;
    const next = nextDiff({ at: NEWER, files: gone });
    for (const at of [
      { kind: 'line', at: { file: 'f0', side: 'old', line: 5 } } as const,
      { kind: 'header', file: 'f0', side: 'new' } as const,
    ]) {
      await comment(tab(), at, 'review');
      expect(keepsDiff(VIEW, next)).toBe(false);
    }
  });

  test('one on the older side waits until main has said where its line is, as the changes start elsewhere', async () => {
    const { drawn } = fakeDiff();
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'old', line: 5 } }, 'review');
    const box = boxIn(drawn[0]!);
    box.set({ focused: true });
    const next = nextDiff({ start: LAYER });
    // With nothing typed, main is asked, once, and not by whoever only looks.
    let say!: (answer: unknown) => void;
    answers['comments.numbered'] = () => new Promise((resolve) => (say = resolve));
    expect(keepsDiff(VIEW, next)).toBe(true);
    expect(asked('comments.numbered')).toEqual([]);
    seekForNext(VIEW, next);
    seekForNext(VIEW, next);
    expect(keepsDiff(VIEW, next)).toBe(true);
    expect(asked('comments.numbered')).toHaveLength(1);
    say({ place: onOldLine(7), old: { at: LAYER, base: null } });
    await vi.waitFor(() => expect(keepsDiff(VIEW, next)).toBe(false));
    expect(box).toMatchObject({ composer: drawn[0]!.composer, state: { place: onOldLine(7) } });
    // With words, main moves its draft: until it has, or where the line is gone, it's on that one.
    drawn[0]!.composer.replace(0, 0, 'Why?');
    const again = nextDiff({ start: OLDER });
    seekForNext(VIEW, again);
    expect(keepsDiff(VIEW, again)).toBe(true);
    expect(asked('comments.numbered')).toHaveLength(1);
  });

  test.each([
    ['its line is gone', null],
    ['its line is elsewhere', onOldLine(7)],
  ])(
    'one written in and closed as main looks for its line keeps its draft: %s',
    async (_, answer) => {
      const { drawn } = fakeDiff();
      await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'old', line: 5 } }, 'review');
      boxIn(drawn[0]!).set({ focused: true });
      let say!: (found: unknown) => void;
      answers['comments.numbered'] = () => new Promise((resolve) => (say = resolve));
      seekForNext(VIEW, nextDiff({ start: LAYER }));
      drawn[0]!.composer.replace(0, 0, 'Why?');
      shut(drawn[0]!, true);
      say(foundAt(answer, LAYER));
      await new Promise((resolve) => setTimeout(resolve));
      // Where main has it, which moves it.
      expect(hasBox(VIEW, onOldLine(5))).toBe(true);
      expect(draftsIn(VIEW)).toBe(1);
      expect(asked('comments.draft')).toMatchObject([{ place: onOldLine(5), text: 'Why?' }]);
    },
  );

  test('each box open crosses to it as it was, focused with what’s typed next', async () => {
    const { drawn, box } = await opened();
    drawn[0]!.composer.text = box.state.text;
    box.set({ focused: true });
    crossBoxes(VIEW, nextDiff({}));
    // Drawn in the same task, before anything more is typed.
    const now = fakeDiff();
    now.shown.at = HEAD;
    await vi.waitFor(() => expect(now.drawn).toHaveLength(1));
    expect(now.drawn[0]).toMatchObject({
      at: { file: 'f0', side: 'new', line: 5 },
      options: { focus: true, kept: { text: 'Ship it?', editor: 'as it was' } },
    });
    expect(box.composer).toBe(now.drawn[0]!.composer);
    expect(keptAway.get(VIEW)).toEqual([]);
    // The last one goes a moment later, and takes nothing with it.
    takenDown(box, drawn[0]!.composer);
    expect(box.composer).toBe(now.drawn[0]!.composer);
  });
});

describe('its tab closing', () => {
  // What the tests before closed has said so, and goes.
  beforeEach(async () => {
    await new Promise((resolve) => setTimeout(resolve));
    for (const { title, body } of notices()) withdraw(title, body);
  });

  test('saves what was just typed, says so, and “Open draft” opens the pull request again on it', async () => {
    const { drawn, box } = await opened();
    box.saveNow();
    drawn[0]!.on.change('Ship it, once the tests pass?');
    close();
    expect(saved().at(-1)).toEqual(['rozed-bot', 'Ship it, once the tests pass?']);
    await vi.waitFor(() => expect(notice()?.title).toBe('Saved draft on #94'));
    expect(notice()).toMatchObject({ body: '', action: { label: 'Open draft' } });
    answers['comments.openAgain'] = () => 'again';
    notice()!.action!.onClick();
    await vi.waitFor(() =>
      expect(asked('comments.openAgain')).toEqual([{ id: VIEW, as: 'rozed-bot' }]),
    );
    expect(notice()?.title).not.toBe('Saved draft on #94');
    // Main sends the new tab its drafts: this one's box opens with focus.
    said.pull = pull({ id: 'again' });
    said.screen = 'again';
    takeDrafts({
      id: 'again',
      login: 'rozed-bot',
      drafts: [
        row(onLines(null, 4), 'Another', { restored: true }),
        row(onLines(null, 5), 'Ship it, once the tests pass?', { restored: true }),
      ],
    });
    await vi.waitFor(() =>
      expect(
        drawn.find((each) => each.composer.text.startsWith('Ship') && !each.composer.closed)
          ?.options?.focus,
      ).toBe(true),
    );
    // The other is its mark.
    expect(drawn.some((each) => each.composer.text === 'Another')).toBe(false);
  });

  test('says once, as the window opens, that a comment that waited for its file when the last one went didn’t go', async () => {
    const { drawn } = fakeDiff();
    const place = onLines(null, 5);
    const unsaid = unsaidOn('e2e', 94, place);
    answers['comments.unsaid'] = () => [unsaid];
    await sayUnsaid();
    expect(notices()).toMatchObject([
      {
        title: 'Couldn’t send the comment on rozed-dev/e2e#94',
        body: 'A file was still uploading.',
        tone: 'danger',
        action: { label: 'Open draft' },
      },
    ]);
    answers['comments.openAgain'] = () => 'again';
    notice()!.action!.onClick();
    expect(notices()).toEqual([]);
    await vi.waitFor(() =>
      expect(asked('comments.openAgain')).toEqual([{ pull: unsaid.pull, as: 'rozed-bot' }]),
    );
    openedAgain('again', [row(place, 'Ship it?', { restored: true })]);
    await vi.waitFor(() => expect(drawn.at(-1)?.composer).toMatchObject({ text: 'Ship it?' }));
    await vi.waitFor(() => expect(drawn.at(-1)?.composer.focused).toBeGreaterThan(0));
  });

  test('says how many of a pull request’s waited so, an edit with them, in one toast, and opens the first', async () => {
    answers['comments.unsaid'] = () => [
      unsaidOn('e2e', 94, onLines(null, 5)),
      unsaidOn('docs', 7, onLines(null, 5)),
      unsaidOn('e2e', 94, { kind: 'edit', thread: 'T1', comment: 'C1' }),
    ];
    await sayUnsaid();
    const body = 'A file was still uploading.';
    expect(notices()).toMatchObject([
      { title: 'Couldn’t send 2 comments on rozed-dev/e2e#94', body },
      { title: 'Couldn’t send the comment on rozed-dev/docs#7', body },
    ]);
    const { drawn } = fakeDiff();
    answers['comments.openAgain'] = () => 'again';
    notices()[0]!.action!.onClick();
    await vi.waitFor(() => expect(asked('comments.openAgain')).toHaveLength(1));
    openedAgain('again', [
      row(onLines(null, 5), 'Ship it?', { restored: true }),
      row(onLines(null, 6), 'And this?', { restored: true }),
    ]);
    await vi.waitFor(() =>
      expect(
        drawn.find(({ composer }) => composer.text === 'Ship it?')?.composer.focused,
      ).toBeGreaterThan(0),
    );
  });

  test('opens a draft asked for before the diff is drawn on its line, though it’s said to be drawn before it takes boxes', async () => {
    await opened();
    close();
    await vi.waitFor(() => expect(notice()?.title).toBe('Saved draft on #94'));
    answers['comments.openAgain'] = () => 'again';
    notice()!.action!.onClick();
    await vi.waitFor(() => expect(asked('comments.openAgain')).toHaveLength(1));
    said.pull = pull({ id: 'again' });
    said.screen = 'again';
    diff.current = undefined;
    takeDrafts({ id: 'again', login: 'rozed-bot', drafts: [row(onLines(null, 5), 'Ship it?')] });
    await vi.waitFor(() => expect(diff.listeners.size).toBe(1));
    // The diff reads its file first meanwhile.
    expect(fileSought('again')).toBe('src/backoff.ts');
    // It has its threads, and what draws a box, just after.
    let takes = false;
    const { drawn } = fakeDiff((at) => !takes && onALine(at));
    for (const listener of diff.listeners) listener('again');
    takes = true;
    await vi.waitFor(() => expect(drawn).toHaveLength(1));
    expect(drawn).toMatchObject([
      {
        at: { file: 'f0', side: 'new', line: 5 },
        options: { focus: true },
        composer: { text: 'Ship it?' },
      },
    ]);
    expect(diff.listeners.size).toBe(0);
    expect(fileSought('again')).toBeUndefined();
  });

  test('takes no focus for a draft asked for once the reader has done something since', async () => {
    const { drawn } = await opened();
    close();
    await vi.waitFor(() => expect(notice()?.title).toBe('Saved draft on #94'));
    answers['comments.openAgain'] = () => 'again';
    notice()!.action!.onClick();
    await vi.waitFor(() => expect(asked('comments.openAgain')).toHaveLength(1));
    press('j');
    said.pull = pull({ id: 'again' });
    takeDrafts({ id: 'again', login: 'rozed-bot', drafts: [row(onLines(null, 5), 'Ship it?')] });
    restore('again');
    expect(drawn.at(-1)!.composer.focused).toBe(0);
  });

  test('counts each draft but one with no text, one closed again says so once, and none says nothing', async () => {
    const { drawn } = await opened();
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 4 } }, 'review');
    close();
    await vi.waitFor(() => expect(notice()?.title).toBe('Saved draft on #94'));
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 4 } }, 'review');
    drawn.at(-1)!.on.change('One');
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
    drawn.at(-1)!.on.change('Two');
    close();
    await vi.waitFor(() => expect(notice()?.title).toBe('Saved 2 drafts on #94'));
    expect(notices().filter(({ title }) => title.startsWith('Saved'))).toHaveLength(1);
    withdraw('Saved 2 drafts on #94', '');
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 6 } }, 'review');
    close();
    await new Promise((resolve) => setTimeout(resolve));
    expect(notices()).toEqual([]);
  });

  test('says so where main couldn’t save one, and the text is in its box as the pull request opens again', async () => {
    const logged = vi.spyOn(console, 'error').mockReturnValue();
    const { drawn, box } = await opened();
    box.saveNow();
    refusing(true);
    drawn[0]!.on.change('Ship it, once the tests pass?');
    close();
    await vi.waitFor(() => expect(notice()?.title).toBe('Couldn’t save the draft on #94'));
    expect(notice()).toMatchObject({ tone: 'danger', action: { label: 'Open draft' } });
    answers['comments.openAgain'] = () => 'again';
    notice()!.action!.onClick();
    await vi.waitFor(() => expect(asked('comments.openAgain')).toHaveLength(1));
    refusing(false);
    // Main has it as it was before.
    const again = openedAgain('again', [row(onLines(null, 5), 'Ship it?', { restored: true })]);
    expect(again.composer?.text).toBe('Ship it, once the tests pass?');
    // What's typed from here is what's saved: the closed box's text never comes over it.
    again.composer!.replace(0, 7, 'Sent');
    again.saveNow();
    const all = saved();
    expect(all.at(-1)).toEqual(['rozed-bot', 'Sent, once the tests pass?']);
    logged.mockRestore();
  });

  test('asks main again for what it couldn’t save, and takes back that it couldn’t once it has', async () => {
    const logged = vi.spyOn(console, 'error').mockReturnValue();
    vi.useFakeTimers();
    await opened();
    refusing(true);
    close();
    await vi.advanceTimersByTimeAsync(0);
    expect(notice()?.title).toBe('Couldn’t save the draft on #94');
    refusing(false);
    await vi.advanceTimersByTimeAsync(SAVE_AGAIN);
    expect(saved()).toHaveLength(2);
    expect(notices().map(({ title }) => title)).not.toContain('Couldn’t save the draft on #94');
    await vi.advanceTimersByTimeAsync(SAVE_AGAIN);
    expect(saved()).toHaveLength(2);
    logged.mockRestore();
  });

  test('a file still uploading goes into the draft as it stands once the tab is open again, or nowhere once it’s discarded', async () => {
    const uploads: ((outcome: UploadOutcome) => void)[] = [];
    answers['comments.attachable'] = () => ({ kind: 'open', login: 'rozed-bot' });
    answers['comments.cancelUpload'] = () => undefined;
    answers['comments.upload'] = () =>
      new Promise<UploadOutcome>((resolve) => void uploads.push(resolve));
    const { drawn, box } = await opened();
    const { composer } = drawn[0]!;
    composer.replace(0, 0, 'Ship it?');
    composer.insert = (text) => composer.replace(0, 0, `${text}\n`);
    drawn[0]!.on.files?.([png()]);
    await vi.waitFor(() => expect(uploads).toHaveLength(1));
    const draft = box.state.text;
    expect(draft).toMatch(/^!\[Uploading shot\.png…\]\(lo-upload:\w+\)\nShip it\?$/);
    close();
    // The diff went with its tab.
    box.composer = undefined;
    const again = openedAgain('again', [row(onLines(null, 5), draft, { restored: true })]);
    again.composer!.replace(draft.indexOf('Ship'), draft.length, 'Written again.');
    const before = saved().length;
    uploads[0]!({ kind: 'uploaded', markdown: '![shot](https://example.com/a.png)', viaGh: false });
    await vi.waitFor(() =>
      expect(again.composer?.text).toBe('![shot](https://example.com/a.png)\nWritten again.'),
    );
    again.saveNow();
    expect(saved().slice(before)).toEqual([
      ['rozed-bot', '![shot](https://example.com/a.png)\nWritten again.'],
    ]);
    act(again, 'discard');
    expect(saved()).toHaveLength(before + 1);
  });

  test('a file that comes in after main couldn’t save the draft is in it for good, never under the text from before', async () => {
    const logged = vi.spyOn(console, 'error').mockReturnValue();
    const { box, uploaded } = await uploading();
    vi.useFakeTimers();
    refusing(true);
    close();
    // The diff went with its tab.
    box.composer = undefined;
    await vi.advanceTimersByTimeAsync(0);
    expect(notice()?.title).toBe('Couldn’t save the draft on #94');
    refusing(false);
    uploaded();
    await vi.advanceTimersByTimeAsync(0);
    expect(saved().at(-1)).toEqual(['rozed-bot', `${SHOT}\nShip it?`]);
    expect(notices().map(({ title }) => title)).not.toContain('Couldn’t save the draft on #94');
    const asks = saved().length;
    await vi.advanceTimersByTimeAsync(SAVE_AGAIN);
    expect(saved()).toHaveLength(asks);
    logged.mockRestore();
  });

  test('a file whose draft another tab changed since isn’t in it, which a toast says, with the way there', async () => {
    const logged = vi.spyOn(console, 'error').mockReturnValue();
    const { box, uploaded } = await uploading();
    close();
    box.composer = undefined;
    await vi.waitFor(() => expect(notice()?.title).toBe('Saved draft on #94'));
    answers['comments.draft'] = () => {
      throw new IpcError('refused', 'The draft was changed in another tab.');
    };
    uploaded();
    await vi.waitFor(() =>
      expect(notice()).toMatchObject({
        title: 'Couldn’t attach shot.png on #94',
        body: 'The draft was changed in another tab.',
        action: { label: 'Open draft' },
      }),
    );
    logged.mockRestore();
  });

  test('says a comment sent that waited for its lines longer than its tab did wasn’t sent, with the way back', async () => {
    vi.useFakeTimers();
    const block = fakeBlock();
    answers['comments.commentable'] = () => ({
      kind: 'diff',
      hunks: [{ old: 1, new: 1, kinds: ' '.repeat(20) }],
    });
    await onBlock(block.writing, { from: 5, to: 5 }, sameAtHead({ side: 'new', from: 5, to: 5 }));
    const drawn = block.drawn.at(-1)!;
    drawn.composer.move = () => true;
    drawn.composer.replace(0, 0, 'Look here');
    overview.cold = true;
    overview.held = [];
    void changingLines('lineBelow').run({ kind: 'lines', box: drawn.options!.name! });
    void send(boxIn(drawn), 'review');
    let left = false;
    void leavingFrom(VIEW)!.then(() => (left = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(left).toBe(false);
    await vi.advanceTimersByTimeAsync(300);
    expect(left).toBe(true);
    close();
    await vi.advanceTimersByTimeAsync(0);
    expect(notice()).toMatchObject({
      title: 'Couldn’t send the comment on #94',
      body: 'Its tab closed first.',
      action: { label: 'Open draft' },
    });
    expect(notices().filter(({ title }) => title.startsWith('Saved'))).toEqual([]);
    expect(saved().at(-1)).toEqual(['rozed-bot', 'Look here']);
    overview.cold = false;
    overview.held = undefined;
  });

  test('waits for a comment sent just before, which then goes', async () => {
    vi.useFakeTimers();
    trees.slow = true;
    const { box } = await opened();
    expect(leavingFrom(VIEW)).toBeUndefined();
    answers['comments.send'] = () => new Promise<SendOutcome>(() => {});
    void send(box, 'review');
    const leaving = leavingFrom(VIEW)!.then(() => asked('comments.send').length);
    await vi.advanceTimersByTimeAsync(1_000);
    // Main has it by the time the tab may close.
    expect(await leaving).toBe(1);
    expect(leavingFrom(VIEW)).toBeUndefined();
    const before = notice();
    close();
    await vi.advanceTimersByTimeAsync(0);
    expect(notice()).toBe(before);
  });

  test.each<[string, SendOutcome, string, string]>([
    [
      'refused',
      { kind: 'refused', refusal: { kind: 'github', message: 'Validation failed' } },
      'Couldn’t send the comment on #94',
      'Validation failed',
    ],
    [
      'whose answer is lost',
      { kind: 'lost' },
      'Comment not confirmed on #94',
      'GitHub didn’t respond.',
    ],
  ])('a send %s after it says so, with the way back', async (_, outcome, title, body) => {
    const { box } = await opened();
    const { answer, done } = await sendLater(box);
    close();
    answer(outcome);
    await done;
    expect(notice()).toMatchObject({ title, body, action: { label: 'Open draft' } });
  });
});

test('typing that never pauses is saved within a second', async () => {
  vi.useFakeTimers();
  const { drawn } = await opened();
  let text = 'Ship it?';
  for (let at = 0; at < SAVE_WITHIN; at += 100) {
    text += '.';
    drawn[0]!.on.change(text);
    await vi.advanceTimersByTimeAsync(100);
  }
  expect(saved()).toHaveLength(1);
});

/** `c` on line 5 of a code block, `text` typed in its box, main's answer held until it's given. */
async function unplaced(text = 'Look here') {
  const says = holdLines();
  answers['comments.send'] = () => new Promise<SendOutcome>(() => {});
  const { drawn, writing } = fakeBlock();
  const open = async (what: string) => {
    await onBlock(writing, { from: 5, to: 5 }, sameAtHead({ side: 'new', from: 5, to: 5 }));
    const last = drawn.at(-1)!;
    last.composer.replace(0, last.composer.text.length, what);
    return boxIn(last);
  };
  const say = (answer: Commentable) => {
    for (const each of says.splice(0)) each(answer);
  };
  return { box: await open(text), open, say };
}

/** Has main hold its answers about which lines take a comment until each is said. */
function holdLines(): ((answer: Commentable) => void)[] {
  const says: ((answer: Commentable) => void)[] = [];
  answers['comments.commentable'] = () =>
    new Promise<Commentable>((resolve) => {
      says.push(resolve);
    });
  return says;
}

describe('a box on a code block', () => {
  test('`c` on a block’s line opens a box under it, on those lines at the head, kept with the block', async () => {
    const { drawn, writing } = fakeBlock();
    await onBlock(
      writing,
      { from: 5, to: 5 },
      { kind: 'lines', path: PATH, side: 'new', from: 5, to: 5 },
    );
    expect(drawn).toHaveLength(1);
    expect(drawn[0]).toMatchObject({
      at: { file: 'x0', side: 'new', line: 5 },
      options: { focus: true },
    });
    const box = boxIn(drawn[0]!);
    expect(box.state.place).toEqual(onLines(null, 5));
    // The block shows r1; the comment goes on the lines at r2, and its head says so.
    expect(box.state.where).toEqual({ head: 'Line 5 · r2' });
    drawn[0]!.on.change('Mine');
    shut(drawn[0]!, true);
    expect(asked('comments.draft')).toEqual([
      { id: VIEW, place: onLines(null, 5), text: 'Mine', home: blockHome(5) },
    ]);
  });

  test('`c` on a block opens nothing once its tab or its overview is off screen, as another came while its lines were read', async () => {
    const { drawn, writing } = fakeBlock();
    overview.cold = true;
    onTestFinished(() => {
      overview.cold = false;
    });
    const asking = onBlock(
      writing,
      { from: 5, to: 5 },
      { kind: 'lines', path: PATH, side: 'new', from: 5, to: 5 },
    );
    said.screen = 'other';
    await asking;
    expect(drawn).toEqual([]);
    // Nor once the diff is on screen in its place.
    said.screen = VIEW;
    const again = onBlock(
      writing,
      { from: 5, to: 5 },
      { kind: 'lines', path: PATH, side: 'new', from: 5, to: 5 },
    );
    overview.onScreen = false;
    await again;
    expect(drawn).toEqual([]);
  });

  test('it goes on the file, or the pull request, saying why, where it can’t go on the lines', async () => {
    const { drawn, writing } = fakeBlock();
    await onBlock(writing, { from: 4, to: 4 }, { kind: 'file', path: PATH, why: 'changed' });
    expect(boxIn(drawn[0]!).state).toMatchObject({
      place: { kind: 'thread', commit: HEAD, path: PATH, lines: null },
      where: { head: 'File', why: 'These lines changed since r1.' },
    });
    // The pull request deletes the file: GitHub still takes a comment on it, by its old path.
    await onBlock(writing, { from: 6, to: 6 }, { kind: 'gone', path: 'src/old.ts' });
    expect(boxIn(drawn[1]!).state).toMatchObject({
      place: { kind: 'thread', path: 'src/old.ts', lines: null },
      where: { head: 'File', why: 'This pull request deletes this file.' },
    });
    expect(asked('comments.commentable')).toContainEqual({
      id: VIEW,
      // The block shows another commit, but it's the head's lines that are asked about.
      on: NUMBERED,
      path: 'src/old.ts',
      previous: null,
    });
    // It leaves the file alone: the comment goes on the pull request.
    answers['comments.commentable'] = () => ({ kind: 'notInDiff' });
    await onBlock(
      writing,
      { from: 8, to: 8 },
      { kind: 'lines', path: 'docs/usage.md', side: 'new', from: 8, to: 8 },
    );
    await vi.waitFor(() =>
      expect(boxIn(drawn[2]!).state).toMatchObject({
        place: { kind: 'conversation' },
        where: { head: 'Pull request', why: 'This pull request doesn’t change this file.' },
      }),
    );
  });

  test('`c` on a removed line of a block is on that line, wherever the block’s changes start by then', async () => {
    const line = { from: 5, to: 5, side: 'old' } as const;
    answers['comments.commentable'] = (input) => {
      const start: unknown = Reflect.get(Object(Reflect.get(Object(input), 'on')), 'start');
      const kinds = start === START ? '  -++  ' : '  +++  ';
      return { kind: 'diff', hunks: [{ old: 2, new: 2, kinds }] };
    };
    // Unchanged from the layer below, it's on the newer side there, three lines down.
    for (const [start, place] of [
      [LAYER, onLines(null, 8)],
      [START, onOldLine(5)],
    ] as const) {
      startsAt(start);
      const { drawn, writing } = fakeBlock(HEAD, 'x0', start);
      await onBlock(writing, line, sameAtHead(line));
      const box = boxIn(drawn[0]!);
      await relined();
      expect(box.state.place).toEqual(place);
      drawn[0]!.composer.replace(0, 0, 'Why?');
      box.saveNow();
      const on = start === START ? NUMBERED : undefined;
      expect(asked('comments.draft').at(-1)).toMatchObject({ place, on });
      // With its text kept, the next `c` on the line would open it.
      drawn[0]!.composer.replace(0, 'Why?'.length, '');
      shut(drawn[0]!, false);
    }
  });

  describe('once the head’s changes start elsewhere than its block was read from', () => {
    const line = { from: 5, to: 5, side: 'old' } as const;

    test('`c` on a removed line of it is on that line, as the block numbers it', async () => {
      const { drawn, writing } = fakeBlock(HEAD, 'x0', START);
      startsAt(LAYER);
      await onBlock(writing, line, sameAtHead(line));
      await relined();
      const box = boxIn(drawn[0]!);
      expect(box.state.place).toEqual(onOldLine(5));
      expect(asked('comments.commentable')).toEqual([]);
      drawn[0]!.composer.replace(0, 0, 'Why?');
      box.saveNow();
      expect(asked('comments.draft').at(-1)).toMatchObject({ place: onOldLine(5), on: NUMBERED });
    });

    test.each([
      ['before the block is read again', START],
      ['the block read again', LAYER],
    ])('a box waiting to hear of a removed line stays on it, %s', async (_, start) => {
      const { drawn, writing } = fakeBlock(HEAD, 'x0', START);
      const says = holdLines();
      await onBlock(writing, line, sameAtHead(line));
      startsAt(LAYER);
      fakeBlock(HEAD, 'x0', start);
      says[0]!({ kind: 'unknown' });
      await relined();
      const box = boxIn(drawn[0]!);
      expect(box.state.place).toEqual(onOldLine(5));
      expect(box.numbered).toEqual(NUMBERED);
    });

    test.each([HEAD, OLDER])(
      'a line on its newer side is asked about as they start by then, in a block of %s',
      async (commit) => {
        const { drawn, writing } = fakeBlock(commit, 'x0', commit === HEAD ? START : null);
        const says = holdLines();
        const only = { from: 5, to: 5 };
        await onBlock(writing, only, sameAtHead({ side: 'new', ...only }));
        startsAt(LAYER);
        says[0]!({ kind: 'unknown' });
        await vi.waitFor(() => expect(says).toHaveLength(2));
        says[1]!(IN_DIFF);
        await relined();
        expect(asked('comments.commentable')).toMatchObject([
          { on: NUMBERED },
          { on: { ...NUMBERED, start: LAYER } },
        ]);
        expect(boxIn(drawn[0]!).state.place).toEqual(onLines(null, 5));
      },
    );
  });

  describe('on the older side, as the pull request’s changes come to start elsewhere', () => {
    test.each(['between', 'beside'] as const)(
      'an empty box goes to its line, unfocused, with threads %s lines',
      async (mode) => {
        threadsShow.mode = mode;
        onTestFinished(() => {
          threadsShow.mode = 'between';
        });
        const { box, now } = await drawnAgain(5, '', onOldLine(7));
        expect(now.drawn).toHaveLength(1);
        expect(now.drawn[0]).toMatchObject({
          at: { file: 'x0', side: 'old', line: 7 },
          options: { focus: false },
        });
        expect(box.state.place).toEqual(onOldLine(7));
        expect(asked('comments.draft')).toEqual([]);
      },
    );

    test('main is asked once for each start, though it knows of a newer one by then', async () => {
      const { box, now } = await drawnAgain(5, '', onOldLine(7), NEWER);
      expect(now.drawn).toHaveLength(1);
      expect(asked('comments.numbered')).toHaveLength(1);
      // Its block is drawn again, from the same start.
      const next = fakeBlock(HEAD, 'x0', LAYER);
      takenDown(box, now.drawn[0]!.composer);
      restoreBlock(next.writing);
      await relined();
      expect(next.drawn).toHaveLength(1);
      expect(asked('comments.numbered')).toHaveLength(1);
    });

    test('an empty box whose line is gone closes', async () => {
      const { box, now } = await drawnAgain(5, '', null);
      expect(now.drawn).toEqual([]);
      expect(box.open).toBe(false);
    });

    test('a draft main moved is on its line of the block by then, and main isn’t asked', async () => {
      const was = fakeBlock(HEAD, 'x0', START);
      const line = { from: 5, to: 5, side: 'old' } as const;
      answers['comments.commentable'] = () => IN_DIFF;
      await onBlock(was.writing, line, sameAtHead(line));
      await relined();
      const [first] = was.drawn;
      const box = boxIn(first!);
      first!.composer.replace(0, 0, 'Why?');
      const home = { ...blockHome(7, 7, null, 'old'), commit: HEAD, start: LAYER };
      takeDrafts({
        id: VIEW,
        login: 'rozed-bot',
        drafts: [row(onOldLine(7), 'Why?', { home, old: { at: LAYER, base: null } })],
        moved: [{ from: onOldLine(5), to: onOldLine(7) }],
        moves: 1,
      });
      const now = fakeBlock(HEAD, 'x0', LAYER);
      takenDown(box, first!.composer);
      restoreBlock(now.writing);
      await vi.waitFor(() => expect(now.drawn).toHaveLength(1));
      expect(now.drawn[0]!.at).toEqual({ file: 'x0', side: 'old', line: 7 });
      expect(box.state).toMatchObject({ place: onOldLine(7), text: 'Why?' });
      expect(asked('comments.numbered')).toEqual([]);
    });

    test('a draft on an unchanged line stays on it, its comment where it was going', async () => {
      const { box, now, place } = await drawnAgain(4, 'Why?', onOldLine(6));
      expect(place).toEqual(onLines(null, 4));
      expect(now.drawn[0]!.at).toEqual({ file: 'x0', side: 'old', line: 6 });
      expect(box.state).toMatchObject({ place, text: 'Why?' });
      expect(asked('comments.draft').at(-1)).toMatchObject({
        place,
        text: 'Why?',
        home: { at: { side: 'old', from: 6, to: 6 }, start: LAYER },
      });
    });
  });

  test.each<[string, Commentable, string, DraftPlaceRow]>([
    ['the file', { kind: 'diff', hunks: [{ old: 0, new: 0, kinds: '+++' }] }, 'File', onTheFile()],
    ['the pull request', { kind: 'notInDiff' }, 'Pull request', { kind: 'conversation' }],
    ['the file, as Lo can’t tell', { kind: 'unknown' }, 'File', onTheFile()],
  ])(
    '`c` on a block opens the box before main says which lines take a comment, and one sent from it by then goes nowhere if it would go on %s',
    async (_, answer, head, place) => {
      const { drawn, writing } = fakeBlock();
      let say!: (answer: Commentable) => void;
      answers['comments.commentable'] = () =>
        new Promise<Commentable>((resolve) => {
          say = resolve;
        });
      answers['comments.send'] = () => new Promise<SendOutcome>(() => {});
      await onBlock(writing, { from: 5, to: 5 }, sameAtHead({ side: 'new', from: 5, to: 5 }));
      expect(drawn).toHaveLength(1);
      const box = boxIn(drawn[0]!);
      expect(box.state.where).toEqual({ head: 'Line 5 · r2' });
      drawn[0]!.composer.replace(0, 0, 'Look here');
      void send(box, 'review');
      await marked();
      say(answer);
      // It's the box's again, which says where it goes now, and that it hasn't.
      await vi.waitFor(() => expect(box.state.busy).toBe(false));
      expect(asked('comments.send')).toEqual([]);
      expect(box.state).toMatchObject({
        place,
        text: 'Look here',
        where: { head },
        refusal: { kind: 'elsewhere' },
      });
      expect(drawn[0]!.composer).toMatchObject({ frozen: false });
      // Pressed again, it goes where the box says.
      void send(box, 'review');
      await vi.waitFor(() => expect(asked('comments.send')).toHaveLength(1));
      expect(asked('comments.send')).toMatchObject([{ place, text: 'Look here' }]);
    },
  );

  describe('with another comment there before main says where the first goes', () => {
    const onThem: Commentable = { kind: 'diff', hunks: [{ old: 1, new: 1, kinds: '+++++++++' }] };
    const onFile: Commentable = { kind: 'diff', hunks: [{ old: 0, new: 0, kinds: '+++' }] };

    test('a second on its line, opened as the first is sent, holds up neither', async () => {
      const { box, open, say } = await unplaced();
      void send(box, 'review');
      // Main has it as pressed before anyone knows where it goes, in case it doesn't go.
      const pressed = { text: 'Look here', home: blockHome(5), pressed: 'review' };
      expect(lastSaved()).toMatchObject(pressed);
      await marked();
      const second = await open('And here');
      say(onThem);
      await vi.waitFor(() => expect(asked('comments.send')).toHaveLength(1));
      expect(asked('comments.send')).toMatchObject([
        { place: onLines(null, 5), text: 'Look here' },
      ]);
      expect(second.state).toMatchObject({
        place: { ...onLines(null, 5), nth: 1 },
        text: 'And here',
      });
      // The block shows r1, so nothing under it shows the first: a toast says where it goes.
      expect(notice()).toMatchObject({ title: 'Added comment at r2 to review' });
    });

    test('where both turn out to be on the file, each is a comment there', async () => {
      const { box, open, say } = await unplaced();
      void send(box, 'review');
      await marked();
      const second = await open('And here');
      say(onFile);
      await vi.waitFor(() => expect(box.state.refusal).toEqual({ kind: 'elsewhere' }));
      expect(missed.get(VIEW)).toEqual([NOT_SENT]);
      expect(asked('comments.send')).toEqual([]);
      // Its draft there says it was pressed, as the one on its lines did.
      const there = { place: onTheFile(), text: 'Look here', pressed: 'review' };
      expect(asked('comments.draft')).toContainEqual(expect.objectContaining(there));
      await vi.waitFor(() =>
        expect(second.state).toMatchObject({
          place: { ...onTheFile(), nth: 1 },
          text: 'And here',
        }),
      );
      // Pressed again, it goes, whatever's open beside it.
      expect(box.state).toMatchObject({ place: onTheFile(), text: 'Look here' });
      void send(box, 'review');
      await vi.waitFor(() => expect(asked('comments.send')).toHaveLength(1));
      expect(asked('comments.send')).toMatchObject([{ place: onTheFile(), text: 'Look here' }]);
    });

    test('where it turns out to be on the pull request, whose own box has a draft, it’s another there', async () => {
      const pulls = timelineBox(VIEW, { kind: 'conversation' })!;
      drawnInTimeline(pulls, composerOf('', noEvents()), () => undefined);
      pulls.set({ text: 'Ship it?' });
      const { box, say } = await unplaced();
      void send(box, 'review');
      await marked();
      say({ kind: 'notInDiff' });
      await vi.waitFor(() => expect(box.state.refusal).toEqual({ kind: 'elsewhere' }));
      const place = { kind: 'conversation', nth: 1 };
      expect(box.state).toMatchObject({ place, where: { head: 'Pull request' } });
      // Each stays in its own box: the timeline's isn't taken there.
      expect(bringToTimeline(VIEW)).toBe(false);
      expect(timelineBox(VIEW, { kind: 'conversation' })).toBe(pulls);
      expect(pulls.state.text).toBe('Ship it?');
      void send(box, 'review');
      await vi.waitFor(() => expect(asked('comments.send')).toHaveLength(1));
      expect(asked('comments.send')).toMatchObject([{ place, text: 'Look here' }]);
    });

    test.each([
      ['gives way to it, and then says it’s on the block', false, undefined],
      ['stays while focus is in it', true, 1],
    ])('the timeline’s box, empty, %s', async (_, focused, nth) => {
      const pulls = timelineBox(VIEW, { kind: 'conversation' })!;
      const composer = composerOf('', noEvents());
      drawnInTimeline(pulls, composer, () => undefined);
      const { box, say } = await unplaced();
      pulls.set({ focused });
      say({ kind: 'notInDiff' });
      await vi.waitFor(() => expect(box.state.place).toEqual({ kind: 'conversation', nth }));
      expect(composer.closed).toBe(focused ? undefined : 'dismiss');
      expect(timelineBoxes.get(VIEW).own).toBe(focused ? pulls : undefined);
      expect(timelineBoxes.get(VIEW).away).toBe('block');
    });
  });

  test('a second comment on the pull request comes to the timeline’s box once the first has posted', async () => {
    answers['comments.commentable'] = () => ({ kind: 'notInDiff' });
    const { drawn, writing } = fakeBlock();
    const open = () =>
      onBlock(writing, { from: 5, to: 5 }, sameAtHead({ side: 'new', from: 5, to: 5 }));
    await open();
    const first = boxIn(drawn[0]!);
    await vi.waitFor(() => expect(first.state.place).toEqual({ kind: 'conversation' }));
    drawn[0]!.composer.replace(0, 0, 'Look here');
    let answer!: (outcome: SendOutcome) => void;
    answers['comments.send'] = () =>
      new Promise<SendOutcome>((resolve) => {
        answer = resolve;
      });
    const sending = send(first, 'review');
    await vi.waitFor(() => expect(answer).toBeDefined());
    await open();
    const second = boxIn(drawn.at(-1)!);
    expect(second).not.toBe(first);
    drawn.at(-1)!.composer.replace(0, 0, 'And here');
    answer({
      kind: 'sent',
      pending: false,
      joined: false,
      thread: null,
      landedOn: null,
      comment: 'IC_9',
    });
    await sending;
    expect(bringToTimeline(VIEW)).toBe(true);
    expect(timelineBox(VIEW, { kind: 'conversation' })).toBe(second);
    expect(second.state.text).toBe('And here');
  });

  describe('with several drafts where the comment would go', () => {
    const PULL: DraftPlaceRow = { kind: 'conversation' };
    const SECOND: DraftPlaceRow = { kind: 'conversation', nth: 1 };
    const NOT_CHANGED: Commentable = { kind: 'notInDiff' };

    /** The box at the timeline's end, drawn there with `text` in it. */
    const inTimeline = (text: string) => {
      const pulls = timelineBox(VIEW, PULL)!;
      const composer = composerOf(text, noEvents());
      drawnInTimeline(pulls, composer, () => undefined);
      pulls.set({ text });
      return { pulls, composer };
    };

    test('`c` on the line one was written on opens it, and elsewhere the newest', async () => {
      answers['comments.commentable'] = () => NOT_CHANGED;
      const { drawn, writing } = fakeBlock();
      // Main has said already that the pull request doesn't change the file.
      await onBlockLine(writing, 5);
      await new Promise((resolve) => setTimeout(resolve, 0));
      shut(drawn.pop()!, false);
      takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [] });
      takeDrafts({
        id: VIEW,
        login: 'rozed-bot',
        drafts: [
          row(PULL, 'In the timeline', { savedAt: 2 }),
          row(SECOND, 'On line 5', { savedAt: 1, home: blockHome(5, 5, 'untouched') }),
        ],
      });
      await onBlockLine(writing, 5);
      expect(drawn.map((each) => each.composer.text)).toEqual(['On line 5']);
      shut(drawn[0]!, true);
      await onBlockLine(writing, 7);
      expect(drawn[1]).toMatchObject({ at: { line: 7 }, composer: { text: 'In the timeline' } });
      // Typed in since, it's the newest.
      shut(drawn[1]!, true);
      await onBlockLine(writing, 5);
      vi.setSystemTime(Date.now() + 1000);
      drawn[2]!.on.change('On line 5, again');
      shut(drawn[2]!, true);
      await onBlockLine(writing, 8);
      expect(drawn[3]).toMatchObject({ at: { line: 8 }, composer: { text: 'On line 5, again' } });
    });

    test.each([
      ['the one it had', 'Typing', false, 'Typing'],
      ['its own while focus is in it, with nothing in it yet', '', true, ''],
      ['the block’s, with nothing in its own', '', false, 'On the block'],
    ])('as the block goes, the timeline’s box shows %s', async (_, text, focused, shows) => {
      const block = fakeBlock();
      const { pulls } = inTimeline(text);
      // Written in last, whatever's left in it.
      pulls.saveSoon();
      pulls.dropSave();
      takeDrafts({
        id: VIEW,
        login: 'rozed-bot',
        drafts: [
          row(SECOND, 'On the block', {
            savedAt: text === '' ? 3 : Date.now() + 1000,
            home: blockHome(7, 7, 'untouched'),
          }),
          ...(text === '' ? [] : [row(PULL, text, { savedAt: 1 })]),
        ],
      });
      pulls.set({ focused });
      overview.blocks.clear();
      overview.has.set(block.block.key, false);
      reopenAll();
      await Promise.resolve();
      const { own } = timelineBoxes.get(VIEW);
      expect(own?.state.text).toBe(shows);
      expect(timelineBox(VIEW, PULL)).toBe(own);
    });

    test('one asked for by its toast opens on its line, over the one open there, whose words are kept', async () => {
      answers['comments.commentable'] = () => NOT_CHANGED;
      answers['comments.send'] = () => ({
        kind: 'refused',
        refusal: { kind: 'github', message: 'Validation failed' },
      });
      const { drawn, writing } = fakeBlock();
      await onBlockLine(writing, 5);
      await vi.waitFor(() => expect(boxIn(drawn[0]!).state.place).toEqual(PULL));
      drawn[0]!.composer.replace(0, 0, 'First');
      const sent = send(boxIn(drawn[0]!), 'review');
      await onBlockLine(writing, 5);
      const second = boxIn(drawn[1]!);
      drawn[1]!.composer.replace(0, 0, 'Second');
      second.set({ focused: true });
      await sent;
      expect(notice()?.action?.label).toBe('Show comment');
      notice()!.action!.onClick();
      expect(drawn[2]).toMatchObject({ at: { line: 5 }, composer: { text: 'First' } });
      expect(drawn[1]!.composer.closed).toBe('dismiss');
      expect(second).toMatchObject({ open: false, state: { text: 'Second' } });
      expect(asked('comments.draft').at(-1)).toMatchObject({ place: SECOND, text: 'Second' });
    });

    test('between lines, a draft closed on a line opens by `c` there, before main says where its comment goes too', async () => {
      const old = { ...onTheFile(), commit: OLDER };
      const { drawn, writing } = fakeBlock();
      answers['comments.commentable'] = () => new Promise<Commentable>(() => {});
      takeDrafts({
        id: VIEW,
        login: 'rozed-bot',
        drafts: [row(old, 'On the file', { home: blockHome(5, 5, 'changed') })],
      });
      await onBlockLine(writing, 5);
      expect(drawn.map((each) => each.composer.text)).toEqual(['On the file']);
      expect(boxIn(drawn[0]!).state.place).toEqual(old);
    });

    test.each([
      ['with nothing written, is the draft there', '', 'On the file'],
      ['with words in it, stays, and is another there', 'New', 'New'],
    ])('a box opened on lines that turn out to take no comment, %s', async (_, typed, shows) => {
      const { drawn, writing } = fakeBlock();
      let say!: (answer: Commentable) => void;
      answers['comments.commentable'] = () =>
        new Promise<Commentable>((resolve) => {
          say = resolve;
        });
      takeDrafts({
        id: VIEW,
        login: 'rozed-bot',
        drafts: [row(onTheFile(), 'On the file', { savedAt: 1 })],
      });
      await onBlockLine(writing, 5);
      const box = boxIn(drawn[0]!);
      box.set({ focused: true });
      if (typed !== '') drawn[0]!.composer.replace(0, 0, typed);
      say({ kind: 'diff', hunks: [{ old: 0, new: 0, kinds: '+++' }] });
      await vi.waitFor(() => {
        const open = drawn.filter((each) => !each.composer.closed);
        expect(open.map((each) => boxIn(each).state)).toMatchObject([
          { text: shows, where: { head: 'File' } },
        ]);
      });
      expect(draftsIn(VIEW)).toBe(typed === '' ? 1 : 2);
    });

    /**
     * What the timeline's box had, sent and then refused, with `written` in the one that took its
     * place, on screen by then.
     */
    const refusedAfter = async (written: string) => {
      const { pulls } = inTimeline('First');
      let answer!: (outcome: SendOutcome) => void;
      answers['comments.send'] = () =>
        new Promise<SendOutcome>((resolve) => {
          answer = resolve;
        });
      const sent = send(pulls, 'now');
      const next = timelineBoxes.get(VIEW).own!;
      expect(next).not.toBe(pulls);
      expect(next.state).toMatchObject({ place: SECOND, text: '' });
      drawnInTimeline(next, composerOf('', noEvents()), () => undefined);
      if (written !== '') {
        next.set({ text: written });
        next.saveSoon();
      }
      await vi.waitFor(() => expect(answer).toBeDefined());
      said.timeline = true;
      answer({ kind: 'refused', refusal: { kind: 'github', message: 'Validation failed' } });
      await sent;
      expect(pulls.state).toMatchObject({ text: 'First', refusal: { kind: 'github' } });
      return { pulls, next };
    };

    test('the timeline’s box is another from the press, and has the text back if it doesn’t go', async () => {
      const before = notice();
      const { pulls } = await refusedAfter('');
      expect(timelineBoxes.get(VIEW).own).toBe(pulls);
      expect(hasBox(VIEW, SECOND)).toBe(false);
      expect(notice()).toBe(before);
    });

    test('with another written there since, the one that didn’t go waits, and a toast shows it', async () => {
      const { pulls, next } = await refusedAfter('Second');
      expect(timelineBoxes.get(VIEW).own).toBe(next);
      expect(notice()).toMatchObject({ action: { label: 'Show comment' } });
      notice()!.action!.onClick();
      expect(timelineBoxes.get(VIEW).own).toBe(pulls);
    });
  });

  test('a comment sent from a block before main says which lines take one goes on its lines once main says they do', async () => {
    const { drawn, writing } = fakeBlock();
    let say!: (answer: Commentable) => void;
    answers['comments.commentable'] = () =>
      new Promise<Commentable>((resolve) => {
        say = resolve;
      });
    answers['comments.send'] = () => new Promise<SendOutcome>(() => {});
    await onBlock(writing, { from: 5, to: 5 }, sameAtHead({ side: 'new', from: 5, to: 5 }));
    drawn[0]!.composer.replace(0, 0, 'Look here');
    void send(boxIn(drawn[0]!), 'review');
    await marked();
    expect(asked('comments.send')).toEqual([]);
    say({ kind: 'diff', hunks: [{ old: 1, new: 1, kinds: '+'.repeat(9) }] });
    await vi.waitFor(() => expect(asked('comments.send')).toHaveLength(1));
    expect(asked('comments.send')).toMatchObject([{ place: onLines(null, 5) }]);
  });

  test('`c` on a line a box is open on, as one on a range ending there, focuses that box', async () => {
    const { drawn, writing } = fakeBlock();
    const onRange = { kind: 'lines', path: PATH, side: 'new', from: 4, to: 6 } as const;
    await onBlock(writing, { from: 4, to: 6 }, onRange);
    const first = drawn[0]!;
    const focused = first.composer.focused;
    await onBlock(writing, { from: 6, to: 6 }, { ...onRange, from: 6 });
    expect(drawn).toHaveLength(1);
    expect(first.composer.focused).toBe(focused + 1);
    // Once it's shut, `c` there opens one of its own.
    shut(first, true);
    await onBlock(writing, { from: 6, to: 6 }, { ...onRange, from: 6 });
    expect(drawn).toHaveLength(2);
    expect(boxIn(drawn[1]!).state.place).toEqual(onLines(null, 6));
    // And so in the diff.
    const onDiff = fakeDiff();
    const span = { kind: 'line', at: { file: 'f0', side: 'new', from: 4, to: 6 } } as const;
    await comment(tab(), span, 'review');
    const before = onDiff.drawn[0]!.composer.focused;
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 6 } }, 'review');
    expect(onDiff.drawn).toHaveLength(1);
    expect(onDiff.drawn[0]!.composer.focused).toBe(before + 1);
  });

  test('a box moves between its block and the diff with its text, and its draft’s home with it', async () => {
    const block = fakeBlock();
    const onDiff = fakeDiff();
    const onLine = { kind: 'lines', path: PATH, side: 'new', from: 5, to: 5 } as const;
    await onBlock(block.writing, { from: 5, to: 5 }, onLine);
    block.drawn[0]!.on.change('Mine');
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
    expect(block.drawn[0]!.composer.closed).toBe('dismiss');
    expect(onDiff.drawn.map((each) => each.composer.text)).toEqual(['Mine']);
    expect(asked('comments.draft').at(-1)).toEqual({
      id: VIEW,
      place: onLines(null, 5),
      text: 'Mine',
      home: null,
    });
    await onBlock(block.writing, { from: 5, to: 5 }, onLine);
    expect(onDiff.drawn[0]!.composer.closed).toBe('dismiss');
    expect(block.drawn).toHaveLength(2);
    expect(block.drawn[1]!.composer.text).toBe('Mine');
    expect(asked('comments.draft').at(-1)).toMatchObject({ text: 'Mine', home: blockHome(5) });
  });

  test('after a restart, a draft written from a block reopens under it, whatever its place', async () => {
    const block = fakeBlock();
    const onDiff = fakeDiff();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: wereOpen(
        row(onLines(null, 5), 'On the line', { savedAt: 1, restored: true, home: blockHome(5) }),
        row({ kind: 'conversation' }, 'On the pull request', {
          savedAt: 2,
          restored: true,
          home: blockHome(7),
        }),
      ),
    });
    await Promise.resolve();
    expect(onDiff.drawn).toEqual([]);
    expect(
      block.drawn.map(({ at, options, composer }) => [at, options?.focus, composer.text]),
    ).toEqual([
      [{ file: 'x0', side: 'new', line: 5 }, false, 'On the line'],
      [{ file: 'x0', side: 'new', line: 7 }, false, 'On the pull request'],
    ]);
  });

  test('after a restart, a draft says again why it goes where it does', async () => {
    const block = fakeBlock();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: wereOpen(
        row(onTheFile(), 'On the file', { savedAt: 1, home: blockHome(6, 6, 'changed') }),
        row({ kind: 'conversation' }, 'On the pull request', {
          savedAt: 2,
          home: blockHome(8, 8, 'untouched'),
        }),
      ),
    });
    await Promise.resolve();
    expect(block.drawn.map((each) => boxIn(each).state.where)).toEqual([
      { head: 'File', why: 'These lines changed since r1.' },
      { head: 'Pull request', why: 'This pull request doesn’t change this file.' },
    ]);
  });

  test('a draft whose block the overview no longer has opens where one with none would', async () => {
    const block = fakeBlock();
    const onDiff = fakeDiff();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: wereOpen(
        row(onLines(null, 5), 'On the line', { savedAt: 1, home: blockHome(5) }),
        row(onTheFile(), 'On the file', { savedAt: 2, home: blockHome(6, 6, 'changed') }),
        row({ kind: 'conversation' }, 'On the pull request', {
          savedAt: 3,
          home: blockHome(7, 7, 'untouched'),
        }),
      ),
    });
    await Promise.resolve();
    expect(block.drawn.map((each) => lineOf(each.at))).toEqual([5, 6, 7]);
    expect(onDiff.drawn).toEqual([]);
    // The overview moves to a newer push: its block, a newer one's, isn't this one, which goes with
    // its boxes. Lines and a file open in the diff; the pull request's is the timeline's.
    overview.blocks.clear();
    overview.has.set(block.block.key, false);
    for (const each of block.drawn) takenDown(boxIn(each), each.composer);
    await Promise.resolve();
    expect(onDiff.drawn.map(({ at, composer }) => [at, composer.text])).toEqual([
      [{ file: 'f0', side: 'new', line: 5 }, 'On the line'],
      [{ file: 'f0' }, 'On the file'],
    ]);
    expect(block.drawn).toHaveLength(3);
    // Each in one box only: its block drawn again, the boxes stay where they are.
    const again = fakeBlock();
    reopenAll();
    await Promise.resolve();
    expect(again.drawn).toEqual([]);
    expect(onDiff.drawn).toHaveLength(2);
  });

  test('drawn again with no input, the diff keeps a box open in it on its line, focused, though its block is back', async () => {
    const onDiff = fakeDiff();
    const key = blockKey(OLDER, PATH, 3, 9);
    overview.has.set(key, false);
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: wereOpen(row(onLines(null, 5), 'On the line', { savedAt: 1, home: blockHome(5) })),
    });
    await Promise.resolve();
    const [first] = onDiff.drawn;
    const box = boxIn(first!);
    // Focus is in it, and the overview has its block again, drawn: it stays where it is.
    box.set({ focused: true });
    overview.has.delete(key);
    const block = fakeBlock();
    reopenAll();
    await Promise.resolve();
    expect(block.drawn).toEqual([]);
    // The diff is drawn again, as when the local copy's files take the place of GitHub's: its
    // frame goes, and the diff drawn anew draws it on its line, focused, and nowhere else.
    takenDown(box, first!.composer);
    const again = fakeDiff();
    restore(VIEW);
    reopenAll();
    await Promise.resolve();
    expect(
      again.drawn.map(({ at, options, composer }) => [at, options?.focus, composer.text]),
    ).toEqual([[{ file: 'f0', side: 'new', line: 5 }, true, 'On the line']]);
    // As it was, which the code view reads.
    expect(again.drawn[0]!.options?.kept).toEqual({ text: 'On the line', editor: 'as it was' });
    expect(block.drawn).toEqual([]);
  });

  test('drawn again after a key, the diff opens a box that had focus without it', async () => {
    const { box, drawn } = await opened();
    box.set({ focused: true });
    takenDown(box, drawn[0]!.composer);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }));
    const again = fakeDiff();
    restore(VIEW);
    expect(again.drawn.map(({ at, options }) => [at, options?.focus])).toEqual([
      [{ file: 'f0', side: 'new', line: 5 }, false],
    ]);
  });

  test('drawn again by a press on a banner’s button, which took its focus, the diff opens the box focused, and not once the reader went to the code', async () => {
    const { box, drawn } = await opened();
    box.set({ focused: true });
    box.blurred(document.createElement('button'));
    expect(box.state.focused).toBe(false);
    takenDown(box, drawn[0]!.composer);
    const again = fakeDiff();
    restore(VIEW);
    expect(again.drawn.map(({ options }) => options?.focus)).toEqual([true]);

    const middle = document.createElement('div');
    middle.dataset['loMiddleView'] = 'diff';
    const code = document.createElement('div');
    middle.append(code);
    box.set({ focused: true });
    box.blurred(code);
    takenDown(box, again.drawn[0]!.composer);
    const last = fakeDiff();
    restore(VIEW);
    expect(last.drawn.map(({ options }) => options?.focus)).toEqual([false]);
  });

  test('back after keys pressed in another view, the diff opens the box that had focus as it was left with it', async () => {
    const { box, drawn } = await opened();
    box.set({ focused: true });
    noteFocusIn(VIEW);
    takenDown(box, drawn[0]!.composer);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }));
    focusAgainIn(VIEW);
    const again = fakeDiff();
    restore(VIEW);
    expect(again.drawn.map(({ options }) => options?.focus)).toEqual([true]);
    // One left without it opens as it is on any way back.
    box.set({ focused: false });
    noteFocusIn(VIEW);
    takenDown(box, again.drawn[0]!.composer);
    focusAgainIn(VIEW);
    const last = fakeDiff();
    restore(VIEW);
    expect(last.drawn.map(({ options }) => options?.focus)).toEqual([false]);
  });

  test('drawn again with its lines still coming, a box that had focus opens without it after a key Lo’s command took', async () => {
    const { box, drawn } = await opened();
    box.set({ focused: true });
    takenDown(box, drawn[0]!.composer);
    let coming = true;
    const again = fakeDiff(() => coming);
    restore(VIEW);
    expect(again.drawn).toEqual([]);
    // `e` in the diff, as a press sends it: Lo's command takes it.
    const before = commanded;
    for (const type of ['keydown', 'keyup']) {
      const init = { key: 'e', code: 'KeyE', bubbles: true, cancelable: true };
      document.body.dispatchEvent(new KeyboardEvent(type, init));
    }
    expect(commanded).toBe(before + 1);
    // The lines come, and the box opens on them, as it was, unfocused.
    coming = false;
    restore(VIEW);
    expect(again.drawn.map(({ at, options }) => [at, options?.focus])).toEqual([
      [{ file: 'f0', side: 'new', line: 5 }, false],
    ]);
  });

  test('drawn again with its lines still coming, a box that had focus opens without it after a command chosen in the app menu', async () => {
    const { box, drawn } = await opened();
    box.set({ focused: true });
    takenDown(box, drawn[0]!.composer);
    let coming = true;
    const again = fakeDiff(() => coming);
    restore(VIEW);
    // A click in the macOS menu bar makes no event in the page; the command it chose runs.
    const menu = defineCommands('menu', {
      act: {
        label: 'Act',
        group: 'Review',
        keys: [],
        bar: { menu: 'View', section: 'diff', order: 10 },
      },
    });
    let ran = 0;
    const handler = {
      run() {
        ran += 1;
      },
    };
    const commands = commandsOf(menu).map((command) => ({ ...command, handler }));
    expect(
      runFromBar(new Registry({ system: 'mac', commands }), 'menu.act', { kind: 'none' }),
    ).toBe(true);
    expect(ran).toBe(1);
    coming = false;
    restore(VIEW);
    expect(again.drawn.map(({ at, options }) => [at, options?.focus])).toEqual([
      [{ file: 'f0', side: 'new', line: 5 }, false],
    ]);
  });

  test('drawn again with its lines still coming, a box that had focus opens without it while a key Lo’s command took is held', async () => {
    const { box, drawn } = await opened();
    box.set({ focused: true });
    takenDown(box, drawn[0]!.composer);
    let coming = true;
    const again = fakeDiff(() => coming);
    restore(VIEW);
    // `e` pressed and held: Lo's command takes it, and it isn't let go yet.
    const init = { key: 'e', code: 'KeyE', bubbles: true, cancelable: true };
    const before = commanded;
    document.body.dispatchEvent(new KeyboardEvent('keydown', init));
    expect(commanded).toBe(before + 1);
    // The lines come meanwhile, and the box opens on them unfocused.
    coming = false;
    restore(VIEW);
    expect(again.drawn.map(({ at, options }) => [at, options?.focus])).toEqual([
      [{ file: 'f0', side: 'new', line: 5 }, false],
    ]);
    document.body.dispatchEvent(new KeyboardEvent('keyup', init));
  });

  test('drawn again with its lines still coming, a box that had focus opens without it while the first key of Lo’s sequence waits for the rest', async () => {
    const { box, drawn } = await opened();
    box.set({ focused: true });
    takenDown(box, drawn[0]!.composer);
    let coming = true;
    const again = fakeDiff(() => coming);
    restore(VIEW);
    // `z` of `z a`, which is the reader's input only as the sequence ends.
    press('z');
    // The lines come meanwhile, and the box opens on them unfocused, so `a` ends the sequence.
    coming = false;
    restore(VIEW);
    expect(again.drawn.map(({ at, options }) => [at, options?.focus])).toEqual([
      [{ file: 'f0', side: 'new', line: 5 }, false],
    ]);
    const before = commanded;
    press('a');
    expect(commanded).toBe(before + 1);
  });

  test.each([
    ['opens there, focused, as they come', false],
    ['stays closed as its mark once the reader does something else meanwhile', true],
  ])('a draft asked for whose file’s lines are on their way %s', async (_, meanwhile) => {
    let coming = true;
    const { drawn, drafts } = fakeDiff(() => coming);
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [row(onLines(null, 5), 'Later')] });
    await marked();
    drafts.current[0]!.open();
    expect(drawn).toEqual([]);
    if (meanwhile) press('e');
    coming = false;
    restore(VIEW);
    await marked();
    const boxes = drawn.map(({ at, options }) => [at, options?.focus]);
    expect(boxes).toEqual(meanwhile ? [] : [[{ file: 'f0', side: 'new', line: 5 }, true]]);
    expect(drafts.current).toMatchObject([{ words: 'line 5', shown: !meanwhile }]);
  });

  test('drawn again without its line, a box opens under its file’s header there, still on its line, though its block is back', async () => {
    const key = blockKey(OLDER, PATH, 3, 9);
    overview.has.set(key, false);
    const onDiff = fakeDiff();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: wereOpen(
        row(onOldLine(4), 'From the block', { savedAt: 1, home: blockHome(4, 4, null, 'old') }),
        row(onOldLine(6), 'Written in the diff', { savedAt: 2 }),
      ),
    });
    await Promise.resolve();
    expect(onDiff.drawn.map(({ composer }) => composer.text)).toEqual([
      'From the block',
      'Written in the diff',
    ]);
    // The overview has the first's block again, and the diff is drawn again with no older side.
    overview.has.delete(key);
    const block = fakeBlock();
    for (const each of onDiff.drawn) takenDown(boxIn(each), each.composer);
    const again = fakeDiff(() => false, true);
    restore(VIEW);
    reopenAll();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(again.drawn.map(({ at, composer }) => [at, composer.text])).toEqual([
      [{ file: 'f0' }, 'From the block'],
      [{ file: 'f0' }, 'Written in the diff'],
    ]);
    expect(block.drawn).toEqual([]);
    // It says where it goes, as its place does: on its line.
    expect(boxIn(again.drawn[1]!).state.place).toEqual(onOldLine(6));
  });

  test('drawn again with neither its line nor its file, a box opens under its block if the overview has it, else nowhere, saying so, until its line is drawn', async () => {
    const onDiff = fakeDiff();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: wereOpen(
        row(onLines(null, 4), 'From the block', { savedAt: 1, home: blockHome(4) }),
        row(onLines(5, 6), 'Written in the diff', { savedAt: 2 }),
      ),
    });
    // The overview has no block yet.
    await Promise.resolve();
    for (const each of onDiff.drawn) {
      boxIn(each).set({ focused: true });
      takenDown(boxIn(each), each.composer);
    }
    // The diff drawn anew is of another push, and the overview has the first's block now.
    const block = fakeBlock();
    const other = fakeDiff();
    other.shown.at = OLDER;
    restore(VIEW);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(other.drawn).toEqual([]);
    expect(block.drawn.map(({ at, options }) => [at, options?.focus])).toEqual([
      [{ file: 'x0', side: 'new', line: 4 }, false],
    ]);
    // The other is in no box, and the status bar says so, once.
    expect(keptAway.get(VIEW).map((kept) => kept.where)).toEqual(['backoff.ts · lines 5–6 · r2']);
    restore(VIEW);
    expect(keptAway.get(VIEW)).toHaveLength(1);
    // The next diff with its lines opens it there, unfocused, as a draft restored.
    const back = fakeDiff();
    restore(VIEW);
    expect(back.drawn).toMatchObject([
      {
        at: { file: 'f0', side: 'new', from: 5, to: 6 },
        options: { focus: false, name: boxIn(back.drawn[0]!).id },
        composer: { text: 'Written in the diff' },
      },
    ]);
    await marked();
    expect(keptAway.get(VIEW)).toEqual([]);
  });

  test('a box the diff takes down opens in one drawn over the last as that goes, never counted as kept', async () => {
    const { box, drawn } = await opened();
    // The diff drawn anew is drawn over the last one, which still holds the box: nothing opens.
    const again = fakeDiff();
    restore(VIEW);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(again.drawn).toEqual([]);
    expect(keptAway.get(VIEW)).toEqual([]);
    // The last one goes with the box, and the diff drawn anew opens it on its line, as it was.
    takenDown(box, drawn[0]!.composer);
    await marked();
    expect(keptAway.get(VIEW)).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(again.drawn.map(({ at, composer }) => [at, composer.text])).toEqual([
      [{ file: 'f0', side: 'new', line: 5 }, 'Ship it?'],
    ]);
    expect(keptAway.get(VIEW)).toEqual([]);
  });

  test('a box taken down by another comparison without its file is counted as kept, with nothing drawn again after', async () => {
    const { box, drawn } = await opened();
    // Another comparison, without the box's file, is drawn over the last one before that goes.
    const other = fakeDiff();
    other.shown.files = [];
    restore(VIEW);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(keptAway.get(VIEW)).toEqual([]);
    takenDown(box, drawn[0]!.composer);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(other.drawn).toEqual([]);
    expect(keptAway.get(VIEW).map((kept) => kept.where)).toEqual(['backoff.ts · line 5 · r2']);
    expect(keptCount(keptAway.get(VIEW))).toBe('1 kept draft');
  });

  test('a box open in a tab left is counted only once the diff drawn as the tab is shown again has nowhere to open it', async () => {
    const { box, drawn } = await opened();
    // Another tab is shown, and this one's diff goes with it: the box is kept, uncounted, and
    // nothing opens it meanwhile.
    said.screen = 'other';
    takenDown(box, drawn[0]!.composer);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(keptAway.get(VIEW)).toEqual([]);
    expect(drawn).toHaveLength(1);
    // Shown again, without the box's file: the diff drawn has nowhere to open it, and counts it.
    said.screen = VIEW;
    const again = fakeDiff();
    again.shown.files = [];
    restore(VIEW);
    await marked();
    expect(again.drawn).toEqual([]);
    expect(keptAway.get(VIEW).map((kept) => kept.where)).toEqual(['backoff.ts · line 5 · r2']);
  });

  test('a box open in a tab left opens as it was in the diff drawn as the tab is shown again', async () => {
    const { box, drawn } = await opened();
    said.screen = 'other';
    takenDown(box, drawn[0]!.composer);
    await new Promise((resolve) => setTimeout(resolve, 0));
    said.screen = VIEW;
    const again = fakeDiff();
    restore(VIEW);
    expect(again.drawn.map(({ at, composer }) => [at, composer.text])).toEqual([
      [{ file: 'f0', side: 'new', line: 5 }, 'Ship it?'],
    ]);
    expect(keptAway.get(VIEW)).toEqual([]);
  });

  test('a box open as its tab closes is neither counted nor opened again', async () => {
    const { box, drawn } = await opened();
    // Its boxes are forgotten as the tab closes, before its diff goes.
    keepBoxesOf(new Set());
    takenDown(box, drawn[0]!.composer);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(keptAway.get(VIEW)).toEqual([]);
    expect(drawn).toHaveLength(1);
  });

  test('boxes the diff takes down together wait for their file’s lines, however long those take, and open as they come', async () => {
    const fake = fakeDiff();
    for (const line of [3, 5, 6]) {
      await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line } }, 'review');
      fake.drawn.at(-1)!.on.change(`On line ${line}`);
    }
    const boxes = fake.drawn.map((each) => boxIn(each));
    expect(boxes.every((each) => each.open)).toBe(true);
    // The diff drawn anew doesn't have their lines yet, and they wait for them.
    let coming = true;
    const again = fakeDiff(() => coming);
    for (const [at, each] of fake.drawn.entries()) takenDown(boxes[at]!, each.composer);
    // Other files' lines come, over and over.
    for (let at = 0; at < 30; at++) {
      restoreSoon(VIEW);
      await Promise.resolve();
    }
    expect(again.drawn).toEqual([]);
    expect(boxes.every((each) => each.open && each.kept)).toBe(true);
    coming = false;
    restoreSoon(VIEW);
    await Promise.resolve();
    expect(again.drawn.map(({ at, composer }) => [at, composer.text])).toEqual(
      [3, 5, 6].map((line) => [{ file: 'f0', side: 'new', line }, `On line ${line}`]),
    );
  });

  test('a box whose file’s lines can’t be read after all opens under the file’s header', async () => {
    const { box, drawn } = await opened();
    let coming = true;
    const again = fakeDiff((at) => coming || onALine(at));
    takenDown(box, drawn[0]!.composer);
    await Promise.resolve();
    expect(again.drawn).toEqual([]);
    coming = false;
    restoreSoon(VIEW);
    await Promise.resolve();
    expect(again.drawn.map(({ at, composer }) => [at, composer.text])).toEqual([
      [{ file: 'f0' }, 'Ship it?'],
    ]);
  });

  test('drafts the diff drawn again had nowhere to open have one item in the status bar, whose list says where each is', async () => {
    const onDiff = fakeDiff();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [
        row(onLines(5, 6), 'One', { savedAt: 1 }),
        row(onLines(null, 8), 'Two', { savedAt: 2 }),
      ],
    });
    await Promise.resolve();
    for (const each of onDiff.drawn) takenDown(boxIn(each), each.composer);
    // The diff drawn anew is of another push.
    const other = fakeDiff();
    other.shown.at = OLDER;
    restore(VIEW);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(other.drawn).toEqual([]);
    expect(keptAway.get(VIEW).map((kept) => kept.where)).toEqual([
      'backoff.ts · lines 5–6 · r2',
      'backoff.ts · line 8 · r2',
    ]);
    expect(keptCount(keptAway.get(VIEW))).toBe('2 kept drafts');
    expect(keptCount(keptAway.get(VIEW).slice(1))).toBe('1 kept draft');
    expect(keptCount([])).toBeUndefined();
    // Its click, and its command, open the list of them.
    expect(keptList.get(VIEW)).toBeUndefined();
    showKeptDrafts(VIEW);
    expect(keptList.get(VIEW)).toMatchObject({ keyed: true });
  });

  test('a draft closed by the reader is counted once the diff on screen has no place for it, from the frame that diff is drawn in, and no more once it does', async () => {
    const { drawn } = await opened();
    shut(drawn[0]!, true);
    await marked();
    expect(keptAway.get(VIEW)).toEqual([]);
    const other = fakeDiff();
    other.shown.at = OLDER;
    restore(VIEW);
    await marked();
    expect(keptAway.get(VIEW).map((kept) => kept.where)).toEqual(['backoff.ts · line 5 · r2']);
    const back = fakeDiff();
    restore(VIEW);
    await marked();
    expect(keptAway.get(VIEW)).toEqual([]);
    expect([other.drawn, back.drawn]).toEqual([[], []]);
    expect(back.drafts.current).toMatchObject([{ words: 'line 5', shown: false }]);
  });

  test('a draft main moves to a newer push stays its mark on the diff on screen, on the lines that has, until the next takes its place', async () => {
    const { drawn, drafts } = await opened();
    shut(drawn[0]!, true);
    await vi.waitFor(() => expect(asked('comments.draft')).toHaveLength(1));
    const from = onLines(null, 5);
    const to = { ...onLines(null, 9), commit: NEWER };
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(to, 'Ship it?')],
      moved: [{ from, to }],
    });
    await marked();
    const marks = (of: typeof drafts) => of.current.map(({ at, words }) => [at, words]);
    expect(marks(drafts)).toEqual([[{ file: 'f0', side: 'new', line: 5 }, 'line 5']]);
    expect(keptAway.get(VIEW)).toEqual([]);
    const next = fakeDiff();
    next.shown.at = NEWER;
    restore(VIEW);
    await marked();
    expect(marks(next.drafts)).toEqual([[{ file: 'f0', side: 'new', line: 9 }, 'line 9']]);
    expect(keptAway.get(VIEW)).toEqual([]);
    // Back on the older one, it's away: its lines are the newer's.
    const back = fakeDiff();
    restore(VIEW);
    await marked();
    expect(marks(back.drafts)).toEqual([]);
    expect(keptAway.get(VIEW).map((kept) => kept.where)).toEqual(['backoff.ts · line 9 · r3']);
  });

  test('a kept draft opens from the list on the revision it was written on, focused, once that’s on screen, unless the reader did something else', async () => {
    const { drawn, box } = await opened();
    shut(drawn[0]!, true);
    const other = fakeDiff();
    other.shown.at = OLDER;
    restore(VIEW);
    await marked();
    const [kept] = keptAway.get(VIEW);
    openKeptDraft(VIEW, kept!.box);
    expect(elsewhere.asked).toEqual([HEAD]);
    // Files of the diff on screen go on coming meanwhile, which has no place for it still.
    restore(VIEW);
    await marked();
    expect(other.drawn).toEqual([]);
    expect(keptAway.get(VIEW)).toHaveLength(1);
    const back = fakeDiff();
    restore(VIEW);
    expect(back.drawn).toMatchObject([
      { at: { file: 'f0', side: 'new', line: 5 }, options: { focus: true } },
    ]);
    expect(back.drawn[0]!.composer.text).toBe('Ship it?');
    await marked();
    expect(keptAway.get(VIEW)).toEqual([]);
    // Asked for again, and a key pressed before it's there: it's its mark then.
    shut(back.drawn[0]!, true);
    diff.current = other.writing;
    restore(VIEW);
    openKeptDraft(VIEW, box.id);
    press('j');
    const late = fakeDiff();
    restore(VIEW);
    await marked();
    expect(late.drawn).toEqual([]);
    expect(late.drafts.current).toMatchObject([{ words: 'line 5', shown: false }]);
  });

  test('a kept draft in a thread the diff on screen doesn’t show opens there as the thread is shown', async () => {
    mainHas(threadRow('t1', 5, { currentOn: OLDER, writtenOn: OLDER }));
    const { drawn, writing, shown } = fakeDiff();
    threads.placedIn(VIEW, writing.drawn());
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row({ kind: 'reply', thread: 't1' }, 'A reply')],
    });
    restore(VIEW);
    await marked();
    const [kept] = keptAway.get(VIEW);
    expect(kept).toBeDefined();
    openKeptDraft(VIEW, kept!.box);
    expect(elsewhere.asked).toEqual(['t1']);
    expect(drawn).toEqual([]);
    shown.at = OLDER;
    threads.placedIn(VIEW, writing.drawn());
    elsewhere.shown?.();
    expect(drawn).toMatchObject([{ at: { thread: 't1' }, options: { focus: true } }]);
    expect(drawn[0]!.composer.text).toBe('A reply');
    await marked();
    expect(keptAway.get(VIEW)).toEqual([]);
  });

  test('a kept draft whose revision can’t be shown stays in the count', async () => {
    const { drawn, box } = await opened();
    shut(drawn[0]!, true);
    const other = fakeDiff();
    other.shown.at = OLDER;
    elsewhere.can = false;
    openKeptDraft(VIEW, box.id);
    restore(VIEW);
    await marked();
    expect(box.open).toBe(false);
    expect(keptAway.get(VIEW)).toHaveLength(1);
  });

  test('a draft counted with nowhere to open counts on as main moves it to a newer push', async () => {
    const onDiff = fakeDiff();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onLines(5, 6), 'One', { savedAt: 1 })],
    });
    await Promise.resolve();
    for (const each of onDiff.drawn) takenDown(boxIn(each), each.composer);
    // The diff drawn anew is of another push, with nowhere to open it.
    const other = fakeDiff();
    other.shown.at = OLDER;
    restore(VIEW);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(keptAway.get(VIEW).map((kept) => kept.where)).toEqual(['backoff.ts · lines 5–6 · r2']);
    // Main moves it to a newer push, on the same lines: it's counted still, where it is now.
    const there = { ...onLines(5, 6), commit: NEWER };
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(there, 'One', { savedAt: 1 })],
      moved: [{ from: onLines(5, 6), to: there }],
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(other.drawn).toEqual([]);
    expect(keptAway.get(VIEW)).toHaveLength(1);
    expect(keptCount(keptAway.get(VIEW))).toBe('1 kept draft');
  });

  test('a box the diff drawn again had nowhere to open is kept nowhere: its block takes it once the overview has it', async () => {
    const key = blockKey(OLDER, PATH, 3, 9);
    overview.has.set(key, false);
    const onDiff = fakeDiff();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: wereOpen(row(onLines(null, 4), 'From the block', { savedAt: 1, home: blockHome(4) })),
    });
    await Promise.resolve();
    const [first] = onDiff.drawn;
    boxIn(first!).set({ focused: true });
    takenDown(boxIn(first!), first!.composer);
    // Drawn anew without its file, at the same push.
    const without = fakeDiff();
    without.shown.files = [];
    restore(VIEW);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(without.drawn).toEqual([]);
    expect(keptAway.get(VIEW).map((kept) => kept.where)).toEqual(['backoff.ts · line 4 · r2']);
    // The overview has its block now: it opens there, unfocused, and the status bar says no more.
    overview.has.delete(key);
    const block = fakeBlock();
    reopenAll();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(block.drawn.map(({ at, options }) => [at, options?.focus])).toEqual([
      [{ file: 'x0', side: 'new', line: 4 }, false],
    ]);
    expect(without.drawn).toEqual([]);
    expect(keptAway.get(VIEW)).toEqual([]);
  });

  test('the pull request’s draft from a block opens in the timeline’s box, once, as the overview moves past the block', async () => {
    const block = fakeBlock();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: wereOpen(
        row({ kind: 'conversation' }, 'On the pull request', {
          savedAt: 3,
          home: blockHome(7, 7, 'untouched'),
        }),
      ),
    });
    await Promise.resolve();
    expect(block.drawn.map((each) => each.composer.text)).toEqual(['On the pull request']);
    expect(timelineBoxes.get(VIEW)).toMatchObject({ own: undefined, away: 'block' });
    // The overview moves to a newer push, whose blocks this one isn't.
    overview.blocks.clear();
    overview.has.set(block.block.key, false);
    for (const each of block.drawn) takenDown(boxIn(each), each.composer);
    await Promise.resolve();
    const own = timelineBoxes.get(VIEW).own;
    expect(own?.state.text).toBe('On the pull request');
    expect(timelineBoxes.get(VIEW).away).toBeUndefined();
    expect(timelineBox(VIEW, { kind: 'conversation' })).toBe(own);
    // Once: nowhere else, however often the overview changes.
    reopenAll();
    await Promise.resolve();
    expect(block.drawn).toHaveLength(1);
    expect(timelineBoxes.get(VIEW).own).toBe(own);
  });

  test('the pull request’s draft whose block the overview has never shows in the timeline', async () => {
    const block = fakeBlock();
    // The timeline drew its box first, empty.
    const empty = timelineBox(VIEW, { kind: 'conversation' });
    expect(empty).toBeDefined();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: wereOpen(
        row({ kind: 'conversation' }, 'On the pull request', {
          savedAt: 3,
          restored: true,
          home: blockHome(7, 7, 'untouched'),
        }),
      ),
    });
    await Promise.resolve();
    expect(block.drawn.map((each) => each.composer.text)).toEqual(['On the pull request']);
    expect(timelineBoxes.get(VIEW)).toMatchObject({ own: undefined, away: 'block' });
    expect(timelineBox(VIEW, { kind: 'conversation' })).toBeUndefined();
    // Still unknown while the overview is read again: it waits, and isn't the timeline's either.
    overview.has.set(block.block.key, 'unknown');
    overview.blocks.clear();
    reopenAll();
    await Promise.resolve();
    expect(timelineBoxes.get(VIEW)).toMatchObject({ own: undefined, away: 'waits' });
  });

  test('a draft waits while Lo can’t tell whether the overview has its block', async () => {
    const onDiff = fakeDiff();
    const key = blockKey(OLDER, PATH, 3, 9);
    overview.has.set(key, 'unknown');
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: wereOpen(row(onLines(null, 5), 'On the line', { savedAt: 1, home: blockHome(5) })),
    });
    await Promise.resolve();
    expect(onDiff.drawn).toEqual([]);
    // The overview, checked, has another commit's blocks.
    overview.has.set(key, false);
    reopenAll();
    expect(onDiff.drawn.map((each) => each.composer.text)).toEqual(['On the line']);
  });

  test('a box on a line of one side doesn’t take `c` on that number on the other', async () => {
    const { drawn, writing } = fakeBlock();
    await onBlock(
      writing,
      { from: 6, to: 6 },
      { kind: 'lines', path: PATH, side: 'new', from: 6, to: 6 },
    );
    await onBlock(
      writing,
      { from: 6, to: 6, side: 'old' },
      { kind: 'file', path: PATH, why: 'older' },
    );
    expect(drawn.map((each) => each.at)).toEqual([
      { file: 'x0', side: 'new', line: 6 },
      { file: 'x0', side: 'old', line: 6 },
    ]);
    expect(boxIn(drawn[1]!).state.where).toEqual({
      head: 'File',
      why: 'Removed lines can’t be followed to r2.',
    });
  });

  test('a draft on the pull request with no block stays kept, shut and unsent', async () => {
    vi.useFakeTimers();
    const onDiff = fakeDiff();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row({ kind: 'conversation' }, 'Kept', { savedAt: 1, restored: true })],
    });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(onDiff.drawn).toEqual([]);
    expect(bridge.calls.map(([name]) => name)).not.toContain('comments.draft');
    expect(bridge.calls.map(([name]) => name)).not.toContain('comments.send');
  });

  test('a comment that won’t show under its block says where it goes as it’s sent, and takes that back if it doesn’t go', async () => {
    const { drawn, writing } = fakeBlock();
    await onBlock(writing, { from: 4, to: 4 }, { kind: 'file', path: PATH, why: 'unknown' });
    drawn[0]!.on.change('On the file.');
    const { answer, done } = await sendLater(boxIn(drawn[0]!));
    // Nothing under the block takes the box's place: it goes at once.
    expect(drawn[0]!.composer.closed).toBe('dismiss');
    const told = notice();
    expect(told).toMatchObject({ title: 'Added comment on backoff.ts to review', body: '' });
    answer({ kind: 'sent', pending: true, joined: false, thread: null, landedOn: null });
    await done;
    expect(notice()).toBe(told);
    answers['comments.commentable'] = () => ({ kind: 'notInDiff' });
    await onBlock(
      writing,
      { from: 6, to: 6 },
      { kind: 'lines', path: 'docs/usage.md', side: 'new', from: 6, to: 6 },
      'now',
    );
    drawn[1]!.on.change('On the pull request.');
    await relined();
    const second = boxIn(drawn[1]!);
    const went = await sendLater(second);
    expect(notice()?.title).toMatch(/^Sent comment on #\d+$/);
    went.answer({ kind: 'refused', refusal: { kind: 'github', message: 'Validation failed' } });
    await went.done;
    expect(notices().filter(({ title }) => title.startsWith('Sent comment'))).toEqual([]);
    expect(drawn[2]!.composer.text).toBe('On the pull request.');
    expect(second.state.refusal).toEqual({ kind: 'github', message: 'Validation failed' });
  });
});

/**
 * Sends box `box`'s comment as `how` asks, and settles once it's on its way, its tree made first:
 * with the send's own end, to wait for.
 */
async function onItsWay(box: Box, how: Send): Promise<{ done: Promise<void> }> {
  const done = send(box, how);
  await vi.waitFor(() => expect(sendingNow(box.state)).toBe(true));
  return { done };
}

/** What names a send from before this window, as main says it of a draft it looks for. */
const SENT_BEFORE = '3f0c9f5e-8f0b-4f3a-9a57-5d1f8a1f6c01';

/** What main answers of a comment GitHub took into your pending review. */
const TAKEN: SendOutcome = {
  kind: 'sent',
  pending: true,
  joined: false,
  thread: null,
  landedOn: null,
};

/** Sends `box`'s comment, which main answers when the test says. */
async function sendLater(box: Box) {
  let answer!: (outcome: SendOutcome) => void;
  answers['comments.send'] = () =>
    new Promise<SendOutcome>((resolve) => {
      answer = resolve;
    });
  const { done } = await onItsWay(box, 'review');
  // It may wait for where its lines go first.
  await vi.waitFor(() => expect(answer).toBeDefined());
  return { answer, done };
}

describe('sending', () => {
  test('a box is held while its comment’s tree is made, its typing saved as it goes', async () => {
    vi.useFakeTimers();
    trees.slow = true;
    const { drawn, box } = await opened();
    const target = { kind: 'box', box: box.id } as const;
    answers['comments.send'] = () => TAKEN;
    drawn[0]!.on.change('Ship it.');
    const going = send(box, 'review');
    // What was typed is saved as it goes, in case it doesn't.
    expect(asked('comments.draft').at(-1)).toMatchObject({ text: 'Ship it.' });
    expect(box.saving).toBe(false);
    // Neither "Discard draft" nor what a note offers takes it meanwhile.
    expect(discarding.enabled?.(target)).toBe(discardable({ ...box.state, busy: true }));
    act(box, 'discard');
    expect(drawn[0]!.composer.closed).toBeUndefined();
    expect(asked('comments.discard')).toEqual([]);
    expect(lastDiscarded()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(50);
    await going;
    expect(asked('comments.send')).toEqual([
      { id: VIEW, place: onLines(null, 5), text: 'Ship it.', how: 'review', goes: 'review' },
    ]);
  });

  describe('while a file uploads', () => {
    test('it’s the comment it is from the press, and goes once the file is in, with it', async () => {
      const { drawn, box, draft, sent, uploaded, answer } = await sentUploading();
      expect(drawn[0]!.composer.closed).toBe('close');
      expect(outbox.get(VIEW)).toMatchObject([
        { send: box.send, text: draft, state: 'uploading', pending: true },
      ]);
      expect(asked('comments.send')).toEqual([]);
      expect(saved().at(-1)).toEqual(['rozed-bot', draft]);
      const named = box.send;
      uploaded();
      await vi.waitFor(() => expect(asked('comments.send')).toHaveLength(1));
      expect(asked('comments.send')[0]).toMatchObject({ text: `${SHOT}\nShip it?` });
      // It's the same comment, its file in it.
      expect(outbox.get(VIEW)).toMatchObject([
        { send: named, text: `${SHOT}\nShip it?`, state: 'sending' },
      ]);
      answer(TAKEN);
      await sent;
      expect(draftsIn(VIEW)).toBe(0);
    });

    test('one whose file’s place was taken out of the text goes at once, and gives up the file', async () => {
      answers['comments.cancelUpload'] = () => undefined;
      const { drawn, box, draft } = await uploading();
      drawn[0]!.composer.replace(0, draft.length, 'Ship it?');
      answers['comments.send'] = () => TAKEN;
      await send(box, 'review');
      expect(asked('comments.send')).toMatchObject([{ text: 'Ship it?' }]);
      expect(asked('comments.cancelUpload')).toHaveLength(1);
    });

    test('main keeps with its draft that it waits, from the press until it goes or stays a draft', async () => {
      const last = () => asked('comments.draft').at(-1);
      const place = onLines(null, 5);
      const { box, draft, uploaded } = await sentUploading();
      const kept = { id: VIEW, place, text: draft, home: null };
      expect(last()).toEqual({ ...kept, waits: 'review', pressed: 'review' });
      takeBack(VIEW, sentId(box.send!));
      expect(last()).toEqual({ ...kept, pressed: null });
      // Sent alone, your review goes without it. And its tab closes: a toast has said it didn't go.
      const again = send(box, 'now');
      expect(last()).toEqual({ ...kept, waits: 'alone', pressed: 'alone' });
      await box.saved;
      close();
      // How it was pressed stands: main has it.
      expect(last()).toEqual(kept);
      uploaded();
      await again;
      expect(asked('comments.send')).toEqual([]);
    });

    test('where the file fails, nothing goes, and its box is back with its text, saying so', async () => {
      const { drawn, box, sent, end } = await sentUploading();
      end({ kind: 'failed', message: 'HTTP 500' });
      await sent;
      expect(asked('comments.send')).toEqual([]);
      expect(outbox.get(VIEW)).toEqual([]);
      expect(drawn.at(-1)!.composer).toMatchObject({ text: 'Ship it?' });
      expect(notesOf(box.state)).toMatchObject([
        { title: 'Couldn’t send the comment', text: 'A file didn’t attach.' },
      ]);
      expect(box.state).toMatchObject({ busy: false, uploading: false });
    });

    test('gone offline by the time the file is in, nothing goes, and its box says so', async () => {
      const { box, sent, uploaded } = await sentUploading();
      said.pull = pull({
        connection: { kind: 'offline', retryAt: null, cause: { kind: 'offline' }, error: 'down' },
      });
      uploaded();
      await sent;
      expect(asked('comments.send')).toEqual([]);
      expect(box.state).toMatchObject({ text: `${SHOT}\nShip it?`, uploading: false });
      expect(notesOf(box.state)).toMatchObject([{ text: 'Offline.' }]);
    });

    test('its Edit takes it back into its box, and it goes only when it’s sent again', async () => {
      const { drawn, box, draft, sent, uploaded, answer } = await sentUploading();
      const id = sentId(box.send!);
      expect(waitsForFile(VIEW, id)).toBe(true);
      expect(takeBack(VIEW, id)).toBe(true);
      await sent;
      expect(outbox.get(VIEW)).toEqual([]);
      // As the reader asked, so a review doesn't say it's left out.
      expect(missed.get(VIEW)).toEqual([]);
      const again = drawn.at(-1)!;
      expect(again.composer).toMatchObject({ text: draft, focused: 1 });
      expect(boxIn(again)).toBe(box);
      uploaded();
      await vi.waitFor(() => expect(box.state.text).toBe(`${SHOT}\nShip it?`));
      expect(asked('comments.send')).toEqual([]);
      expect(takeBack(VIEW, id)).toBe(false);
      const next = send(box, 'review');
      await vi.waitFor(() => expect(asked('comments.send')).toHaveLength(1));
      answer(TAKEN);
      await next;
    });

    test('its tab closes at once, and it stays a draft, which a toast says', async () => {
      const { draft, sent, uploaded } = await sentUploading();
      expect(leavingFrom(VIEW)).toBeUndefined();
      close();
      await vi.waitFor(() =>
        expect(notice()).toMatchObject({
          title: 'Couldn’t send the comment on #94',
          body: 'Its tab closed first.',
          action: { label: 'Open draft' },
        }),
      );
      expect(saved().at(-1)).toEqual(['rozed-bot', draft]);
      uploaded();
      await sent;
      expect(asked('comments.send')).toEqual([]);
      await vi.waitFor(() => expect(saved().at(-1)).toEqual(['rozed-bot', `${SHOT}\nShip it?`]));
    });

    test('its tab closes with another that waits so, and one toast says that neither went', async () => {
      const { over } = await twoSentUploading();
      close();
      await over;
      expect(asked('comments.send')).toEqual([]);
      const both = { title: 'Couldn’t send 2 comments on #94', body: 'Its tab closed first.' };
      expect(notices()).toContainEqual(expect.objectContaining(both));
    });
  });

  test('one whose typing paused has its tree by then, and goes at the press', async () => {
    vi.useFakeTimers();
    const { drawn, box } = await opened();
    answers['comments.send'] = () => new Promise<SendOutcome>(() => {});
    drawn[0]!.on.change('Merge it.');
    await vi.advanceTimersByTimeAsync(100);
    // One asked for from here on never comes.
    trees.slow = true;
    void send(box, 'review');
    await vi.advanceTimersByTimeAsync(0);
    expect(box.laid).toBe(true);
    expect(asked('comments.send')).toMatchObject([{ text: 'Merge it.' }]);
  });

  test('a box whose tab closes as its comment’s tree is made sends nothing, its typing saved', async () => {
    vi.useFakeTimers();
    trees.slow = true;
    const { drawn, box } = await opened();
    drawn[0]!.on.change('Ship it.');
    const going = send(box, 'review');
    keepBoxesOf(new Set());
    await vi.advanceTimersByTimeAsync(50);
    await going;
    expect(asked('comments.send')).toEqual([]);
    expect(asked('comments.draft')).toEqual([
      { id: VIEW, place: onLines(null, 5), text: 'Ship it.', home: null, pressed: 'review' },
    ]);
  });

  test('a second press while the comment’s tree is made sends nothing more', async () => {
    trees.slow = true;
    const { drawn, box } = await opened();
    answers['comments.send'] = () => new Promise<SendOutcome>(() => {});
    drawn[0]!.on.change('Ship it.');
    void send(box, 'review');
    void send(box, 'now');
    await vi.waitFor(() => expect(asked('comments.send')).not.toEqual([]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(asked('comments.send')).toMatchObject([{ text: 'Ship it.', how: 'review' }]);
    // Nor does it let the box go.
    expect(box.state).toMatchObject({ busy: true, refusal: undefined });
  });

  test('`c` on the line of a comment on its way opens a box of its own, from the press on, each kept and sent by itself', async () => {
    trees.slow = true;
    const { drawn, box } = await opened();
    drawn[0]!.on.change('First.');
    const answer: ((outcome: SendOutcome) => void)[] = [];
    answers['comments.send'] = () =>
      new Promise<SendOutcome>((resolve) => {
        answer.push(resolve);
      });
    const sent = send(box, 'review');
    // Before main has even been asked.
    await comment(tab(), atLine(5), 'review');
    expect(drawn).toHaveLength(2);
    const next = boxIn(drawn[1]!);
    expect(next.state).toMatchObject({ place: { ...onLines(null, 5), nth: 1 }, text: '' });
    drawn[1]!.on.change('Second.');
    // Again, it's the one being written.
    await comment(tab(), atLine(5), 'review');
    expect(drawn).toHaveLength(2);
    await vi.waitFor(() => expect(asked('comments.send')).toHaveLength(1));
    void send(next, 'review');
    await vi.waitFor(() => expect(asked('comments.send')).toHaveLength(2));
    expect(asked('comments.send')).toMatchObject([
      { place: onLines(null, 5), text: 'First.' },
      { place: { ...onLines(null, 5), nth: 1 }, text: 'Second.' },
    ]);
    // Each has a name of its own, for the comment GitHub makes of it.
    expect(new Set([box.send, next.send]).size).toBe(2);
    // The first refused changes nothing of the second.
    answer[0]!({ kind: 'refused', refusal: { kind: 'github', message: 'Validation failed' } });
    await sent;
    expect(box.state).toMatchObject({ text: 'First.', busy: false });
    expect(drawn.map(({ composer }) => composer.closed)).toEqual(['close', 'close', undefined]);
    expect(drawn[2]!.composer.text).toBe('First.');
    expect(next.state).toMatchObject({ text: 'Second.', busy: true, refusal: undefined });
  });

  test('a reply in a thread whose last one is on its way is one of its own', async () => {
    const { drawn } = withThreads(threadRow('T2', 2));
    const onThread = { kind: 'line', at: { file: 'f0', side: 'new', line: 2 } } as const;
    acts.reply(tab(), onThread);
    drawn[0]!.on.change('First.');
    answers['comments.send'] = () => new Promise<SendOutcome>(() => {});
    await onItsWay(boxIn(drawn[0]!), 'review');
    acts.reply(tab(), onThread);
    expect(drawn).toHaveLength(2);
    expect(boxIn(drawn[1]!).state.place).toEqual({ kind: 'reply', thread: 'T2', nth: 1 });
  });

  test('gone offline as it’s sent, its box closed, a toast says it didn’t go', async () => {
    vi.useFakeTimers();
    trees.slow = true;
    const { drawn, box } = await opened();
    drawn[0]!.on.change('Ship it.');
    const sent = send(box, 'review');
    shut(drawn[0]!, true);
    said.pull = pull({
      connection: {
        kind: 'offline',
        retryAt: null,
        cause: { kind: 'offline' },
        error: 'down',
      },
    });
    await vi.advanceTimersByTimeAsync(50);
    await sent;
    expect(asked('comments.send')).toEqual([]);
    expect(notice()).toMatchObject({ title: 'Couldn’t send the comment', body: 'Offline.' });
  });

  test.each([
    ['opened with `c`', 'review', false, ['review', 'now']],
    ['opened with `C`', 'now', false, ['now', 'review']],
    ['opened with `C`, with a pending review', 'now', true, ['review', 'now']],
  ] as const)(
    'a box %s sends as its filled button does with ⌘⏎, and the other way with ⌥⏎',
    async (_, how, pending, sent) => {
      for (const [at, key] of (['main', 'other'] as const).entries()) {
        const { drawn } = fakeDiff();
        if (pending) {
          threads.takeReview({
            id: VIEW,
            review: { kind: 'pending', id: 'PRR_1', commit: HEAD, comments: 1 },
          });
        }
        answers['comments.send'] = () => new Promise<SendOutcome>(() => {});
        bridge.calls.length = 0;
        const target = { kind: 'line', at: { file: 'f0', side: 'new', line: 4 + at } } as const;
        await comment(tab(), target, how);
        drawn[0]!.on.change('Ship it?');
        drawn[0]!.on.submit(key);
        await vi.waitFor(() => expect(asked('comments.send')).toHaveLength(1));
        expect(asked('comments.send')).toMatchObject([{ how: sent[at] }]);
      }
    },
  );

  test('a send that fails as the diff drawn again has yet to draw its line opens its box there once it does, which alone says so', async () => {
    const { box } = await opened();
    const before = notice();
    const { answer, done } = await sendLater(box);
    let coming = true;
    const again = fakeDiff(() => coming);
    answer({ kind: 'refused', refusal: { kind: 'github', message: 'Validation failed' } });
    await done;
    expect(again.drawn).toEqual([]);
    expect(notice()).toBe(before);
    expect(heard.at(-1)).toBe('Couldn’t send the comment. Validation failed');
    coming = false;
    restore(VIEW);
    expect(again.drawn).toMatchObject([
      {
        at: { file: 'f0', side: 'new', line: 5 },
        options: { focus: false },
        composer: { text: 'Ship it?' },
      },
    ]);
    expect(box.state.refusal).toEqual({ kind: 'github', message: 'Validation failed' });
  });

  test('one on its way as the diff is drawn again opens no box in the one drawn anew: its thread is there', async () => {
    mainHas();
    const { box } = await opened();
    const { answer, done } = await sendLater(box);
    const again = fakeDiff();
    restore(VIEW);
    answer({ kind: 'sent', pending: true, joined: false, thread: 'T_9', landedOn: null });
    await done;
    restore(VIEW);
    expect(again.drawn).toEqual([]);
    expect(shownIds()).toEqual([sentId(box.send!)]);
    threadsCome(madeOf(box, 'T_9'));
    expect(shownIds()).toEqual(['T_9']);
  });

  test('one that fails once the reader closed its file opens its box under the file’s header, and takes no focus', async () => {
    const { box } = await opened();
    const { answer, done } = await sendLater(box);
    // `e` marks the file viewed, which closes it: its lines are in, and not drawn.
    hunksIn([{ old: 2, new: 2, kinds: '  -++ ' }]);
    const closed = fakeDiff(onALine);
    answer({ kind: 'refused', refusal: { kind: 'github', message: 'Validation failed' } });
    await done;
    expect(closed.drawn.map(({ at, options }) => [at, options?.focus])).toEqual([
      [{ file: 'f0' }, false],
    ]);
  });

  test.each([
    ['scrolled away', 'Couldn’t send the comment'],
    ['its tab in the background', 'Couldn’t send the comment on #94'],
  ])(
    'a send that fails out of the reader’s sight, %s, says so in a toast too, which shows its box',
    async (away, title) => {
      const { drawn, box } = await opened();
      const { answer, done } = await sendLater(box);
      if (away === 'scrolled away') drawnInSight = false;
      else said.screen = 'elsewhere';
      answer({ kind: 'refused', refusal: { kind: 'github', message: 'Validation failed' } });
      await done;
      expect(box.state.refusal).toEqual({ kind: 'github', message: 'Validation failed' });
      expect(notice()).toMatchObject({
        title,
        body: 'Validation failed',
        action: { label: 'Show thread' },
      });
      // Its box is open again where it was, and takes no focus from where the reader is.
      expect(drawn[1]!.composer).toMatchObject({ text: 'Ship it?', focused: 0 });
    },
  );

  test('at the press the box’s text is frozen, and one that comes back is focused only for a reader who did nothing since', async () => {
    const { drawn, box } = await opened();
    const refused: SendOutcome = {
      kind: 'refused',
      refusal: { kind: 'github', message: 'Validation failed' },
    };
    box.set({ focused: true });
    const first = sendLater(box);
    expect(drawn[0]!.composer.frozen).toBe(true);
    const { answer, done } = await first;
    expect(drawn[0]!.composer.closed).toBe('close');
    box.set({ focused: false });
    answer(refused);
    await done;
    expect(drawn[1]!.composer).toMatchObject({ text: 'Ship it?', frozen: false, focused: 1 });
    // Sent again, with a key pressed since: focus stays where that key went.
    box.set({ focused: true });
    const again = await sendLater(box);
    box.set({ focused: false });
    const code = document.createElement('button');
    document.body.append(code);
    onTestFinished(() => code.remove());
    code.focus();
    press('j');
    again.answer(refused);
    await again.done;
    expect(drawn[2]!.composer).toMatchObject({ text: 'Ship it?', focused: 0 });
  });

  test('from the press the comment is its thread’s and its box is closed, and GitHub’s own takes its place', async () => {
    const other = threadRow('T_other', 5);
    mainHas(other);
    const { drawn, box } = await opened();
    heard.length = 0;
    const { answer, done } = await sendLater(box);
    expect(asked('comments.send')).toEqual([
      { id: VIEW, place: onLines(null, 5), text: 'Ship it?', how: 'review', goes: 'review' },
    ]);
    expect(drawn[0]!.composer.closed).toBe('close');
    const going = sentId(box.send!);
    const mine = { author: 'rozed-bot', body: 'Ship it?', state: 'PENDING' };
    expect(shownRows()).toMatchObject([
      { id: 'T_other' },
      { id: going, path: 'src/backoff.ts', side: 'RIGHT', line: 5, comments: [mine] },
    ]);
    answer({
      kind: 'sent',
      pending: true,
      joined: false,
      thread: 'T_1',
      // GitHub put it on a newer push, which its card says.
      landedOn: { head: null },
    });
    await done;
    expect(landed.get(VIEW).has('T_1')).toBe(true);
    // A screen reader hears it go, and that it went.
    expect(heard).toEqual(['Sending…', 'Added comment to review']);
    // Main's threads may come from before it went.
    threadsCome(other);
    expect(shownIds()).toEqual(['T_other', going]);
    threadsCome(other, madeOf(box, 'T_1'));
    expect(shownIds()).toEqual(['T_other', 'T_1']);
    expect([drawn.length, draftsIn(VIEW)]).toEqual([1, 0]);
  });

  test('a reply is its thread’s last comment from the press, until the thread has GitHub’s', async () => {
    const thread = threadRow('T2', 2);
    const { drawn } = withThreads(thread);
    acts.reply(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 2 } });
    drawn[0]!.on.change('Agreed.');
    const box = boxIn(drawn[0]!);
    const { answer, done } = await sendLater(box);
    expect(drawn[0]!.composer.closed).toBe('close');
    expect(shownComments()).toEqual([['T2_C1', sentId(box.send!)]]);
    answer({ kind: 'sent', pending: true, joined: false, thread: 'T2', landedOn: null });
    await done;
    threadsCome(thread);
    expect(shownComments()).toEqual([['T2_C1', sentId(box.send!)]]);
    const made = { ...threadComment('C_reply', 'rozed-bot', 'Agreed.'), sent: box.send };
    threadsCome({ ...thread, comments: [...thread.comments, made] });
    expect(shownComments()).toEqual([['T2_C1', 'C_reply']]);
  });

  test('one main’s drafts say was taken before its answer comes is one comment, said once', async () => {
    mainHas();
    const { drawn, box } = await opened();
    heard.length = 0;
    const { answer, done } = await sendLater(box);
    // Main marks the draft sent, then takes it, before it answers.
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onLines(null, 5), 'Ship it?', { sending: 'sending', sent: 'Ship it?' })],
    });
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [] });
    expect(heard).toEqual(['Sending…']);
    expect(shownIds()).toEqual([sentId(box.send!)]);
    answer({ kind: 'sent', pending: true, joined: false, thread: 'T_1', landedOn: null });
    await done;
    expect(heard).toEqual(['Sending…', 'Added comment to review']);
    expect(shownIds()).toEqual([sentId(box.send!)]);
    expect([drawn.length, draftsIn(VIEW)]).toEqual([1, 0]);
  });

  test('GitHub’s own takes its place before its answer too, told by its send and not by its words', async () => {
    mainHas();
    const { drawn, box } = await opened();
    heard.length = 0;
    const { answer, done } = await sendLater(box);
    // Somebody else's comment on the line, or yours from elsewhere with the same words, isn't it.
    const others = [
      threadRow('T_theirs', 5, { comments: [threadComment('C1', 'octocat', 'Ship it?')] }),
      threadRow('T_yours', 5, { comments: [threadComment('C2', 'rozed-bot', 'Ship it?')] }),
    ];
    threadsCome(...others);
    expect(shownIds()).toEqual(['T_theirs', 'T_yours', sentId(box.send!)]);
    threadsCome(...others, madeOf(box, 'T_new'));
    expect(shownIds()).toEqual(['T_theirs', 'T_yours', 'T_new']);
    // Main's draft of it brings no box back, and its answer says it went, once.
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onLines(null, 5), 'Ship it?', { sending: 'sending', sent: 'Ship it?' })],
    });
    answer({ kind: 'sent', pending: true, joined: false, thread: 'T_new', landedOn: null });
    await done;
    expect(heard).toEqual(['Sending…', 'Added comment to review']);
    expect(shownIds()).toEqual(['T_theirs', 'T_yours', 'T_new']);
    expect(drawn).toHaveLength(1);
  });

  test('a note takes focus only while it’s nowhere else, and a look for a comment never does', async () => {
    const { drawn } = await opened();
    const lost = row(onLines(null, 5), 'Ship it?', {
      sending: 'unknown',
      sent: 'Ship it?',
      send: SENT_BEFORE,
    });
    const looking = { ...lost, sending: 'checking' } as const;
    const before = drawn[0]!.composer.focused;
    // Focus nowhere: the box takes it for its note.
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [lost] });
    expect(drawn[0]!.composer.focused).toBe(before + 1);
    // Looked for, it's its comment again, and then its box, which takes focus for its note.
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [looking] });
    expect(drawn[0]!.composer).toMatchObject({ closed: 'close', focused: before + 1 });
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [lost] });
    expect(drawn[1]!.composer.focused).toBe(1);
    // The reader has gone on to the code: nothing takes them back.
    const code = document.createElement('button');
    document.body.append(code);
    onTestFinished(() => code.remove());
    code.focus();
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [looking] });
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [lost] });
    expect(drawn[2]!.composer.focused).toBe(0);
  });

  test('⌥⏎ into your pending review says so, and its comment is pending from then', async () => {
    mainHas();
    const { box } = await opened();
    answers['comments.send'] = (): SendOutcome => ({
      kind: 'sent',
      pending: true,
      joined: true,
      thread: 'T_1',
      landedOn: null,
    });
    await send(box, 'now');
    expect(notice()).toMatchObject({ title: 'Added to pending review', body: '' });
    expect(shownRows()).toMatchObject([{ comments: [{ state: 'PENDING' }] }]);
  });

  test('while it’s sent, and while Lo looks whether it posted, it’s its comment, and its box again otherwise', async () => {
    mainHas();
    const { drawn, box } = await opened();
    const { answer, done } = await sendLater(box);
    // Main's drafts say it's on its way, then, as main answers, that it isn't.
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onLines(null, 5), 'Ship it?', { sending: 'sending' })],
    });
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [row(onLines(null, 5), 'Ship it?')] });
    expect(shownIds()).toEqual([sentId(box.send!)]);
    answer({ kind: 'refused', refusal: { kind: 'paused', until: 1 } });
    await done;
    expect(shownIds()).toEqual([]);
    expect(drawn[1]!.composer).toMatchObject({ text: 'Ship it?', frozen: false });
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onLines(null, 5), 'Ship it?', { sending: 'checking', sent: 'Ship it?' })],
    });
    expect(shownIds()).toEqual([sentId(box.send!)]);
    expect(drawn[1]!.composer.closed).toBe('close');
  });

  test('not confirmed, nothing sends it again: “Check again” asks main to look, and sends nothing', async () => {
    mainHas();
    const { drawn, box } = await opened();
    const lost = { sent: 'Ship it?', send: SENT_BEFORE };
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onLines(null, 5), 'Ship it?', { ...lost, sending: 'unknown' })],
    });
    // The open box, with its text, and its note said.
    expect(drawn[0]!.composer.frozen).toBe(false);
    expect(offersOf(box.state)).toEqual(['checkAgain']);
    expect(heard.at(-1)).toBe('Comment not confirmed. GitHub didn’t respond.');
    await send(box, 'now');
    act(box, 'sendAgain');
    expect(asked('comments.send')).toEqual([]);
    act(box, 'checkAgain');
    expect(asked('comments.check')).toEqual([{ id: VIEW, place: onLines(null, 5) }]);
    // Main looks: it's its comment meanwhile.
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onLines(null, 5), 'Ship it?', { ...lost, sending: 'checking' })],
    });
    expect(shownIds()).toEqual([sentId(SENT_BEFORE)]);
    expect(drawn[0]!.composer.closed).toBe('close');
    // It didn't post: now it can go again.
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onLines(null, 5), 'Ship it?', { sending: 'notPosted' })],
    });
    expect(shownIds()).toEqual([]);
    expect(drawn[1]!.composer).toMatchObject({ text: 'Ship it?', frozen: false });
    expect(offersOf(box.state)).toEqual(['sendAgain']);
    act(box, 'sendAgain');
    await vi.waitFor(() => expect(asked('comments.send')).toHaveLength(1));
    expect(box.send).not.toBe(SENT_BEFORE);
  });

  test('refused, the box is back with why; offline, nothing sends', async () => {
    const { drawn, box } = await opened();
    answers['comments.send'] = () => ({ kind: 'refused', refusal: { kind: 'notInDiff' } });
    await send(box, 'now');
    expect(box.state.refusal).toEqual({ kind: 'notInDiff' });
    expect(drawn[1]!.composer).toMatchObject({ text: 'Ship it?', frozen: false });
    said.pull = pull({
      connection: { kind: 'offline', retryAt: null, cause: { kind: 'offline' }, error: '' },
    });
    await send(box, 'review');
    expect(asked('comments.send')).toHaveLength(1);
    expect(drawn).toHaveLength(2);
  });

  describe('refused once main’s drafts said it was on its way, its answer coming first', () => {
    const REFUSAL = { kind: 'refused', refusal: { kind: 'paused', until: 1 } } as const;
    const ON_ITS_WAY = [
      [row(onLines(null, 5), 'Ship it?', { sending: 'waiting' })],
      [row(onLines(null, 5), 'Ship it?', { sending: 'sending' })],
      [row(onLines(null, 5), 'Ship it?', { sending: 'sending', sent: 'Ship it?', sentAt: 1 })],
    ];

    test('before any of them, the box says why once, and what they said changes nothing', async () => {
      const { drawn, box } = await opened();
      const { answer, done } = await sendLater(box);
      heard.length = 0;
      answer(REFUSAL);
      await done;
      expect(drawn[1]!.composer.frozen).toBe(false);
      expect(heard).toHaveLength(1);
      for (const drafts of ON_ITS_WAY) {
        takeDrafts({ id: VIEW, login: 'rozed-bot', drafts });
        expect(drawn[1]!.composer.closed).toBeUndefined();
        expect(box.state.refusal).toEqual(REFUSAL.refusal);
      }
      expect(box.sentMark).toBe(false);
      // What main said with its answer, and after it, is taken as ever.
      takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [row(onLines(null, 5), 'Ship it?')] });
      expect(heard).toHaveLength(1);
      expect(drawn).toHaveLength(2);
      takeDrafts({
        id: VIEW,
        login: 'rozed-bot',
        drafts: [row(onLines(null, 5), 'Ship it?', { sending: 'checking', sent: 'Ship it?' })],
      });
      expect(drawn[1]!.composer.closed).toBe('close');
    });

    test('while they said it was on its way, the box says why at once, and once', async () => {
      const { drawn, box } = await opened();
      const { answer, done } = await sendLater(box);
      takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: ON_ITS_WAY[1]! });
      heard.length = 0;
      answer(REFUSAL);
      await done;
      expect(drawn[1]!.composer.frozen).toBe(false);
      expect(box.state.sending).toBeNull();
      expect(heard).toHaveLength(1);
      takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: ON_ITS_WAY[2]! });
      takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [row(onLines(null, 5), 'Ship it?')] });
      expect(drawn[1]!.composer.closed).toBeUndefined();
      expect(heard).toHaveLength(1);
    });

    test('refused at once, what main’s drafts say is taken as ever', async () => {
      const { drawn, box } = await opened();
      const { answer, done } = await sendLater(box);
      // Sent before, as from another window, and Lo still looks whether it went.
      answer({ kind: 'refused', refusal: { kind: 'busy' } });
      await done;
      takeDrafts({
        id: VIEW,
        login: 'rozed-bot',
        drafts: [
          row(onLines(null, 5), 'Ship it?', {
            sending: 'checking',
            sent: 'Ship it?',
            send: SENT_BEFORE,
          }),
        ],
      });
      expect(box.send).toBe(SENT_BEFORE);
      expect(drawn[1]!.composer.closed).toBe('close');
    });
  });

  test('“Comment on the file” moves the text to a box on the file', async () => {
    const { drawn, box } = await opened();
    act(box, 'onFile');
    expect(drawn[0]!.composer.closed).toBe('dismiss');
    expect(drawn[1]!.at).toEqual({ file: 'f0' });
    expect(drawn[1]!.composer.text).toBe('Ship it?');
  });

  test('once main finds what a lost answer was to on GitHub, it’s that comment, and no draft', async () => {
    mainHas();
    const { drawn } = await opened();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [
        row(onLines(null, 5), 'Ship it?', {
          sending: 'checking',
          sent: 'Ship it?',
          send: SENT_BEFORE,
        }),
      ],
    });
    expect(drawn[0]!.composer.closed).toBe('close');
    // It's drawn until main's threads have GitHub's.
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [] });
    expect(shownIds()).toEqual([sentId(SENT_BEFORE)]);
    const found = { ...threadComment('C_found', 'rozed-bot', 'Ship it?'), sent: SENT_BEFORE };
    threadsCome(threadRow('T_found', 5, { comments: [found] }));
    expect(shownIds()).toEqual(['T_found']);
    expect([drawn.length, draftsIn(VIEW)]).toEqual([1, 0]);
  });

  test('when main finds a comment sent to post at once in your pending review, the box says so', async () => {
    await opened();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onLines(null, 5), 'Ship it?', { sending: 'checking', sent: 'Ship it?' })],
    });
    takeJoined({ id: VIEW, place: onLines(null, 5) });
    expect(notice()).toMatchObject({ title: 'Added to pending review', body: '' });
  });

  test('a comment main says joined it that no box here sent says nothing', async () => {
    await opened();
    const before = notice();
    // The box was never sent: its draft isn't marked sent. And there's none at all at the other.
    takeJoined({ id: VIEW, place: onLines(null, 5) });
    takeJoined({ id: VIEW, place: onLines(null, 9) });
    expect(notice()).toBe(before);
  });
});

/** The window's name for each upload main was asked for. */
function uploadIds(): unknown[] {
  return asked('comments.upload').map((input) =>
    typeof input === 'object' && input !== null && 'upload' in input ? input.upload : undefined,
  );
}

/** A PNG's first bytes, as a file dropped on a box. */
function png(): File {
  return new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'shot.png');
}

/** Lets the boxes tell the diff of their drafts, which they do once what changed them is done. */
function marked(): Promise<void> {
  return new Promise((resolve) => queueMicrotask(resolve));
}

/**
 * `c`, or `s`, on new lines `from` to `to` of the fake diff: its box, which the diff moves as it's
 * asked, what it was asked, and the target its lines button's menu acts on.
 */
async function openOn(from: number, to: number, suggest = false, side: Side = 'new') {
  const fake = fakeDiff();
  const at: Place | Span =
    from === to ? { file: 'f0', side, line: to } : { file: 'f0', side, from, to };
  await comment(tab(), { kind: 'line', at }, 'review', suggest);
  const drawn = fake.drawn.at(-1)!;
  const moves: unknown[] = [];
  drawn.composer.move = (lines) => {
    moves.push(lines);
    return true;
  };
  const id = drawn.options!.name!;
  return { ...fake, drawn, moves, id, target: { kind: 'lines', box: id } as const };
}

/**
 * A box with text on new lines 4 and 5, as the diff starts elsewhere: main hasn't said yet which of
 * its lines take a comment there, and does with `says`.
 */
async function openBeforeTaken() {
  const made = await openOn(4, 5);
  made.drawn.composer.replace(0, 0, 'Look here');
  let answer: ((taken: Commentable) => void) | undefined;
  answers['comments.commentable'] = () => new Promise<Commentable>((resolve) => (answer = resolve));
  made.shown.start = LAYER;
  const says = async (taken: Commentable) => {
    await vi.waitFor(() => expect(answer).toBeDefined());
    answer!(taken);
  };
  return { ...made, says };
}

describe('changing a new comment’s lines', () => {
  test('a key takes the next line that way that takes a comment, the draft going with the box to its new place', async () => {
    const { drawn, moves, target, id } = await openOn(4, 5);
    drawn.composer.replace(0, 0, 'Look here');
    await marked();
    bridge.calls.length = 0;
    heard.length = 0;
    void changingLines('lineBelow').run(target);
    expect(moves).toEqual([{ file: 'f0', side: 'new', from: 4, to: 6 }]);
    // Nothing stays under the old place: the new one holds the text, and then its draft goes.
    expect(asked('comments.draft')).toEqual([
      { id: VIEW, place: onLines(4, 6), text: 'Look here', home: null },
      { id: VIEW, place: onLines(4, 5), text: '', home: null },
    ]);
    expect(heard).toEqual(['Lines 4–6']);
    void changingLines('dropFirst').run(target);
    expect(moves.at(-1)).toEqual({ file: 'f0', side: 'new', from: 5, to: 6 });
    // The menu's rows, and the lines button, are the box's own.
    expect(linesChange(id)).toBe(true);
    expect(changingLines('lineAbove').enabled!(target)).toBe(true);
    // Line 3 is the hunk's first.
    void changingLines('lineAbove').run(target);
    void changingLines('lineAbove').run(target);
    void changingLines('lineAbove').run(target);
    expect(moves.at(-1)).toEqual({ file: 'f0', side: 'new', from: 3, to: 6 });
    expect(changingLines('lineAbove').enabled!(target)).toBe('No line above takes a comment');
  });

  test('keys pressed before main has said which lines take a comment are done once it has, in the order pressed', async () => {
    const { moves, target, id, says, drawn } = await openBeforeTaken();
    expect(linesChange(id)).toBe(true);
    expect(changingLines('lineBelow').enabled!(target)).toBe(true);
    void changingLines('lineBelow').run(target);
    void changingLines('lineBelow').run(target);
    void changingLines('dropFirst').run(target);
    expect(moves).toEqual([]);
    await says(IN_DIFF);
    await vi.waitFor(() => expect(moves).toHaveLength(3));
    expect(moves).toEqual([
      { file: 'f0', side: 'new', from: 4, to: 6 },
      { file: 'f0', side: 'new', from: 4, to: 7 },
      { file: 'f0', side: 'new', from: 5, to: 7 },
    ]);
    expect(drawn.composer.text).toBe('Look here');
    // Nothing waits any more: the next is done at once.
    void changingLines('dropLast').run(target);
    expect(moves).toHaveLength(4);
  });

  test('a key pressed before main has said which lines take a comment says so where main can’t tell', async () => {
    const { moves, target, says } = await openBeforeTaken();
    void changingLines('lineBelow').run(target);
    await says({ kind: 'unknown' });
    await vi.waitFor(() => expect(notice()?.title).toBe(NO_LINES));
    expect(moves).toEqual([]);
  });

  test('such a key does nothing once its box has closed', async () => {
    const { moves, target, says, drawn } = await openBeforeTaken();
    const before = notice();
    void changingLines('lineBelow').run(target);
    shut(drawn, true);
    await says(IN_DIFF);
    await new Promise((resolve) => setTimeout(resolve));
    expect(moves).toEqual([]);
    expect(notice()).toBe(before);
  });

  test('a comment sent after such a key goes on the lines it asked for', async () => {
    const { target, says, drawn } = await openBeforeTaken();
    answers['comments.send'] = () => new Promise<SendOutcome>(() => {});
    void changingLines('lineBelow').run(target);
    void send(boxIn(drawn), 'review');
    // Held as it was sent: a key after it changes nothing.
    expect(changingLines('lineBelow').enabled!(target)).toBe('Sending…');
    await says(IN_DIFF);
    await vi.waitFor(() => expect(asked('comments.send')).toHaveLength(1));
    expect(asked('comments.send')).toMatchObject([{ place: onLines(4, 6), text: 'Look here' }]);
  });

  test.each<[string, Commentable, 'drafted' | 'undrawn' | undefined, string]>([
    ['main can’t tell', { kind: 'unknown' }, undefined, NO_LINES],
    [
      'no line there takes a comment',
      { kind: 'diff', hunks: [{ old: 2, new: 2, kinds: '  -+' }] },
      undefined,
      'No line below takes a comment',
    ],
    ['a draft is there', IN_DIFF, 'drafted', 'A draft is already on lines 4–6'],
    ['the diff doesn’t draw them', IN_DIFF, 'undrawn', 'Couldn’t change the comment’s lines'],
  ])(
    'where the lines it asked for can’t be, as %s, it doesn’t go: its box stays with its text, saying why once',
    async (_, taken, there, why) => {
      if (there === 'drafted') {
        const other = await openOn(4, 6);
        other.drawn.composer.replace(0, 0, 'Mine');
        shut(other.drawn, true);
      }
      const { target, says, drawn, moves } = await openBeforeTaken();
      if (there === 'undrawn') drawn.composer.move = () => false;
      const box = boxIn(drawn);
      const before = notice();
      void changingLines('lineBelow').run(target);
      const sent = send(box, 'review');
      await says(taken);
      await sent;
      expect(moves).toEqual([]);
      expect(asked('comments.send')).toEqual([]);
      expect(drawn.composer.closed).toBeUndefined();
      expect(box.state).toMatchObject({ busy: false, text: 'Look here' });
      expect(notesOf(box.state)).toMatchObject([
        { title: 'Couldn’t send the comment', text: `${why}.` },
      ]);
      expect(notice()).toBe(before);
    },
  );

  test('a row is refused, its reason its tooltip and a key’s toast: one line, a draft already there, or sending', async () => {
    const { target, moves } = await openOn(5, 5);
    expect(changingLines('dropLast').enabled!(target)).toBe('The comment is on one line');
    void changingLines('dropLast').run(target);
    expect(notice()?.title).toBe('The comment is on one line');
    expect(moves).toEqual([]);
    // Another draft on lines 5–6.
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onLines(5, 6), 'Mine', { savedAt: 1 })],
    });
    await marked();
    expect(changingLines('lineBelow').enabled!(target)).toBe('A draft is already on lines 5–6');
    expect(changingLines('lineAbove').enabled!(target)).toBe(true);
  });

  test('a box whose comment may be on GitHub already keeps its lines, every row of its menu saying why', async () => {
    const { target, moves, id } = await openOn(5, 5);
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onLines(null, 5), 'Ship it?', { sending: 'unknown', sent: 'Ship it?' })],
    });
    await marked();
    bridge.calls.length = 0;
    expect(linesChange(id)).toBe(true);
    for (const how of ['lineAbove', 'lineBelow', 'dropFirst', 'dropLast'] as const) {
      expect(changingLines(how).enabled!(target)).toBe(CHECK_FIRST);
    }
    expect(movingToFile.enabled!(target)).toBe(CHECK_FIRST);
    void changingLines('lineBelow').run(target);
    expect(notice()?.title).toBe(CHECK_FIRST);
    void movingToFile.run(target);
    // Its draft stays where it was sent from, marked sent.
    expect(moves).toEqual([]);
    expect(asked('comments.draft')).toEqual([]);
  });

  test('a removed line’s box taken down to the unchanged line under it goes under that line, on the new side, and back', async () => {
    const { drawn, moves, target } = await openOn(5, 5, false, 'old');
    heard.length = 0;
    void changingLines('lineBelow').run(target);
    expect(moves).toEqual([{ file: 'f0', side: 'new', line: 7 }]);
    expect(heard).toEqual(['Line 5, removed, to line 7']);
    void changingLines('dropLast').run(target);
    expect(moves.at(-1)).toEqual({ file: 'f0', side: 'old', line: 5 });
    // Its end dragged there in the old column, the same.
    drawn.on.lines!({ file: 'f0', side: 'old', from: 5, to: 6 });
    expect(moves.at(-1)).toEqual({ file: 'f0', side: 'new', line: 7 });
  });

  test('a suggestion block still the old lines’ is written again from the new ones; one changed is left', async () => {
    const { drawn, target } = await openOn(4, 5, true);
    expect(drawn.composer.text).toBe('```suggestion\nline 4\nline 5\n```');
    void changingLines('lineBelow').run(target);
    expect(drawn.composer.text).toBe('```suggestion\nline 4\nline 5\nline 6\n```');
    // Still nobody's words, on the new lines.
    expect(draftsIn(VIEW)).toBe(0);
    drawn.composer.replace(0, drawn.composer.text.length, '```suggestion\nmine\n```');
    void changingLines('dropLast').run(target);
    expect(drawn.composer.text).toBe('```suggestion\nmine\n```');
  });

  test('an end dragged in the gutter moves the box to the lines GitHub takes there, or says why not', async () => {
    const { drawn, moves } = await openOn(4, 6);
    const box = drawn.on;
    box.lines!({ file: 'f0', side: 'new', from: 4, to: 7 });
    expect(moves).toEqual([{ file: 'f0', side: 'new', from: 4, to: 7 }]);
    box.lines!({ file: 'f0', side: 'new', from: 7, to: 7 });
    expect(moves.at(-1)).toEqual({ file: 'f0', side: 'new', line: 7 });
    box.lines!({ file: 'f0', side: 'new', from: 7, to: 40 });
    expect(notice()?.title).toBe(NOT_IN_DIFF);
    expect(moves).toHaveLength(2);
  });
});

/** The keyboard on line `line` of the fake diff's newer side. */
function atLine(line: number): LineTarget {
  return { kind: 'line', at: { file: 'f0', side: 'new', line } };
}

/** Lets a change of a code block box's lines, which waits for where they are at the head, land. */
function relined(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Lines of `src/backoff.ts` at the head, where they're the same lines as in the block. */
function sameAtHead(lines: { side: string; from: number; to: number }): CommentOnHead {
  const side = lines.side === 'old' ? 'old' : 'new';
  return { kind: 'lines', path: PATH, side, from: lines.from, to: lines.to };
}

/** Lines at the head as in the block, but for line 6 on, which changed: a comment goes on the file. */
function changedFromSix(lines: { side: string; from: number; to: number }): CommentOnHead {
  return lines.to >= 6 ? { kind: 'file', path: PATH, why: 'changed' } : sameAtHead(lines);
}

/** The block's file, deleted at the head. */
function goneAtHead(): CommentOnHead {
  return { kind: 'gone', path: PATH };
}

/** Lines at the head as in the block, but up to line 5, which changed. */
function changedToFive(lines: { side: string; from: number; to: number }): CommentOnHead {
  return lines.from <= 5 ? { kind: 'file', path: PATH, why: 'changed' } : sameAtHead(lines);
}

describe('changing a new comment’s lines on a code block', () => {
  let block: ReturnType<typeof fakeBlock>;

  beforeEach(() => {
    block = fakeBlock();
    // Every line of the file takes a comment at the head.
    answers['comments.commentable'] = () => ({
      kind: 'diff',
      hunks: [{ old: 1, new: 1, kinds: ' '.repeat(20) }],
    });
  });

  afterEach(() => {
    overview.mapping = undefined;
    overview.cold = false;
    overview.held = undefined;
  });

  /**
   * `c` on the block's lines `from` to `to` of `side`, which are those lines at the head, or where
   * `mapping` says: its box, which the block moves as it's asked, what it was asked, and the
   * target its lines button's menu acts on.
   */
  async function blockOn(
    from: number,
    to: number,
    side: 'old' | 'new' = 'new',
    mapping: (lines: { side: string; from: number; to: number }) => CommentOnHead = sameAtHead,
  ) {
    overview.mapping = mapping;
    await onBlock(block.writing, { from, to, side }, mapping({ side, from, to }));
    // Main has said which lines take a comment, and its comment is where that puts it.
    await relined();
    const drawn = block.drawn.at(-1)!;
    const moves: unknown[] = [];
    drawn.composer.move = (at) => {
      moves.push(at);
      return true;
    };
    const id = drawn.options!.name!;
    return { drawn, moves, id, box: boxIn(drawn), target: { kind: 'lines', box: id } as const };
  }

  test('a key takes the next line that way the block shows, the box and its draft going there together', async () => {
    const { drawn, moves, target, id, box } = await blockOn(4, 5);
    drawn.composer.replace(0, 0, 'Look here');
    await marked();
    bridge.calls.length = 0;
    heard.length = 0;
    expect(linesChange(id)).toBe(true);
    expect(changingLines('lineBelow').enabled!(target)).toBe(true);
    void changingLines('lineBelow').run(target);
    // At once, as Lo knows where lines 4–6 are at the head, as it did for `c`.
    expect(moves).toEqual([{ file: 'x0', side: 'new', from: 4, to: 6 }]);
    // Saved at its new place before it leaves its old one.
    expect(asked('comments.draft')).toEqual([
      { id: VIEW, place: onLines(4, 6), text: 'Look here', home: blockHome(4, 6) },
      { id: VIEW, place: onLines(4, 5), text: '', home: null },
    ]);
    expect(box.state).toMatchObject({ place: onLines(4, 6), where: { head: 'Lines 4–6 · r2' } });
    expect(box.home).toEqual({ kind: 'block', block: blockHome(4, 6) });
    expect(heard).toEqual(['Lines 4–6 · r2']);
    void changingLines('dropFirst').run(target);
    await relined();
    expect(moves.at(-1)).toEqual({ file: 'x0', side: 'new', from: 5, to: 6 });
    expect(box.state.place).toEqual(onLines(5, 6));
  });

  test('two keys pressed at once move the lines twice', async () => {
    const { moves, target } = await blockOn(5, 5);
    void changingLines('lineBelow').run(target);
    void changingLines('lineBelow').run(target);
    await relined();
    expect(moves).toEqual([
      { file: 'x0', side: 'new', from: 5, to: 6 },
      { file: 'x0', side: 'new', from: 5, to: 7 },
    ]);
  });

  test('the lines stay within those the block shows, its ends never passing each other', async () => {
    const { moves, target } = await blockOn(3, 3);
    // Line 3 is the block's first.
    expect(changingLines('lineAbove').enabled!(target)).toBe('No line above takes a comment');
    expect(changingLines('dropFirst').enabled!(target)).toBe('The comment is on one line');
    void changingLines('lineAbove').run(target);
    await relined();
    expect(notice()?.title).toBe('No line above takes a comment');
    expect(moves).toEqual([]);
    const below = await blockOn(8, 9);
    // Line 9 is its last.
    expect(changingLines('lineBelow').enabled!(below.target)).toBe('No line below takes a comment');
    void changingLines('dropLast').run(below.target);
    await relined();
    expect(below.moves).toEqual([{ file: 'x0', side: 'new', line: 8 }]);
    expect(changingLines('dropLast').enabled!(below.target)).toBe('The comment is on one line');
  });

  test('a removed line’s box stays among the removed lines the block shows', async () => {
    const { target } = await blockOn(5, 5, 'old');
    expect(changingLines('lineAbove').enabled!(target)).toBe('No line above takes a comment');
    expect(changingLines('lineBelow').enabled!(target)).toBe('No line below takes a comment');
  });

  test('a box whose comment may be on GitHub already keeps its lines, every row saying why', async () => {
    const { target, moves } = await blockOn(4, 5);
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [
        row(onLines(4, 5), 'Ship it?', {
          sending: 'unknown',
          sent: 'Ship it?',
          home: blockHome(4, 5),
        }),
      ],
    });
    await marked();
    bridge.calls.length = 0;
    for (const how of ['lineAbove', 'lineBelow', 'dropFirst', 'dropLast'] as const) {
      expect(changingLines(how).enabled!(target)).toBe(CHECK_FIRST);
    }
    void changingLines('lineBelow').run(target);
    await relined();
    expect(notice()?.title).toBe(CHECK_FIRST);
    expect(moves).toEqual([]);
    expect(asked('comments.draft')).toEqual([]);
  });

  test('a box of the block already on the line they’d end on keeps them where they are', async () => {
    const other = await blockOn(6, 6);
    other.drawn.on.change('Mine');
    const { target, moves } = await blockOn(4, 5);
    expect(changingLines('lineBelow').enabled!(target)).toBe('A draft is already on line 6');
    void changingLines('lineBelow').run(target);
    await relined();
    expect(notice()?.title).toBe('A draft is already on line 6');
    expect(moves).toEqual([]);
  });

  test('lines that changed at the head take the comment to the file, the box staying on them in the block', async () => {
    const { drawn, moves, target, box } = await blockOn(4, 5, 'new', changedFromSix);
    drawn.composer.replace(0, 0, 'Look here');
    await marked();
    bridge.calls.length = 0;
    void changingLines('lineBelow').run(target);
    await relined();
    expect(moves).toEqual([{ file: 'x0', side: 'new', from: 4, to: 6 }]);
    expect(box.state).toMatchObject({
      place: onTheFile(),
      where: { head: 'File', why: 'These lines changed since r1.' },
    });
    expect(asked('comments.draft')).toEqual([
      { id: VIEW, place: onTheFile(), text: 'Look here', home: blockHome(4, 6, 'changed') },
      { id: VIEW, place: onLines(4, 5), text: '', home: null },
    ]);
    // Its lines still change; it isn't on lines to move to its file.
    expect(changingLines('dropLast').enabled!(target)).toBe(true);
    expect(movingToFile.listed!(target)).toBe(false);
  });

  test('another draft where the comment would go keeps the box where it is', async () => {
    const onFile = await blockOn(4, 4, 'new', changedToFive);
    onFile.drawn.on.change('Mine');
    const { target, moves, box } = await blockOn(6, 6, 'new', changedToFive);
    // Lo knows where they'd go, as it did for `c`: the row is dimmed, saying why.
    expect(changingLines('lineAbove').enabled!(target)).toBe('A draft is already on this file');
    void changingLines('lineAbove').run(target);
    expect(notice()?.title).toBe('A draft is already on this file');
    expect(moves).toEqual([]);
    expect(box.state.place).toEqual(onLines(null, 6));
  });

  test('where Lo has yet to work out where the comment would go, the box goes at once, and back if it can’t go there', async () => {
    const onFile = await blockOn(4, 4, 'new', changedToFive);
    onFile.drawn.on.change('Mine');
    const { drawn, target, moves, box } = await blockOn(6, 6, 'new', changedToFive);
    drawn.composer.replace(0, 0, 'Look here');
    await marked();
    bridge.calls.length = 0;
    overview.cold = true;
    expect(changingLines('lineAbove').enabled!(target)).toBe(true);
    void changingLines('lineAbove').run(target);
    // At once, its comment where it was meanwhile.
    expect(moves).toEqual([{ file: 'x0', side: 'new', from: 5, to: 6 }]);
    expect(box.state.place).toEqual(onLines(null, 6));
    await relined();
    // Lines 5–6 go on the file, which another draft is on: the box goes back, its draft with it.
    expect(notice()?.title).toBe('A draft is already on this file');
    expect(moves.at(-1)).toEqual({ file: 'x0', side: 'new', line: 6 });
    expect(box.home).toEqual({ kind: 'block', block: blockHome(6) });
    expect(box.state.place).toEqual(onLines(null, 6));
    expect(asked('comments.draft')).toEqual([
      { id: VIEW, place: onLines(null, 6), text: 'Look here', home: blockHome(6) },
    ]);
  });

  test('while Lo works out where the comment goes, its bracket and its head follow the box, and go back with it', async () => {
    const onFile = await blockOn(4, 4, 'new', changedToFive);
    onFile.drawn.on.change('Mine');
    const { target, box } = await blockOn(6, 6, 'new', changedToFive);
    const was = box.state.where;
    overview.cold = true;
    void changingLines('lineAbove').run(target);
    // The block's lines, as it names them: which revision its comment goes on isn't known yet.
    expect(box.state.where).toEqual({ head: 'Lines 5–6' });
    expect(block.marks).toContainEqual(
      expect.objectContaining({ at: { file: 'x0', side: 'new', from: 5, to: 6 }, shown: true }),
    );
    await relined();
    expect(notice()?.title).toBe('A draft is already on this file');
    expect(box.state.where).toEqual(was);
    expect(block.marks).toContainEqual(
      expect.objectContaining({ at: { file: 'x0', side: 'new', line: 6 }, shown: true }),
    );
  });

  test('where Lo couldn’t work out where the comment goes, the box goes back, and a toast says why', async () => {
    const { drawn, target, moves, box } = await blockOn(5, 5);
    drawn.composer.replace(0, 0, 'Look here');
    await marked();
    const was = box.state.where;
    overview.cold = true;
    overview.mapping = () => {
      throw new Error('GitHub returned an error.');
    };
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    void changingLines('lineBelow').run(target);
    await relined();
    logged.mockRestore();
    expect(notice()?.title).toBe('Couldn’t follow lines 5–6 to r2');
    expect(moves.at(-1)).toEqual({ file: 'x0', side: 'new', line: 5 });
    expect(box.home).toEqual({ kind: 'block', block: blockHome(5) });
    expect(box.state).toMatchObject({ place: onLines(null, 5), where: was });
  });

  test('where another head came into view before Lo worked out where the comment goes, the box goes back, and a toast says why', async () => {
    const { drawn, target, moves, box } = await blockOn(5, 5);
    drawn.composer.replace(0, 0, 'Look here');
    await marked();
    overview.cold = true;
    const held: (() => void)[] = [];
    overview.held = held;
    void changingLines('lineBelow').run(target);
    said.pull = pull({ shown: NEWER });
    held[0]!();
    await relined();
    expect(notice()?.title).toBe('Couldn’t follow lines 5–6 to r3');
    expect(moves.at(-1)).toEqual({ file: 'x0', side: 'new', line: 5 });
    expect(box.home).toEqual({ kind: 'block', block: blockHome(5) });
  });

  test('a box discarded while Lo works out where its comment goes leaves nothing behind', async () => {
    const { drawn, target, moves, id } = await blockOn(5, 5);
    drawn.composer.replace(0, 0, 'Look here');
    await marked();
    overview.cold = true;
    void changingLines('lineBelow').run(target);
    void discarding.run({ kind: 'box', box: id });
    bridge.calls.length = 0;
    await relined();
    expect(asked('comments.draft')).toEqual([]);
    expect(moves).toHaveLength(1);
  });

  test('a box moved to its file while Lo works out where its comment goes is on the file alone', async () => {
    const { drawn, target } = await blockOn(4, 5);
    drawn.composer.replace(0, 0, 'Look here');
    await marked();
    overview.cold = true;
    void changingLines('lineBelow').run(target);
    void movingToFile.run(target);
    const moved = block.drawn.at(-1)!;
    expect(boxIn(moved).state.place).toEqual(onTheFile());
    bridge.calls.length = 0;
    const told = notice();
    await relined();
    // Nothing saved for the box that's gone, and no toast for it.
    expect(asked('comments.draft')).toEqual([]);
    expect(notice()).toBe(told);
    expect(boxIn(moved).state.place).toEqual(onTheFile());
  });

  test('a send while Lo works out where the comment goes holds the box from the press, and posts it on the lines the box ends up on', async () => {
    const { drawn, target, moves, box, id } = await blockOn(5, 5);
    drawn.composer.replace(0, 0, 'Look here');
    await marked();
    overview.cold = true;
    const held: (() => void)[] = [];
    overview.held = held;
    answers['comments.send'] = () => new Promise<SendOutcome>(() => {});
    void changingLines('lineBelow').run(target);
    void send(box, 'review');
    // Frozen at once, its button saying it's on its way: nothing typed then goes in it, and nothing
    // moves it or takes it, however long the answer takes.
    expect(drawn.composer.frozen).toBe(true);
    expect(box.state.busy).toBe(true);
    expect(box.lastHow).toBe('review');
    expect(changingLines('lineBelow').enabled!(target)).toBe('Sending…');
    expect(movingToFile.enabled!(target)).toBe('Sending…');
    expect(discarding.enabled!({ kind: 'box', box: id })).toBe('Sending…');
    void changingLines('lineBelow').run(target);
    expect(notice()?.title).toBe('Sending…');
    void movingToFile.run(target);
    void discarding.run({ kind: 'box', box: id });
    void send(box, 'now');
    expect(moves).toEqual([{ file: 'x0', side: 'new', from: 5, to: 6 }]);
    expect(block.drawn.at(-1)).toBe(drawn);
    expect(held).toHaveLength(1);
    held[0]!();
    await vi.waitFor(() => expect(asked('comments.send')).toHaveLength(1));
    expect(asked('comments.send')).toEqual([
      { id: VIEW, place: onLines(5, 6), text: 'Look here', how: 'review', goes: 'review' },
    ]);
    expect(drawn.composer.closed).toBe('dismiss');
  });

  test('a send while its comment goes from the pull request to the file sends nothing, and leaves the timeline nothing of it', async () => {
    // The file is deleted at the head, and which of its lines take a comment isn't known yet.
    answers['comments.commentable'] = () => ({ kind: 'unknown' });
    const { drawn, target, box } = await blockOn(5, 5, 'new', goneAtHead);
    expect(box.state.place).toEqual({ kind: 'conversation' });
    drawn.composer.replace(0, 0, 'Look here');
    await marked();
    overview.cold = true;
    const held: (() => void)[] = [];
    overview.held = held;
    answers['comments.send'] = () => new Promise<SendOutcome>(() => {});
    void changingLines('lineBelow').run(target);
    void send(box, 'review');
    // Now main can tell: the file takes a comment, as GitHub takes one on a file it deletes.
    answers['comments.commentable'] = () => ({
      kind: 'diff',
      hunks: [{ old: 1, new: 1, kinds: ' '.repeat(20) }],
    });
    held[0]!();
    await vi.waitFor(() => expect(box.state.busy).toBe(false));
    expect(asked('comments.send')).toEqual([]);
    expect(box.state).toMatchObject({ place: onTheFile(), refusal: { kind: 'elsewhere' } });
    expect(onPull.get(VIEW)).toEqual([]);
  });

  // In the guide's reason for the cause, not the header chip's words ("No response").
  test.each([
    ['offline', 'Offline.'],
    ['timeout', 'GitHub didn’t respond.'],
  ] as const)(
    'a send that can’t go once its lines are placed lets the box go, which says why: %s',
    async (kind, text) => {
      const { drawn, target, box } = await blockOn(5, 5);
      drawn.composer.replace(0, 0, 'Look here');
      await marked();
      overview.cold = true;
      const held: (() => void)[] = [];
      overview.held = held;
      void changingLines('lineBelow').run(target);
      void send(box, 'review');
      said.pull = pull({
        connection: { kind: 'offline', retryAt: null, cause: { kind }, error: 'down' },
      });
      held[0]!();
      await vi.waitFor(() => expect(box.state.busy).toBe(false));
      expect(drawn.composer).toMatchObject({ frozen: false });
      expect(asked('comments.send')).toEqual([]);
      expect(box.state.place).toEqual(onLines(5, 6));
      expect(notesOf(box.state)[0]).toMatchObject({ title: 'Couldn’t send the comment', text });
    },
  );

  test('a send while the box moves back to its lines sends nothing', async () => {
    const onFile = await blockOn(4, 4, 'new', changedToFive);
    onFile.drawn.on.change('Mine');
    const { drawn, target, box } = await blockOn(6, 6, 'new', changedToFive);
    drawn.composer.replace(0, 0, 'Look here');
    await marked();
    overview.cold = true;
    answers['comments.send'] = () => new Promise<SendOutcome>(() => {});
    void changingLines('lineAbove').run(target);
    void send(box, 'review');
    await vi.waitFor(() => expect(box.state.refusal).toEqual({ kind: 'elsewhere' }));
    expect(asked('comments.send')).toEqual([]);
    expect(box.state).toMatchObject({ busy: false, place: onLines(null, 6), text: 'Look here' });
  });

  test('keys pressed before Lo knows where the comment goes each move the lines from where the last left them', async () => {
    const { drawn, moves, target, box } = await blockOn(5, 5);
    drawn.composer.replace(0, 0, 'Look here');
    await marked();
    bridge.calls.length = 0;
    overview.cold = true;
    void changingLines('lineBelow').run(target);
    // On two lines now, its last can come off.
    expect(changingLines('dropLast').enabled!(target)).toBe(true);
    void changingLines('dropLast').run(target);
    void changingLines('lineAbove').run(target);
    expect(moves).toEqual([
      { file: 'x0', side: 'new', from: 5, to: 6 },
      { file: 'x0', side: 'new', line: 5 },
      { file: 'x0', side: 'new', from: 4, to: 5 },
    ]);
    await relined();
    // The last one's answer places it; the others' count for nothing.
    expect(moves).toHaveLength(3);
    expect(box.state.place).toEqual(onLines(4, 5));
    expect(asked('comments.draft')).toEqual([
      { id: VIEW, place: onLines(4, 5), text: 'Look here', home: blockHome(4, 5) },
      { id: VIEW, place: onLines(null, 5), text: '', home: null },
    ]);
  });

  test('on one line, a line added and then taken off by key, each judged on the lines the last left', async () => {
    const { moves, target } = await blockOn(5, 5);
    void changingLines('lineBelow').run(target);
    expect(changingLines('dropLast').enabled!(target)).toBe(true);
    void changingLines('dropLast').run(target);
    expect(moves).toEqual([
      { file: 'x0', side: 'new', from: 5, to: 6 },
      { file: 'x0', side: 'new', line: 5 },
    ]);
  });

  test('a box in the second of two blocks drawn the same changes its lines there', async () => {
    const second = fakeBlock(OLDER, 'x1');
    overview.mapping = sameAtHead;
    const at = { file: 'x1', side: 'new', line: 5 } as const;
    overview.found = { writing: second.writing, at };
    overview.onHead = sameAtHead({ side: 'new', from: 5, to: 5 });
    await commentOnBlock(tab(), { kind: 'line', at }, 'review');
    await relined();
    const drawn = second.drawn.at(-1)!;
    const moves: unknown[] = [];
    drawn.composer.move = (to) => {
      moves.push(to);
      return true;
    };
    const target = { kind: 'lines', box: drawn.options!.name! } as const;
    expect(changingLines('lineBelow').enabled!(target)).toBe(true);
    void changingLines('lineBelow').run(target);
    expect(moves).toEqual([{ file: 'x1', side: 'new', from: 5, to: 6 }]);
    expect(boxIn(drawn).state.place).toEqual(onLines(5, 6));
  });

  test('a box emptied, whose comment stays where it was, leaves no draft with the words it had', async () => {
    const { drawn, target } = await blockOn(6, 7, 'new', changedFromSix);
    vi.useFakeTimers();
    drawn.composer.replace(0, 0, 'abc');
    vi.advanceTimersByTime(SAVE_AFTER);
    drawn.composer.replace(0, 3, '');
    bridge.calls.length = 0;
    // Lines 6–8 go on the file too.
    void changingLines('lineBelow').run(target);
    vi.advanceTimersByTime(SAVE_AFTER);
    vi.useRealTimers();
    expect(asked('comments.draft')).toEqual([
      { id: VIEW, place: onTheFile(), text: '', home: blockHome(6, 8, 'changed') },
    ]);
  });

  test('moved to its file from the lines button’s menu, its head says only where it is', async () => {
    const { drawn, target } = await blockOn(4, 5);
    drawn.composer.replace(0, 0, 'Look here');
    void movingToFile.run(target);
    const moved = block.drawn.at(-1)!;
    expect(moved).not.toBe(drawn);
    expect(boxIn(moved).state).toMatchObject({ place: onTheFile(), where: undefined });
    expect(moved.composer.text).toBe('Look here');
  });

  test('an end dragged in the block’s gutter moves the box to those lines, if the block shows them', async () => {
    const { drawn, moves } = await blockOn(4, 6);
    // Let go, it's there at once.
    drawn.on.lines!({ file: 'x0', side: 'new', from: 7, to: 4 });
    expect(moves).toEqual([{ file: 'x0', side: 'new', from: 4, to: 7 }]);
    drawn.on.lines!({ file: 'x0', side: 'new', from: 7, to: 7 });
    await relined();
    expect(moves.at(-1)).toEqual({ file: 'x0', side: 'new', line: 7 });
    // Lines it doesn't show, and the other side's, aren't the block's to give.
    drawn.on.lines!({ file: 'x0', side: 'new', from: 7, to: 12 });
    drawn.on.lines!({ file: 'x0', side: 'old', from: 5, to: 5 });
    await relined();
    expect(moves).toHaveLength(2);
  });
});

/** Main's draft on line 5, which `opened` opens, standing as `changes` say. */
function standsOnFive(changes: Partial<DraftRow>): void {
  takeDrafts({
    id: VIEW,
    login: 'rozed-bot',
    drafts: [row(onLines(null, 5), 'Ship it?', { pressed: 'review', ...changes })],
  });
}

/** Main says how the comment on line 5 whose answer was lost stands. */
function standsAs(sending: 'checking' | 'notPosted' | 'unknown'): void {
  standsOnFive({ sending, ...(sending !== 'notPosted' && { sent: 'Ship it?' }) });
}

/** How main has a draft on line `at` whose answer was lost before this window was there. */
function looked(sending: 'checking' | 'unknown', at: number): Partial<DraftRow> {
  return { sending, sent: 'Ship it?', send: `e1d1a1b2-52a5-4d0b-8a53-0f6a4b0f1a0${at}` };
}

/** What's missed of a comment that goes in the review: it wasn't sent, or nobody can say. */
const NOT_SENT = { edit: undefined, unsure: false };
const UNSURE = { edit: undefined, unsure: true };

/** A comment of a review that waits, its answer lost, which main looks for. */
async function reviewed() {
  mainHas();
  const { drawn, box } = await opened();
  const { answer, done } = await sendLater(box);
  threads.layPosting(VIEW, { id: 'R1', stands: 'waiting' });
  onTestFinished(() => threads.layPosting(VIEW, undefined));
  answer({ kind: 'lost' });
  await done;
  standsAs('checking');
  expect(missed.get(VIEW)).toEqual([]);
  return { drawn, box, id: sentId(box.send!) };
}

/** The box on line 7 with 'Open' in it is open as the tab goes, and the tab is back where it was. */
async function comesBack(): Promise<void> {
  fakeDiff();
  takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [] });
  await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 7 } }, 'review');
  await marked();
  keepBoxesOf(new Set());
  diff.current = undefined;
}

/** The drafts main has as it's back: one closed as the tab went, and the open one. */
const BACK = [
  row(onLines(null, 5), 'Closed', { restored: true, savedAt: 9 }),
  row(onLines(null, 7), 'Open', { restored: true, savedAt: 1 }),
];

describe('beside lines', () => {
  beforeEach(() => {
    threadsShow.mode = 'beside';
  });

  test('a draft restored stays closed, its mark on its lines, which opens it focused', async () => {
    const { drawn, drafts } = fakeDiff();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onLines(4, 6), 'Kept', { restored: true, savedAt: 1 })],
    });
    restore(VIEW);
    await marked();
    expect(drawn).toEqual([]);
    expect(drafts.current).toMatchObject([
      { at: { file: 'f0', side: 'new', from: 4, to: 6 }, words: 'lines 4–6' },
    ]);
    drafts.current[0]!.open();
    expect(drawn).toHaveLength(1);
    expect(drawn[0]).toMatchObject({ options: { focus: true } });
    expect(drawn[0]!.composer.text).toBe('Kept');
    // Open, a new comment's box still has its mark, where its popover is.
    await marked();
    expect(drafts.current).toHaveLength(1);
  });

  test('the draft whose box was open is open again as its tab comes back and its lines do, unfocused, the others their marks', async () => {
    await comesBack();
    let coming = true;
    const { drawn, drafts } = fakeDiff(() => coming);
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: BACK });
    await marked();
    expect(drawn).toEqual([]);
    coming = false;
    restore(VIEW);
    expect(drawn).toMatchObject([{ composer: { text: 'Open', focused: 0 } }]);
    expect(boxIn(drawn[0]!).state.restored).toBe(1);
    await marked();
    expect(drafts.current.map(({ words, shown }) => [words, shown])).toEqual([
      ['line 5', false],
      ['line 7', true],
    ]);
    // Closed, it's its mark the next time.
    shut(drawn[0]!, true);
    await marked();
    keepBoxesOf(new Set());
    const { drawn: next } = fakeDiff();
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: BACK });
    await marked();
    expect(next).toEqual([]);
  });

  test('the draft whose box was open is its mark where the reader has a thread open by then', async () => {
    await comesBack();
    const { drawn, drafts, pinned } = fakeDiff();
    pinned.push('t1');
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: BACK });
    await marked();
    expect(drawn).toEqual([]);
    expect(drafts.current).toMatchObject([
      { words: 'line 5', shown: false },
      { words: 'line 7', shown: false },
    ]);
  });

  test('a draft asked for whose lines are on their way opens as they come', async () => {
    let coming = true;
    const { drawn, drafts } = fakeDiff(() => coming);
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [row(onLines(null, 5), 'Ship it?')] });
    await marked();
    drafts.current[0]!.open();
    expect(drawn).toEqual([]);
    coming = false;
    restore(VIEW);
    expect(drawn).toMatchObject([{ options: { focus: true }, composer: { text: 'Ship it?' } }]);
  });

  test('a draft asked for whose lines are on their way stays its mark once another box is open', async () => {
    let coming = true;
    const { drawn, drafts } = fakeDiff((at) => coming && lineOf(at) !== 4);
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [row(onLines(null, 5), 'Ship it?')] });
    await marked();
    drafts.current[0]!.open();
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 4 } }, 'review');
    drawn[0]!.on.change('Mine');
    coming = false;
    restore(VIEW);
    expect(drawn.map(({ at }) => lineOf(at))).toEqual([4]);
    expect(drawn[0]!.composer.closed).toBeUndefined();
    await marked();
    const mark = drafts.current.find(({ words }) => words === 'line 5');
    expect(mark?.shown).toBe(false);
    mark!.open();
    expect(drawn[1]).toMatchObject({ options: { focus: true }, composer: { text: 'Ship it?' } });
  });

  test('`c` on the line a closed draft’s mark is on opens that draft, its words in it', async () => {
    const { drawn, drafts } = fakeDiff();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onLines(4, 6), 'On a range', { restored: true })],
    });
    restore(VIEW);
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 6 } }, 'review');
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.at).toEqual({ file: 'f0', side: 'new', from: 4, to: 6 });
    expect(drawn[0]!.composer.text).toBe('On a range');
    shut(drawn[0]!, true);
    await marked();
    expect(drafts.current).toHaveLength(1);
  });

  test('`c` on a line opens the draft on just that line, not a newer one on lines that end there, unless that’s open', async () => {
    const { drawn, drafts } = fakeDiff();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [
        row(onLines(4, 6), 'On a range', { restored: true, savedAt: 2 }),
        row(onLines(null, 6), 'On the line', { restored: true, savedAt: 1 }),
      ],
    });
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 6 } }, 'review');
    expect(drawn.map((each) => each.composer.text)).toEqual(['On the line']);
    drawn[0]!.on.change('On the line, and newest');
    shut(drawn[0]!, true);
    await marked();
    drafts.current.find(({ words }) => words === 'lines 4–6')!.open();
    const { focused } = drawn[1]!.composer;
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 6 } }, 'review');
    expect(drawn).toHaveLength(2);
    expect(drawn[1]!.composer).toMatchObject({ text: 'On a range', focused: focused + 1 });
  });

  test('lines selected, or `s`, where a closed draft’s mark is, open a box of their own', async () => {
    const { drawn, drafts } = fakeDiff();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onLines(4, 6), 'On a range', { restored: true })],
    });
    restore(VIEW);
    const selected = { file: 'f0', side: 'new', from: 5, to: 6 } as const;
    await comment(tab(), { kind: 'line', at: selected }, 'review');
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.at).toEqual(selected);
    expect(drawn[0]!.composer.text).toBe('');
    shut(drawn[0]!, false);
    await comment(
      tab(),
      { kind: 'line', at: { file: 'f0', side: 'new', line: 6 } },
      'review',
      true,
    );
    expect(drawn).toHaveLength(2);
    expect(drawn[1]!.composer.text).toContain('```suggestion');
    expect(drawn[1]!.composer.text).not.toContain('On a range');
    shut(drawn[1]!, false);
    await marked();
    expect(drafts.current).toMatchObject([{ words: 'lines 4–6' }]);
  });

  test('a reply closed with words in it puts the dot on its thread, and its popover’s tag', async () => {
    const { drawn, drafts } = withThreads(threadRow('t1', 5));
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row({ kind: 'reply', thread: 't1' }, 'A reply', { restored: true })],
    });
    restore(VIEW);
    await marked();
    expect(drawn).toEqual([]);
    expect(drafts.current).toMatchObject([{ at: { thread: 't1' }, words: '' }]);
    expect(drafted.get(VIEW)).toEqual(new Set(['t1']));
  });

  test('a reply’s draft is marked on its thread before the thread is drawn, for its mark to take', async () => {
    const { drawn, drafts } = fakeDiff();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row({ kind: 'reply', thread: 't1' }, 'A reply', { restored: true })],
    });
    restore(VIEW);
    await marked();
    expect(drawn).toEqual([]);
    expect(drafts.current).toMatchObject([{ at: { thread: 't1' }, words: '' }]);
  });

  test('a draft restored whose send isn’t confirmed stays closed, its mark on its line', async () => {
    const { drawn, drafts } = fakeDiff();
    const before = notice();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [
        row(onLines(null, 5), 'Ship it?', {
          restored: true,
          sending: 'unknown',
          sent: 'Ship it?',
        }),
      ],
    });
    restore(VIEW);
    await marked();
    expect(drawn).toEqual([]);
    expect(notice()).toBe(before);
    expect(drafts.current).toMatchObject([
      { at: { file: 'f0', side: 'new', line: 5 }, words: 'line 5' },
    ]);
    drafts.current[0]!.open();
    expect(drawn).toHaveLength(1);
    const box = boxIn(drawn[0]!);
    expect(offersOf(box.state)).toEqual(['checkAgain']);
    expect(asked('comments.send')).toEqual([]);
  });

  test('a send that fails with its popover closed says so in a toast, whose “Show thread” opens its box', async () => {
    const { drawn, box } = await opened();
    const { answer, done } = await sendLater(box);
    expect(box.composer).toBeUndefined();
    answer({ kind: 'refused', refusal: { kind: 'github', message: 'Validation failed' } });
    await done;
    expect(drawn).toHaveLength(1);
    expect(notice()).toMatchObject({
      title: 'Couldn’t send the comment',
      body: 'Validation failed',
      action: { label: 'Show thread' },
    });
    expect(box.state.text).toBe('Ship it?');
    notice()!.action!.onClick();
    expect(drawn).toHaveLength(2);
    expect(drawn[1]).toMatchObject({ options: { focus: true } });
    expect(drawn[1]!.composer.text).toBe('Ship it?');
    expect(box.state.refusal).toEqual({ kind: 'github', message: 'Validation failed' });
    expect(asked('comments.send')).toHaveLength(1);
    // The toast says it to a screen reader: nothing says it again.
    expect(heard).not.toContain('Couldn’t send the comment. Validation failed');
  });

  test('a send that fails with its popover still open opens its box there, but over nothing else being written', async () => {
    const { drawn, box, pinned } = await opened();
    const refused: SendOutcome = {
      kind: 'refused',
      refusal: { kind: 'github', message: 'Validation failed' },
    };
    const before = notice();
    const first = await sendLater(box);
    pinned.push(sentId(box.send!));
    first.answer(refused);
    await first.done;
    // The box says why itself, with no toast.
    expect(drawn[1]).toMatchObject({
      at: { file: 'f0', side: 'new', line: 5 },
      composer: { text: 'Ship it?' },
    });
    expect(notice()).toBe(before);
    const again = await sendLater(box);
    pinned.splice(0, 1, sentId(box.send!));
    await comment(tab(), atLine(5), 'review');
    expect(drawn).toHaveLength(3);
    again.answer(refused);
    await again.done;
    expect(drawn).toHaveLength(3);
    expect(notice()).toMatchObject({
      title: 'Couldn’t send the comment',
      action: { label: 'Show thread' },
    });
  });

  test('a send that may have left its thread on a newer push has it labeled, if it’s there', async () => {
    mainHas();
    const { box } = await opened();
    const { answer, done } = await sendLater(box);
    answer({ kind: 'lost', thread: 'T_1' });
    await done;
    expect(landed.get(VIEW).has('T_1')).toBe(true);
  });

  test('a send whose answer is lost is its comment while Lo looks, then its draft’s mark, and its toast warns once', async () => {
    mainHas();
    const { drawn, box, drafts } = await opened();
    const { answer, done } = await sendLater(box);
    standsOnFive({ sending: 'sending', sent: 'Ship it?' });
    answer({ kind: 'lost' });
    await done;
    standsOnFive({ sending: 'checking', sent: 'Ship it?' });
    await marked();
    // One or the other marks its line, never both.
    expect(shownIds()).toEqual([sentId(box.send!)]);
    expect(drafts.current).toEqual([]);
    const told = heard.length;
    standsOnFive({ sending: 'unknown', sent: 'Ship it?' });
    expect(notice()).toMatchObject({
      title: 'Comment not confirmed',
      body: 'GitHub didn’t respond.',
      tone: 'warning',
      action: { label: 'Show thread' },
    });
    expect(heard.slice(told)).toEqual([]);
    await marked();
    expect(shownIds()).toEqual([]);
    expect(drafts.current).toMatchObject([
      { at: { file: 'f0', side: 'new', line: 5 }, words: 'line 5' },
    ]);
    // Its line's `c` opens it, which only looks for it: nothing sends it again.
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } }, 'review');
    expect(drawn).toHaveLength(2);
    expect(drawn[1]!.composer.text).toBe('Ship it?');
    expect(offersOf(box.state)).toEqual(['checkAgain']);
    await send(box, 'review');
    expect(asked('comments.send')).toHaveLength(1);
    // Looked for, and not posted: a toast says that too.
    standsOnFive({ sending: 'checking', sent: 'Ship it?' });
    expect(drawn[1]!.composer.closed).toBe('close');
    standsOnFive({ sending: 'notPosted' });
    expect(notice()).toMatchObject({
      title: 'Couldn’t send the comment',
      tone: 'danger',
      action: { label: 'Show thread' },
    });
  });

  describe('in a review pressed since', () => {
    test.each([
      ['notPosted', NOT_SENT],
      ['unknown', UNSURE],
    ] as const)(
      'it says nothing itself as it’s %s, is left out, and can be shown',
      async (how, left) => {
        const { drawn, box, id } = await reviewed();
        const [told, toast, boxes] = [heard.length, notice(), drawn.length];
        standsAs(how);
        expect([heard.length, notice()]).toEqual([told, toast]);
        const focused = drawn
          .slice(boxes)
          .filter(({ composer, options }) => composer.focused > 0 || options?.focus);
        expect(focused).toEqual([]);
        expect(missed.get(VIEW)).toEqual([left]);
        expect(showing(VIEW, ['C_other'])).toBeUndefined();
        showing(VIEW, ['C_other', id])!();
        expect(boxIn(drawn.at(-1)!)).toBe(box);
        expect(drawn.at(-1)).toMatchObject({ options: { focus: true } });
        // Discarded, there's nothing left out, nor to show.
        act(box, 'discard');
        expect(missed.get(VIEW)).toEqual([]);
        expect(showing(VIEW, [id])).toBeUndefined();
      },
    );

    test('it says so itself where the review isn’t the one it went with', async () => {
      await reviewed();
      threads.layPosting(VIEW, undefined);
      const before = notice();
      standsAs('notPosted');
      expect(notice()).not.toBe(before);
      // Nor where the review didn't go for another comment.
      standsAs('checking');
      threads.layPosting(VIEW, { id: 'R1', stands: 'left', without: ['C_other'] });
      const next = notice();
      standsAs('unknown');
      expect(notice()).not.toBe(next);
    });

    test('it’s left out from its refusal until it’s sent again, and one on its own never is', async () => {
      const refused = {
        kind: 'refused',
        refusal: { kind: 'github', message: 'Validation failed' },
      } as const;
      const { box } = await opened();
      const first = await sendLater(box);
      first.answer(refused);
      await first.done;
      expect(missed.get(VIEW)).toEqual([NOT_SENT]);
      const again = await sendLater(box);
      expect(missed.get(VIEW)).toEqual([]);
      expect(unsentAmong(VIEW, [sentId(box.send!)])).toBeUndefined();
      again.answer(refused);
      await again.done;
      answers['comments.send'] = () => refused;
      await send(box, 'now');
      expect(box.state.refusal).toEqual(refused.refusal);
      expect(missed.get(VIEW)).toEqual([]);
      // Nor once there's a review it wasn't sent to go in.
      const review = { kind: 'pending', id: 'PRR_1', commit: HEAD, comments: 1 } as const;
      threads.takeReview({ id: VIEW, review });
      expect(missed.get(VIEW)).toEqual([]);
    });

    test.each([
      ['before Lo looked again', ['unknown'], [UNSURE]],
      ['as Lo looked again', ['unknown', 'checking'], []],
    ] as const)(
      'one found on GitHub isn’t left out, though words were added to it %s',
      async (_when, stands, before) => {
        const { box, drawn } = await reviewed();
        standsAs('unknown');
        drawn.at(-1)!.on.change('Ship it now?');
        const typed = { text: 'Ship it now?' };
        for (const sending of stands) standsOnFive({ ...typed, sending, sent: 'Ship it?' });
        expect(missed.get(VIEW)).toEqual(before);
        // Main has its new words as a draft that was never pressed.
        standsOnFive({ ...typed, pressed: undefined });
        expect(box.state).toMatchObject({ ...typed, sending: null });
        expect(missed.get(VIEW)).toEqual([]);
        expect(unsentAmong(VIEW, [sentId(box.send!)])).toBeUndefined();
      },
    );

    test('one refused before it reached main is left out after a restart too: main keeps that, whatever’s typed since', async () => {
      const kept = { id: VIEW, place: onLines(null, 5), text: 'Ship it?', home: null };
      const { drawn, box } = await opened();
      answers['comments.send'] = () => ({ kind: 'refused', refusal: { kind: 'run' } });
      await send(box, 'review');
      expect(missed.get(VIEW)).toEqual([NOT_SENT]);
      expect(lastSaved()).toEqual({ ...kept, pressed: 'review' });
      await send(box, 'now');
      expect(lastSaved()).toEqual({ ...kept, pressed: 'alone' });
      // Once main has that, it's main's to say: a save of what's typed says nothing of it.
      await box.saved;
      drawn[0]!.on.change('Ship it now?');
      box.saveNow();
      expect(lastSaved()).toEqual({ ...kept, text: 'Ship it now?' });
    });

    test('one refused at once is left out, though the drafts main sent before it heard lack it', async () => {
      const { box } = await opened();
      answers['comments.draft'] = () => new Promise<void>(() => {});
      answers['comments.send'] = () => ({ kind: 'refused', refusal: { kind: 'run' } });
      await send(box, 'review');
      showing(VIEW, [sentId(box.send!)])!();
      takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [] });
      expect(missed.get(VIEW)).toEqual([NOT_SENT]);
    });

    test('one discarded in another tab is left out no more, though its box is open here', async () => {
      const { box } = await openedRefused();
      showing(VIEW, [sentId(box.send!)])!();
      expect(missed.get(VIEW)).toEqual([NOT_SENT]);
      takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [] });
      expect(missed.get(VIEW)).toEqual([]);
      expect(hasBox(VIEW, onLines(null, 5))).toBe(true);
    });

    test.each(['a comment', 'an edit'])(
      '%s nobody can tell of isn’t one that wasn’t sent, once “Undo” brings it back, and Lo looks for it again',
      async (what) => {
        const isEdit = what === 'an edit';
        const place = isEdit
          ? ({ kind: 'edit', thread: 'T2', comment: 'C_mine' } as const)
          : onLines(null, 5);
        const goes = isEdit ? 'alone' : 'review';
        const unsure = [{ edit: isEdit ? 'C_mine' : undefined, unsure: true }];
        fakeDiff();
        const base = isEdit ? 'Ship?' : null;
        const lost = { pressed: goes, sending: 'unknown', sent: 'Ship it?', base } as const;
        const says = (changes: Partial<DraftRow>) =>
          takeDrafts({
            id: VIEW,
            login: 'rozed-bot',
            drafts: [row(place, 'Ship it?', { ...lost, ...changes })],
          });
        const boxNow = () => unsentAmong(VIEW, ['C_mine', sentId('')])!;
        says({});
        const box = boxNow();
        expect(missed.get(VIEW)).toEqual(unsure);
        act(box, 'discard');
        expect(missed.get(VIEW)).toEqual([]);
        undiscard();
        expect(missed.get(VIEW)).toEqual(unsure);
        const back = boxNow();
        expect(back).not.toBe(box);
        // It isn't sent again, on its lines or its file, before Lo knows.
        const lines = { kind: 'lines', box: back.id } as const;
        expect(movingToFile.enabled!(lines)).toBe(CHECK_FIRST);
        await send(back, 'review');
        expect([...asked('comments.send'), ...asked('comments.edit')]).toEqual([]);
        back.saveNow();
        const kept = { id: VIEW, place, text: 'Ship it?', home: null, ...(isEdit && { base }) };
        expect(lastSaved()).toEqual({ ...kept, lost: goes });
        says({});
        expect(missed.get(VIEW)).toEqual(unsure);
        await back.saved;
        void back.rewrite('Ship it now?');
        back.saveNow();
        expect(lastSaved()).toEqual({ ...kept, text: 'Ship it now?' });
      },
    );

    test('one nobody can tell of is looked for again though main couldn’t save it as its tab closed, once it can', async () => {
      const logged = vi.spyOn(console, 'error').mockReturnValue();
      const { box } = await reviewed();
      standsAs('unknown');
      act(box, 'discard');
      undiscard();
      vi.useFakeTimers();
      answers['comments.draft'] = () => {
        throw new Error('disk full');
      };
      close();
      await vi.advanceTimersByTimeAsync(0);
      answers['comments.draft'] = () => undefined;
      await vi.advanceTimersByTimeAsync(SAVE_AGAIN);
      expect(lastSaved()).toMatchObject({ text: 'Ship it?', lost: 'review' });
      logged.mockRestore();
    });

    describe('one that wasn’t sent is left out still', () => {
      test('discarded, once “Undo” brings it back', async () => {
        const { drawn, box } = await openedRefused();
        act(box, 'discard');
        expect(missed.get(VIEW)).toEqual([]);
        undiscard();
        expect(missed.get(VIEW)).toEqual([NOT_SENT]);
        // Main's drafts from before it heard of either say nothing of it.
        standsOnFive({ pressed: undefined });
        expect(missed.get(VIEW)).toEqual([NOT_SENT]);
        boxIn(drawn.at(-1)!).saveNow();
        const now = { text: 'Ship it?', pressed: 'review' };
        expect(asked('comments.draft').at(-1)).toMatchObject(now);
      });

      test.each([
        ['', true],
        [', though the reader does something else meanwhile', false],
      ])(
        'discarded, and brought back while its file’s lines are on their way%s',
        async (_, focus) => {
          const { box } = await openedRefused();
          let coming = true;
          const { drawn } = fakeDiff(() => coming);
          act(box, 'discard');
          undiscard();
          expect(missed.get(VIEW)).toEqual([NOT_SENT]);
          expect(drawn).toEqual([]);
          if (!focus) press('e');
          coming = false;
          restore(VIEW);
          expect(drawn).toMatchObject([
            { at: { line: 5 }, options: { focus }, composer: { text: 'Ship it?' } },
          ]);
          expect(missed.get(VIEW)).toEqual([NOT_SENT]);
          boxIn(drawn[0]!).saveNow();
          expect(lastSaved()).toMatchObject({ text: 'Ship it?', pressed: 'review' });
          // Main has heard of both by now, and says the same.
          standsOnFive({});
          expect(missed.get(VIEW)).toEqual([NOT_SENT]);
        },
      );

      test('on its file, where GitHub takes none on its lines', async () => {
        const { drawn, box } = await openedRefused('notInDiff');
        act(box, 'onFile');
        const onFile = boxIn(drawn.at(-1)!);
        expect(onFile).not.toBe(box);
        expect(missed.get(VIEW)).toEqual([NOT_SENT]);
        onFile.saveNow();
        const now = { place: onTheFile(), text: 'Ship it?', pressed: 'review' };
        expect(asked('comments.draft').at(-1)).toMatchObject(now);
      });

      test('on other lines, as its box is moved to them', async () => {
        const { drawn } = fakeDiff();
        const at = { file: 'f0', side: 'new', from: 4, to: 5 } as const;
        await comment(tab(), { kind: 'line', at }, 'review');
        const box = boxIn(drawn[0]!);
        drawn[0]!.composer.replace(0, 0, 'Ship it?');
        answers['comments.send'] = () => ({ kind: 'refused', refusal: { kind: 'quit' } });
        await send(box, 'review');
        await box.saved;
        // Its popover is open again.
        showing(VIEW, [sentId(box.send!)])!();
        const { composer, options } = drawn.at(-1)!;
        composer.move = () => true;
        void changingLines('lineBelow').run({ kind: 'lines', box: options!.name! });
        const moved = { place: onLines(4, 6), text: 'Ship it?', pressed: 'review' };
        expect(asked('comments.draft').at(-2)).toMatchObject(moved);
        expect(missed.get(VIEW)).toEqual([NOT_SENT]);
      });

      test('with words main couldn’t save as its tab closed, once it can', async () => {
        const logged = vi.spyOn(console, 'error').mockReturnValue();
        const { drawn } = await openedRefused();
        vi.useFakeTimers();
        answers['comments.draft'] = () => {
          throw new Error('disk full');
        };
        drawn[0]!.on.change('Ship it now?');
        close();
        await vi.advanceTimersByTimeAsync(0);
        answers['comments.draft'] = () => undefined;
        await vi.advanceTimersByTimeAsync(SAVE_AGAIN);
        // What main has of how it was pressed stands.
        const typed = { id: VIEW, place: onLines(null, 5), text: 'Ship it now?', home: null };
        expect(asked('comments.draft').at(-1)).toEqual(typed);
        logged.mockRestore();
      });

      test('after main couldn’t save how it was pressed as its tab closed, once it can', async () => {
        const logged = vi.spyOn(console, 'error').mockReturnValue();
        const { box } = await opened();
        vi.useFakeTimers();
        answers['comments.draft'] = () => {
          throw new Error('disk full');
        };
        trees.slow = true;
        void send(box, 'review');
        close();
        await vi.advanceTimersByTimeAsync(0);
        answers['comments.draft'] = () => undefined;
        await vi.advanceTimersByTimeAsync(SAVE_AGAIN);
        expect(asked('comments.draft').at(-1)).toMatchObject({ pressed: 'review' });
        logged.mockRestore();
      });
    });

    test('one pressed is known to main as that before it waits for anything, but an edit that changes nothing', async () => {
      trees.slow = true;
      const { box } = await opened();
      void send(box, 'review');
      const pressed = { text: 'Ship it?', pressed: 'review' } as const;
      expect(asked('comments.draft').at(-1)).toMatchObject(pressed);
      // It's on its way all the same.
      standsOnFive(pressed);
      expect(missed.get(VIEW)).toEqual([]);
      // Nor does one on a code block, for where its lines are at the head.
      const { box: unread } = await unplaced('Ship it?');
      void send(unread, 'review');
      expect(asked('comments.draft').at(-1)).toMatchObject({ ...pressed, home: blockHome(5) });
      expect(asked('comments.send')).toEqual([]);
      const edit = { kind: 'edit', thread: 'T2', comment: 'C_mine' } as const;
      const unchanged = openInTimeline(VIEW, edit, 'Ship it?');
      const before = asked('comments.draft').length;
      void send(unchanged, 'now');
      expect(asked('comments.draft')).toHaveLength(before);
    });

    test('an edit that changes nothing leaves no draft once main refuses it at once', async () => {
      const edit = { kind: 'edit', thread: 'T2', comment: 'C_mine' } as const;
      const box = openInTimeline(VIEW, edit, 'Ship it?');
      const refusal = { kind: 'run' } as const;
      answers['comments.edit'] = () => ({ kind: 'refused', refusal });
      await send(box, 'now');
      expect(box.state.refusal).toEqual(refusal);
      expect(asked('comments.draft')).toEqual([]);
      expect(missed.get(VIEW)).toEqual([]);
    });

    test.each(['GitHub refused it', 'Lo found it never came'])(
      'it’s left out whatever’s typed in it since, until it’s sent again: %s',
      async (how) => {
        const { box, drawn } = how.startsWith('Lo') ? await reviewed() : await opened();
        if (how.startsWith('Lo')) standsAs('notPosted');
        else {
          answers['comments.send'] = () => ({ kind: 'refused', refusal: { kind: 'quit' } });
          await send(box, 'review');
        }
        expect(missed.get(VIEW)).toEqual([NOT_SENT]);
        drawn.at(-1)!.on.change('Ship it now?');
        // Main says no more of how it went, once it has what's typed.
        standsOnFive({ text: 'Ship it now?' });
        expect(box.state).toMatchObject({ sending: null });
        box.set({ refusal: undefined });
        expect(missed.get(VIEW)).toEqual([NOT_SENT]);
        expect(unsentAmong(VIEW, [sentId(box.send!)])).toBe(box);
        // With nothing in it, there's nothing to send.
        box.set({ text: '' });
        expect(missed.get(VIEW)).toEqual([]);
        box.set({ text: 'Ship it now?' });
        expect(missed.get(VIEW)).toEqual([NOT_SENT]);
        const { answer, done } = await sendLater(box);
        expect(missed.get(VIEW)).toEqual([]);
        answer(TAKEN);
        await done;
        expect(missed.get(VIEW)).toEqual([]);
      },
    );

    test.each(['notPosted', 'changed'] as const)(
      'the text goes without an edit main says wasn’t saved (%s), before this window was there too',
      (sending) => {
        const edit = { kind: 'edit', thread: 'T2', comment: 'C_mine' } as const;
        takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [row(edit, 'Ship it now?')] });
        expect(missed.get(VIEW)).toEqual([]);
        const drafts = [row(edit, 'Ship it now?', { sending, pressed: 'alone' })];
        takeDrafts({ id: VIEW, login: 'rozed-bot', drafts });
        expect(missed.get(VIEW)).toEqual([{ edit: 'C_mine', unsure: false }]);
      },
    );

    test('those pressed before this window was there go in the review as they were pressed to', () => {
      mainHas();
      fakeDiff();
      const pressed = (at: number, changes: Partial<DraftRow>) =>
        row(onLines(null, at), 'Ship it?', { restored: true, pressed: 'review', ...changes });
      const drafts = [
        pressed(5, looked('checking', 5)),
        pressed(6, { ...looked('checking', 6), pressed: 'alone' }),
        pressed(7, looked('unknown', 7)),
        pressed(8, {}),
        // Posted on their own, or never pressed, they're none of its.
        pressed(9, { pressed: 'alone' }),
        pressed(10, { pressed: undefined }),
        row({ kind: 'conversation' }, 'Ship it?', { pressed: 'alone' }),
      ];
      takeDrafts({ id: VIEW, login: 'rozed-bot', drafts });
      expect(shownStates()).toEqual(['PENDING', 'SUBMITTED']);
      expect(missed.get(VIEW)).toEqual([UNSURE, NOT_SENT]);
    });

    test('it says so itself once Lo looks for it again, whatever the review said', async () => {
      const { id } = await reviewed();
      threads.layPosting(VIEW, { id: 'R1', stands: 'left', without: [id] });
      const before = notice();
      standsAs('unknown');
      expect(notice()).toBe(before);
      standsAs('checking');
      standsAs('unknown');
      expect(notice()).not.toBe(before);
    });

    test('one sent after it says that it goes after', async () => {
      threads.layPosting(VIEW, { id: 'R1', stands: 'waiting' });
      onTestFinished(() => threads.layPosting(VIEW, undefined));
      const { box } = await opened();
      const { answer, done } = await sendLater(box);
      expect(heard.at(-1)).toBe('After your review');
      answer({ kind: 'lost' });
      await done;
    });
  });

  test('threads put between lines as it goes, its box opens in the flow as it fails, and says why', async () => {
    const { drawn, box } = await opened();
    const { answer, done } = await sendLater(box);
    showsNext('between');
    expect(drawn).toHaveLength(1);
    const before = notice();
    answer({ kind: 'refused', refusal: { kind: 'github', message: 'Validation failed' } });
    await done;
    expect(drawn[1]).toMatchObject({
      at: { file: 'f0', side: 'new', line: 5 },
      composer: { text: 'Ship it?' },
    });
    expect(notice()).toBe(before);
  });

  test('as threads go between lines and back, the box open stays open, as it was, and a draft closed stays its mark', async () => {
    const { drawn, drafts } = fakeDiff();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onLines(4, 6), 'Closed', { restored: true })],
    });
    await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 7 } }, 'review');
    drawn[0]!.composer.replace(0, 0, 'Open');
    boxIn(drawn[0]!).set({ focused: true });
    for (const next of ['between', 'beside'] as const) {
      showsNext(next, drawn.at(-1));
      const { at, composer, options } = drawn.at(-1)!;
      expect([at, composer.text, options?.kept]).toEqual([
        { file: 'f0', side: 'new', line: 7 },
        'Open',
        { text: 'Open', editor: 'as it was' },
      ]);
      expect(options?.focus).toBe(true);
      boxIn(drawn.at(-1)!).set({ focused: true });
      await marked();
      expect(drafts.current.map(({ words, shown }) => [words, shown])).toEqual([
        ['lines 4–6', false],
        ['line 7', true],
      ]);
    }
    expect(drawn).toHaveLength(3);
  });

  test.each([
    ['written in last', 3],
    ['with focus', 5],
  ])('of the boxes open between lines, the one %s is open beside them', async (_, on) => {
    showsNext('between');
    const { drawn, drafts } = fakeDiff();
    for (const line of [3, 5]) {
      await comment(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line } }, 'review');
      drawn.at(-1)!.on.change(`On line ${line}`);
    }
    boxIn(drawn[0]!).writtenAt += 1000;
    boxIn(drawn[1]!).set({ focused: on === 5 });
    showsNext('beside', ...drawn);
    expect(drawn.slice(2).map(({ composer }) => composer.text)).toEqual([`On line ${on}`]);
    await marked();
    expect(drafts.current.map(({ words, shown }) => [words, shown])).toEqual([
      ['line 3', on === 3],
      ['line 5', on === 5],
    ]);
  });
});

/** Threads show in code as `next` says from here on, which closes the boxes open there, `open`. */
function showsNext(next: 'beside' | 'between', ...open: (Drawn | undefined)[]): void {
  const across = keepOpenAcross();
  threadsShow.mode = next;
  for (const each of open) if (each) shut(each, true);
  across();
}

/** Of the marks `marks`, the one on a line. */
function lineMark(marks: readonly DraftMark[]): DraftMark {
  return marks.find((mark) => 'file' in mark.at)!;
}

/** Thread t1, written on the block's commit, on its line 5 there, and outdated since. */
function outdatedOnTheBlock(): ThreadRow {
  return threadRow('t1', 5, {
    outdated: true,
    currentOn: null,
    writtenOn: OLDER,
    line: null,
    originalLine: 5,
  });
}

/** Hears nothing. */
function none(): void {
  // Nothing to hear.
}

/** What a box drawn for a test is told nothing through. */
function noEvents(): ComposerEvents {
  return { change: none, submit: none, close: none };
}

/** Thread t1 of the view, written on the block's commit, on its line 5 there. */
function onTheBlock(): void {
  mainHas(outdatedOnTheBlock());
}

describe('beside lines, on a code block', () => {
  beforeEach(() => {
    threadsShow.mode = 'beside';
  });

  test('a box closed with words in it is a mark on its lines, which `c` on its last line opens again', async () => {
    const { drawn, writing, marks } = fakeBlock();
    const onRange = { kind: 'lines', path: PATH, side: 'new', from: 4, to: 6 } as const;
    await onBlock(writing, { from: 4, to: 6 }, onRange);
    expect(drawn[0]!.at).toEqual({ file: 'x0', side: 'new', from: 4, to: 6 });
    drawn[0]!.on.change('On a range');
    await marked();
    // Open, its mark is the popover's.
    expect(marks).toMatchObject([
      { at: { file: 'x0', side: 'new', from: 4, to: 6 }, words: 'lines 4–6', shown: true },
    ]);
    shut(drawn[0]!, true);
    await marked();
    expect(marks).toMatchObject([{ words: 'lines 4–6', shown: false }]);
    await onBlock(writing, { from: 6, to: 6 }, { ...onRange, from: 6 });
    expect(drawn).toHaveLength(2);
    expect(drawn[1]!.at).toEqual({ file: 'x0', side: 'new', from: 4, to: 6 });
    expect(drawn[1]!.composer.text).toBe('On a range');
  });

  test('a draft restored stays closed, its mark on its lines, which opens it focused', async () => {
    const { drawn, writing, marks } = fakeBlock();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onLines(null, 5), 'Kept', { restored: true, home: blockHome(5) })],
    });
    restoreBlock(writing);
    await marked();
    await marked();
    expect(drawn).toEqual([]);
    expect(marks).toMatchObject([
      { at: { file: 'x0', side: 'new', line: 5 }, words: 'line 5', shown: false },
    ]);
    marks[0]!.open();
    await marked();
    expect(drawn).toHaveLength(1);
    expect(drawn[0]).toMatchObject({ options: { focus: true } });
    expect(drawn[0]!.composer.text).toBe('Kept');
  });

  test('the draft whose box was open is open again on its line as its tab comes back, unfocused', async () => {
    const { writing: last } = fakeBlock();
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [] });
    await onBlockLine(last, 5);
    await marked();
    keepBoxesOf(new Set());
    const { drawn, writing, marks } = fakeBlock();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [
        row(onLines(null, 5), 'Open', { restored: true, home: blockHome(5) }),
        row(onLines(null, 7), 'Closed', { restored: true, home: blockHome(7) }),
      ],
    });
    restoreBlock(writing);
    await marked();
    await marked();
    expect(drawn).toMatchObject([
      { at: { file: 'x0', side: 'new', line: 5 }, composer: { text: 'Open', focused: 0 } },
    ]);
    expect(marks.map(({ words, shown }) => [words, shown])).toEqual([
      ['line 5', true],
      ['line 7', false],
    ]);
  });

  test('a reply asked for there is written in its thread, and kept with the block, on the thread’s line', async () => {
    const { drawn, writing, marks } = fakeBlock();
    onTheBlock();
    const home = homeInBlock(VIEW, writing, 't1');
    expect(home).toEqual({ kind: 'block', block: blockHome(5) });
    openAt(VIEW, undefined, home!, { kind: 'reply', thread: 't1' }, 'review');
    expect(drawn).toHaveLength(1);
    expect(drawn[0]).toMatchObject({ at: { thread: 't1' }, options: { focus: true } });
    drawn[0]!.on.change('A reply');
    shut(drawn[0]!, true);
    expect(asked('comments.draft').at(-1)).toEqual({
      id: VIEW,
      place: { kind: 'reply', thread: 't1' },
      text: 'A reply',
      home: blockHome(5),
    });
    // Closed with words, it's the dot on its thread's mark, and its popover's tag.
    await marked();
    expect(marks).toMatchObject([{ at: { thread: 't1' }, words: '' }]);
    expect(drafted.get(VIEW)).toEqual(new Set(['t1']));
    // Its mark opens it again there.
    marks[0]!.open();
    await marked();
    expect(drawn).toHaveLength(2);
    expect(drawn[1]).toMatchObject({ at: { thread: 't1' } });
    expect(drawn[1]!.composer.text).toBe('A reply');
  });

  test('between lines, or on a thread the block doesn’t show, a reply has no home there', () => {
    const { writing } = fakeBlock();
    onTheBlock();
    expect(homeInBlock(VIEW, writing, 't2')).toBeUndefined();
    threadsShow.mode = 'between';
    expect(homeInBlock(VIEW, writing, 't1')).toBeUndefined();
  });

  test('a reply open in the diff, asked for on the block, comes there with its words, and none stays in the diff', () => {
    const diffs = withThreads(threadRow('t1', 5));
    acts.reply(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } });
    expect(diffs.drawn).toHaveLength(1);
    diffs.drawn[0]!.composer.replace(0, 0, 'From the diff');
    const { drawn, writing } = fakeBlock(HEAD);
    const home = homeInBlock(VIEW, writing, 't1');
    expect(home).toMatchObject({ kind: 'block', block: { commit: HEAD, at: { from: 5, to: 5 } } });
    expect(openInBlock(VIEW, home!, { kind: 'reply', thread: 't1' }, '')).toBe(true);
    // Hidden or not, the diff's box goes: none's left there to take what's typed for it.
    expect(diffs.drawn[0]!.composer.closed).toBe('dismiss');
    expect(drawn).toHaveLength(1);
    expect(drawn[0]).toMatchObject({ at: { thread: 't1' }, options: { focus: true } });
    expect(drawn[0]!.composer.text).toBe('From the diff');
  });

  test('where the block can’t draw a box asked for there, nothing’s left open to come later', async () => {
    const { drawn, writing, marks, state } = fakeBlock();
    onTheBlock();
    const home = homeInBlock(VIEW, writing, 't1')!;
    state.fails = true;
    const edit = { kind: 'edit', thread: 't1', comment: 'c1' } as const;
    expect(openInBlock(VIEW, home, { kind: 'reply', thread: 't1' }, '')).toBe(false);
    expect(openInBlock(VIEW, home, edit, 'GitHub’s text')).toBe(false);
    // The edit's draft, saved as its box came to the block, goes with it.
    expect(asked('comments.discard')).toEqual([{ id: VIEW, place: edit }]);
    // The block drawn again draws neither, and marks no draft.
    state.fails = false;
    restoreBlock(writing);
    await marked();
    await marked();
    expect(drawn).toEqual([]);
    expect(marks).toEqual([]);
    // Asked for again, it opens.
    expect(openInBlock(VIEW, home, { kind: 'reply', thread: 't1' }, '')).toBe(true);
    expect(drawn).toHaveLength(1);
  });

  test('Reply and Edit there open in its popover, whatever other boxes are drawn: the timeline’s, one in the diff, one in the popover', () => {
    const diffs = withThreads(threadRow('t2', 2), outdatedOnTheBlock());
    const { drawn, writing } = fakeBlock();
    // The timeline's box for the pull request, drawn as it was visited, and a reply in the diff.
    const pulls = timelineBox(VIEW, { kind: 'conversation' })!;
    drawnInTimeline(pulls, composerOf('', noEvents()), () => undefined);
    acts.reply(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 2 } });
    expect(diffs.drawn).toHaveLength(1);
    const home = homeInBlock(VIEW, writing, 't1')!;
    expect(openInBlock(VIEW, home, { kind: 'reply', thread: 't1' }, '', writing)).toBe(true);
    const edit = { kind: 'edit', thread: 't1', comment: 't1_C1' } as const;
    expect(openInBlock(VIEW, home, edit, 'GitHub’s text', writing)).toBe(true);
    expect(drawn.map(({ at, options }) => [at, options?.focus])).toEqual([
      [{ thread: 't1' }, true],
      [{ thread: 't1' }, true],
    ]);
    // What's typed is the box's.
    drawn[1]!.composer.replace(0, 0, 'Edited: ');
    expect(boxIn(drawn[1]!).state.text).toBe('Edited: GitHub’s text');
  });

  test('a draft there opens again by its mark in its popover, focused, whatever else is drawn, or stays its mark', async () => {
    withThreads(outdatedOnTheBlock());
    const { drawn, writing, marks, state } = fakeBlock();
    const pulls = timelineBox(VIEW, { kind: 'conversation' })!;
    drawnInTimeline(pulls, composerOf('', noEvents()), () => undefined);
    const home = homeInBlock(VIEW, writing, 't1')!;
    openInBlock(VIEW, home, { kind: 'reply', thread: 't1' }, '', writing);
    drawn[0]!.on.change('A reply');
    shut(drawn[0]!, true);
    await marked();
    // Its mark's click, `⏎` on its line, and a toast's "Show thread" all open it so.
    marks[0]!.open();
    expect(drawn).toHaveLength(2);
    expect(drawn[1]).toMatchObject({ at: { thread: 't1' }, options: { focus: true } });
    expect(drawn[1]!.composer.text).toBe('A reply');
    shut(drawn[1]!, true);
    await marked();
    // Where the block can't draw it, nothing's left to open later.
    state.fails = true;
    marks[0]!.open();
    state.fails = false;
    restoreBlock(writing);
    await marked();
    expect(drawn).toHaveLength(2);
    expect(marks).toHaveLength(1);
  });

  test('a draft asked for before its block is drawn opens as it is, unless the reader did something first', async () => {
    withThreads(outdatedOnTheBlock());
    const { drawn, writing, marks } = fakeBlock();
    const home = homeInBlock(VIEW, writing, 't1')!;
    openInBlock(VIEW, home, { kind: 'reply', thread: 't1' }, '', writing);
    drawn[0]!.on.change('A reply');
    shut(drawn[0]!, true);
    await marked();
    const open = marks[0]!.open;
    // The block made anew: in the overview, but not drawn yet as its draft is asked for.
    overview.has.set(writing.block.key, true);
    overview.blocks.delete(writing.block.file);
    open();
    overview.blocks.set(writing.block.file, writing);
    restoreBlock(writing);
    await marked();
    expect(drawn).toHaveLength(2);
    expect(drawn[1]).toMatchObject({ options: { focus: true } });
    shut(drawn[1]!, true);
    await marked();
    overview.blocks.delete(writing.block.file);
    open();
    window.dispatchEvent(new Event('pointerdown'));
    overview.blocks.set(writing.block.file, writing);
    restoreBlock(writing);
    await marked();
    expect(drawn).toHaveLength(2);
  });

  test('a reply from a block is its thread’s, and one that fails says so in a toast, whose “Show thread” opens its box in the block', async () => {
    withThreads(outdatedOnTheBlock());
    const { drawn, writing } = fakeBlock();
    const home = homeInBlock(VIEW, writing, 't1')!;
    openInBlock(VIEW, home, { kind: 'reply', thread: 't1' }, '', writing);
    drawn[0]!.on.change('A reply');
    const box = boxIn(drawn[0]!);
    const { answer, done } = await sendLater(box);
    expect(drawn[0]!.composer.closed).toBe('close');
    expect(shownRows()).toMatchObject([{ comments: [{}, { body: 'A reply' }] }]);
    // The block drawn anew as it goes opens no box of it.
    restoreBlock(writing);
    await marked();
    expect(drawn).toHaveLength(1);
    answer({ kind: 'refused', refusal: { kind: 'github', message: 'Validation failed' } });
    await done;
    expect(notice()).toMatchObject({
      title: 'Couldn’t send the comment',
      action: { label: 'Show thread' },
    });
    notice()!.action!.onClick();
    expect(drawn).toHaveLength(2);
    expect(drawn[1]).toMatchObject({ at: { thread: 't1' }, options: { focus: true } });
    expect(drawn[1]!.composer.text).toBe('A reply');
  });

  test('of two blocks drawn the same, a box asked for in the second opens there, by Reply, `c` or a mark, and each marks its draft', async () => {
    withThreads(outdatedOnTheBlock());
    const first = fakeBlock();
    const second = fakeBlock(OLDER, 'x1');
    const home = homeInBlock(VIEW, second.writing, 't1')!;
    openInBlock(VIEW, home, { kind: 'reply', thread: 't1' }, '', second.writing);
    expect(first.drawn).toEqual([]);
    expect(second.drawn).toHaveLength(1);
    second.drawn[0]!.on.change('A reply');
    shut(second.drawn[0]!, true);
    await marked();
    expect(first.marks.map((mark) => mark.at)).toEqual([{ thread: 't1' }]);
    expect(second.marks.map((mark) => mark.at)).toEqual([{ thread: 't1' }]);
    // The second's mark opens it in the second.
    second.marks[0]!.open();
    expect(first.drawn).toEqual([]);
    expect(second.drawn).toHaveLength(2);
    expect(second.drawn[1]!.composer.text).toBe('A reply');
    shut(second.drawn[1]!, true);
    await marked();
    // `c` on the second's line 5 opens there too.
    await onBlock(
      second.writing,
      { from: 5, to: 5 },
      { kind: 'lines', path: PATH, side: 'new', from: 5, to: 5 },
    );
    expect(first.drawn).toEqual([]);
    expect(second.drawn).toHaveLength(3);
    second.drawn[2]!.on.change('On line 5');
    shut(second.drawn[2]!, true);
    await marked();
    expect(lineMark(first.marks).at).toEqual({ file: 'x0', side: 'new', line: 5 });
    expect(lineMark(second.marks).at).toEqual({ file: 'x1', side: 'new', line: 5 });
    // Each block's mark opens it in that block.
    lineMark(second.marks).open();
    expect(first.drawn).toEqual([]);
    expect(second.drawn).toHaveLength(4);
    expect(second.drawn[3]!.composer.text).toBe('On line 5');
    shut(second.drawn[3]!, true);
    await marked();
    lineMark(first.marks).open();
    expect(first.drawn).toHaveLength(1);
    expect(first.drawn[0]!.composer.text).toBe('On line 5');
    expect(second.drawn).toHaveLength(4);
  });

  test('a box asked for in a block no longer drawn opens in one drawn the same', async () => {
    withThreads(outdatedOnTheBlock());
    const first = fakeBlock();
    const second = fakeBlock(OLDER, 'x1');
    const home = homeInBlock(VIEW, second.writing, 't1')!;
    overview.blocks.delete('x1');
    expect(openInBlock(VIEW, home, { kind: 'reply', thread: 't1' }, '', second.writing)).toBe(true);
    expect(second.drawn).toEqual([]);
    expect(first.drawn).toHaveLength(1);
    // `c` asked on it as it goes opens nothing.
    first.drawn[0]!.on.change('A reply');
    shut(first.drawn[0]!, true);
    await marked();
    await onBlock(
      second.writing,
      { from: 5, to: 5 },
      { kind: 'lines', path: PATH, side: 'new', from: 5, to: 5 },
    );
    expect(first.drawn).toHaveLength(1);
  });

  test('as threads go between lines, a box open on the block stays open on its line, and a draft closed there stays its mark', async () => {
    const { drawn, writing, marks } = fakeBlock();
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: [row(onLines(null, 7), 'Closed', { restored: true, home: blockHome(7) })],
    });
    restoreBlock(writing);
    await onBlockLine(writing, 5);
    drawn[0]!.on.change('Open');
    showsNext('between', drawn[0]);
    await marked();
    await marked();
    expect(drawn.slice(1).map(({ at, composer }) => [at, composer.text])).toEqual([
      [{ file: 'x0', side: 'new', line: 5 }, 'Open'],
    ]);
    expect(marks.map(({ words, shown }) => [words, shown])).toEqual([
      ['line 7', false],
      ['line 5', true],
    ]);
  });
});

describe('files attached', () => {
  /** Each upload's answer, given by the test once main is asked. */
  const uploads: ((outcome: UploadOutcome) => void)[] = [];

  beforeEach(() => {
    uploads.length = 0;
    answers['comments.attachable'] = () => ({ kind: 'open', login: 'rozed-bot' });
    answers['comments.upload'] = () =>
      new Promise<UploadOutcome>((resolve) => {
        uploads.push(resolve);
      });
    answers['comments.cancelUpload'] = () => undefined;
    answers['comments.send'] = () => ({ kind: 'refused', refusal: { kind: 'notInDiff' } });
  });

  test('pressed twice while its file is on its way in, by `⌘⏎` and a button, a comment goes once, with it', async () => {
    const { drawn, box, uploaded } = await uploading();
    answers['comments.send'] = () => TAKEN;
    drawn[0]!.on.submit('main');
    await send(box, 'now');
    expect(asked('comments.send')).toEqual([]);
    uploaded();
    await vi.waitFor(() => expect(asked('comments.send')).not.toEqual([]));
    expect(asked('comments.send')).toMatchObject([{ text: `${SHOT}\nShip it?`, how: 'review' }]);
  });

  test('a restored draft holding a placeholder whose upload isn’t under way is sent without it', async () => {
    const { drawn } = fakeDiff();
    // As Lo wrote it before it quit, and partly edited.
    const placeholder = '![Uploading shot.png…](lo-upload:9f86d081884c7d65)';
    const edited = '[Uploading old.png…](lo-upload:0123456789abcdef';
    const text = `Repro: ${placeholder}`;
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: wereOpen(
        row(onLines(null, 5), text, { savedAt: 1 }),
        row(onLines(null, 7), `Before: ${edited}`, { savedAt: 1 }),
      ),
    });
    const [box, other] = [boxIn(drawn[0]!), boxIn(drawn[1]!)];
    await send(box, 'review');
    await send(other, 'review');
    // Lo takes what's left of each out: none goes to GitHub, and none holds its comment back.
    expect(asked('comments.send')).toMatchObject([{ text: 'Repro: ' }, { text: 'Before: ' }]);
  });

  test('text that only reads like a placeholder is sent as it is', async () => {
    const { drawn } = fakeDiff();
    const texts = [
      'Retries stall while uploading big files… then time out.',
      '[notes](uploading guide.md)',
      '```suggestion\nlog.info("uploading %d files…", count);\n```',
    ];
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: wereOpen(
        ...texts.map((text, at) => row(onLines(null, 3 + at), text, { savedAt: 1 })),
      ),
    });
    // Each opens again as it's refused: those there now.
    const boxes = drawn.map((each) => boxIn(each));
    for (const box of boxes) await send(box, 'review');
    const sent = asked('comments.send').map((input) =>
      typeof input === 'object' && input !== null && 'text' in input ? input.text : undefined,
    );
    expect(sent).toEqual(texts);
  });

  test('a box closed with nothing in it gives up what’s uploading, and nothing goes into its draft', async () => {
    const { drawn } = await opened();
    drawn[0]!.on.files?.([png()]);
    await vi.waitFor(() => expect(uploadIds()).toHaveLength(1));
    drawn[0]!.on.change('');
    drawn[0]!.on.close(false);
    expect(asked('comments.cancelUpload')).toEqual([{ id: VIEW, upload: uploadIds()[0] }]);
    uploads[0]!({ kind: 'uploaded', markdown: '![shot](https://example.com/a.png)', viaGh: false });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(asked('comments.draft')).toEqual([
      { id: VIEW, place: onLines(null, 5), text: '', home: null },
    ]);
  });
});

/** A comment of a thread main sent, by `author`. */
function threadComment(id: string, author: string, body: string): ThreadRow['comments'][number] {
  return {
    id,
    author,
    authorType: 'User',
    body,
    state: 'SUBMITTED',
    createdAt: '2026-11-13T11:00:00Z',
    url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r1',
    hidden: null,
    viewerCanUpdate: author === 'rozed-bot',
    viewerCanDelete: author === 'rozed-bot',
    review: null,
  };
}

/** Thread `id` on new line `line` of src/backoff.ts, open, with rozed-bot's comment. */
function threadRow(id: string, line: number, changes: Partial<ThreadRow> = {}): ThreadRow {
  return {
    id,
    path: 'src/backoff.ts',
    subject: 'LINE',
    side: 'RIGHT',
    startSide: null,
    line,
    startLine: null,
    originalLine: line,
    originalStartLine: null,
    outdated: false,
    resolved: false,
    currentOn: HEAD,
    writtenOn: HEAD,
    comments: [threadComment(`${id}_C1`, 'rozed-bot', 'Start a little higher?\nIt waits.')],
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
    ...changes,
  };
}

/** Resolving thread T2, as it stands. */
function standing(stands: ActRow['stands']): ActRow {
  return { thread: 'T2', comment: null, change: 'resolve', stands };
}

/** Main sends `rows` as the view's threads. */
function mainHas(...rows: ThreadRow[]): void {
  threads.takeThreads({
    id: VIEW,
    status: 'ready',
    threads: rows,
    missing: 0,
    compared: null,
    problem: null,
  });
}

/** The view's threads as the window shows them, with what the reader sent that main's don't hold. */
function shownRows(): readonly ThreadRow[] {
  return threads.held.get(VIEW).threads?.threads ?? [];
}

/** Whether each of their comments is pending, or posted. */
function shownStates(): ThreadCommentRow['state'][] {
  return shownRows().flatMap(({ comments }) => comments.map(({ state }) => state));
}

/** The IDs of the comments in each of {@link shownRows}. */
function shownComments(): string[][] {
  return shownRows().map(({ comments }) => comments.map(({ id }) => id));
}

/** The IDs of {@link shownRows}. */
function shownIds(): string[] {
  return shownRows().map(({ id }) => id);
}

/** Thread `id` on new line 5, whose one comment GitHub made of `box`'s send. */
function madeOf(box: Box, id: string): ThreadRow {
  const made = threadComment(`${id}_C1`, 'rozed-bot', box.state.text);
  return threadRow(id, 5, { comments: [{ ...made, sent: box.send }] });
}

/** Main sends `rows` as the view's threads, and they're drawn: the edits they show are done with. */
function threadsCome(...rows: ThreadRow[]): void {
  mainHas(...rows);
  landEdits(VIEW);
}

/** Thread T2, its one comment, the reader's, saying `body`. */
function mineSaying(body: string): ThreadRow {
  return threadRow('T2', 2, { comments: [threadComment('C_mine', 'rozed-bot', body)] });
}

/** What the first comment of the first thread says as it's drawn. */
function firstSays(): string | undefined {
  return shownRows()[0]?.comments[0]?.body;
}

/** The diff, with `rows`, the threads main sent, placed in it and drawn. */
function withThreads(...rows: ThreadRow[]) {
  const fake = fakeDiff();
  mainHas(...rows);
  threads.placedIn(VIEW, fake.writing.drawn());
  for (const { id } of rows) {
    const at = threads.shownAt(VIEW, id);
    if (!at) continue;
    fake.onScreen.set(where(at), [...(fake.onScreen.get(where(at)) ?? []), id]);
  }
  return fake;
}

/** A box at `place`, written in ahead of the diff, with `text` typed in it. */
function writtenAhead(place: DraftPlaceRow, text: string) {
  const box = boxToWrite(VIEW, place, 'now');
  const left: string[] = [];
  const ahead: Ahead = {
    box,
    goes: 'Going there…',
    close: () => left.push('close'),
    left: () => left.push('left'),
  };
  writeAhead(ahead);
  const composer = composerOf(box.state.text, aheadEvents(ahead));
  drawnAhead(ahead, composer);
  composer.replace(0, 0, text);
  return { box, composer, left };
}

describe('a box written in ahead of the diff', () => {
  const REPLY = { kind: 'reply', thread: 'T5' } as const;

  test('goes in it as it is, once, on the lines the diff has it on, its draft with it', () => {
    const { drawn } = withThreads(threadRow('T5', 5));
    const { box, composer } = writtenAhead(onLines(null, 4), 'And here.');
    saveAll();
    expect(boxOpen(VIEW)).toBe(false);
    expect(putInDiff(box, onLines(null, 5))).toBe(true);
    expect(drawn).toMatchObject([
      { at: { file: 'f0', side: 'new', line: 5 }, options: { focus: true, kept: {} } },
    ]);
    // Drawn there before it goes from here, so focus has somewhere to go.
    expect([box.composer, composer.closed]).toEqual([drawn[0]!.composer, 'dismiss']);
    expect(drawn[0]!.composer.focused).toBe(0);
    expect([box.state.ahead, aheadBoxes.get(VIEW)]).toEqual([undefined, undefined]);
    expect(boxOpen(VIEW)).toBe(true);
    expect(asked('comments.draft').slice(-2)).toMatchObject([
      { place: onLines(null, 5), text: 'And here.' },
      { place: onLines(null, 4), text: '' },
    ]);
    expect(putInDiff(box, onLines(null, 5))).toBe(true);
    expect(drawn).toHaveLength(1);
  });

  test('that wasn’t sent is kept as pressed on the lines the diff has it on', () => {
    withThreads(threadRow('T5', 5));
    const drafts = [row(onLines(null, 4), 'And here.', { pressed: 'review' })];
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts });
    const { box } = writtenAhead(onLines(null, 4), '');
    expect(putInDiff(box, onLines(null, 5))).toBe(true);
    expect(asked('comments.draft').slice(-2)).toMatchObject([
      { place: onLines(null, 5), text: 'And here.', pressed: 'review' },
      { place: onLines(null, 4), text: '' },
    ]);
  });

  test('that’s a draft kept on lines that end there stays on them, its words in it', () => {
    const { drawn } = withThreads(threadRow('T5', 5));
    takeDrafts({
      id: VIEW,
      login: 'rozed-bot',
      drafts: wereOpen(row(onLines(3, 5), 'On a range', { restored: true })),
    });
    shut(drawn[0]!, true);
    const { box } = writtenAhead(onLines(null, 5), 'Now: ');
    expect(putInDiff(box)).toBe(true);
    expect(drawn.at(-1)).toMatchObject({ at: { file: 'f0', side: 'new', from: 3, to: 5 } });
    expect(box.state).toMatchObject({ place: onLines(3, 5), text: 'Now: On a range' });
    saveAll();
    expect(asked('comments.draft').at(-1)).toMatchObject({ place: onLines(3, 5) });
  });

  test('goes under its file’s header where the diff draws none of its lines, or stays where it was', () => {
    const { drawn } = fakeDiff(onALine);
    const { box, composer } = writtenAhead(onLines(null, 5), 'And here.');
    expect(putInDiff(box, onLines(null, 5))).toBe(true);
    expect(drawn.map(({ at }) => at)).toEqual([{ file: 'f0' }]);
    expect(composer.closed).toBe('dismiss');
    const reply = writtenAhead(REPLY, 'Yes.');
    expect(putInDiff(reply.box, REPLY)).toBe(false);
    expect([reply.box.composer, reply.composer.closed]).toEqual([reply.composer, undefined]);
  });

  test('sends nothing, and closed, its words are counted as a draft until the diff has a place for it', async () => {
    diff.current = undefined;
    const { box, composer } = writtenAhead(REPLY, 'Yes.');
    await send(box, 'now');
    expect(asked('comments.send')).toEqual([]);
    expect(notice()?.title).toBe('The thread isn’t on screen yet');
    closeAhead(box, false);
    expect(composer.closed).toBe('dismiss');
    await marked();
    expect(keptCount(keptAway.get(VIEW))).toBe('1 kept draft');
    expect(asked('comments.draft').at(-1)).toMatchObject({ place: REPLY, text: 'Yes.' });
    const { drawn } = withThreads(threadRow('T5', 5));
    markDrafts(VIEW);
    await marked();
    expect(keptAway.get(VIEW)).toEqual([]);
    expect(drawn).toEqual([]);
    expect(putInDiff(boxToWrite(VIEW, REPLY, 'review'), REPLY)).toBe(true);
    expect(drawn).toMatchObject([{ at: { thread: 'T5' }, composer: { text: 'Yes.', focused: 1 } }]);
  });

  test('gives its place up as its draft is discarded', () => {
    diff.current = undefined;
    const { box, left } = writtenAhead(REPLY, 'Yes.');
    act(box, 'discard');
    expect(aheadBoxes.get(VIEW)).toBeUndefined();
    expect(keptAway.get(VIEW)).toEqual([]);
    expect(left).toEqual([]);
  });

  test('that an edit’s was, where main refuses it, leaves its words to a reply, after what that has', async () => {
    diff.current = undefined;
    keepWords(VIEW, REPLY, 'Yes.');
    await marked();
    expect(keptCount(keptAway.get(VIEW))).toBe('1 kept draft');
    expect(asked('comments.draft').at(-1)).toMatchObject({ place: REPLY, text: 'Yes.' });
    const { drawn } = withThreads(threadRow('T5', 5));
    acts.reply(tab(), { kind: 'thread', thread: 'T5' });
    keepWords(VIEW, REPLY, 'Doubling.');
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.composer.text).toBe('Yes.\n\nDoubling.');
    await marked();
    expect(keptAway.get(VIEW)).toEqual([]);
  });

  test('of another comment on a thread’s line is where the diff has that, and until it does, at its commit', () => {
    diff.current = undefined;
    const thread = threadRow('T5', 5, { startLine: 4, startSide: 'RIGHT' });
    expect(placeBeside(VIEW, thread, HEAD.toUpperCase())).toEqual(onLines(null, 5));
    expect(placeBeside(VIEW, { ...thread, subject: 'FILE' }, HEAD)).toMatchObject({ lines: null });
    withThreads(thread);
    expect(placeBeside(VIEW, thread, OLDER)).toEqual(onLines(null, 5));
  });
});

describe('acting on a thread', () => {
  const ON_TWO = { kind: 'line', at: { file: 'f0', side: 'new', line: 2 } } as const;
  const ON_FIVE = { kind: 'line', at: { file: 'f0', side: 'new', line: 5 } } as const;

  test('`r` opens a reply box right after the only thread on the line, opening it first', () => {
    const { drawn, toggled } = withThreads(
      threadRow('T2', 2),
      threadRow('T5a', 5),
      threadRow('T5b', 5),
    );
    acts.reply(tab(), ON_TWO);
    expect(toggled).toEqual(['T2']);
    expect(drawn.map((each) => each.at)).toEqual([{ thread: 'T2' }]);
    expect(replying.get(VIEW).has('T2')).toBe(true);
    // Two threads on a line: `]t` picks one.
    acts.reply(tab(), ON_FIVE);
    expect(notice()?.title).toBe('Go to one of the 2 threads first');
    acts.reply(tab(), { kind: 'line', at: { file: 'f0', side: 'new', line: 9 } });
    expect(notice()?.title).toBe('No thread on this line');
    // One `]t` landed on is the one.
    acts.reply(tab(), { ...ON_FIVE, thread: 'T5b' });
    expect(drawn.map((each) => each.at)).toEqual([{ thread: 'T2' }, { thread: 'T5b' }]);
  });

  test('a thread placed under a line but not drawn there yet is no key’s to act on', async () => {
    const { drawn, onScreen } = withThreads(threadRow('T2', 2));
    onScreen.clear();
    answers['comments.resolve'] = (): ActOutcome => ({ kind: 'done' });
    acts.resolve(tab(), ON_TWO);
    expect(notice()?.title).toBe('No thread on this line');
    acts.reply(tab(), ON_TWO);
    await acts.edit(tab(), ON_TWO);
    acts.remove(tab(), ON_TWO);
    expect(notice()?.title).toBe('No thread on this line');
    expect(drawn).toEqual([]);
    expect(acts.deleteAsking()).toBeUndefined();
    expect(asked('comments.resolve')).toEqual([]);
    expect(asked('comments.editing')).toEqual([]);
  });

  test('a note closed stays closed while main says the same, and comes back when it changes', () => {
    withThreads(threadRow('T2', 2));
    const lost = { thread: 'T2', comment: null, change: 'resolve', stands: 'unknown' } as const;
    acts.takeActs({ id: VIEW, login: 'rozed-bot', acts: [lost] });
    acts.closeAct(VIEW, lost);
    // Main says it again, as it does with every change of another thread's.
    acts.takeActs({ id: VIEW, login: 'rozed-bot', acts: [{ ...lost }] });
    expect(acts.closedActs.get(VIEW).has(acts.noteKey(lost))).toBe(true);
    acts.takeActs({ id: VIEW, login: 'rozed-bot', acts: [{ ...lost, stands: 'notDone' }] });
    expect(acts.closedActs.get(VIEW).size).toBe(0);
  });

  test('a reply box closed and kept lets the card offer “Reply…” again', () => {
    const { drawn } = withThreads(threadRow('T2', 2));
    acts.reply(tab(), ON_TWO);
    expect(replying.get(VIEW).has('T2')).toBe(true);
    drawn[0]!.on.close(true);
    expect(replying.get(VIEW).has('T2')).toBe(false);
  });

  test('a thread GitHub takes no reply on says so', () => {
    const { drawn } = withThreads(threadRow('T2', 2, { viewerCanReply: false }));
    acts.reply(tab(), ON_TWO);
    expect(drawn).toEqual([]);
    expect(notice()?.title).toMatch(/ can’t reply to this thread$/);
  });

  test('`x` resolves the thread at the press, in the diff at once; a refusal says why and takes it back', async () => {
    const { claimed } = withThreads(threadRow('T2', 2));
    answers['comments.resolve'] = (): ActOutcome => ({ kind: 'done' });
    acts.resolve(tab(), ON_TWO);
    expect(claimed).toEqual(['T2']);
    expect(shownRows()[0]?.resolved).toBe(true);
    await vi.waitFor(() => expect(acts.atWork(VIEW, 'T2')).toBeUndefined());
    expect(asked('comments.resolve')).toEqual([{ id: VIEW, thread: 'T2', resolved: true }]);
    expect(shownRows()[0]?.resolved).toBe(true);
    const taken = { resolved: true, viewerCanResolve: false, viewerCanUnresolve: true };
    threadsCome(threadRow('T2', 2, taken));
    answers['comments.resolve'] = (): ActOutcome => ({
      kind: 'refused',
      refusal: { kind: 'paused', until: Date.now() + 60_000 },
    });
    acts.resolve(tab(), ON_TWO);
    expect(shownRows()[0]?.resolved).toBe(false);
    await vi.waitFor(() => expect(shownRows()[0]?.resolved).toBe(true));
    expect(notice()?.title).toBe('Couldn’t unresolve the thread');
    expect(notice()?.body).toMatch(/^GitHub’s rate limit resets at [^.]+\.$/);
  });

  test('while a change to a thread is on its way, nothing else is asked of it', async () => {
    const thread = threadRow('T2', 2);
    withThreads(thread);
    acts.takeActs({
      id: VIEW,
      login: 'rozed-bot',
      acts: [{ thread: 'T2', comment: null, change: 'resolve', stands: 'sending' }],
    });
    expect(shownRows()[0]?.resolved).toBe(true);
    await acts.resolveThread(tab(), thread);
    acts.remove(tab(), ON_TWO);
    expect(notice()?.title).toBe('Resolving…');
    expect(asked('comments.resolve')).toEqual([]);
    expect(acts.deleteAsking()).toBeUndefined();
  });

  test('`x` where GitHub doesn’t let you, or offline, sends nothing', () => {
    withThreads(threadRow('T2', 2, { viewerCanResolve: false }), threadRow('T5', 5));
    acts.resolve(tab(), ON_TWO);
    expect(notice()?.title).toMatch(/ can’t resolve this thread$/);
    said.pull = pull({
      connection: { kind: 'offline', retryAt: null, cause: { kind: 'offline' }, error: 'down' },
    });
    acts.resolve(tab(), ON_FIVE);
    expect(notice()?.title).toBe('Offline');
    expect(asked('comments.resolve')).toEqual([]);
  });

  test('`i` starts an edit of your newest comment from its text, in a box after the thread', async () => {
    const mine = threadComment('C_mine', 'rozed-bot', 'Mine.');
    const { drawn } = withThreads(
      threadRow('T2', 2, { comments: [threadComment('C_old', 'rozed-bot', 'Older.'), mine] }),
      threadRow('T5', 5, { comments: [threadComment('C_theirs', 'ravi-k', 'Theirs.')] }),
    );
    answers['comments.editing'] = (): ActOutcome => ({ kind: 'done' });
    answers['comments.edit'] = (): ActOutcome => ({ kind: 'done' });
    await acts.edit(tab(), ON_TWO);
    const place = { kind: 'edit', thread: 'T2', comment: 'C_mine' };
    expect(asked('comments.editing')).toEqual([{ id: VIEW, place, base: 'Mine.' }]);
    expect(drawn.map((each) => [each.at, each.composer.text])).toEqual([
      [{ thread: 'T2' }, 'Mine.'],
    ]);
    // The box is the comment from here: its card draws without it.
    expect([...editing.get(VIEW)]).toEqual(['C_mine']);
    drawn[0]!.composer.replace(0, 5, 'Mine, edited.');
    drawn[0]!.on.submit('main');
    await vi.waitFor(() =>
      expect(asked('comments.edit')).toEqual([{ id: VIEW, place, text: 'Mine, edited.' }]),
    );
    // Its card has the new text from the press, in the box's place.
    expect(drawn[0]!.composer.closed).toBe('landed');
    expect(editing.get(VIEW).size).toBe(0);
    expect(shownRows()[0]?.comments.map(({ body }) => body)).toEqual(['Older.', 'Mine, edited.']);
    // Someone else's is refused in Lo's words.
    await acts.edit(tab(), ON_FIVE);
    expect(notice()?.title).toBe('This comment isn’t yours');
    await acts.edit(tab(), { kind: 'thread', thread: 'T5' }, 'C_theirs');
    expect(notice()?.title).toBe('This comment isn’t yours');
  });

  /** Edits thread T2's comment to "Mine, edited.", which main answers when the test says. */
  async function editLater() {
    const { drawn } = withThreads(mineSaying('Mine.'));
    answers['comments.editing'] = (): ActOutcome => ({ kind: 'done' });
    let answer!: (outcome: ActOutcome) => void;
    answers['comments.edit'] = () =>
      new Promise<ActOutcome>((resolve) => {
        answer = resolve;
      });
    await acts.edit(tab(), ON_TWO);
    drawn[0]!.composer.replace(0, 'Mine.'.length, 'Mine, edited.');
    const box = boxIn(drawn[0]!);
    const done = send(box, 'review');
    await vi.waitFor(() => expect(answer).toBeDefined());
    return { drawn, box, done, answer };
  }

  test('an edit is its comment’s text until the threads have it, or newer', async () => {
    const { done, answer } = await editLater();
    expect(firstSays()).toBe('Mine, edited.');
    // Nothing else is asked of the comment meanwhile.
    await acts.edit(tab(), ON_TWO);
    expect(notice()?.title).toBe('Saving…');
    acts.remove(tab(), ON_TWO);
    expect(acts.deleteAsking()).toBeUndefined();
    // Read before GitHub had it, the threads take nothing back, nor once it has.
    threadsCome(mineSaying('Mine.'));
    expect(firstSays()).toBe('Mine, edited.');
    answer({ kind: 'done' });
    await done;
    expect(heard.at(-1)).toBe('Saved edit');
    expect(draftsIn(VIEW)).toBe(0);
    threadsCome(mineSaying('Mine.'));
    expect(firstSays()).toBe('Mine, edited.');
    // Edited elsewhere since, it's what it is there.
    threadsCome(mineSaying('Mine, and edited elsewhere.'));
    expect(firstSays()).toBe('Mine, and edited elsewhere.');
    threadsCome(mineSaying('Mine.'));
    expect(firstSays()).toBe('Mine.');
  });

  test.each([
    ['in the review says nothing itself', 'PENDING', 0],
    ['posted already says so', 'SUBMITTED', 1],
  ] as const)('refused as a review waits, an edit of a comment %s', async (_, state, says) => {
    const { done, answer } = await editLater();
    const own = threadComment('C_mine', 'rozed-bot', 'Mine.');
    threadsCome(threadRow('T2', 2, { comments: [{ ...own, state }] }));
    threads.layPosting(VIEW, { id: 'R1', stands: 'waiting' });
    onTestFinished(() => threads.layPosting(VIEW, undefined));
    const before = heard.length;
    answer({ kind: 'refused', refusal: { kind: 'github', message: 'Validation failed' } });
    await done;
    expect(heard.length - before).toBe(says);
  });

  test('an edit that a review didn’t go for says it itself once it’s sent again, and refused again, out of sight', async () => {
    const refused = {
      kind: 'refused',
      refusal: { kind: 'github', message: 'Validation failed' },
    } as const;
    const { box, done, answer } = await editLater();
    threads.layPosting(VIEW, { id: 'R1', stands: 'left', without: ['C_mine'] });
    onTestFinished(() => threads.layPosting(VIEW, undefined));
    drawnInSight = false;
    const before = notice();
    answer(refused);
    await done;
    expect(notice()).toBe(before);
    answers['comments.edit'] = () => refused;
    await send(box, 'review');
    expect(notice()).toMatchObject({
      title: 'Couldn’t save the comment',
      body: 'Validation failed',
    });
  });

  test('an edit that waited for its file is its comment’s text through GitHub’s answer, until the threads have it', async () => {
    let end!: (outcome: UploadOutcome) => void;
    answers['comments.attachable'] = () => ({ kind: 'open', login: 'rozed-bot' });
    answers['comments.upload'] = () => new Promise<UploadOutcome>((resolve) => (end = resolve));
    answers['comments.editing'] = (): ActOutcome => ({ kind: 'done' });
    answers['comments.edit'] = (): ActOutcome => ({ kind: 'done' });
    const { drawn } = withThreads(mineSaying('Mine.'));
    await acts.edit(tab(), ON_TWO);
    const { composer, on } = drawn[0]!;
    composer.insert = (text) => composer.replace(0, 0, `${text}\n`);
    on.files?.([png()]);
    await vi.waitFor(() => expect(asked('comments.upload')).toHaveLength(1));
    const saving = send(boxIn(drawn[0]!), 'review');
    expect(firstSays()).toMatch(/^!\[Uploading shot\.png…\]\(lo-upload:\w+\)\nMine\.$/);
    end({ kind: 'uploaded', markdown: SHOT, viaGh: false });
    await saving;
    // GitHub took it, and main hasn't read the threads since.
    expect(firstSays()).toBe(`${SHOT}\nMine.`);
    threadsCome(mineSaying('Mine.'));
    expect(firstSays()).toBe(`${SHOT}\nMine.`);
    threadsCome(mineSaying(`${SHOT}\nMine.`));
    expect(outbox.get(VIEW)).toEqual([]);
  });

  test('a second edit saved before the threads have the first is its comment’s text through both', async () => {
    const { drawn, done, answer } = await editLater();
    answer({ kind: 'done' });
    await done;
    answers['comments.edit'] = (): ActOutcome => ({ kind: 'done' });
    await acts.edit(tab(), ON_TWO);
    const { composer } = drawn.at(-1)!;
    expect(composer.text).toBe('Mine, edited.');
    composer.replace(0, composer.text.length, 'Mine, edited twice.');
    await send(boxIn(drawn.at(-1)!), 'review');
    for (const older of ['Mine.', 'Mine, edited.']) {
      expect(firstSays()).toBe('Mine, edited twice.');
      threadsCome(mineSaying(older));
    }
    expect(firstSays()).toBe('Mine, edited twice.');
    threadsCome(mineSaying('Mine, edited twice.'));
    expect(outbox.get(VIEW)).toEqual([]);
  });

  test('an edit that wasn’t saved is back in its box, its comment as it was', async () => {
    const { drawn, box, done, answer } = await editLater();
    answer({ kind: 'refused', refusal: { kind: 'github', message: 'Validation failed' } });
    await done;
    expect(firstSays()).toBe('Mine.');
    expect(drawn).toHaveLength(2);
    expect(drawn[1]).toMatchObject({ at: { thread: 'T2' }, composer: { text: 'Mine, edited.' } });
    expect(box.state.refusal).toMatchObject({ kind: 'github' });
    expect([...editing.get(VIEW)]).toEqual(['C_mine']);
    // A review says which comment it is, and shows its box.
    expect(missed.get(VIEW)).toEqual([{ edit: 'C_mine', unsure: false }]);
    expect(unsentAmong(VIEW, ['C_mine'])).toBe(box);
  });

  test('an edit whose answer was lost is GitHub’s as soon as the threads show it', async () => {
    const { box, done, answer } = await editLater();
    const place = { kind: 'edit', thread: 'T2', comment: 'C_mine' } as const;
    answer({ kind: 'lost' });
    await done;
    const lost = row(place, 'Mine, edited.', { sending: 'checking', sent: 'Mine, edited.' });
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [lost] });
    expect(firstSays()).toBe('Mine, edited.');
    threadsCome(mineSaying('Mine, edited.'));
    expect(box.state.landing).toBe(true);
    expect(heard.at(-1)).toBe('Saved edit');
    // Main's draft of it, until main says it's gone, brings no box back.
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [lost] });
    expect(hasBox(VIEW, place)).toBe(false);
  });

  test('a reply waits for a diff that shows its thread', () => {
    const { drawn } = withThreads(threadRow('T5', 5));
    acts.reply(tab(), ON_FIVE);
    boxIn(drawn[0]!).set({ focused: true });
    expect(filesWritten(VIEW)).toEqual([PATH]);
    expect(keepsDiff(VIEW, nextDiff({}))).toBe(false);
    // Without the file its thread is on, there's nowhere to write it.
    expect(keepsDiff(VIEW, nextDiff({ files: [] }))).toBe(true);
  });

  test('a reply and an edit the diff drawn again has nowhere to open are drafts kept, which say what they are and where their threads are', async () => {
    const rows = [threadRow('T2', 2), threadRow('T5', 5, { startLine: 3 })];
    const { drawn } = withThreads(...rows);
    answers['comments.editing'] = (): ActOutcome => ({ kind: 'done' });
    await acts.edit(tab(), ON_TWO);
    acts.reply(tab(), ON_FIVE);
    for (const each of drawn) {
      each.composer.replace(0, 0, 'Why? ');
      takenDown(boxIn(each), each.composer);
    }
    // Drawn anew without the threads, which main still has.
    withThreads();
    mainHas(...rows);
    restore(VIEW);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(keptAway.get(VIEW).map((kept) => kept.where)).toEqual([
      'Edit · backoff.ts · line 2',
      'Reply · backoff.ts · lines 3–5',
    ]);
  });

  test('one nobody has written in is none, blank or an edit as it started, once the diff has nowhere to open it', async () => {
    const rows = [mineSaying('Mine.'), threadRow('T5', 5)];
    const { drawn } = withThreads(...rows);
    answers['comments.editing'] = (): ActOutcome => ({ kind: 'done' });
    await acts.edit(tab(), ON_TWO);
    acts.reply(tab(), ON_FIVE);
    for (const each of drawn) takenDown(boxIn(each), each.composer);
    expect(keptAway.get(VIEW)).toEqual([]);
    withThreads();
    mainHas(...rows);
    restore(VIEW);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(keptAway.get(VIEW)).toEqual([]);
  });

  test('an edit nobody has changed is no draft, though its comment changed on GitHub meanwhile', async () => {
    const { drawn, drafts } = withThreads(mineSaying('Mine.'));
    answers['comments.editing'] = (): ActOutcome => ({ kind: 'done' });
    await acts.edit(tab(), ON_TWO);
    // A word written and taken out again leaves it as it was.
    drawn[0]!.composer.replace(0, 0, 'Not ');
    drawn[0]!.composer.replace(0, 4, '');
    threadsCome(mineSaying('Mine, from elsewhere.'));
    expect(draftsIn(VIEW)).toBe(0);
    shut(drawn[0]!, true);
    await marked();
    expect(drafts.current).toEqual([]);
    expect(drafted.get(VIEW).has('T2')).toBe(false);
    expect(asked('comments.draft')).toEqual([]);
    const place = { kind: 'edit', thread: 'T2', comment: 'C_mine' };
    expect(asked('comments.discard')).toEqual([{ id: VIEW, place }]);
    // `i` again starts from what GitHub has now.
    await acts.edit(tab(), ON_TWO);
    expect(drawn[1]!.composer.text).toBe('Mine, from elsewhere.');
  });

  test('an edit nobody has changed is no draft once it’s pressed to go either, as nothing in it is theirs', async () => {
    const { drawn } = withThreads(mineSaying('Mine.'));
    answers['comments.editing'] = (): ActOutcome => ({ kind: 'done' });
    answers['comments.edit'] = (): ActOutcome => ({
      kind: 'refused',
      refusal: { kind: 'changed' },
    });
    await acts.edit(tab(), ON_TWO);
    const box = boxIn(drawn[0]!);
    await send(box, 'review');
    expect(asked('comments.edit')).toHaveLength(1);
    expect(box.state.refusal).toEqual({ kind: 'changed' });
    expect(draftsIn(VIEW)).toBe(0);
    shut(drawn.at(-1)!, true);
    expect(asked('comments.draft')).toEqual([]);
    expect(asked('comments.discard')).toHaveLength(1);
  });

  test('an edit nobody has changed goes with its tab, which says nothing', async () => {
    const { drawn } = withThreads(mineSaying('Mine.'));
    answers['comments.editing'] = (): ActOutcome => ({ kind: 'done' });
    await acts.edit(tab(), ON_TWO);
    const was = notices();
    close();
    await new Promise((resolve) => setTimeout(resolve));
    expect(drawn).toHaveLength(1);
    expect(notices()).toEqual(was);
    expect(asked('comments.draft')).toEqual([]);
    expect(asked('comments.discard')).toHaveLength(1);
  });

  test('an edit “Undo” brings back still goes over the text it started from', async () => {
    const { drawn } = withThreads(mineSaying('Mine.'));
    answers['comments.editing'] = (): ActOutcome => ({ kind: 'done' });
    await acts.edit(tab(), ON_TWO);
    drawn[0]!.composer.replace(5, 5, ' Edited.');
    act(boxIn(drawn[0]!), 'discard');
    undiscard();
    boxIn(drawn[1]!).saveNow();
    expect(asked('comments.draft').at(-1)).toMatchObject({ text: 'Mine. Edited.', base: 'Mine.' });
  });

  test('an edit closed with no text is discarded, as is one edited on GitHub since', async () => {
    const { drawn } = withThreads(threadRow('T2', 2));
    answers['comments.editing'] = (): ActOutcome => ({ kind: 'done' });
    await acts.edit(tab(), ON_TWO);
    drawn[0]!.composer.replace(0, drawn[0]!.composer.text.length, '');
    drawn[0]!.on.close(false);
    expect(asked('comments.discard')).toEqual([
      { id: VIEW, place: { kind: 'edit', thread: 'T2', comment: 'T2_C1' } },
    ]);
  });

  test('an edit that gives up before its box opens leaves no draft and no dot', async () => {
    withThreads(threadRow('T2', 2));
    const place = { kind: 'edit', thread: 'T2', comment: 'T2_C1' } as const;
    // Main starts the edit's draft with GitHub's text, and says so, before `i` hears back.
    const started = () =>
      takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [row(place, 'GitHub’s text')] });
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [] });
    answers['comments.editing'] = (): ActOutcome => {
      started();
      return { kind: 'done' };
    };
    // Another tab came on screen meanwhile.
    const asking = acts.edit(tab(), ON_TWO);
    said.screen = 'other';
    await asking;
    expect(asked('comments.discard')).toEqual([{ id: VIEW, place }]);
    await marked();
    expect(drafted.get(VIEW).has('T2')).toBe(false);
    // What main sent before it heard brings nothing back.
    started();
    await marked();
    expect(drafted.get(VIEW).has('T2')).toBe(false);
    // Once main has let it go, a draft of the edit kept from before stays.
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [] });
    said.screen = VIEW;
    takeDrafts({ id: VIEW, login: 'rozed-bot', drafts: [row(place, 'Mine, half edited')] });
    answers['comments.editing'] = (): ActOutcome => ({ kind: 'done' });
    const again = acts.edit(tab(), ON_TWO);
    said.screen = 'other';
    await again;
    expect(asked('comments.discard')).toHaveLength(1);
    await marked();
    expect(drafted.get(VIEW).has('T2')).toBe(true);
  });

  test('`dd` asks first, and Delete deletes the comment as the question showed it', async () => {
    const { claimed } = withThreads(threadRow('T2', 2));
    answers['comments.remove'] = (): ActOutcome => ({ kind: 'done' });
    acts.remove(tab(), ON_TWO);
    expect(acts.deleteAsking()).toMatchObject({
      thread: 'T2',
      comment: 'T2_C1',
      pending: false,
      onlyComment: true,
    });
    expect(asked('comments.remove')).toEqual([]);
    acts.cancelDelete();
    expect(acts.deleteAsking()).toBeUndefined();
    acts.remove(tab(), ON_TWO);
    const question = acts.deleteAsking()!;
    acts.cancelDelete();
    const going = acts.confirmDelete(question);
    // Gone from the diff at the press, its thread with it.
    expect(claimed).toEqual(['T2']);
    expect(shownRows()).toEqual([]);
    await going;
    expect(acts.deleteAsking()).toBeUndefined();
    expect(asked('comments.remove')).toEqual([
      {
        id: VIEW,
        thread: 'T2',
        comment: 'T2_C1',
        asked: { body: 'Start a little higher?\nIt waits.', pending: false, onlyComment: true },
      },
    ]);
  });

  test('`dd` offline says so at once, asking nothing', () => {
    withThreads(threadRow('T2', 2));
    said.pull = pull({
      connection: { kind: 'offline', retryAt: null, cause: { kind: 'offline' }, error: 'down' },
    });
    acts.remove(tab(), ON_TWO);
    expect(acts.deleteAsking()).toBeUndefined();
    expect(notice()?.title).toBe('Offline');
  });

  test('a change on its way says nothing on the card; one that didn’t go, or may not have, says so until the thread shows it', () => {
    const unresolved = threadRow('T2', 2);
    for (const stands of ['waiting', 'sending', 'checking'] as const) {
      expect(underWay(standing(stands))).toBe(true);
      expect(acts.actNote(standing(stands), unresolved, false)).toBeUndefined();
    }
    expect(acts.actNote(standing('notDone'), unresolved, false)).toEqual({
      title: 'Couldn’t resolve the thread',
      text: 'GitHub didn’t respond.',
      again: 'try',
    });
    // Nobody knows whether it went: only a look is offered.
    expect(acts.actNote(standing('unknown'), unresolved, false)?.again).toBe('check');
    expect(underWay(standing('notDone'))).toBe(false);
    expect(acts.actNote(standing('unknown'), unresolved, false)?.title).toBe(
      'Resolve not confirmed',
    );
    expect(
      acts.actNote(standing('unknown'), { ...unresolved, resolved: true }, false),
    ).toBeUndefined();
    expect(acts.actNote(standing('unknown'), unresolved, true)).toBeUndefined();
  });
});
