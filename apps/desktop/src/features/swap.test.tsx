// @vitest-environment jsdom
// A newer push loaded under the reader, with the diff, the tree, the revisions and the comments as
// they are in the window: the diff on screen goes on taking everything until the next takes its
// place, all at once, where the reader is by then, and a comment being written goes on in it, or
// holds it back.

import { diffText } from '@lo/diff';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import { startCommands } from '../window/commands/index.ts';
import { featureViews } from '../window/features.ts';
import { Slots } from '../window/slots.tsx';
import { installBridge } from '../window/test/bridge.ts';
import type { DraftPlaceRow, ThreadRow } from './comments/contract.ts';
import { reply } from './comments/window/acts.ts';
import { comment, keptAway } from './comments/window/boxes.ts';
import comments from './comments/window/index.ts';
import { shownAt } from './comments/window/threads.ts';
import { contract, type DiffState, type FileText, type FileVersions } from './diff/contract.ts';
import type { FileJob, FileResult } from './diff/jobs.ts';
import { Diff } from './diff/window/Diff.tsx';
import diff from './diff/window/index.ts';
import type * as DiffMain from './diff/window/main.ts';
import { onDiffDrawn, onDiffShown, showThread, writingDiff } from './diff/window/shared.ts';
import { drawnFor, onDrawn } from './diff/window/tabs.ts';
import { drawnName, wantPlace } from './diff/window/wanted.ts';
import { DIFF_VIEW } from './diff/window/whole.ts';
import revisions from './revisions/window/index.ts';
import { headOnScreen } from './revisions/window/shared.ts';
import { refresh } from './tab/window/refresh.ts';
import { type PullTab, setViewsShown } from './tab/window/shared.ts';
import { showPull, showTabs } from './tab/window/store.ts';
import tree from './tree/window/index.ts';

const R4 = 'a'.repeat(40);
const R5 = 'b'.repeat(40);
const R2 = '2'.repeat(40);
const START = 'd'.repeat(40);
const OTHER_START = 'f'.repeat(40);

/** Each head's files, by path: their lines, before and after. */
const OLD = Array.from({ length: 40 }, (_, at) => `line ${at + 1}`);
const AT_R4 = OLD.with(19, 'line 20, changed');
/** The push adds three lines at the top of `src/a.ts`, and leaves `src/b.ts` as it is. */
const AT_R5 = ['one more', 'two more', 'three more', ...AT_R4];

/** What the background process and main do, and what each waits for before it answers. */
const work = vi.hoisted(() => ({
  texts: undefined as ((files: readonly number[]) => Promise<void>) | undefined,
}));

vi.mock('./diff/window/main.ts', async (original) => ({
  ...(await original<typeof DiffMain>()),
  diffJobs: () => ({
    files: ({ files }: { files: FileJob[] }): Promise<FileResult[]> =>
      Promise.resolve(
        files.map((file) => {
          if (file.kind === 'patch') throw new Error('No patches here.');
          return {
            ok: true,
            diff: diffText(file.old ?? '', file.new ?? ''),
            tokens: {},
            changes: { deleted: [], added: [] },
          };
        }),
      ),
    moves: () => Promise.resolve([]),
    highlight: ({ files }: { files: unknown[] }) => Promise.resolve(files.map(() => ({}))),
  }),
}));

let number = 0;
let turn = 0;
let TAB: PullTab;

const answers: Record<string, (input: unknown) => unknown> = {
  'app.info': () => ({ nonce: '', packaged: true }),
  'diff.versions': () => undefined,
  'diff.drawn': () => undefined,
  'diff.shown': () => undefined,
  async 'diff.texts'(input): Promise<FileText[]> {
    const { at, files } = contract.requests.texts.input.parse(input);
    if (at === R5) await work.texts?.(files);
    return files.map((nth) => {
      const lines = at === R5 && nth === 0 ? AT_R5 : AT_R4;
      return { kind: 'texts', old: OLD.join('\n'), new: lines.join('\n') };
    });
  },
  'comments.current': () => ({}),
  'comments.currentDrafts': () => undefined,
  'comments.draft': () => undefined,
  'comments.sizes': () => [],
  'comments.unsaid': () => [],
  'revisions.list': () => undefined,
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

/**
 * Main says the diff is at `at`, with its files, or, with none, that it's on its way, or can't be
 * read for `problem`. Its changes start at `start`.
 */
function mainAt(
  at: string,
  files: readonly FileVersions[] | null,
  problem: DiffState['problem'] = null,
  start = START,
): void {
  const state: DiffState = {
    id: TAB.id,
    at,
    comparison: null,
    compareFrom: null,
    since: null,
    waiting: null,
    from: files ? 'local' : null,
    start: files ? start : null,
    files: files ? [...files] : null,
    partial: false,
    uncompared: false,
    problem,
  };
  bridge.push('diff.state', state);
  loadedAt(at);
}

/** Main says the pull request is at `at`, before the diff says it is too. */
function loadedAt(at: string): void {
  showPull({
    id: TAB.id,
    loading: false,
    acting: { kind: 'account', login: 'rozed-bot' },
    header: null,
    connection: { kind: 'live' },
    problem: null,
    shown: at,
    newer: null,
  });
  const revision = { pushedAt: { kind: 'unknown' }, forced: false, pusher: null };
  bridge.push('revisions.comparison', {
    id: TAB.id,
    status: 'ready',
    revisions: [
      { ...revision, head: R4, number: 4, rebased: false, available: true },
      { ...revision, head: R5, number: 5, rebased: false, available: true },
    ],
    base: { branch: 'main', commit: START },
    markers: { review: null, lastSeen: null },
    shown: at,
    comparison: null,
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

/** Main says the pull request's review threads are `threads`, in place of any it said before. */
function threadsAre(threads: readonly ThreadRow[]): void {
  turn += 1;
  bridge.push('comments.threads', {
    id: TAB.id,
    status: 'ready',
    threads,
    missing: 0,
    compared: null,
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

/** Lets what's under way end: React's effects, promises and frames. */
async function settled(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 8; round++) await new Promise((resolve) => setTimeout(resolve, 5));
  });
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
  startCommands();
  for (const feature of [comments, diff, revisions, tree]) feature.start?.();
});

beforeEach(() => {
  number += 1;
  TAB = { kind: 'pull', id: `t${number}`, owner: 'rozed-dev', repo: 'e2e', number };
  work.texts = undefined;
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
  const draw = (shown = true) => {
    setViewsShown(TAB.id, shown ? [DIFF_VIEW] : []);
    act(() =>
      root.render(
        <Slots views={featureViews()}>
          <Diff tab={TAB} shown={shown} />
        </Slots>,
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
    bar: host.querySelector('[role="status"]')?.textContent,
  };
}

/** Types `text`, which goes where focus is, unless that takes no input. */
function type(text: string): void {
  const focused = document.activeElement;
  expect(focused?.closest('[inert]')).toBeNull();
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: { getData: () => text, types: ['text/plain'], files: [], items: [] },
  });
  act(() => void focused?.dispatchEvent(event));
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

/** `c` on line `line` of the newer side of the file at `place`. */
async function commentOn(place: number, line: number): Promise<void> {
  await act(() => comment(TAB, { kind: 'line', at: lineOn(line, place) }, 'review'));
  await settled();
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

/** The reader loads r5, whose files come at once and their lines once what's returned is called. */
function loads(): () => void {
  const { promise, resolve } = Promise.withResolvers<void>();
  work.texts = () => promise;
  act(() => mainAt(R5, null));
  act(() => mainAt(R5, FILES));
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
  come();
  await settled();
  // The same line, which the push moved down three.
  expect(onScreen(host)).toMatchObject({ held: false, head: R5, line: 33 });
  expect(host.querySelector('[data-lo-diff]')?.contains(document.activeElement)).toBe(true);
});

test('a comment typed as the push takes over loses no letter, on the line it was written on', async () => {
  const { host } = await opened();
  await commentOn(1, 20);
  type('Why ');
  const come = loads();
  type('does ');
  // Main moves its draft to the push, which leaves the file as it was.
  const [from, to] = [draftOn('src/b.ts', R4, 20), draftOn('src/b.ts', R5, 20)];
  act(() =>
    bridge.push('comments.drafts', {
      id: TAB.id,
      login: 'rozed-bot',
      drafts: [
        {
          place: to,
          text: 'Why ',
          savedAt: 0,
          restored: false,
          sending: null,
          sent: null,
          sentAt: null,
          base: null,
          home: null,
          old: null,
        },
      ],
      moved: [{ from, to }],
      moves: 1,
    }),
  );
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

test('a comment on lines the push doesn’t have holds it back, which the bar says, until it’s closed', async () => {
  const { host, draw } = await opened();
  await commentOn(0, 20);
  type('Why?');
  loads()();
  await settled();
  type(' Go on.');
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  expect(boxes(host)).toEqual([{ text: 'Why? Go on.', focused: true }]);
  await vi.waitFor(async () => {
    await settled();
    expect(onScreen(host).bar).toBe('r5 waits for your comment');
  });
  // Another tab and back, it waits still, as it was.
  draw(false);
  draw(true);
  await settled();
  expect(onScreen(host)).toMatchObject({ held: true, head: R4 });
  expect(boxes(host)).toMatchObject([{ text: 'Why? Go on.' }]);
  // Closed, there's nothing left to wait for.
  act(() => {
    const box = host.querySelector<HTMLElement>('[data-lo-scope="box"] .cm-content');
    box?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    box?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false, head: R5 });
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
  const { place } = asked[0]![1] as { place: DraftPlaceRow };
  resolve({
    place: { ...place, lines: { start: null, end: { side: 'LEFT', number: 21 } } },
    old: { at: OTHER_START, base: null },
  });
  await settled();
  expect(onScreen(host)).toMatchObject({ held: false });
  expect(boxes(host)).toMatchObject([{ focused: true }]);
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
  draw(false);
  draw(true);
  const come = loads();
  draw(false);
  draw(true);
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
