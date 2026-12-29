// @vitest-environment jsdom
// A newer push loaded under the reader, with the diff, the tree, the revisions and the comments as
// they are in the window: the diff on screen goes on taking everything until the next takes its
// place, all at once, where the reader is by then, and a comment being written goes on in it, or
// holds it back. And what the keys of all of them do in a file that closed around the cursor.

import { diffText } from '@lo/diff';
import { LOADING_DELAY_MS } from '@lo/ui';
import { KEY_EVENT, type KeySource, runControl } from '@lo/ui/commands';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import { startCommands } from '../window/commands/index.ts';
import { Menus, openMenu } from '../window/commands/menus.tsx';
import { openPalette, Overlays } from '../window/commands/overlays.tsx';
import { featureViews } from '../window/features.ts';
import { SCROLLED } from '../window/hands.ts';
import { Slots } from '../window/slots.tsx';
import { installBridge } from '../window/test/bridge.ts';
import {
  contract as commentsContract,
  type DraftPlaceRow,
  type SendOutcome,
  type ThreadRow,
  type UploadOutcome,
} from './comments/contract.ts';
import type { PrepareInput } from './comments/jobs.ts';
import { reply } from './comments/window/acts.ts';
import { comment, keptAway, openKeptDraft } from './comments/window/boxes.ts';
import comments from './comments/window/index.ts';
import type * as CommentsMain from './comments/window/main.ts';
import { shownAt } from './comments/window/threads.ts';
import { patchShown } from './diff/background/patch.ts';
import {
  contract,
  type DiffState,
  type FileText,
  type FileVersions,
  type Version,
  type WholeText,
} from './diff/contract.ts';
import type { FileJob, FileResult } from './diff/jobs.ts';
import { nearby } from './diff/window/carried.ts';
import { hintsShown } from './diff/window/code.ts';
import { Diff } from './diff/window/Diff.tsx';
import diff from './diff/window/index.ts';
import type * as DiffMain from './diff/window/main.ts';
import {
  codeViews,
  onDiffDrawn,
  onDiffShown,
  showPlace,
  showThread,
  writingDiff,
} from './diff/window/shared.ts';
import { openWhole } from './diff/window/places.ts';
import { drawnFor, onDrawn } from './diff/window/tabs.ts';
import { drawnName, wantPlace } from './diff/window/wanted.ts';
import { DIFF_VIEW, opened as wholeOpened, WHOLE_VIEW, wholeDrawn } from './diff/window/whole.ts';
import { WholeFile } from './diff/window/WholeFile.tsx';
import { compareEnds, openPicker, setEnd } from './revisions/window/actions.ts';
import revisions from './revisions/window/index.ts';
import { headOnScreen, showNow, showRevision } from './revisions/window/shared.ts';
import { contract as tabs, type PullView } from './tab/contract.ts';
import { Banners, run } from './tab/window/Notes.tsx';
import { refresh } from './tab/window/refresh.ts';
import { asksForDiff, type PullTab, setViewsShown } from './tab/window/shared.ts';
import { showFiles, showLocal, showPull, showTabs } from './tab/window/store.ts';
import { fileKey } from './tree/contract.ts';
import tree from './tree/window/index.ts';

const R4 = 'a'.repeat(40);
const R5 = 'b'.repeat(40);
const R6 = '6'.repeat(40);
const R7 = '7'.repeat(40);
const R2 = '2'.repeat(40);
const START = 'd'.repeat(40);
const OTHER_START = 'f'.repeat(40);

/** Each head's files, by path: their lines, before and after. */
const OLD = Array.from({ length: 40 }, (_, at) => `line ${at + 1}`);
const AT_R4 = OLD.with(19, 'line 20, changed');
/** The push adds three lines at the top of `src/a.ts`, and leaves `src/b.ts` as it is. */
const AT_R5 = ['one more', 'two more', 'three more', ...AT_R4];
/** GitHub's patch of a file at r4. */
const PATCH = [
  '@@ -17,7 +17,7 @@',
  ...OLD.slice(16, 19).map((line) => ` ${line}`),
  '-line 20',
  '+line 20, changed',
  ...OLD.slice(20, 23).map((line) => ` ${line}`),
].join('\n');
/** A later one rewrites a line of it. */
const AT_R7 = AT_R5.with(24, 'line 22, rewritten');

const NO_CHANGES = { deleted: [], added: [] };

/** What the background process and main do, and what each waits for before it answers. */
const work = vi.hoisted(() => ({
  texts: undefined as ((files: readonly number[]) => Promise<void>) | undefined,
  /** Whether the push leaves `src/a.ts` as it was too. */
  leaves: false,
  /** What a file read whole at a push waits for. */
  whole: undefined as Promise<void> | undefined,
  /** Whether that's larger than Lo loads at once, or why there's none of it. */
  large: false,
  gone: undefined as 'waiting' | 'failed' | 'missing' | undefined,
  /** Whether main has only GitHub's diff so far, with the lines around the changes alone. */
  github: false,
  /** What the first file's newer side says at a head, in place of what follows. */
  says: undefined as Readonly<Record<string, readonly string[]>> | undefined,
  /** What main does as it's asked for another diff. */
  asked: undefined as (() => string) | undefined,
}));

vi.mock('./diff/window/main.ts', async (original) => ({
  ...(await original<typeof DiffMain>()),
  diffJobs: () => ({
    files: ({ files }: { files: FileJob[] }): Promise<FileResult[]> =>
      Promise.resolve(
        files.map((file) => {
          if (file.kind === 'patch') {
            return { ok: true, tokens: {}, changes: NO_CHANGES, ...patchShown(file.patch) };
          }
          return {
            ok: true,
            diff: diffText(file.old ?? '', file.new ?? ''),
            tokens: {},
            changes: NO_CHANGES,
          };
        }),
      ),
    moves: () => Promise.resolve([]),
    highlight: ({ files }: { files: unknown[] }) => Promise.resolve(files.map(() => ({}))),
  }),
}));

vi.mock('./comments/window/main.ts', async (original) => {
  const main = await original<typeof CommentsMain>();
  return {
    ...main,
    commentsJobs: () => ({
      ...main.commentsJobs(),
      prepare: (file: PrepareInput) =>
        Promise.resolve({ ...file, kind: 'prepared', metadata: { kind: 'none' }, paidPlan: false }),
    }),
  };
});

let number = 0;
let turn = 0;
let TAB: PullTab;

const answers: Record<string, (input: unknown) => unknown> = {
  'app.info': () => ({ nonce: '', packaged: true }),
  'diff.versions': () => undefined,
  'diff.drawn': () => undefined,
  'diff.shown': () => undefined,
  async 'diff.texts'(input): Promise<FileText[]> {
    const { at, files, from } = contract.requests.texts.input.parse(input);
    if (from === 'github') return files.map(() => ({ kind: 'patch', patch: PATCH }));
    if (at !== R4) await work.texts?.(files);
    return files.map((nth) => {
      const pushed = at === R7 ? AT_R7 : AT_R5;
      const own = nth === 0 ? work.says?.[at] : undefined;
      const lines = own ?? (at !== R4 && nth === 0 && !work.leaves ? pushed : AT_R4);
      return { kind: 'texts', old: OLD.join('\n'), new: lines.join('\n') };
    });
  },
  async 'diff.whole'(input): Promise<WholeText> {
    const { at, version, large } = contract.requests.whole.input.parse(input);
    if (at !== R4) await work.whole;
    if (work.gone === 'failed') throw new Error('It can’t be read.');
    if (work.gone === 'missing') return { kind: 'refused', why: 'missing' };
    if (work.gone) return { kind: 'waiting' };
    if (version === 'old') return { kind: 'text', text: OLD.join('\n') };
    if (work.large && !large) return { kind: 'large', size: 2_000_000 };
    const pushed = at === R7 ? AT_R7 : AT_R5;
    const lines = work.says?.[at] ?? (at === R4 || work.leaves ? AT_R4 : pushed);
    return { kind: 'text', text: lines.join('\n') };
  },
  'comments.current': () => ({}),
  'comments.currentDrafts': () => undefined,
  'comments.draft': () => undefined,
  'comments.sizes': () => [],
  'comments.unsaid': () => [],
  'revisions.list': () => undefined,
  'revisions.compare': () => work.asked?.(),
  'revisions.markViewed': () => ({ kind: 'done' }),
  'tab.copy': () => undefined,
  'tab.refresh': () => undefined,
  'tab.reload': () => work.asked?.(),
  'tree.current': () => undefined,
  'comments.attachable': () => ({ kind: 'open', login: 'rozed-bot' }),
  'comments.commentable': () => ({
    kind: 'diff',
    hunks: [{ old: 0, new: 0, kinds: ' '.repeat(19) + '-+' + ' '.repeat(20) }],
  }),
};
const bridge = installBridge(answers);

function versions(path: string): FileVersions {
  return {
    path: { text: path },
    previous: null,
    change: 'modified',
    additions: 1,
    deletions: 1,
    old: { blob: 'c'.repeat(40), size: 10 },
    new: { blob: 'e'.repeat(40), size: 10 },
    start: 'shown',
    generated: null,
    large: null,
    submodule: null,
    reach: 0,
    conflicted: false,
    since: null,
  };
}

/** `files` at `at`: the push changes the first, unless it `leaves` it. */
function filesAt(at: string, files: readonly FileVersions[]): FileVersions[] {
  const [first, ...others] = files;
  if (!first || at === R4 || work.leaves) return [...files];
  return [{ ...first, new: { blob: at, size: 20 } }, ...others];
}

/** What main names the comparison of r2 with `head`. */
const sinceR2 = (head: string): string => `${START}:${R2}..${START}:${head}`;

/**
 * Main says the diff is at `at`, with its files, or, with none, that it's on its way, or can't be
 * read for `problem`. Its changes start at `start`, and GitHub has push `newer`. It's the whole pull
 * request's, or, `since` r2, what changed from that.
 */
function mainAt(
  at: string,
  files: readonly FileVersions[] | null,
  problem: DiffState['problem'] = null,
  start = START,
  newer: string | null = null,
  since: typeof R2 | null = null,
): void {
  const state: DiffState = {
    id: TAB.id,
    at,
    comparison: since && sinceR2(at),
    compareFrom: null,
    since: null,
    waiting: null,
    from: files ? (work.github ? 'github' : 'local') : null,
    start: files && !work.github ? start : null,
    files:
      files &&
      filesAt(at, files).map((file) => (work.github ? { ...file, old: null, new: null } : file)),
    partial: false,
    uncompared: false,
    problem,
  };
  bridge.push('diff.state', state);
  loadedAt(at, newer, since);
}

/** Main says r2 is compared with `at`, as {@link mainAt}, once the diff on screen is of that. */
async function compared(at: string, files: readonly FileVersions[] = FILES): Promise<void> {
  act(() => mainAt(at, files, null, START, null, R2));
  await settled();
}

/** The pull request as main has it, at `shown`, with `newer` on GitHub. */
function pullAt(shown: string, newer: string | null): PullView {
  return {
    id: TAB.id,
    loading: false,
    acting: { kind: 'account', login: 'rozed-bot' },
    header: null,
    connection: { kind: 'live' },
    problem: null,
    shown,
    newer,
  };
}

/**
 * Main says the pull request is at `at`, before the diff says it is too, with `newer` on GitHub, and
 * compared `since` r2, if it is.
 */
function loadedAt(at: string, newer: string | null = null, since: string | null = null): void {
  showPull(pullAt(at, newer));
  const revision = { pushedAt: { kind: 'unknown' }, forced: false, pusher: 'rozed-bot' };
  bridge.push('revisions.comparison', {
    id: TAB.id,
    status: 'ready',
    revisions: [
      { ...revision, head: R2, number: 2, rebased: false, available: true },
      { ...revision, head: R4, number: 4, rebased: false, available: true },
      { ...revision, head: R5, number: 5, rebased: false, available: true },
      { ...revision, head: R6, number: 6, rebased: false, available: true },
      { ...revision, head: R7, number: 7, rebased: false, available: true },
    ],
    base: { branch: 'main', commit: START },
    markers: { review: null, lastSeen: null },
    shown: at,
    comparison: since === null ? null : { from: since, to: at },
    pending: null,
    offered: null,
    waitingFor: null,
    settled: true,
    nothingNewSince: null,
    replay: null,
    conflicted: 0,
    uncertain: false,
    problem: null,
  });
}

/**
 * Main says the pull request's review threads are `threads`, in place of any it said before, where r2
 * is compared with `head`, if it is.
 */
function threadsAre(threads: readonly ThreadRow[], head?: string): void {
  turn += 1;
  bridge.push('comments.threads', {
    id: TAB.id,
    status: 'ready',
    threads,
    missing: 0,
    compared: head === undefined ? null : { key: sinceR2(head), from: R2, replayed: false },
    problem: null,
    turn,
    after: null,
  });
}

/**
 * Review thread `id` on line `line` of the newer side of `src/a.ts` at `on`, written at `written`.
 */
function thread(id: string, line: number, on: string, written = on): ThreadRow {
  return {
    id,
    path: 'src/a.ts',
    subject: 'LINE',
    side: 'RIGHT',
    startSide: null,
    line,
    startLine: null,
    originalLine: line,
    originalStartLine: null,
    outdated: false,
    resolved: false,
    currentOn: on,
    writtenOn: written,
    comments: [
      {
        id: `${id}-C`,
        author: 'rozed-bot',
        authorType: 'User',
        body: 'Why?',
        state: 'SUBMITTED',
        createdAt: '2026-11-13T12:00:00Z',
        url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r1',
        hidden: null,
        viewerCanUpdate: true,
        viewerCanDelete: true,
        review: null,
      },
    ],
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
  };
}

const FILES = [versions('src/a.ts'), versions('src/b.ts')];

/** The first bytes of a PNG, by which it's told. */
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * Lets what's under way end: React's effects, promises and frames. What it changes in one turn is
 * drawn as that ends, which the next goes on from.
 */
async function settled(): Promise<void> {
  for (let time = 0; time < 2; time++) {
    await act(async () => {
      for (let round = 0; round < 4; round++)
        await new Promise((resolve) => setTimeout(resolve, 5));
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
  }
}

/** No boxes on the page, as jsdom lays out nothing. */
const noRects = () => Object.assign([], { item: () => null });

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  Object.defineProperty(document, 'fonts', {
    value: { addEventListener() {}, removeEventListener() {} },
  });
  Object.defineProperty(Range.prototype, 'getClientRects', { value: noRects });
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { value: () => new DOMRect() });
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  // jsdom doesn't have `inert`, which takes focus from what's in it.
  Object.defineProperty(HTMLElement.prototype, 'inert', {
    get(this: HTMLElement) {
      return this.hasAttribute('inert');
    },
    set(this: HTMLElement, on: boolean) {
      this.toggleAttribute('inert', on);
    },
  });
  const stop = startCommands();
  for (const feature of [comments, diff, revisions, tree]) feature.start?.();
  // Once the last test's diff is gone: what follows focus as it goes would look in a window that's
  // gone too.
  return stop;
});

beforeEach(() => {
  number += 1;
  TAB = { kind: 'pull', id: `t${number}`, owner: 'rozed-dev', repo: 'e2e', number };
  work.texts = undefined;
  work.leaves = false;
  work.whole = undefined;
  work.large = false;
  work.gone = undefined;
  work.github = false;
  work.says = undefined;
  work.asked = undefined;
  bridge.calls.length = 0;
});

/** The pull request's diff at r4, of `files`, on screen, with review threads `threads`. */
async function opened(files = FILES, threads: readonly ThreadRow[] = []) {
  showTabs({ tabs: [TAB], active: TAB.id });
  threadsAre(threads);
  mainAt(R4, files);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  /** Draws it on screen, or behind another view of its tab, or with another tab on screen. */
  const draw = (as: 'shown' | 'hidden' | 'gone' = 'shown') => {
    const shown = as === 'shown';
    setViewsShown(TAB.id, shown ? [DIFF_VIEW] : []);
    act(() =>
      root.render(
        <Slots views={featureViews()}>{as !== 'gone' && <Diff tab={TAB} shown={shown} />}</Slots>,
      ),
    );
  };
  draw();
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  await settled();
  return { host, draw };
}

/** What's on screen of the diff at `host`. */
function onScreen(host: HTMLElement) {
  const box = host.querySelector('[data-lo-diff]');
  const { view } = drawnFor(TAB.id)!;
  const { target } = view.keyState();
  return {
    held: box?.hasAttribute('data-lo-held') ?? false,
    head: headOnScreen(TAB.id),
    line: target.kind === 'line' && 'line' in target.at ? target.at.line : undefined,
    note: host.querySelector('[role="status"]')?.textContent || undefined,
  };
}

/** Types `text`, which goes where focus is, unless that takes no input. */
function type(text: string): void {
  paste({ getData: () => text, types: ['text/plain'], files: [], items: [] });
}

/** Pastes `clipboardData` where focus is, unless that takes no input. */
function paste(clipboardData: object): void {
  const focused = document.activeElement;
  expect(focused?.closest('[inert]')).toBeNull();
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: clipboardData });
  act(() => void focused?.dispatchEvent(event));
}

/** Presses `key` in `element`, which has focus. */
function pressIn(element: Element | null, key: KeyboardEventInit): void {
  act(() => void element?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...key })));
}

/** The id of the file at `place` in the diff on screen: `src/a.ts`, then `src/b.ts`. */
function fileAt(place: number): string {
  return drawnFor(TAB.id)!.order[place]!;
}

/** Line `line` of the newer side of the file at `place`, in the diff on screen. */
function lineOn(line: number, place = 0) {
  return { file: fileAt(place), side: 'new', line } as const;
}

/** Puts the cursor on line `line` of the newer side of the file at `place`, as a key there does. */
function goTo(line: number, place = 0): void {
  act(() => {
    const { view } = drawnFor(TAB.id)!;
    view.reveal({ kind: 'line', at: lineOn(line, place) });
    view.focus();
  });
}

/** Opens a peek under line `line` of the newer side of `src/a.ts`, or closes it. */
function peekAt(line: number, open = true): void {
  const peek = {
    label: 'Definitions of line',
    answers: [{ path: 'src/b.ts', line: 1, source: 'syntax' as const }],
    shown: 0,
    code: { first: 1, lines: ['line 1'] },
  };
  act(() => void drawnFor(TAB.id)!.view.peek(lineOn(line), open ? peek : undefined));
}

/** Opens an overview's note on line `line` of the newer side of `src/a.ts`. */
function noteAt(line: number): void {
  const { view } = drawnFor(TAB.id)!;
  const at = { file: fileAt(0), side: 'new', from: line, to: line } as const;
  act(() => {
    view.setMarks([{ kind: 'overview', at, block: 'B', note: { label: 'Why', text: 'So.' } }]);
    view.openNote(lineOn(line));
  });
}

/** `c` on line `line` of the newer side of the file at `place`. */
async function commentOn(place: number, line: number): Promise<void> {
  await act(() => comment(TAB, { kind: 'line', at: lineOn(line, place) }, 'review'));
  await settled();
}

/** Main says the settings are `values`, and the rest as Lo starts. */
function settingsAre(values: Record<string, unknown>): void {
  act(() =>
    bridge.push('settings.state', { file: '~/.config/lo/settings.json', values, problems: [] }),
  );
}

/** The comment boxes the reader can type in: their text, and whether they have focus. */
function boxes(host: HTMLElement) {
  return [...host.querySelectorAll('[data-lo-scope="box"]')]
    .filter((box) => !box.closest('[inert]'))
    .map((box) => ({
      text: box.querySelector('.cm-content')?.textContent,
      focused: box.contains(document.activeElement),
    }));
}

/**
 * The reader asks for r5, whose files come at once and their lines once what's returned is called.
 */
function loads(files = FILES): () => void {
  const { promise, resolve } = Promise.withResolvers<void>();
  work.texts = () => promise;
  act(() => asksForDiff(TAB.id));
  act(() => mainAt(R5, null));
  act(() => mainAt(R5, files));
  return resolve;
}

/** Once the push is drawn, with its comment boxes, in the same task: no frame has shown it yet. */
function drawnUnseen(): Promise<void> {
  // React draws it as in the window, not as a test has it wait.
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', false);
  return new Promise((resolve) => {
    const stop = onDrawn((tab) => {
      if (tab !== TAB.id || headOnScreen(tab) !== R5) return;
      stop();
      Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
      queueMicrotask(resolve);
    });
  });
}

/** Has `event` happen on the page, as the reader's pointer, wheel or input method has it. */
function reader(event: string, of: Record<string, unknown> = {}): void {
  const on = document.activeElement ?? document.body;
  act(() => void on.dispatchEvent(Object.assign(new Event(event, { bubbles: true }), of)));
}

/** Whether `check` finds nothing wrong. */
function isTrue(check: () => void): boolean {
  try {
    check();
    return true;
  } catch {
    return false;
  }
}

/**
 * Once `check` holds, `within` so many milliseconds. It gives up between two turns of React's, never
 * in the middle of one, as that would fail the tests after it too.
 */
async function comesTrue(check: () => void, within = 1_000): Promise<void> {
  const until = performance.now() + within;
  await settled();
  while (!isTrue(check) && performance.now() < until) await settled();
  check();
}

/** Once the note over the diff at `host` says `text`, or nothing. */
async function noteSays(host: HTMLElement, text: string | undefined): Promise<void> {
  await comesTrue(() => expect(onScreen(host).note).toBe(text));
}

/** The banner's button that shows the push. */
const showsPush = () => document.querySelector<HTMLElement>('[data-lo-banner="action"]');

/** Draws `node`, which takes the keys over the diff, in a root of its own until the test ends. */
function over(node: ReactNode): void {
  const place = document.createElement('div');
  place.id = 'root';
  document.body.append(place);
  const root = createRoot(place);
  act(() => root.render(node));
  onTestFinished(() => {
    act(() => root.unmount());
    place.remove();
  });
}

/** Does `what` as the window does it: React draws, and what's asked for runs, in its own time. */
async function lively(what: () => void): Promise<void> {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', false);
  what();
  await new Promise((resolve) => setTimeout(resolve, 50));
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  await settled();
}

/** What's open over the diff that takes the keys, by its rows of `role`. */
const rows = (role: string) => [
  ...document.querySelectorAll<HTMLElement>(`[data-lo-over] [role="${role}"]`),
];

/** The pointer presses `element` and lets go. */
function clicks(element: HTMLElement): void {
  for (const event of ['pointerdown', 'mousedown', 'pointerup', 'mouseup'])
    element.dispatchEvent(new MouseEvent(event, { bubbles: true }));
  element.click();
}

const enter = (element: HTMLElement) =>
  element.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
  );

/** Chooses the command called `label` in the line's menu, or in the palette, both open, by a click or `⏎`. */
const choices = {
  'a click in the menu': (label: string) =>
    clicks(rows('menuitem').find((row) => row.textContent?.startsWith(label))!),
  '⏎ in the menu': (label: string) => {
    const row = rows('menuitem').find((each) => each.textContent?.startsWith(label))!;
    row.focus();
    enter(row);
  },
  'a click in the palette': (label: string) =>
    clicks(rows('option').find((row) => row.textContent?.startsWith(label))!),
  '⏎ in the palette': (label: string) => {
    const field = document.querySelector<HTMLInputElement>('[data-lo-over] input')!;
    act(() => {
      Reflect.set(HTMLInputElement.prototype, 'value', label, field);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(rows('option')[0]?.textContent).toMatch(new RegExp(`^${label}`));
    enter(field);
  },
};

/** Where a draft on line `line` of the newer side of the file at `path` is, at `commit`. */
const draftOn = (path: string, commit: string, line: number): DraftPlaceRow => ({
  kind: 'thread',
  commit,
  path,
  lines: { start: null, end: { side: 'RIGHT', number: line } },
});

test('the diff on screen goes on while a push loads, and the push comes where the reader is by then', async () => {
  const { host } = await opened();
  goTo(20);
  const come = loads();
  expect(onScreen(host)).toMatchObject({ held: true, head: R4, line: 20 });
  // The reader goes elsewhere, and what they press acts there.
  goTo(30);
  expect(document.activeElement?.closest('[inert]')).toBeNull();
  await settled();
  expect(onScreen(host)).toMatchObject({ held: true, head: R4, line: 30 });
  for (let step = 0; step < 3; step++) pressIn(document.activeElement, { key: 'ArrowRight' });
  come();
  await settled();
  // The same letter of the same line, which the push moved down three.
  expect(onScreen(host)).toMatchObject({ held: false, head: R5, line: 33 });
  expect(drawnFor(TAB.id)!.view.keyState().target).toMatchObject({ at: { column: 3 } });
  expect(host.querySelector('[data-lo-diff]')?.contains(document.activeElement)).toBe(true);
});

/** Main has moved the drafts of `texts` on lines of `path` to the push, which left it as it was. */
function moves(texts: Readonly<Record<number, string>>, path = 'src/b.ts'): void {
  const lines = Object.entries(texts);
  act(() =>
    bridge.push('comments.drafts', {
      id: TAB.id,
      login: 'rozed-bot',
      drafts: lines.map(([line, text]) => ({
        place: draftOn(path, R5, Number(line)),
        text,
        savedAt: 0,
        restored: false,
        sending: null,
        sent: null,
        sentAt: null,
        base: null,
        home: null,
        old: null,
      })),
      moved: lines.map(([line]) => ({
        from: draftOn(path, R4, Number(line)),
        to: draftOn(path, R5, Number(line)),
      })),
      moves: 1,
    }),
  );
}

test('a comment typed as the push takes over loses no letter, on the line it was written on', async () => {
  const { host } = await opened();
  await commentOn(1, 20);
  type('Why ');
  const come = loads();
  type('does ');
  moves({ 20: 'Why ' });
  type('this ');
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  const taken = drawnUnseen();
  come();
  // It has focus once the push is drawn, before a frame shows that.
  await taken;
  expect(host.querySelector('.opacity-0')?.contains(document.activeElement)).toBe(true);
  type('wait?');
  await settled();
  expect(boxes(host)).toEqual([{ text: 'Why does this wait?', focused: true }]);
  expect(keptAway.get(TAB.id)).toEqual([]);
});

test('a comment on lines the push doesn’t have holds it back, which the note says, until it’s closed', async () => {
  const { host, draw } = await opened();
  await commentOn(0, 20);
  type('Why?');
  loads()();
  await settled();
  type(' Go on.');
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  expect(boxes(host)).toEqual([{ text: 'Why? Go on.', focused: true }]);
  await noteSays(host, 'r5 waits for your comment');
  // Another tab and back, it waits still, as it was.
  draw('hidden');
  draw();
  await settled();
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  expect(boxes(host)).toMatchObject([{ text: 'Why? Go on.' }]);
  // Closed, there's nothing left to wait for.
  pressIn(host.querySelector('[data-lo-scope="box"] .cm-content'), { key: 'Escape' });
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
});

test('a comment begun beside another line as the push waits for one goes across as that closes', async () => {
  const { host } = await opened();
  await commentOn(0, 20);
  type('Why?');
  loads()();
  await settled();
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  // The push has its line as it was.
  await commentOn(1, 5);
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
  expect(boxes(host)).toEqual([{ text: '', focused: true }]);
  type('And here?');
  await settled();
  expect(boxes(host)).toEqual([{ text: 'And here?', focused: true }]);
});

test('`⌘R` shows the push that waits for a comment, which is kept as a draft', async () => {
  const { host } = await opened();
  await commentOn(0, 20);
  type('Why?');
  loads()();
  await settled();
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  await act(() => refresh());
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
  expect(boxes(host)).toEqual([]);
  expect(keptAway.get(TAB.id)).toMatchObject([
    { where: expect.stringMatching(/^a\.ts · line 20/) },
  ]);
  // Main is handed the words, on the revision they were written on.
  await vi.waitFor(() =>
    expect(bridge.calls.findLast(([channel]) => channel === 'comments.draft')?.[1]).toMatchObject({
      place: draftOn('src/a.ts', R4, 20),
      text: 'Why?',
    }),
  );
  // Back on r4, writing it still: r5 waits again.
  act(() => mainAt(R4, FILES));
  await settled();
  await commentOn(0, 20);
  act(() => mainAt(R5, FILES));
  await settled();
  expect(boxes(host)).toEqual([{ text: 'Why?', focused: true }]);
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
});

test('a comment with nothing typed goes to its line as the changes start elsewhere, once main has said where that is', async () => {
  const { host } = await opened();
  const old = { file: fileAt(0), side: 'old', line: 20 } as const;
  await act(() => comment(TAB, { kind: 'line', at: old }, 'review'));
  await settled();
  const { promise, resolve } = Promise.withResolvers<unknown>();
  answers['comments.numbered'] = () => promise;
  act(() => mainAt(R4, FILES, null, OTHER_START));
  await settled();
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  const asked = bridge.calls.filter(([channel]) => channel === 'comments.numbered');
  expect(asked).toHaveLength(1);
  const { place } = commentsContract.requests.numbered.input.parse(asked[0]![1]);
  resolve({
    place: { ...place, lines: { start: null, end: { side: 'LEFT', number: 21 } } },
    old: { at: OTHER_START, base: null },
  });
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false });
  expect(boxes(host)).toMatchObject([{ focused: true }]);
});

test.each([
  ['a press', 'pointerdown', 'pointerup'],
  ['a word an input method has half written', 'compositionstart', 'compositionend'],
])('%s holds the push back until it’s over, asked for or not', async (_, start, end) => {
  const { host } = await opened();
  await commentOn(0, 20);
  type('Why?');
  reader(start);
  loads()();
  await settled();
  // `⌘R` shows it over the comment, and not from under the reader's hands.
  await act(() => refresh());
  await noteSays(host, 'r5 is ready');
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  expect(boxes(host)).toEqual([{ text: 'Why?', focused: true }]);
  reader(end);
  await comesTrue(() =>
    expect(onScreen(host)).toMatchObject({ held: false, head: R5, note: undefined }),
  );
});

test('a shortcut half typed holds the push back until its last key, which acts on the diff it was started in', async () => {
  const { host } = await opened();
  goTo(20);
  pressIn(document.activeElement, { key: 'g' });
  loads()();
  await noteSays(host, 'r5 is ready');
  expect(onScreen(host)).toMatchObject({ held: true, head: R4, line: 20 });
  // `gg`, to the top.
  pressIn(document.activeElement, { key: 'g' });
  expect(onScreen(host).line).not.toBe(20);
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
});

test('what’s open over the diff holds the push back until it closes, unless the reader asks for it there', async () => {
  const { host, draw } = await opened();
  goTo(20);
  const dialog = document.createElement('div');
  dialog.setAttribute('data-lo-over', '');
  document.body.append(dialog);
  onTestFinished(() => dialog.remove());
  loads()();
  await noteSays(host, 'r5 is ready');
  expect(host.querySelector('[role="status"] ~ button')).toBeNull();
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  // As it leaves, it's shut already. What was chosen in it runs before anything else happens, on the
  // diff it was chosen in.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  onTestFinished(() => void vi.useRealTimers());
  await act(async () => {
    dialog.inert = true;
    await Promise.resolve();
  });
  draw();
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  act(() => void vi.advanceTimersByTime(0));
  vi.useRealTimers();
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });

  dialog.inert = false;
  act(() => mainAt(R6, FILES));
  await settled();
  expect(onScreen(host)).toMatchObject({ held: true, head: R5 });
  act(() => void showRevision(TAB.id, R6));
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R6 });

  // Asked for there while it's on its way, it comes though they type on in what they asked in.
  const field = document.createElement('textarea');
  dialog.append(field);
  field.focus();
  act(() => mainAt(R7, null));
  act(() => void showRevision(TAB.id, R7));
  await settled();
  act(() => void field.dispatchEvent(new Event(KEY_EVENT, { bubbles: true })));
  act(() => mainAt(R7, FILES));
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R7 });
});

test.each(Object.entries(choices))(
  'a command chosen by %s, open as the push gets ready, acts on the line it was opened for',
  async (how, choose) => {
    const { host } = await opened();
    over(
      <>
        <Menus />
        <Overlays />
      </>,
    );
    goTo(20);
    const opens = () =>
      act(() => {
        if (how.endsWith('palette')) openPalette();
        else openMenu({ kind: 'line', at: lineOn(20) }, { x: 1, y: 1 }, true);
      });
    opens();
    await settled();
    loads()();
    await noteSays(host, 'r5 is ready');
    await lively(() => choose('Comment'));
    expect(boxes(host)).toEqual([{ text: '', focused: true }]);
    type('Why?');
    await noteSays(host, 'r5 waits for your comment');
    expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
    pressIn(document.activeElement, { key: 'Escape' });
    await vi.waitFor(() =>
      expect(bridge.calls.findLast(([name]) => name === 'comments.draft')?.[1]).toMatchObject({
        place: draftOn('src/a.ts', R4, 20),
      }),
    );
    await settled();
    expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
    // The next push's line 20 is the same as this one's: what's copied is this one's, whose 23rd it is.
    act(() => mainAt(R4, FILES));
    await settled();
    goTo(20);
    opens();
    await settled();
    act(() => mainAt(R5, FILES));
    await settled();
    expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
    await lively(() => choose('Copy lines'));
    expect(bridge.calls.findLast(([name]) => name === 'tab.copy')?.[1]).toMatchObject({
      text: expect.stringMatching(/^line 20, changed\n?$/),
    });
    await settled();
    expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
  },
);

/** Selects from the start of line `from` of the newer side of `src/a.ts` into the line `to`, by keys. */
function selects(from: number, to: number): void {
  goTo(from);
  const { lines } = drawnFor(TAB.id)!.shownAs!(fileAt(0))!;
  const { length } = lines.new.slice(from - 1, to - 1).join('\n');
  // Through the last line's break, and one letter.
  for (let step = 0; step < length + 2; step++)
    pressIn(document.activeElement, { key: 'ArrowRight', shiftKey: true });
}

test('lines selected are the same lines selected in the push, wherever it has them', async () => {
  const { host } = await opened();
  selects(21, 23);
  const was = drawnFor(TAB.id)!.view.selected()!;
  loads()();
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
  expect(drawnFor(TAB.id)!.view.selected()).toEqual({
    ...was,
    anchor: { ...was.anchor, line: 24 },
    head: { ...was.head, line: 26 },
    across: [{ file: fileAt(0), side: 'new', from: 24, to: 26 }],
  });
});

test('what’s selected and opened in files that still show GitHub’s diff, though all their lines have come, is so in the push', async () => {
  work.github = true;
  const { host } = await opened();
  const { view, shownAs } = drawnFor(TAB.id)!;
  vi.spyOn(view, 'filesOnScreen').mockReturnValue([fileAt(0), fileAt(1)]);
  work.github = false;
  act(() => mainAt(R4, FILES));
  await settled();
  expect([0, 1].map((at) => shownAs!(fileAt(at))?.from)).toEqual(['github', 'github']);
  act(() => void runControl('diff.openRun', { kind: 'line', at: lineOn(23, 1) }));
  const left = view.left().files.get(fileAt(1))!;
  expect(left.opened.lines).toEqual([
    { first: 1, last: 16 },
    { first: 24, last: 40 },
  ]);
  selects(18, 21);
  expect(shownAs!(fileAt(0))?.from).toBe('github');
  act(() => mainAt(R5, FILES));
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5, note: undefined });
  expect(drawnFor(TAB.id)!.view.selected()?.across).toMatchObject([{ from: 21, to: 24 }]);
  expect(drawnFor(TAB.id)!.view.left().files.get(fileAt(1))).toEqual(left);
});

/** r4 with three lines in two places, as a guard in two functions, one from line 10, one from 30. */
const GUARD = ['  if (!ready) {', '    return null;', '  }'];
const GUARDED = OLD.toSpliced(29, 0, ...GUARD).toSpliced(9, 0, ...GUARD);

test.each([
  ['rewrote', 11, 11, GUARDED.with(10, '    return undefined;'), 11],
  ['took out, one of them', 11, 11, GUARDED.toSpliced(9, 3), 10],
  ['took out', 10, 12, GUARDED.toSpliced(9, 3), 10],
])(
  'lines the push %s are never taken for others that say the same: selected, they hold it back, and the cursor goes to the line in their place',
  async (_, from, to, pushed, line) => {
    work.says = { [R4]: GUARDED, [R5]: pushed };
    const { host } = await opened();
    selects(from, to);
    act(() => mainAt(R5, FILES));
    await noteSays(host, 'r5 waits for your selection');
    goTo(from);
    pressIn(document.activeElement, { key: 'Escape' });
    await settled();
    expect(onScreen(host)).toMatchObject({ held: false, head: R5, line });
    expect(drawnFor(TAB.id)!.view.selected()).toBeUndefined();
  },
);

test('comparing two revisions, a push goes on from the one before as it does in the whole pull request', async () => {
  const { host } = await opened();
  await compared(R4);
  await noteSays(host, undefined);
  selects(21, 23);
  act(() =>
    drawnFor(TAB.id)!.view.fold({ kind: 'header', file: fileAt(1), side: 'new' }, 'toggle'),
  );
  await compared(R5);
  const { view } = drawnFor(TAB.id)!;
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
  expect(view.selected()?.across).toEqual([{ file: fileAt(0), side: 'new', from: 24, to: 26 }]);
  expect(view.left().files.get(fileAt(1))).toMatchObject({ closed: true });
  // This one rewrites one of them.
  await compared(R7);
  await noteSays(host, 'r2 → r7 waits for your selection');
  expect(onScreen(host)).toMatchObject({ held: true, head: R5 });
  pressIn(document.activeElement, { key: 'Escape' });
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R7 });
  expect(drawnFor(TAB.id)!.view.left().files.get(fileAt(1))).toMatchObject({ closed: true });
});

test('comparing two revisions, a thread’s popover holds a push back until that has the thread, and is open in it', async () => {
  settingsAre({ 'comments.threads': 'beside' });
  onTestFinished(() => settingsAre({}));
  const { host } = await opened();
  await compared(R4);
  act(() => threadsAre([thread('T1', 20, R4)], R4));
  await settled();
  act(() => void drawnFor(TAB.id)!.view.pinThread('T1', true));
  await compared(R5);
  await noteSays(host, 'r2 → r5 waits for the open thread');
  act(() => threadsAre([{ ...thread('T1', 23, R5, R4), originalLine: 20 }], R5));
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
  expect(drawnFor(TAB.id)!.view.pinned()).toEqual(['T1']);
});

test('another comparison takes nothing on, so what’s in hand holds it back, unless it’s asked for since', async () => {
  const { host } = await opened();
  act(() =>
    drawnFor(TAB.id)!.view.fold({ kind: 'header', file: fileAt(1), side: 'new' }, 'toggle'),
  );
  selects(21, 23);
  await compared(R4);
  await noteSays(host, 'r2 → r4 waits for your selection');
  act(() => mainAt(R4, FILES));
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R4 });
  expect(drawnFor(TAB.id)!.view.selected()?.across).toMatchObject([{ from: 21, to: 23 }]);
  act(() => asksForDiff(TAB.id));
  await compared(R4);
  expect(onScreen(host)).toMatchObject({ held: false, note: undefined });
  const { view } = drawnFor(TAB.id)!;
  expect(view.selected()).toBeUndefined();
  expect(view.left().files.get(fileAt(1))).toMatchObject({ closed: false });
  // So it is where a comment being written has it go on where they were.
  await commentOn(0, 12);
  type('Here too');
  selects(21, 23);
  act(() => asksForDiff(TAB.id));
  act(() => mainAt(R4, FILES));
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, note: undefined });
  expect(boxes(host)).toMatchObject([{ text: 'Here too' }]);
  expect(drawnFor(TAB.id)!.view.selected()).toBeUndefined();
});

test('a large file the reader loaded is loaded in the push too, and in the next, though they’ve gone on', async () => {
  const large = { ...versions('src/a.ts'), start: 'large', large: 'Large' } as const;
  const others = Array.from({ length: 13 }, (_, at) => versions(`src/b${at + 10}.ts`));
  const files = [large, ...others];
  const { host } = await opened(files);
  const isOpen = (lines: readonly string[]) => {
    const { shownAs, view } = drawnFor(TAB.id)!;
    expect(shownAs!(fileAt(0))?.lines.new).toEqual(lines);
    expect(view.left().files.get(fileAt(0))).toMatchObject({ closed: false });
  };
  act(() =>
    drawnFor(TAB.id)!.view.fold({ kind: 'header', file: fileAt(0), side: 'new' }, 'toggle'),
  );
  await comesTrue(() => isOpen(AT_R4));
  goTo(20);
  act(() => mainAt(R5, files));
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5, line: 23 });
  isOpen(AT_R5);
  goTo(20, 13);
  const reading = { at: { kind: 'line', at: lineOn(20, 13) }, offset: 0 } as const;
  vi.spyOn(drawnFor(TAB.id)!.view, 'viewport').mockReturnValue(reading);
  const { promise, resolve } = Promise.withResolvers<void>();
  work.texts = (places) => (places.includes(0) ? promise : Promise.resolve());
  act(() => mainAt(R6, files));
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R6 });
  expect(drawnFor(TAB.id)!.shownAs!(fileAt(0))).toBeUndefined();
  resolve();
  await comesTrue(() => isOpen(AT_R5));
});

test('files closed stay so in a push that has the file the cursor’s in no more, which goes on where the reader was reading', async () => {
  const files = ['src/a.ts', 'src/b.ts', 'src/c.ts'].map((path) => versions(path));
  const { host } = await opened(files);
  act(() =>
    drawnFor(TAB.id)!.view.fold({ kind: 'header', file: fileAt(2), side: 'new' }, 'toggle'),
  );
  goTo(20);
  // They've scrolled on to the next file since.
  const reading = { at: { kind: 'line', at: lineOn(20, 1) }, offset: 0 } as const;
  vi.spyOn(drawnFor(TAB.id)!.view, 'viewport').mockReturnValue(reading);
  act(() => mainAt(R5, files.slice(1)));
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
  const { view, order } = drawnFor(TAB.id)!;
  expect(view.keyState().target).toMatchObject({ kind: 'line', at: lineOn(23) });
  expect(order.map((id) => view.left().files.get(id)?.closed)).toEqual([false, true]);
});

test.each([
  ['the next file left', 1, ['src/a.ts', 'src/c.ts', 'src/d.ts'], 'src/c.ts'],
  ['the last left, with none after it', 3, ['src/a.ts', 'src/b.ts'], 'src/b.ts'],
  ['it at its new path', 1, ['src/a.ts', 'src/c.ts', 'src/z.ts'], 'src/z.ts'],
  ['the first, in another comparison', 1, ['src/a.ts', 'src/c.ts', 'src/z.ts'], 'src/a.ts'],
] as const)(
  'where the push has the file on screen no more, what’s at the top is %s',
  async (which, place, paths, to) => {
    const all = ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts'];
    const { host } = await opened(all.map((path) => versions(path)));
    goTo(20, place);
    const reading = { at: { kind: 'line', at: lineOn(20, place) }, offset: 0 } as const;
    vi.spyOn(drawnFor(TAB.id)!.view, 'viewport').mockReturnValue(reading);
    const renamed = { ...versions('src/z.ts'), previous: { text: 'src/b.ts' } };
    const files = paths.map((path) => (path === renamed.path.text ? renamed : versions(path)));
    if (which === 'the first, in another comparison') await compared(R5, files);
    else act(() => mainAt(R5, files));
    await settled();
    expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
    const { view, loader } = drawnFor(TAB.id)!;
    const { target } = view.keyState();
    expect(target).toMatchObject({ kind: 'header' });
    expect(loader.ids.keyOf(target.kind === 'header' ? target.file : '')).toBe(to);
  },
);

/** The file at `path`, renamed from `previous`. */
const renameOf = (path: string, previous: string): FileVersions => ({
  ...versions(path),
  change: 'renamed',
  previous: { text: previous },
});

/** The diff of three files, `was` the last, the cursor in that, on screen `at` pixels down, if it is. */
async function underAnother(was: FileVersions, at: number | undefined) {
  const kept = [versions('src/a.ts'), versions('src/c.ts')];
  const { host } = await opened([...kept, was]);
  goTo(20, 2);
  const { view } = drawnFor(TAB.id)!;
  const end = { at: { kind: 'line', at: lineOn(40, 1) }, offset: 0 } as const;
  vi.spyOn(view, 'viewport').mockReturnValue(end);
  vi.spyOn(view.probe, 'spotTop').mockReturnValue(at);
  const layer = host.querySelector('.lo-diffview')!.parentElement!;
  layer.getBoundingClientRect = () => DOMRect.fromRect({ height: 800 });
  return kept;
}

/** The file the cursor is in, by its path, and whether it's on its header. */
function cursorIn() {
  const { view, loader } = drawnFor(TAB.id)!;
  const { target } = view.keyState();
  const file =
    target.kind === 'header' ? target.file : target.kind === 'line' ? target.at.file : '';
  return { kind: target.kind, path: loader.ids.keyOf(file) };
}

test.each([
  ['renames', versions('src/d.ts'), renameOf('src/0.ts', 'src/d.ts')],
  ['renames once more', renameOf('src/d.ts', 'src/e.ts'), renameOf('src/0.ts', 'src/e.ts')],
  ['has back at its old path', renameOf('src/d.ts', 'src/e.ts'), versions('src/e.ts')],
])(
  'where the push %s the file the cursor’s in, on screen under the end of another, it’s at the top there',
  async (_, was, is) => {
    const kept = await underAnother(was, 300);
    act(() => mainAt(R5, [is, ...kept]));
    await settled();
    expect(headOnScreen(TAB.id)).toBe(R5);
    expect(cursorIn()).toEqual({ kind: 'header', path: is.path.text });
  },
);

test('where the push renames the file the cursor’s in, off the screen, the reader stays in the one that’s on it', async () => {
  const kept = await underAnother(versions('src/d.ts'), undefined);
  act(() => mainAt(R5, [renameOf('src/0.ts', 'src/d.ts'), ...kept]));
  await settled();
  expect(headOnScreen(TAB.id)).toBe(R5);
  expect(cursorIn()).toEqual({ kind: 'line', path: 'src/c.ts' });
});

test.each(['beside', 'between'])(
  'lines selected are in the push, and the cursor, with a comment open on others, threads %s the lines',
  async (how) => {
    settingsAre({ 'comments.threads': how });
    onTestFinished(() => settingsAre({}));
    const { host } = await opened();
    await commentOn(1, 12);
    type('Later');
    selects(21, 23);
    act(() => mainAt(R5, FILES));
    moves({ 12: 'Later' });
    await settled();
    expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
    const { view } = drawnFor(TAB.id)!;
    expect(view.keyState().target).toMatchObject({ at: { file: fileAt(0), from: 24, to: 26 } });
    expect(document.activeElement?.getAttribute('aria-label')).toBe('After');
  },
);

/** Has the page say its selection changed, as it does itself in a browser. */
const saysSelection = () => act(() => void document.dispatchEvent(new Event('selectionchange')));

/** Selects the words of thread `id`'s comment in the diff on screen, as a drag over them does. */
function selectsWords(id: string): void {
  const words = document.querySelector(`[data-comment="${id}-C"] p`)!;
  words.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  document.getSelection()!.selectAllChildren(words);
  saysSelection();
}

const escapes = () => pressIn(document.activeElement, { key: 'Escape' });
const presses = () =>
  act(() => {
    for (const each of ['pointerdown', 'pointerup'])
      document.body.dispatchEvent(new PointerEvent(each, { bubbles: true }));
  });

test.each([
  ['beside', '`Esc` ends that, its popover still open', escapes, ['T1']],
  ['between', '`Esc` ends that', escapes, []],
  ['beside', 'a press elsewhere closes its popover', presses, []],
])(
  'words selected in a thread %s the lines hold a push back, though it has the thread, until %s',
  async (how, _, ends, pinned) => {
    settingsAre({ 'comments.threads': how });
    onTestFinished(() => settingsAre({}));
    const { host } = await opened(FILES, [thread('T1', 20, R4)]);
    act(() => void drawnFor(TAB.id)!.view.pinThread('T1', true));
    selectsWords('T1');
    expect(document.getSelection()!.toString()).toBe('Why?');
    act(() => {
      mainAt(R5, FILES);
      threadsAre([{ ...thread('T1', 23, R5, R4), originalLine: 20 }]);
    });
    saysSelection();
    await noteSays(host, 'r5 waits for your selection');
    expect(document.getSelection()!.toString()).toBe('Why?');
    ends();
    saysSelection();
    await settled();
    expect(document.getSelection()!.toString()).toBe('');
    expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
    expect(drawnFor(TAB.id)!.view.pinned()).toEqual(pinned);
  },
);

test('a press on the banner’s “Show r5” leaves the thread in its popover open, and so has the push', async () => {
  settingsAre({ 'comments.threads': 'beside' });
  onTestFinished(() => settingsAre({}));
  await opened(FILES, [thread('T1', 20, R4)]);
  over(<Banners tab={TAB} view={pullAt(R4, R5)} />);
  act(() => mainAt(R4, FILES, null, START, R5));
  act(() => void drawnFor(TAB.id)!.view.pinThread('T1', true));
  work.asked = () => {
    mainAt(R5, FILES);
    threadsAre([{ ...thread('T1', 23, R5, R4), originalLine: 20 }]);
    return R5;
  };
  await comesTrue(() => expect(showsPush()?.textContent).toBe('Show r5'));
  act(() => {
    for (const each of ['pointerdown', 'pointerup'])
      showsPush()!.dispatchEvent(new PointerEvent(each, { bubbles: true }));
    showsPush()!.click();
  });
  await settled();
  expect(headOnScreen(TAB.id)).toBe(R5);
  expect(drawnFor(TAB.id)!.view.pinned()).toEqual(['T1']);
});

test('a reply being written in a thread’s popover goes on in the push, focus and all', async () => {
  settingsAre({ 'comments.threads': 'beside' });
  onTestFinished(() => settingsAre({}));
  const { host } = await opened(FILES, [thread('T1', 20, R4)]);
  act(() => void drawnFor(TAB.id)!.view.pinThread('T1', true));
  act(() => reply(TAB, { kind: 'thread', thread: 'T1' }));
  await settled();
  type('As it');
  act(() => mainAt(R5, FILES));
  act(() => threadsAre([{ ...thread('T1', 23, R5, R4), originalLine: 20 }]));
  await settled();
  type(' was');
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
  expect(drawnFor(TAB.id)!.view.pinned()).toEqual(['T1']);
  expect(boxes(host)).toEqual([{ text: 'As it was', focused: true }]);
});

test.each([
  ['by keys', () => selects(21, 23)],
  [
    'by a drag',
    () => {
      reader('pointerdown', { buttons: 1 });
      selects(21, 23);
      reader('pointerup');
    },
  ],
])(
  'lines selected %s that the push doesn’t have as they are hold it back, which the note says, until nothing is',
  async (_, takes) => {
    const { host } = await opened();
    takes();
    act(() => mainAt(R7, FILES));
    await noteSays(host, 'r7 waits for your selection');
    expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
    // `c` comments on all of its lines, and the push waits for that.
    pressIn(document.activeElement, { key: 'c' });
    await settled();
    type('All three');
    await noteSays(host, 'r7 waits for your comment');
    await vi.waitFor(() =>
      expect(bridge.calls.findLast(([name]) => name === 'comments.draft')?.[1]).toMatchObject({
        place: {
          commit: R4,
          lines: { start: { number: 21 }, end: { number: 23 } },
        },
      }),
    );
    pressIn(document.activeElement, { key: 'Escape' });
    await settled();
    expect(onScreen(host)).toMatchObject({ held: false, head: R7 });
    // Or until the reader asks for the push, which has none of it selected.
    act(() => mainAt(R4, FILES));
    await settled();
    takes();
    act(() => mainAt(R7, FILES));
    await settled();
    expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
    await act(() => refresh());
    await settled();
    expect(onScreen(host)).toMatchObject({ held: false, head: R7 });
    expect(drawnFor(TAB.id)!.view.selected()).toBeUndefined();
  },
);

/** The ways the reader asks for r7. */
const asks: Record<string, () => Promise<unknown>> = {
  'the banner’s “Show r7”': () => run(TAB.id, { kind: 'reload' }),
  '`⌘R`': () => refresh(),
  'the revision picker': () => {
    openPicker();
    setEnd(R7);
    return compareEnds();
  },
};

/**
 * What the reader may have in hand that r7 doesn't have as it is, how they take it up, and what's
 * said as it holds r7.
 */
const hands = {
  'a part of a line selected': [() => selects(22, 22), 'r7 waits for your selection'],
  'lines selected': [() => selects(21, 23), 'r7 waits for your selection'],
  'a thread open': [
    () => act(() => void drawnFor(TAB.id)!.view.pinThread('T1', true)),
    'r7 waits for the open thread',
  ],
  'a peek open': [() => peekAt(22), 'r7 waits for the open definitions'],
  'an overview note open': [() => noteAt(22), 'r7 waits for the open overview note'],
} as const;

/** Lets go of any of {@link hands}. */
function letsGo(): void {
  peekAt(22, false);
  pressIn(document.activeElement, { key: 'Escape' });
}

test.each(
  Object.entries(asks).flatMap(([how, ask]) =>
    Object.entries(hands).map(([what, [takes, note]]) => ({ how, ask, what, takes, note })),
  ),
)(
  'a push asked for by $how comes with $what before that, and waits for it since then',
  async ({ ask, takes, note }) => {
    settingsAre({ 'comments.threads': 'beside' });
    onTestFinished(() => settingsAre({}));
    const { host } = await opened(FILES, [thread('T1', 20, R4)]);
    /** Asks for r7, whose lines come once what's returned is called. */
    const asked = async () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      work.texts = () => promise;
      work.asked = () => {
        mainAt(R7, null);
        mainAt(R7, FILES);
        return R7;
      };
      act(() => mainAt(R4, FILES, null, START, R7));
      await act(ask);
      await settled();
      expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
      return resolve;
    };
    takes();
    const comes = await asked();
    comes();
    await settled();
    expect(onScreen(host)).toMatchObject({ held: false, head: R7, note: undefined });
    act(() => mainAt(R4, FILES));
    await settled();
    // Let go of and taken up again, it's another, though it's the same.
    takes();
    const comesAgain = await asked();
    letsGo();
    await settled();
    takes();
    comesAgain();
    await noteSays(host, note);
    expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
    letsGo();
    await settled();
    expect(onScreen(host)).toMatchObject({ held: false, head: R7 });
  },
);

test('a selection that ends as focus goes elsewhere by itself, or as its file closes, holds the push back no longer', async () => {
  const { host } = await opened();
  selects(21, 23);
  act(() => mainAt(R7, FILES));
  await noteSays(host, 'r7 waits for your selection');
  // As a screen reader moves it, with no key or press of the page's.
  const [older] = host.querySelectorAll<HTMLElement>('.cm-content');
  await lively(() => older!.focus());
  expect(onScreen(host)).toMatchObject({ held: false, head: R7 });
  act(() => mainAt(R4, FILES));
  await settled();
  selects(22, 22);
  act(() => mainAt(R7, FILES));
  await noteSays(host, 'r7 waits for your selection');
  pressIn(document.activeElement, { key: 'z' });
  pressIn(document.activeElement, { key: 'a' });
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R7 });
});

test('`v`, or a part of a line, holds the push back too, until `Esc`', async () => {
  onTestFinished(() => settingsAre({}));
  const { host } = await opened();
  selects(22, 22);
  act(() => mainAt(R7, FILES));
  await noteSays(host, 'r7 waits for your selection');
  pressIn(document.activeElement, { key: 'Escape' });
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R7 });
  settingsAre({ 'editor.vim': true });
  goTo(25);
  pressIn(document.activeElement, { key: 'v' });
  act(() => mainAt(R4, FILES));
  await noteSays(host, 'r4 waits for your selection');
  pressIn(document.activeElement, { key: 'Escape' });
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R4 });
});

/**
 * Scrolls `view`, the diff on screen or another, `away` from the line the cursor is on, and `back` to
 * it, as a key or a press can too: nothing is laid out here, so it's the view that says what's in
 * sight.
 */
function scrolling(view: KeySource = drawnFor(TAB.id)!.view) {
  const keyState = view.keyState.bind(view);
  let away = false;
  const line = () => {
    away = false;
    return true;
  };
  vi.spyOn(view, 'keyState').mockImplementation(() => ({
    ...keyState(),
    away: away ? { line } : undefined,
  }));
  return {
    isAway: () => away,
    away: () => {
      away = true;
      reader('wheel');
    },
    back: line,
  };
}

/** Presses "your selection" in the note over the view at `host`, which takes focus, as a click does. */
function pressesBack(host: HTMLElement): void {
  const words = [...host.querySelectorAll('button')].find(
    ({ textContent }) => textContent === 'your selection',
  );
  words?.focus();
  act(() => words?.click());
}

test('a part of a line selected holds the push back only while it can be seen', async () => {
  const { host } = await opened();
  selects(22, 22);
  const scroll = scrolling();
  scroll.away();
  act(() => mainAt(R7, null));
  await settled();
  scroll.back();
  act(() => mainAt(R7, FILES));
  await noteSays(host, 'r7 waits for your selection');
  scroll.away();
  await vi.waitFor(() => expect(onScreen(host)).toMatchObject({ held: false, head: R7 }));
  expect(drawnFor(TAB.id)!.view.selected()).toBeUndefined();
});

test('lines selected hold it wherever they are, and a press on the note goes back to them', async () => {
  const { host } = await opened();
  selects(21, 23);
  act(() => mainAt(R7, FILES));
  await noteSays(host, 'r7 waits for your selection');
  const code = document.activeElement;
  const scroll = scrolling();
  scroll.away();
  await act(() => new Promise((resolve) => setTimeout(resolve, SCROLLED)));
  await settled();
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  pressesBack(host);
  expect(scroll.isAway()).toBe(false);
  expect(document.activeElement).toBe(code);
  expect(onScreen(host)).toMatchObject({ held: true, note: 'r7 waits for your selection' });
});

/** `src/a.ts` and `src/b.ts`, and a file too large to load until it's asked for. */
const WITH_LARGE = [...FILES, { ...versions('src/c.ts'), start: 'large', large: 'large' } as const];

/** Lines 19 to 21 of the large file's newer side, as the diff on screen has them. */
const largeLines = () =>
  drawnFor(TAB.id)!.view.lines({ file: fileAt(2), side: 'new', from: 19, to: 21 });

test.each<[what: string, holds: () => Promise<void> | void]>([
  ['your comment', () => commentOn(0, 20).then(() => type('Why?'))],
  [
    'your selection',
    () => {
      work.says = { [R5]: AT_R7 };
      selects(21, 23);
    },
  ],
  ['the open thread', () => act(() => void drawnFor(TAB.id)!.view.pinThread('T1', true))],
])(
  'a large file loads in the diff on screen, though the push waits for %s, and in the push',
  async (what, holds) => {
    settingsAre({ 'comments.threads': 'beside' });
    onTestFinished(() => settingsAre({}));
    const { host } = await opened(WITH_LARGE, [thread('T1', 20, R4)]);
    const come = loads(WITH_LARGE);
    await holds();
    come();
    await noteSays(host, `r5 waits for ${what}`);
    expect(largeLines()).toEqual([]);
    // What its button runs.
    await act(() =>
      runControl('diff.toggleFile', { kind: 'header', file: fileAt(2), side: 'new' }),
    );
    await settled();
    expect(largeLines()).toEqual(AT_R4.slice(18, 21));
    expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
    await act(() => refresh());
    await settled();
    expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
    expect(largeLines()).toEqual(AT_R4.slice(18, 21));
  },
);

test.each<[how: string, begins: () => void, ends: () => Promise<void> | void]>([
  [
    'by `za`, half typed',
    () => pressIn(document.activeElement, { key: 'z' }),
    () => pressIn(document.activeElement, { key: 'a' }),
  ],
  [
    'in a menu that’s open',
    () =>
      act(() => openMenu({ kind: 'header', file: fileAt(2), side: 'new' }, { x: 1, y: 1 }, true)),
    () => lively(() => choices['a click in the menu']('Show large file')),
  ],
])(
  'a large file asked for %s as the push gets ready shows in the push',
  async (_, begins, ends) => {
    const { host } = await opened(WITH_LARGE);
    over(<Menus />);
    act(() => {
      const { view } = drawnFor(TAB.id)!;
      view.reveal({ kind: 'header', file: fileAt(2), side: 'new' });
      view.focus();
    });
    begins();
    await settled();
    loads(WITH_LARGE)();
    await noteSays(host, 'r5 is ready');
    await ends();
    await settled();
    expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
    expect(largeLines()).toEqual(AT_R4.slice(18, 21));
  },
);

test('a command of Vim’s half typed holds the push back until its last key, or the window is left', async () => {
  settingsAre({ 'editor.vim': true });
  onTestFinished(() => settingsAre({}));
  const { host } = await opened();
  goTo(20);
  pressIn(document.activeElement, { key: '2' });
  loads()();
  await noteSays(host, 'r5 is ready');
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  act(() => void window.dispatchEvent(new Event('blur')));
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
});

test('a shortcut’s first key dropped by a click that presses nothing, as VoiceOver’s, holds the push back no longer', async () => {
  const { host } = await opened();
  goTo(20);
  pressIn(document.activeElement, { key: 'g' });
  loads()();
  await noteSays(host, 'r5 is ready');
  act(() => document.body.click());
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
});

test('a diff off the screen takes nothing from under a selection, a press or a dialog, so its push comes', async () => {
  const { host, draw } = await opened();
  selects(21, 23);
  const dialog = document.createElement('div');
  dialog.setAttribute('data-lo-over', '');
  document.body.append(dialog);
  onTestFinished(() => dialog.remove());
  draw('hidden');
  reader('pointerdown', { buttons: 1 });
  onTestFinished(() => reader('pointerup'));
  act(() => mainAt(R7, FILES));
  await settled();
  draw();
  expect(onScreen(host)).toMatchObject({ held: false, head: R7 });
});

test('a key held down holds the push back for a second at most, and nothing is said of it', async () => {
  const { host } = await opened();
  goTo(20);
  pressIn(document.activeElement, { key: 'j', repeat: true });
  const at = performance.now();
  loads()();
  await settled();
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  await comesTrue(() => {
    expect(onScreen(host).note).toBeUndefined();
    expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
  }, 4_000);
  expect(performance.now() - at).toBeGreaterThan(900);
  reader('keyup');
  // Each time anew.
  act(() => mainAt(R4, FILES));
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R4 });
  pressIn(document.activeElement, { key: 'j', repeat: true });
  act(() => mainAt(R5, FILES));
  await settled();
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  reader('keyup');
});

test('the second for what’s moving is one, whatever files are on their way under it', async () => {
  const files = Array.from({ length: 14 }, (_, at) => versions(`src/${at + 10}.ts`));
  const { host } = await opened(files);
  goTo(20);
  pressIn(document.activeElement, { key: 'j', repeat: true });
  onTestFinished(() => reader('keyup'));
  const timers = vi.spyOn(globalThis, 'setTimeout');
  onTestFinished(() => timers.mockRestore());
  const last = Promise.withResolvers<void>();
  work.texts = (places) => (places.includes(13) ? last.promise : Promise.resolve());
  act(() => mainAt(R5, files));
  await settled();
  goTo(20, 13);
  pressIn(document.activeElement, { key: 'j', repeat: true });
  await settled();
  last.resolve();
  await settled();
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  expect(timers.mock.calls.filter(([, wait]) => wait === 1_000)).toHaveLength(1);
});

test('the note stops saying the push waits for a comment as another is read', async () => {
  const { host } = await opened();
  await commentOn(0, 20);
  type('Why?');
  loads()();
  await noteSays(host, 'r5 waits for your comment');
  act(() => mainAt(R6, null));
  await noteSays(host, undefined);
  act(() => mainAt(R6, FILES));
  await noteSays(host, 'r6 waits for your comment');
  expect(boxes(host)).toMatchObject([{ text: 'Why?' }]);
});

test('a push ready while another tab was on screen waits for the comment all the same', async () => {
  const { host, draw } = await opened();
  await commentOn(0, 20);
  type('Why?');
  const come = loads();
  draw('gone');
  come();
  await settled();
  draw();
  await settled();
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  expect(boxes(host)).toMatchObject([{ text: 'Why?' }]);
});

test('the diff is there again as a push loads after one that couldn’t be read', async () => {
  const { host } = await opened();
  goTo(20);
  act(() => mainAt(R5, null));
  act(() => mainAt(R5, null, { kind: 'local' }));
  await settled();
  expect(host.querySelector('[data-lo-diff]')).toBeNull();
  act(() => mainAt(R6, null));
  await settled();
  expect(onScreen(host)).toMatchObject({ held: true, head: R4, line: 20 });
  act(() => mainAt(R6, FILES));
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R6 });
});

test('what the reader has open is open in the push: a thread’s popover, once it has the thread, and what they opened and closed of the files', async () => {
  const { host } = await opened(FILES, [thread('T1', 20, R4)]);
  const comes = loads();
  act(() => {
    const { view } = drawnFor(TAB.id)!;
    view.fold({ kind: 'header', file: fileAt(1), side: 'new' }, 'toggle');
    view.fold({ kind: 'line', at: lineOn(35) }, 'open');
    view.pinThread('T1', true);
  });
  const { files } = drawnFor(TAB.id)!.view.left();
  expect(files.get(fileAt(1))).toMatchObject({ closed: true });
  expect(files.get(fileAt(0))!.opened.lines).toHaveLength(1);
  const at = document.activeElement?.getAttribute('data-comment');
  expect(at).toBe('T1-C');
  comes();
  // GitHub hasn't said yet where the thread is in it.
  await noteSays(host, 'r5 waits for the open thread');
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  // A press on the button that shows it leaves the thread open, as the push may have it.
  const shows = [...host.querySelectorAll('button')].find((each) =>
    /Show r5/.test(each.textContent),
  );
  for (const each of ['pointerdown', 'pointerup'])
    act(() => void shows!.dispatchEvent(new PointerEvent(each, { bubbles: true })));
  expect(drawnFor(TAB.id)!.view.pinned()).toEqual(['T1']);
  act(() => threadsAre([{ ...thread('T1', 23, R5, R4), originalLine: 20 }]));
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
  const { view } = drawnFor(TAB.id)!;
  expect(view.pinned()).toEqual(['T1']);
  expect(document.activeElement?.getAttribute('data-comment')).toBe(at);
  expect(view.left().files).toEqual(files);
  // Or it comes as the popover closes.
  act(() => mainAt(R6, FILES));
  await noteSays(host, 'r6 waits for the open thread');
  expect(onScreen(host)).toMatchObject({ held: true, head: R5 });
  pressIn(document.activeElement, { key: 'Escape' });
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R6 });
});

test('a peek holds the push back until it closes, or the reader asks for the push', async () => {
  const { host } = await opened();
  goTo(20);
  const comes = loads();
  peekAt(20);
  comes();
  await noteSays(host, 'r5 waits for the open definitions');
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  peekAt(20, false);
  pressIn(document.activeElement, { key: 'Escape' });
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
  peekAt(23);
  act(() => mainAt(R6, FILES));
  await settled();
  expect(onScreen(host)).toMatchObject({ held: true, head: R5 });
  await act(() => refresh());
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R6 });
});

test('the push waits for the lines of the file the reader has gone to', async () => {
  const files = Array.from({ length: 14 }, (_, at) => versions(`src/${at + 10}.ts`));
  const { host } = await opened(files);
  const first = Promise.withResolvers<void>();
  const last = Promise.withResolvers<void>();
  work.texts = (places) => (places.includes(13) ? last : first).promise;
  act(() => mainAt(R5, files));
  // Its first files were chosen by where they were.
  goTo(20, 13);
  first.resolve();
  await settled();
  expect(onScreen(host)).toMatchObject({ held: true, head: R4, line: 20 });
  last.resolve();
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5, line: 20 });
  // Those that are slow to come are waited for no longer than the reader wants.
  const never = Promise.withResolvers<void>();
  onTestFinished(() => never.resolve());
  work.texts = (places) => (places.includes(12) ? never.promise : Promise.resolve());
  act(() => mainAt(R6, files));
  goTo(20, 12);
  await settled();
  expect(onScreen(host)).toMatchObject({ held: true, head: R5 });
  await comesTrue(() => {
    act(() => void refresh());
    expect(onScreen(host)).toMatchObject({ held: false, head: R6 });
  });
});

test('lines selected over several files go across once the push has the lines of each', async () => {
  const files = Array.from({ length: 14 }, (_, at) => versions(`src/${at + 10}.ts`));
  const { host } = await opened(files);
  const last = Promise.withResolvers<void>();
  work.texts = (places) => (places.includes(13) ? last.promise : Promise.resolve());
  goTo(30, 11);
  const selected = {
    pane: 'new',
    // From the last of them up to where the reader is.
    anchor: { file: fileAt(13), side: 'new', line: 5, column: 2 },
    head: { file: fileAt(11), side: 'new', line: 30, column: 0 },
    across: [
      { file: fileAt(11), side: 'new', from: 30, to: 40 },
      { file: fileAt(12), side: 'new', from: 1, to: 40 },
      { file: fileAt(13), side: 'new', from: 1, to: 5 },
    ],
  } as const;
  act(() => expect(drawnFor(TAB.id)!.view.select(selected)).toBe(true));
  const was = drawnFor(TAB.id)!.view.selected();
  act(() => mainAt(R5, files));
  await settled();
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  last.resolve();
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
  expect(drawnFor(TAB.id)!.view.selected()).toEqual(was);
});

test('two comments between the lines go across as they were, with Vim keys on, each in its mode', async () => {
  settingsAre({ 'editor.vim': true, 'comments.threads': 'between' });
  onTestFinished(() => settingsAre({}));
  work.leaves = true;
  const { host } = await opened();
  await commentOn(0, 20);
  type('One.');
  await commentOn(0, 22);
  type('Two.');
  pressIn(document.activeElement, { key: 'Escape' });
  const come = loads();
  moves({ 20: 'One.', 22: 'Two.' }, 'src/a.ts');
  come();
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
  expect(boxes(host)).toEqual([
    { text: 'One.', focused: false },
    { text: 'Two.', focused: true },
  ]);
  // The second was left for normal mode, and the first is still typed in.
  const normal = [...host.querySelectorAll('[data-lo-scope="box"]')].map(
    (box) => box.querySelector('.cm-vimMode') !== null,
  );
  expect(normal).toEqual([false, true]);
});

test('a file on its way into a comment goes into it once the push has taken over', async () => {
  let uploaded!: (outcome: UploadOutcome) => void;
  answers['comments.upload'] = () => new Promise<UploadOutcome>((resolve) => (uploaded = resolve));
  const { host } = await opened();
  await commentOn(1, 20);
  type('Look: ');
  const file = new File([new Uint8Array(PNG)], 'shot.png', { type: 'image/png' });
  paste({ getData: () => '', types: ['Files'], files: [file], items: [] });
  await comesTrue(() =>
    expect(bridge.calls.filter(([channel]) => channel === 'comments.upload')).toHaveLength(1),
  );
  const text = boxes(host)[0]?.text ?? '';
  expect(text).toMatch(/^Look: ./);
  const come = loads();
  moves({ 20: text });
  come();
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
  expect(boxes(host)).toEqual([{ text, focused: true }]);
  uploaded({ kind: 'uploaded', markdown: '![shot](https://example.com/a.png)', viaGh: false });
  await settled();
  expect(boxes(host)).toMatchObject([
    { text: expect.stringContaining('![shot](https://example.com/a.png)') },
  ]);
});

test('push after push while a comment is being written, only the last comes, once it’s closed', async () => {
  const { host } = await opened();
  await commentOn(0, 20);
  type('Why?');
  for (const head of [R5, R6, R7]) {
    act(() => mainAt(head, null));
    act(() => mainAt(head, FILES));
    await settled();
    type(' And?');
    expect(onScreen(host)).toMatchObject({ held: true, head: R4, line: 20 });
  }
  await noteSays(host, 'r7 waits for your comment');
  expect(boxes(host)).toEqual([{ text: 'Why? And? And? And?', focused: true }]);
  pressIn(document.activeElement, { key: 'Escape' });
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R7 });
});

test('a revision asked for by name comes though it waits for a comment, and is said to show once it does', async () => {
  const { host } = await opened();
  await commentOn(0, 20);
  type('Why?');
  const come = loads();
  const first = vi.fn<(head: string | undefined) => void>();
  act(() => void showRevision(TAB.id, R5).then(first));
  await settled();
  // The reader goes on with the comment, so it waits for that.
  act(() => void document.activeElement?.dispatchEvent(new Event(KEY_EVENT, { bubbles: true })));
  come();
  await settled();
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  const again = vi.fn<(head: string | undefined) => void>();
  act(() => void showRevision(TAB.id, R5).then(again));
  expect(again).not.toHaveBeenCalled();
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
  expect(again).toHaveBeenCalledWith(R5);
  // Asked for again meanwhile, the first was given up.
  expect(first).toHaveBeenCalledWith(undefined);
  expect(keptAway.get(TAB.id)).toHaveLength(1);
});

test('a draft closed on a line the push doesn’t have is a kept draft from the frame the push shows in, and opens from the list where it was written', async () => {
  const { host } = await opened();
  await commentOn(0, 20);
  type('Why?');
  pressIn(host.querySelector('[data-lo-scope="box"] .cm-content'), { key: 'Escape' });
  await settled();
  expect(boxes(host)).toEqual([]);
  const counted: [number, string | undefined][] = [];
  onTestFinished(
    keptAway.subscribe(() => counted.push([keptAway.get(TAB.id).length, onScreen(host).head])),
  );
  loads()();
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
  expect(counted).toEqual([[1, R5]]);
  const [kept] = keptAway.get(TAB.id);
  expect(kept?.where).toMatch(/^a\.ts · line 20/);
  act(() => openKeptDraft(TAB.id, kept!.box));
  await settled();
  expect(bridge.calls.findLast(([channel]) => channel === 'revisions.compare')?.[1]).toEqual({
    id: TAB.id,
    from: null,
    to: R4,
  });
  expect(keptAway.get(TAB.id)).toHaveLength(1);
  act(() => mainAt(R4, FILES));
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R4 });
  expect(boxes(host)).toEqual([{ text: 'Why?', focused: true }]);
  expect(counted).toEqual([
    [1, R5],
    [0, R4],
  ]);
});

test('a place of the revision on screen shows there, and the push goes on waiting', async () => {
  const { host } = await opened();
  await commentOn(0, 20);
  type('Why?');
  loads()();
  await settled();
  const goes = (path: string, line: number) => {
    const around = { from: line - 1, lines: AT_R4.slice(line - 2, line + 2) };
    act(() => showPlace(TAB.id, path, line, undefined, 'new', 'go', { commit: R4, around }));
  };
  goes('src/a.ts', 30);
  await settled();
  expect(onScreen(host)).toMatchObject({ held: true, head: R4, line: 30 });
  await act(() => refresh());
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
  // With the push on screen, it's the same code there, three lines down.
  goes('src/a.ts', 25);
  expect(onScreen(host)).toMatchObject({ head: R5, line: 28 });
});

test('a place asked for behind another view shows in the diff it’s of, though a push waits for a comment', async () => {
  const { host, draw } = await opened();
  await commentOn(0, 20);
  type('Why?');
  loads()();
  await settled();
  const from = (line: number, commit?: string) => {
    draw('hidden');
    act(() =>
      showPlace(TAB.id, 'src/a.ts', line, undefined, 'new', 'go', commit ? { commit } : undefined),
    );
    draw();
    return settled();
  };
  await from(30, R4);
  expect(onScreen(host)).toMatchObject({ held: true, head: R4, line: 30 });
  expect(keptAway.get(TAB.id)).toEqual([]);
  // As the overview has it, or a file shown whole: of what comes next.
  await from(25);
  expect(onScreen(host)).toMatchObject({ held: false, head: R5, line: 25 });
  expect(keptAway.get(TAB.id)).toHaveLength(1);
});

test('the diff beside a reading view follows it to the same code, and the push goes on waiting for the comment', async () => {
  const { host } = await opened();
  await commentOn(0, 20);
  type('Why?');
  loads()();
  await settled();
  const follow = (line: number) => {
    act(() => showPlace(TAB.id, 'src/a.ts', line, undefined, 'new', 'follow'));
    return settled();
  };
  // The push's line 33 is line 30 of the one on screen, and its line 2 isn't there.
  for (const line of [33, 2]) {
    await follow(line);
    expect(onScreen(host)).toMatchObject({ held: true, head: R4, line: 30 });
  }
  expect(boxes(host)).toMatchObject([{ text: 'Why?' }]);
});

test('a comment sent goes on holding the push back until GitHub answers, and one refused is in its box again', async () => {
  let answer!: (outcome: SendOutcome) => void;
  answers['comments.send'] = () => new Promise<SendOutcome>((resolve) => (answer = resolve));
  const { host } = await opened();
  await commentOn(0, 20);
  type('Why?');
  loads()();
  await settled();
  pressIn(document.activeElement, { key: 'Enter', ctrlKey: true });
  await comesTrue(() =>
    expect(bridge.calls.some(([channel]) => channel === 'comments.send')).toBe(true),
  );
  expect(boxes(host)).toEqual([]);
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  answer({ kind: 'refused', refusal: { kind: 'notLatest', head: R5 } });
  await settled();
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  expect(boxes(host)).toMatchObject([{ text: 'Why?' }]);
  // Its button shows the push that waits for it.
  const show = [...host.querySelectorAll<HTMLElement>('[data-lo-scope="box"] button')].find(
    (button) => button.textContent === 'Show latest',
  );
  act(() => show?.click());
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
  expect(keptAway.get(TAB.id)).toHaveLength(1);
});

test('a push that can’t be read says so once no comment is being written', async () => {
  const { host } = await opened();
  await commentOn(1, 20);
  type('Why?');
  act(() => mainAt(R5, null));
  act(() => mainAt(R5, null, { kind: 'local' }));
  await settled();
  expect(boxes(host)).toEqual([{ text: 'Why?', focused: true }]);
  await act(() => refresh());
  await settled();
  expect(host.querySelector('[data-lo-diff]')).toBeNull();
  expect(keptAway.get(TAB.id)).toHaveLength(1);
});

test('a push that can’t be read is never said to show, however often it’s asked for', async () => {
  const { host, draw } = await opened();
  await commentOn(1, 20);
  type('Why?');
  act(() => mainAt(R5, null));
  act(() => mainAt(R5, null, { kind: 'local' }));
  await settled();
  const asked = async () => {
    let said: unknown;
    act(
      () =>
        void showRevision(TAB.id, R5).then(
          (head) => (said = head),
          (error: unknown) => (said = error),
        ),
    );
    await settled();
    return said;
  };
  const first = await asked();
  expect(first).toBeInstanceOf(Error);
  // What it says is what the diff's place says.
  expect(host.textContent).toContain(first instanceof Error && first.message);
  expect(await asked()).toEqual(first);
  // From another view it's what main shows.
  draw('hidden');
  expect(await asked()).toBe(R5);
});

test('review threads stay where they are in the diff on screen, and in the push once that’s drawn', async () => {
  const onR4 = [thread('T1', 30, R4, R2)];
  const onR5 = [thread('T1', 33, R5, R2), thread('T2', 2, R5)];
  const { host } = await opened(FILES, onR4);
  expect(shownAt(TAB.id, 'T1')).toEqual(lineOn(30));
  const come = loads();
  // GitHub has moved it on to the push, whose diff isn't in.
  act(() => threadsAre(onR5));
  expect(shownAt(TAB.id, 'T1')).toEqual(lineOn(30));
  expect(shownAt(TAB.id, 'T2')).toBeUndefined();
  expect(writingDiff(TAB.id)).toMatchObject({ held: true });
  expect(writingDiff(TAB.id)?.drawn().at).toBe(R4);
  const taken = drawnUnseen();
  come();
  await taken;
  // Both are on the page, the push's unseen, and it's the one in front, whichever hears of threads.
  expect(host.querySelectorAll('[data-lo-diff] > div')).toHaveLength(2);
  act(() => threadsAre(onR5.map((row) => ({ ...row, resolved: true }))));
  expect(shownAt(TAB.id, 'T1')).toEqual(lineOn(33));
  expect(shownAt(TAB.id, 'T2')).toEqual(lineOn(2));
  expect(writingDiff(TAB.id)).toMatchObject({ held: false });
  expect(writingDiff(TAB.id)?.drawn().at).toBe(R5);
  // A reply asked for by then is written there, with focus at once.
  act(() => reply(TAB, { kind: 'thread', thread: 'T2' }));
  expect(host.querySelector('.opacity-0')?.contains(document.activeElement)).toBe(true);
  type('Done');
  await settled();
  expect(boxes(host)).toEqual([{ text: 'Done', focused: true }]);
});

test('the diff is said to be drawn once it’s of what the tab compares, not as one that gives way', async () => {
  const drawn: (string | undefined)[] = [];
  const shown: (string | undefined)[] = [];
  onTestFinished(onDiffDrawn((tab) => drawn.push(headOnScreen(tab))));
  onTestFinished(onDiffShown((tab) => shown.push(headOnScreen(tab))));
  const { draw } = await opened();
  expect(drawn).toEqual([R4]);
  // Another view and back, as main is on the push and the diff hasn't heard yet, and once it has.
  act(() => loadedAt(R5));
  draw('hidden');
  draw();
  const come = loads();
  draw('hidden');
  draw();
  await settled();
  expect(shown).toEqual([R4, R4, R4]);
  expect(drawn).toEqual([R4]);
  come();
  await settled();
  expect(drawn).toEqual([R4, R5]);
});

test.each([
  [
    'a thread',
    () => {
      showThread(TAB.id, 'T2');
    },
  ],
  ['a place', () => wantPlace(TAB.id, { kind: 'line', at: lineOn(2) }, drawnName(R4, null))],
])('%s only the push has doesn’t wait for the comment that the push waits for', async (_, ask) => {
  const { host } = await opened();
  act(() => threadsAre([thread('T2', 2, R5)]));
  await commentOn(0, 20);
  type('Why?');
  loads()();
  await settled();
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  act(ask);
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
  expect(keptAway.get(TAB.id)).toHaveLength(1);
});

/** The file asked for whole: the one at `text`, as `version` has it. */
interface Asked {
  text: string;
  version: Version;
}

/** Asks for `version` of the file at `text` whole, its line 20 marked. */
function asksWhole({ text = 'src/a.ts', version = 'new' }: Partial<Asked> = {}): void {
  const path = { text };
  const marked = { from: 20, to: 20 };
  openWhole(TAB.id, { key: fileKey(path), path, version, marked, focus: true });
}

/** Main says the local copy has r4, whose changes start at `mergeBase`. */
function localAt(mergeBase: string): void {
  showLocal({
    id: TAB.id,
    state: { kind: 'ready', head: R4, base: START, mergeBase, offline: false, folder: '/lo' },
  });
}

/** A file whole at r4, as {@link asksWhole} asks for it, on screen, the cursor on line 20 of it. */
async function openedWhole(file: Partial<Asked> = {}) {
  showTabs({ tabs: [TAB], active: TAB.id });
  act(() => mainAt(R4, FILES));
  asksWhole(file);
  setViewsShown(TAB.id, [WHOLE_VIEW]);
  // The middle of the window, where focus waits for a view with nothing to take it yet.
  const host = document.createElement('main');
  host.setAttribute('data-lo-middle', '');
  host.tabIndex = -1;
  document.body.append(host);
  const root = createRoot(host);
  /** Draws it on screen, or behind the diff, or, with another tab on screen, nothing. */
  const draw = (isGone = false, shown = true) =>
    act(() =>
      root.render(
        <Slots views={featureViews()}>{!isGone && <WholeFile tab={TAB} shown={shown} />}</Slots>,
      ),
    );
  draw();
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  await settled();
  if (wholeDrawn(TAB.id)?.view()) wholeAt(20);
  return { host, draw };
}

/** The whole file on screen, as its view has it. */
function whole() {
  return wholeDrawn(TAB.id)!.view()!;
}

/** Puts the cursor on line `line` of the file shown whole. */
function wholeAt(line: number): void {
  const { id, version } = wholeOpened.get(TAB.id)!;
  act(() => {
    whole().reveal({ kind: 'line', at: { file: id, side: version, line } });
    whole().focus();
  });
}

/** The link `yl` copies at the cursor in the file shown whole. */
async function linkCopied(): Promise<string> {
  bridge.calls.length = 0;
  act(() => void runControl('diff.copyLink', whole().keyState().target));
  await settled();
  const [, input] = bridge.calls.findLast(([name]) => name === 'tab.copy')!;
  return tabs.requests.copy.input.parse(input).text;
}

/** What's on screen of the file shown whole at `host`. */
function wholeOnScreen(host: HTMLElement) {
  const { target } = whole().keyState();
  const line = target.kind !== 'line' ? 1 : 'line' in target.at ? target.at.line : target.at.to;
  const { id, version } = wholeOpened.get(TAB.id)!;
  const at = { file: id, side: version, line } as const;
  const marked = [...host.querySelectorAll('.lo-line-marked')];
  return {
    commit: /at (\w{7})/.exec(host.textContent)?.[1],
    tag: /Changed|Unchanged|Before changes/.exec(host.textContent)?.[0],
    line,
    asks: codeViews(TAB.id).fileAt(at)?.commit,
    marked: marked.map((each) => each.textContent),
    note: host.querySelector('[role="status"]')?.textContent || undefined,
  };
}

test('a file shown whole goes on while it’s read at a push, and changes in place, where the reader is by then', async () => {
  const { host, draw } = await openedWhole();
  const { promise, resolve } = Promise.withResolvers<void>();
  work.whole = promise;
  const code = document.activeElement;
  expect(code?.closest('.lo-fileview')).not.toBeNull();
  const { id } = wholeOpened.get(TAB.id)!;
  const hintOn = (line: number) =>
    ({ kind: 'hint', at: { file: id, side: 'new', line }, label: `hint ${line}` }) as const;
  act(() => hintsShown.update(TAB.id, (all) => ({ ...all, file: [hintOn(22), hintOn(23)] })));
  act(() => mainAt(R7, null));
  await settled();
  expect(wholeOnScreen(host).tag).toBe('Changed');
  // Its link too is to the line as it's on screen, which is another in the push.
  expect(await linkCopied()).toMatch(new RegExp(`/files/${R4}#diff-\\w+R20$`));
  act(() => mainAt(R7, FILES));
  await settled();
  const r4 = {
    commit: R4.slice(0, 7),
    tag: 'Changed',
    asks: R4,
    marked: ['line 20, changed'],
    note: undefined,
  };
  expect(wholeOnScreen(host)).toEqual({ ...r4, line: 20 });
  // The reader goes on in it.
  wholeAt(30);
  pressIn(code, { key: '2' });
  resolve();
  await settled();
  const r7 = { ...r4, commit: R7.slice(0, 7), asks: R7 };
  expect(wholeOnScreen(host)).toEqual({ ...r7, line: 33 });
  expect(await linkCopied()).toMatch(/\/files#diff-\w+R33$/);
  expect(wholeOpened.get(TAB.id)?.marked).toEqual({ from: 23, to: 23 });
  // Line 22 is another now.
  expect(hintsShown.get(TAB.id).file).toEqual([{ ...hintOn(23), at: hintOn(26).at }]);
  // The same editor, its focus never lost.
  expect(document.activeElement).toBe(code);
  // Its tab back on screen, it's where the reader was, by the lines it has now.
  draw(true);
  draw();
  await settled();
  expect(wholeOnScreen(host)).toMatchObject({ commit: R7.slice(0, 7), line: 33 });
});

test('a push the pull request goes back from as a file shown whole is read at it changes nothing there', async () => {
  const { host } = await openedWhole();
  const was = wholeOnScreen(host);
  const [code, drawn] = [document.activeElement, whole()];
  const setFile = vi.spyOn(drawn, 'setFile');
  const { promise, resolve } = Promise.withResolvers<void>();
  work.whole = promise;
  act(() => mainAt(R5, FILES));
  await settled();
  act(() => mainAt(R4, FILES));
  resolve();
  await settled();
  expect(wholeOnScreen(host)).toEqual(was);
  expect(whole()).toBe(drawn);
  expect(setFile).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(code);
});

test('a file shown whole is read again once the local copy has it, and as it’s asked for once that failed', async () => {
  work.gone = 'waiting';
  const { host } = await openedWhole();
  expect(wholeDrawn(TAB.id)?.view()).toBeUndefined();
  work.gone = 'failed';
  act(() => localAt(START));
  await settled();
  expect(host.textContent).toContain('Can’t show this file');
  work.gone = undefined;
  act(() => asksWhole());
  await settled();
  expect(wholeOnScreen(host)).toMatchObject({ commit: R4.slice(0, 7) });
});

test('a large file the reader loaded whole loads at the push too', async () => {
  work.large = true;
  const { host } = await openedWhole();
  const { id } = wholeOpened.get(TAB.id)!;
  act(() => void runControl('diff.loadWhole', { kind: 'header', file: id, side: 'new' }));
  await settled();
  expect(wholeOnScreen(host).commit).toBe(R4.slice(0, 7));
  wholeAt(30);
  act(() => mainAt(R5, FILES));
  await settled();
  expect(wholeOnScreen(host)).toMatchObject({ commit: R5.slice(0, 7), line: 33 });
});

test('a second large file asks before it loads, though the reader had the first load', async () => {
  work.large = true;
  const { host } = await openedWhole();
  const { id } = wholeOpened.get(TAB.id)!;
  act(() => void runControl('diff.loadWhole', { kind: 'header', file: id, side: 'new' }));
  await settled();
  expect(host.querySelector('.lo-fileview')).not.toBeNull();
  act(() => asksWhole({ text: 'src/b.ts' }));
  await settled();
  expect(host.querySelector('.lo-fileview')).toBeNull();
  expect(host.textContent).toContain('MB file');
});

test('a push while a file shown whole is behind the diff is there as it’s back, whatever was selected', async () => {
  const { host, draw } = await openedWhole();
  wholeAt(22);
  pressIn(document.activeElement, { key: 'ArrowDown', shiftKey: true });
  draw(false, false);
  act(() => mainAt(R7, FILES));
  await settled();
  draw();
  expect(wholeOnScreen(host)).toMatchObject({ commit: R7.slice(0, 7), note: undefined });
});

test('a push that drops a file shown whole waits for what’s selected there, the bar saying what it is to the push on screen', async () => {
  const { host } = await openedWhole();
  wholeAt(22);
  pressIn(document.activeElement, { key: 'ArrowDown', shiftKey: true });
  const { target } = whole().keyState();
  work.gone = 'missing';
  act(() => mainAt(R7, FILES.slice(1)));
  await noteSaysIn(host, 'r7 waits for your selection');
  expect(wholeOnScreen(host)).toMatchObject({ commit: R4.slice(0, 7), tag: 'Changed' });
  expect(await linkCopied()).toContain(`/files/${R4}#diff-`);
  expect(whole().keyState().target).toEqual(target);
  await act(() => refresh());
  await settled();
  // The bar is at the push now, and says nothing of what a file that isn't there is to it.
  expect(host.textContent).toContain(`at ${R7.slice(0, 7)}`);
  expect(host.textContent).toContain('It isn’t in this revision.');
  expect(host.textContent).not.toMatch(/Changed|Unchanged|Before changes/);
});

/** Has lines `from` to `to` of the file shown whole marked. */
function marksLines(from: number, to: number): void {
  act(() => wholeOpened.update(TAB.id, (open) => open && { ...open, marked: { from, to } }));
}

test('lines marked in a file shown whole go on where the push has them all, and go where it rewrote one of them', async () => {
  const { host } = await openedWhole();
  marksLines(19, 21);
  act(() => mainAt(R7, FILES));
  await settled();
  expect(wholeOnScreen(host).marked).toEqual(['line 19', 'line 20, changed', 'line 21']);
  // Line 22, which r7 rewrote, is line 25 there.
  marksLines(23, 25);
  act(() => mainAt(R4, FILES));
  await settled();
  expect(wholeOnScreen(host).marked).toEqual([]);
});

test('a file shown whole has its inline hints at the push from the first, before the reader’s next input', async () => {
  const { host } = await openedWhole();
  const { id } = wholeOpened.get(TAB.id)!;
  const hint = { kind: 'hint', at: { file: id, side: 'new', line: 23 }, label: 'a hint' } as const;
  act(() => hintsShown.update(TAB.id, (all) => ({ ...all, file: [hint] })));
  const hinted = () => [...host.querySelectorAll('.lo-inlay')].map((each) => each.textContent);
  expect(hinted()).toEqual(['a hint']);
  // On screen, one that comes later waits for that.
  Object.defineProperty(host.querySelector('.lo-fileview'), 'clientHeight', { value: 600 });
  act(() => mainAt(R7, FILES));
  await settled();
  expect(wholeOnScreen(host).commit).toBe(R7.slice(0, 7));
  expect(hinted()).toEqual(['a hint']);
});

test('a file shown whole as the base has it is said to be at that commit until it’s read at another', async () => {
  showTabs({ tabs: [TAB], active: TAB.id });
  localAt(START);
  const { host } = await openedWhole({ version: 'old' });
  const old = { tag: 'Before changes', note: undefined, line: 20 };
  expect(wholeOnScreen(host)).toMatchObject({ ...old, commit: START.slice(0, 7), asks: START });
  const { promise, resolve } = Promise.withResolvers<void>();
  work.whole = promise;
  act(() => {
    localAt(OTHER_START);
    mainAt(R5, FILES, null, OTHER_START);
  });
  await settled();
  expect(wholeOnScreen(host)).toMatchObject({ ...old, commit: START.slice(0, 7), asks: START });
  resolve();
  await settled();
  const moved = { commit: OTHER_START.slice(0, 7), asks: OTHER_START };
  expect(wholeOnScreen(host)).toMatchObject({ ...old, ...moved });
});

test('a link to a file shown whole is to the push it’s at, which its bar says is being read anew once that’s slow', async () => {
  const { host } = await openedWhole({ text: 'src/z.ts' });
  expect(wholeOnScreen(host)).toMatchObject({ tag: 'Unchanged' });
  const { promise, resolve } = Promise.withResolvers<void>();
  work.whole = promise;
  act(() => mainAt(R5, FILES));
  await settled();
  expect(await linkCopied()).toContain(`/blob/${R4}/src/z.ts`);
  const spins = () => host.querySelector('.spinner') !== null;
  expect(spins()).toBe(false);
  await comesTrue(() => expect(spins()).toBe(true));
  resolve();
  await settled();
  expect(spins()).toBe(false);
  expect(await linkCopied()).toContain(`/blob/${R5}/src/z.ts`);
  // Nothing's on its way where there's no local copy to read it from.
  work.gone = 'waiting';
  act(() => showLocal({ id: TAB.id, state: { kind: 'failed', failure: 'network' } }));
  act(() => mainAt(R7, FILES));
  await act(() => new Promise((late) => setTimeout(late, LOADING_DELAY_MS + 50)));
  expect(spins()).toBe(false);
});

test('what the reader has selected in a file shown whole, or a peek there, holds the push back only where that changes the file', async () => {
  const { host } = await openedWhole();
  wholeAt(22);
  pressIn(document.activeElement, { key: 'ArrowDown', shiftKey: true });
  act(() => mainAt(R7, FILES));
  await noteSaysIn(host, 'r7 waits for your selection');
  expect(wholeOnScreen(host).commit).toBe(R4.slice(0, 7));
  await act(() => refresh());
  await settled();
  expect(wholeOnScreen(host)).toMatchObject({ commit: R7.slice(0, 7), note: undefined });
  // It's in already: GitHub needn't answer first.
  expect(bridge.calls.map(([name]) => name)).not.toContain('tab.refresh');

  const { id } = wholeOpened.get(TAB.id)!;
  const peek = {
    label: 'Definitions of line',
    answers: [{ path: 'src/b.ts', line: 1, source: 'syntax' as const }],
    shown: 0,
    code: { first: 1, lines: ['line 1'] },
  };
  act(() => void whole().peek({ file: id, side: 'new', line: 8 }, peek));
  act(() => mainAt(R5, FILES));
  await noteSaysIn(host, 'r5 waits for the open definitions');
  act(() => void whole().peek({ file: id, side: 'new', line: 8 }, undefined));
  pressIn(document.activeElement, { key: 'Escape' });
  await settled();
  expect(wholeOnScreen(host)).toMatchObject({ commit: R5.slice(0, 7), note: undefined });
});

test('what’s selected in a file shown whole goes on on its lines where the push has them as they were', async () => {
  const { host } = await openedWhole();
  wholeAt(25);
  pressIn(document.activeElement, { key: 'ArrowDown', shiftKey: true });
  const { line } = wholeOnScreen(host);
  act(() => mainAt(R7, FILES));
  await settled();
  expect(wholeOnScreen(host)).toMatchObject({ commit: R7.slice(0, 7), note: undefined });
  expect(whole().keyState().target).toMatchObject({ at: { from: 28, to: line + 3 } });
});

test('a press in a file shown whole, or what’s open over it, holds the push back until it’s over, unless it’s asked for there', async () => {
  const { host } = await openedWhole();
  reader('pointerdown');
  act(() => mainAt(R5, FILES));
  await noteSaysIn(host, 'r5 is ready');
  expect(wholeOnScreen(host).commit).toBe(R4.slice(0, 7));
  reader('pointerup');
  await comesTrue(() => expect(wholeOnScreen(host).commit).toBe(R5.slice(0, 7)));

  const dialog = document.createElement('div');
  dialog.setAttribute('data-lo-over', '');
  document.body.append(dialog);
  onTestFinished(() => dialog.remove());
  act(() => mainAt(R7, FILES));
  await noteSaysIn(host, 'r7 is ready');
  dialog.remove();
  await comesTrue(() => expect(wholeOnScreen(host).commit).toBe(R7.slice(0, 7)));

  wholeAt(25);
  pressIn(document.activeElement, { key: 'ArrowDown', shiftKey: true });
  document.body.append(dialog);
  act(() => showNow(TAB.id, R4));
  act(() => mainAt(R4, FILES));
  await settled();
  expect(wholeOnScreen(host)).toMatchObject({ commit: R4.slice(0, 7), note: undefined });
});

test('in a file shown whole too, a part of a line holds it only while it can be seen, and a press on the bar goes back to lines', async () => {
  const { host } = await openedWhole();
  const code = document.activeElement;
  const scroll = scrolling(whole());
  wholeAt(22);
  pressIn(code, { key: 'ArrowRight', shiftKey: true });
  act(() => mainAt(R7, FILES));
  await noteSaysIn(host, 'r7 waits for your selection');
  scroll.away();
  await vi.waitFor(() => expect(wholeOnScreen(host).commit).toBe(R7.slice(0, 7)));

  wholeAt(25);
  pressIn(code, { key: 'ArrowDown', shiftKey: true });
  scroll.away();
  act(() => mainAt(R4, FILES));
  await noteSaysIn(host, 'r4 waits for your selection');
  pressesBack(host);
  expect(scroll.isAway()).toBe(false);
  expect(document.activeElement).toBe(code);
  expect(wholeOnScreen(host)).toMatchObject({
    commit: R7.slice(0, 7),
    note: 'r4 waits for your selection',
  });
});

test('what’s selected in a file shown whole before a push is asked for doesn’t hold it, and what’s selected since does', async () => {
  const { host } = await openedWhole();
  const code = document.activeElement;
  wholeAt(22);
  pressIn(code, { key: 'ArrowDown', shiftKey: true });
  act(() => asksForDiff(TAB.id));
  act(() => mainAt(R7, FILES));
  await settled();
  expect(wholeOnScreen(host)).toMatchObject({ commit: R7.slice(0, 7), note: undefined });
  wholeAt(25);
  act(() => asksForDiff(TAB.id));
  pressIn(code, { key: 'ArrowDown', shiftKey: true });
  act(() => mainAt(R4, FILES));
  await noteSaysIn(host, 'r4 waits for your selection');
});

/** Once the bar over the whole file at `host` says `text`. */
async function noteSaysIn(host: HTMLElement, text: string): Promise<void> {
  for (let time = 0; time < 20 && wholeOnScreen(host).note !== text; time++) await settled();
  expect(wholeOnScreen(host).note).toBe(text);
}

/** Asks for line `line` of the file shown whole as `of` has it, marked, by a `go` or a `follow`. */
function asksLine(line: number, of: string, how: 'go' | 'follow' = 'go'): void {
  const { id, key, path } = wholeOpened.get(TAB.id)!;
  const lines = work.says?.[of] ?? (of === R4 ? AT_R4 : AT_R7);
  const ask = {
    key,
    path,
    version: 'new',
    at: { kind: 'line', at: { file: id, side: 'new', line } },
    near: nearby(lines, line),
    of,
    marked: { from: line, to: line },
    focus: how === 'go',
  } as const;
  act(() => openWhole(TAB.id, ask, how));
}

test('a file shown whole from the diff is asked for at a line of the revision the diff shows, whatever’s next', async () => {
  await opened();
  loads();
  await settled();
  goTo(30);
  act(() => void runControl('diff.wholeFile', drawnFor(TAB.id)!.view.keyState().target));
  const { ask } = wholeOpened.get(TAB.id)!;
  expect(ask).toMatchObject({ of: R4, at: { at: { side: 'new', line: 30 } }, focus: true });
});

test.each([
  ['gone to', 'go'],
  ['followed', 'follow'],
] as const)(
  'a line only the push has, %s while a file shown whole is read at it, is there once that’s in, and not looked for by its number before',
  async (_, how) => {
    const { host } = await openedWhole();
    const code = document.activeElement;
    const { promise, resolve } = Promise.withResolvers<void>();
    work.whole = promise;
    act(() => mainAt(R7, FILES));
    // Line 22 as the push rewrote it, which is line 25 there.
    asksLine(25, R7, how);
    await settled();
    const before = { commit: R4.slice(0, 7), line: 20, marked: [], note: undefined };
    expect(wholeOnScreen(host)).toMatchObject(before);
    // The keys are the code's meanwhile too.
    expect(document.activeElement).toBe(code);
    resolve();
    await settled();
    const there = { commit: R7.slice(0, 7), line: 25, marked: ['line 22, rewritten'] };
    expect(wholeOnScreen(host)).toMatchObject({ ...there, note: undefined });
    expect(document.activeElement).toBe(code);
  },
);

/** What the reader may go on with in the file on screen, and where they are in the push then. */
const goesOn = {
  'a click': [
    () => {
      reader('pointerdown');
      wholeAt(14);
      reader('pointerup');
    },
    17,
  ],
  'a key': [() => pressIn(document.activeElement, { key: 'ArrowRight' }), 23],
  'the wheel': [() => reader('wheel'), 23],
} as const;

test.each(Object.entries(goesOn))(
  'a line only the push has is asked for no more once the reader goes on by %s, and they stay where they are',
  async (_, [does, line]) => {
    const { host } = await openedWhole();
    const { promise, resolve } = Promise.withResolvers<void>();
    work.whole = promise;
    act(() => mainAt(R7, FILES));
    asksLine(25, R7);
    await settled();
    does();
    resolve();
    await comesTrue(() => expect(wholeOnScreen(host).commit).toBe(R7.slice(0, 7)));
    expect(wholeOnScreen(host)).toMatchObject({ line, marked: [], note: undefined });
  },
);

test('a file asked for whole as the reader goes on from another shows, whatever that waited for', async () => {
  await openedWhole();
  work.whole = new Promise(() => {});
  act(() => mainAt(R7, FILES));
  asksLine(25, R7);
  await settled();
  // Before React has drawn it.
  act(() => {
    asksWhole({ text: 'src/b.ts' });
    reader('wheel');
  });
  expect(wholeOpened.get(TAB.id)?.path.text).toBe('src/b.ts');
});

test('what’s selected once a line only the push has is asked for holds the push back', async () => {
  const { host } = await openedWhole();
  const { promise, resolve } = Promise.withResolvers<void>();
  work.whole = promise;
  act(() => mainAt(R7, FILES));
  asksLine(25, R7);
  await settled();
  wholeAt(21);
  pressIn(document.activeElement, { key: 'ArrowDown', shiftKey: true });
  const { target } = whole().keyState();
  resolve();
  await noteSaysIn(host, 'r7 waits for your selection');
  expect(whole().keyState().target).toEqual(target);
});

test('what the reader types in a field stays there, whatever comes of a line only the push has', async () => {
  const { host } = await openedWhole();
  const { promise, resolve } = Promise.withResolvers<void>();
  work.whole = promise;
  act(() => mainAt(R7, FILES));
  asksLine(25, R7);
  await settled();
  const field = document.createElement('input');
  document.body.append(field);
  onTestFinished(() => field.remove());
  const types = (text: string) => {
    for (const key of text) {
      pressIn(document.activeElement, { key });
      if (document.activeElement === field) field.value += key;
    }
  };
  field.focus();
  types('abc');
  resolve();
  await settled();
  types('def');
  expect(field.value).toBe('abcdef');
  expect(wholeOnScreen(host)).toMatchObject({ commit: R7.slice(0, 7), line: 23, marked: [] });
});

test.each([
  ['the palette', openPalette],
  ['a menu', () => openMenu(whole().keyState().target, { x: 1, y: 1 }, true)],
])(
  '%s, open as a line only the push has is asked for, has the keys until it closes',
  async (_, opens) => {
    const { host } = await openedWhole();
    over(
      <>
        <Menus />
        <Overlays />
      </>,
    );
    const { promise, resolve } = Promise.withResolvers<void>();
    work.whole = promise;
    act(() => mainAt(R7, FILES));
    asksLine(25, R7);
    await settled();
    // As from the app's menu, which no key or click in the window opens.
    act(opens);
    await settled();
    const front = document.activeElement;
    expect(front?.closest('[data-lo-over]')).not.toBeNull();
    resolve();
    await noteSaysIn(host, 'r7 is ready');
    expect(document.activeElement).toBe(front);
    pressIn(front, { key: 'Escape' });
    await comesTrue(() => expect(wholeOnScreen(host).commit).toBe(R7.slice(0, 7)));
    expect(wholeOnScreen(host).line).toBe(23);
  },
);

/** Files where the push adds a line, on `line` of it, with the code of `was`, another, before it. */
const TWINS = {
  'a line of a function it adds': {
    before: ['function one() {', '  return null;', '}', 'function two() {', '  return 2;', '}'],
    adds: ['function three() {', '  return null;', '}'],
    was: 2,
    line: 8,
  },
  'a row it adds to a table': {
    before: ['const rows = [', '  [0, 1],', '  [1, 0],', '  [0, 1],'],
    adds: ['  [1, 0],'],
    was: 3,
    line: 5,
  },
};

/** A file whole at r4, asked for at a line r7 adds, with the code of one before it, and r7's way in. */
async function openedAtTwin({ before, adds, line }: (typeof TWINS)[keyof typeof TWINS]) {
  work.says = { [R4]: [...before, ...OLD], [R7]: [...before, ...adds, ...OLD] };
  const { host } = await openedWhole();
  const { promise, resolve } = Promise.withResolvers<void>();
  work.whole = promise;
  act(() => mainAt(R7, FILES));
  asksLine(line, R7);
  await settled();
  return { host, comes: resolve };
}

test.each(Object.entries(TWINS))(
  '%s, taken for another that says the same, is gone to itself once the push is in',
  async (_, twin) => {
    const { host, comes } = await openedAtTwin(twin);
    const code = twin.adds[twin.line - twin.before.length - 1];
    const there = { marked: [code], note: undefined };
    expect(wholeOnScreen(host)).toMatchObject({
      ...there,
      commit: R4.slice(0, 7),
      line: twin.was,
    });
    comes();
    await settled();
    expect(wholeOnScreen(host)).toMatchObject({
      ...there,
      commit: R7.slice(0, 7),
      line: twin.line,
    });
    expect(whole().keyState().target).toMatchObject({ at: { line: twin.line } });
  },
);

test.each([
  ['the wheel', () => reader('wheel')],
  [
    'keys that end where they began',
    () => {
      pressIn(document.activeElement, { key: 'ArrowRight' });
      pressIn(document.activeElement, { key: 'ArrowLeft' });
    },
  ],
])(
  'a line the reader has gone on from by %s stays the one they’re on, and marked, whichever they asked for',
  async (_, goes) => {
    const twin = TWINS['a line of a function it adds'];
    const { host, comes } = await openedAtTwin(twin);
    goes();
    comes();
    await settled();
    expect(wholeOnScreen(host)).toMatchObject({
      commit: R7.slice(0, 7),
      line: twin.was,
      marked: ['  return null;'],
    });
  },
);

test('a line only the push has, asked for while a selection holds it back, has it come: but not by a follow, which leaves the reader where they are', async () => {
  const { host } = await openedWhole();
  const code = document.activeElement;
  wholeAt(22);
  pressIn(code, { key: 'ArrowDown', shiftKey: true });
  act(() => mainAt(R7, FILES));
  const held = 'r7 waits for your selection';
  await noteSaysIn(host, held);
  const before = wholeOnScreen(host);
  asksLine(25, R7, 'follow');
  await settled();
  expect(wholeOnScreen(host)).toEqual({ ...before, marked: [] });
  asksLine(25, R7);
  await settled();
  const there = { commit: R7.slice(0, 7), line: 25, marked: ['line 22, rewritten'] };
  expect(wholeOnScreen(host)).toMatchObject({ ...there, note: undefined });
});

test.each([
  ['as it’s on screen', R4, 12],
  ['as the push has it, which left it alone', R7, 15],
])(
  'a line of a file shown whole, %s, is gone to at once, and goes on with the push',
  async (_, of, line) => {
    const { host } = await openedWhole();
    const { promise, resolve } = Promise.withResolvers<void>();
    work.whole = promise;
    act(() => mainAt(R7, FILES));
    asksLine(line, of);
    const there = { marked: ['line 12'], note: undefined };
    expect(wholeOnScreen(host)).toMatchObject({ ...there, commit: R4.slice(0, 7), line: 12 });
    // The push moves nothing on screen: the reader is at it already.
    const goes = vi.spyOn(whole(), 'reveal');
    resolve();
    await settled();
    expect(goes).not.toHaveBeenCalled();
    expect(wholeOnScreen(host)).toMatchObject({ ...there, commit: R7.slice(0, 7), line: 15 });
  },
);

test.each([
  ['it can’t be read', 'failed', () => {}],
  [
    'there’s no local copy to read it from',
    'waiting',
    () => showLocal({ id: TAB.id, state: { kind: 'failed', failure: 'network' } }),
  ],
] as const)(
  'a line only the push has, asked for in a file shown whole where %s, says so in place of the file',
  async (_, gone, main) => {
    const { host } = await openedWhole();
    work.gone = gone;
    act(() => {
      main();
      mainAt(R7, FILES);
    });
    asksLine(25, R7);
    await settled();
    expect(host.textContent).toContain('Can’t show this file');
    expect(host.textContent).not.toContain('line 20, changed');
  },
);

test('without a local copy, what a file shown whole says takes the keys once, and the line asked for is gone to when there is one', async () => {
  const { host, draw } = await openedWhole();
  work.gone = 'waiting';
  act(() => {
    showLocal({ id: TAB.id, state: { kind: 'failed', failure: 'network' } });
    mainAt(R7, FILES);
  });
  asksLine(25, R7);
  await settled();
  expect(host.textContent).toContain('The local copy can’t be used.');
  const view = host.querySelector('[data-lo-scope="file"]');
  expect(document.activeElement).toBe(view);
  pressIn(view, { key: 'y' });
  pressIn(view, { key: 'p' });
  await settled();
  expect(bridge.calls.map(([name]) => name)).toContain('tab.copy');

  // The reader goes elsewhere, and to the diff and back.
  const elsewhere = document.createElement('button');
  host.append(elsewhere);
  elsewhere.focus();
  draw(false, false);
  draw();
  await settled();
  expect(document.activeElement).toBe(elsewhere);
  work.gone = undefined;
  const ready = { base: START, mergeBase: START, offline: false, folder: '/lo' };
  act(() => showLocal({ id: TAB.id, state: { kind: 'ready', head: R7, ...ready } }));
  await settled();
  const there = { commit: R7.slice(0, 7), line: 25, marked: ['line 22, rewritten'] };
  expect(wholeOnScreen(host)).toMatchObject(there);
  expect(document.activeElement).toBe(elsewhere);
});

test('a push that leaves a file shown whole alone is at once what it’s at, whatever the reader has selected', async () => {
  const { host } = await openedWhole();
  pressIn(document.activeElement, { key: 'ArrowDown', shiftKey: true });
  const { target } = whole().keyState();
  expect(target).toMatchObject({ at: { from: 20 } });
  work.leaves = true;
  act(() => mainAt(R6, FILES));
  await settled();
  expect(wholeOnScreen(host)).toMatchObject({ commit: R6.slice(0, 7), asks: R6 });
  expect(whole().keyState().target).toEqual(target);
});

test('in a file closed around the cursor, keys act on its header, not on the line out of sight', async () => {
  const { host } = await opened();
  const listed = FILES.map(({ path }) => ({ path: path.text, viewed: 'unviewed' as const }));
  act(() => showFiles({ id: TAB.id, files: listed, total: listed.length }));
  goTo(20);
  await commentOn(0, 20);
  type('Later');
  pressIn(document.activeElement, { key: 'Escape' });
  await settled();
  const press = async (...keys: string[]) => {
    bridge.calls.length = 0;
    for (const key of keys) pressIn(document.activeElement, { key });
    await settled();
    return bridge.calls.map(([name]) => name);
  };
  await press('z', 'a');
  expect(drawnFor(TAB.id)!.view.keyState().target).toMatchObject({ kind: 'header' });
  expect(await press('y', 'y')).not.toContain('tab.copy');
  // `⏎` opens the file, and its draft stays closed: a click on its mark in the header opens that.
  await press('Enter');
  expect(boxes(host)).toEqual([]);
  // Open again, they act on the line it was on all along.
  expect(onScreen(host).line).toBe(20);
  expect(await press('y', 'y')).toContain('tab.copy');
  await press('z', 'a');
  await press('c');
  expect(host.querySelector('[data-lo-scope="box"]')?.textContent).toContain('File');
  await press('Escape');
  expect(await press('e')).toContain('revisions.markViewed');
});
