// @vitest-environment jsdom
// Writing in a thread from its row in the threads panel while the diff on screen doesn't show it,
// with the panel, the diff, the revisions and the comments as they are in the window, and the
// window's own key listener: the box is written in from the press, over the middle view, sends
// nothing from there, and goes in the diff as it is once that's drawn with the thread. Whatever
// ends the wait first, the words are a draft.

import { diffText } from '@lo/diff';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import { startCommands } from '../window/commands/index.ts';
import { RefusedStatus } from '../window/commands/notices.tsx';
import { registry } from '../window/commands/registry.ts';
import { featureViews } from '../window/features.ts';
import { Slots } from '../window/slots.tsx';
import { installBridge } from '../window/test/bridge.ts';
import type { ActOutcome, Commentable, ThreadRow } from './comments/contract.ts';
import { BoxAhead } from './comments/window/BoxAhead.tsx';
import { comment, keepBoxesOf, keptAway, leaveBoxes, saveAll } from './comments/window/boxes.ts';
import comments from './comments/window/index.ts';
import { replyInThread, writingIn } from './comments/window/shared.ts';
import type * as CommentsMain from './comments/window/main.ts';
import { ThreadsPanel } from './comments/window/ThreadsPanel.tsx';
import { contract, type DiffState, type FileText, type FileVersions } from './diff/contract.ts';
import type { FileJob, FileResult } from './diff/jobs.ts';
import { Diff } from './diff/window/Diff.tsx';
import diff from './diff/window/index.ts';
import type * as DiffMain from './diff/window/main.ts';
import { drawnFor } from './diff/window/tabs.ts';
import { wantedIn } from './diff/window/wanted.ts';
import { DIFF_VIEW } from './diff/window/whole.ts';
import revisions from './revisions/window/index.ts';
import { FIRST_LAYOUT } from './tab/contract.ts';
import { layout, viewCounts } from './tab/window/layout.ts';
import { besideNow, focusInView, type PullTab, setViewsShown } from './tab/window/shared.ts';
import { showPull, showTabs } from './tab/window/store.ts';
import tree from './tree/window/index.ts';

const R1 = '1'.repeat(40);
const R2 = '2'.repeat(40);
const START = 'd'.repeat(40);
const OLD = Array.from({ length: 40 }, (_, at) => `line ${at + 1}`);
const NEW = OLD.with(19, 'line 20, changed');

/** What the lines of files wait for before main has them. */
const work = vi.hoisted(() => ({ texts: undefined as Promise<void> | undefined }));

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

vi.mock('./comments/window/main.ts', async (original) => ({
  ...(await original<typeof CommentsMain>()),
  commentsJobs: () => ({
    excerpts: ({ bodies }: { bodies: string[] }) => Promise.resolve(bodies),
    render: () => new Promise(() => {}),
    written: () => new Promise(() => {}),
  }),
}));

let number = 0;
let turn = 0;
let TAB: PullTab;
/** What main answers as it's asked to start an edit. */
let editing: () => ActOutcome | Promise<ActOutcome>;
/** The comments main says GitHub takes on the file. */
let commentable: () => Commentable | Promise<Commentable>;

const nothing = () => undefined;
const bridge = installBridge({
  'app.info': () => ({ nonce: '', packaged: true }),
  'diff.versions': nothing,
  'diff.drawn': nothing,
  'diff.shown': nothing,
  async 'diff.texts'(input): Promise<FileText[]> {
    const { files } = contract.requests.texts.input.parse(input);
    await work.texts;
    return files.map(() => ({ kind: 'texts', old: OLD.join('\n'), new: NEW.join('\n') }));
  },
  'comments.current': () => ({}),
  'comments.currentDrafts': nothing,
  'comments.draft': nothing,
  'comments.discard': nothing,
  'comments.editing': () => editing(),
  'comments.send': () => new Promise(() => {}),
  'comments.sizes': () => [],
  'comments.unsaid': () => [],
  'comments.unsaidActs': () => [],
  'comments.attachable': () => ({ kind: 'open', login: 'rozed-bot' }),
  'comments.commentable': () => commentable(),
  // As main does: what's asked for is on its way before it answers.
  'revisions.compare': () => pullIs({ compared: 'coming' }),
  'revisions.list': nothing,
  'tree.current': nothing,
});

const FILES: readonly FileVersions[] = [
  {
    path: { text: 'src/retry.ts' },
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
  },
];
/** Another file, too large to load at once, which shows none of its lines. */
const LARGE: FileVersions = {
  ...FILES[0]!,
  path: { text: 'src/large.ts' },
  start: 'large',
  large: '18,000 lines',
};

/** The pull request is at r2, as `login` has it, its local copy as `waitingFor` says. */
function pullIs({
  login = 'rozed-bot',
  compared,
  waitingFor = null,
}: {
  login?: string;
  /** Whether r1's whole diff is compared, or will be. */
  compared?: 'coming' | 'now';
  waitingFor?: 'local' | 'git' | null;
} = {}): void {
  showPull({
    id: TAB.id,
    loading: false,
    acting: { kind: 'account', login },
    header: null,
    connection: { kind: 'live' },
    problem: null,
    shown: R2,
    newer: null,
  });
  const revision = { pushedAt: { kind: 'unknown' }, forced: false, pusher: null };
  bridge.push('revisions.comparison', {
    id: TAB.id,
    status: 'ready',
    revisions: [
      { ...revision, head: R1, number: 1, rebased: false, available: true },
      { ...revision, head: R2, number: 2, rebased: false, available: true },
    ],
    base: { branch: 'main', commit: START },
    markers: { review: null, lastSeen: null },
    shown: R2,
    comparison: compared === 'now' ? { from: null, to: R1 } : null,
    pending: compared === 'coming' ? { from: null, to: R1 } : null,
    offered: null,
    waitingFor,
    settled: true,
    nothingNewSince: null,
    replay: null,
    conflicted: 0,
    uncertain: false,
    problem: null,
  });
}

/** Main's diff is of r2, or with `compared`, r1's whole. */
function diffIs(compared: boolean, problem: DiffState['problem'] = null): void {
  const state: DiffState = {
    id: TAB.id,
    at: compared ? R1 : R2,
    comparison: compared ? 'r1' : null,
    compareFrom: null,
    since: null,
    waiting: null,
    from: 'local',
    start: START,
    files: problem ? null : [...FILES, LARGE],
    partial: false,
    uncompared: false,
    problem,
  };
  bridge.push('diff.state', state);
}

/** A thread of the reader's on line 20 of `src/retry.ts` at r1, which the push changed since. */
function outdated(id: string): ThreadRow {
  return {
    id,
    path: 'src/retry.ts',
    subject: 'LINE',
    side: 'RIGHT',
    startSide: null,
    line: null,
    startLine: null,
    originalLine: 20,
    originalStartLine: null,
    outdated: true,
    resolved: false,
    currentOn: R2,
    writtenOn: R1,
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

/** The same on the line as it is at r2, whose diff is on screen. */
function onScreen(id: string): ThreadRow {
  return { ...outdated(id), line: 20, outdated: false, writtenOn: R2 };
}

function threadsAre(rows: readonly ThreadRow[], compared = false): void {
  turn += 1;
  bridge.push('comments.threads', {
    id: TAB.id,
    status: 'ready',
    threads: rows,
    missing: 0,
    compared: compared ? { key: 'r1', from: null, replayed: false } : null,
    problem: null,
    turn,
    after: null,
  });
}

/** What was asked for is compared: r1's whole diff, which has the thread. */
async function r1Comes(): Promise<void> {
  act(() => {
    pullIs({ compared: 'now' });
    threadsAre([outdated('T1')], true);
    diffIs(true);
  });
  await settled();
}

/** Main says the settings are `values`, and the rest as Lo starts. */
function settingsAre(values: Record<string, unknown>): void {
  act(() =>
    bridge.push('settings.state', { file: '~/.config/lo/settings.json', values, problems: [] }),
  );
}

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
      const { activeElement } = document;
      if (on && activeElement instanceof HTMLElement && this.contains(activeElement)) {
        activeElement.blur();
      }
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
  editing = () => ({ kind: 'done' });
  commentable = () => ({
    kind: 'diff',
    hunks: [{ old: 0, new: 0, kinds: `${' '.repeat(19)}-+${' '.repeat(20)}` }],
  });
  bridge.calls.length = 0;
});

afterEach(() => vi.useRealTimers());

/** The pull request's diff at r2 on screen, with the panel listing T1, its list focused. */
async function opened(): Promise<HTMLElement> {
  showTabs({ tabs: [TAB], active: TAB.id });
  threadsAre([outdated('T1')]);
  pullIs();
  diffIs(false);
  setViewsShown(TAB.id, [DIFF_VIEW]);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <Slots views={featureViews()}>
        <div data-lo-sheet="reading" tabIndex={-1} />
        <div data-lo-sheet="code" data-lo-middle-view={DIFF_VIEW}>
          <Diff tab={TAB} shown />
        </div>
        <BoxAhead tab={TAB} />
        <ThreadsPanel tab={TAB} />
        <div data-said>
          <RefusedStatus />
        </div>
      </Slots>,
    ),
  );
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  await settled();
  // By a click, so nothing's left of what the last test pressed.
  for (const event of ['pointerdown', 'mousedown', 'pointerup']) {
    list(host).dispatchEvent(new MouseEvent(event, { bubbles: true }));
  }
  list(host).focus();
  return host;
}

/** Line `line` of the newer side of `src/retry.ts`, in the diff on screen. */
function lineOn(line: number) {
  return { file: drawnFor(TAB.id)!.order.at(-1)!, side: 'new', line } as const;
}

/** The panel's list, which the row is in. */
function list(host: HTMLElement): HTMLElement {
  return host.querySelector<HTMLElement>('[data-lo-scope="threads"]')!;
}

/** Presses the key named `key` where focus is, with `mod`, `⌘` as this system has it, or others. */
function press(key: string, held: { mod?: boolean; alt?: boolean; shift?: boolean } = {}): void {
  const { mod = false, alt = false, shift = false } = held;
  const mac = registry().system === 'mac';
  const code = /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key;
  const event = new KeyboardEvent('keydown', {
    key,
    code,
    metaKey: mod && mac,
    ctrlKey: mod && !mac,
    altKey: alt,
    shiftKey: shift,
    bubbles: true,
    cancelable: true,
  });
  act(() => void document.activeElement?.dispatchEvent(event));
}

/** `Esc` until the box closes: out of insert mode first, with Vim keys. */
function escape(host: HTMLElement): void {
  for (let presses = 0; presses < 2 && ahead(host); presses++) press('Escape');
}

/** The same of the box in the diff. */
function escapeBox(host: HTMLElement): void {
  for (let presses = 0; presses < 2 && boxes(host).length > 0; presses++) press('Escape');
}

/** Types `text` where focus is. */
function type(text: string): void {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: { getData: () => text, types: ['text/plain'], files: [], items: [] },
  });
  act(() => void document.activeElement?.dispatchEvent(event));
}

/** The comment boxes on the page: where each is, its text, and whether it has focus. */
function boxes(host: HTMLElement) {
  return [...host.querySelectorAll('[data-lo-scope="box"]')].map((box) => ({
    ahead: box.closest('[data-lo-ahead]') !== null,
    text: box.querySelector('.cm-content')?.textContent,
    focused: box.contains(document.activeElement),
  }));
}

/** The box written in ahead of the diff, as a screen reader names it, and what its head says. */
function ahead(host: HTMLElement) {
  const at = host.querySelector<HTMLElement>('[data-lo-ahead]');
  return at && { label: at.getAttribute('aria-label'), unseen: at.classList.contains('opacity-0') };
}

/** What the status bar says it couldn't do. */
function refusal(host: HTMLElement): string | null | undefined {
  return host.querySelector('[data-said]')?.textContent;
}

/** What main was asked of the tab, of `channel`, each time. */
function asked(channel: string): unknown[] {
  const inputs = bridge.calls.flatMap(([each, input]) => (each === channel ? [input] : []));
  return inputs.filter((input) => Object(input).id === TAB.id);
}

const REPLY = { kind: 'reply', thread: 'T1' } as const;
const EDIT = { kind: 'edit', thread: 'T1', comment: 'T1-C' } as const;

test('`r` is written in from the press, read out with where it’s going, and goes in the diff as it is', async () => {
  const host = await opened();
  press('r');
  expect(boxes(host)).toEqual([{ ahead: true, text: '', focused: true }]);
  // Nothing shows of a wait this short, but it's named for a screen reader from the start.
  expect(ahead(host)).toEqual({ label: 'Going to retry.ts · line 20 · r1…', unseen: true });
  expect(asked('revisions.compare')).toEqual([{ id: TAB.id, from: null, to: R1 }]);
  // A push that comes meanwhile waits, as for any box.
  expect(writingIn(TAB.id)).toBe(true);
  type('Yes, ');
  await settled();
  type('doubling');
  press('ArrowLeft');
  await r1Comes();
  expect(boxes(host)).toEqual([{ ahead: false, text: 'Yes, doubling', focused: true }]);
  expect(ahead(host)).toBeNull();
  // Its caret is where it was.
  type('!');
  expect(boxes(host)).toMatchObject([{ text: 'Yes, doublin!g' }]);
  expect(keptAway.get(TAB.id)).toEqual([]);
});

test('it goes in the diff in the frame that’s first seen in, which comes with no fade', async () => {
  // As the browser says it, which jsdom doesn't: the next diff is laid out unseen first.
  Object.defineProperty(HTMLElement.prototype, 'checkVisibility', {
    configurable: true,
    value(this: HTMLElement) {
      return this.closest('.opacity-0') === null;
    },
  });
  onTestFinished(() => void Reflect.deleteProperty(HTMLElement.prototype, 'checkVisibility'));
  const host = await opened();
  press('r');
  type('Yes.');
  const seen: string[] = [];
  const looks = new MutationObserver(() => {
    const now = [...host.querySelectorAll('[data-lo-scope="box"]')].map((box) =>
      box.closest('[data-lo-ahead]')
        ? 'ahead'
        : box.closest('.opacity-0, .move-swap')
          ? 'unseen, or fading in'
          : 'in the diff',
    );
    if (seen.at(-1) !== now.join(', ')) seen.push(now.join(', '));
  });
  looks.observe(host, { childList: true, subtree: true, attributes: true });
  onTestFinished(() => looks.disconnect());
  await r1Comes();
  // Never none, nor two.
  expect(seen).toEqual(['ahead', 'in the diff']);
  expect(boxes(host)).toEqual([{ ahead: false, text: 'Yes.', focused: true }]);
});

test('what’s typed ahead of the diff is undone in it', async () => {
  const host = await opened();
  press('r');
  type('Yes, ');
  type('doubling');
  await r1Comes();
  // CodeMirror reads the system from the browser, which isn't a Mac here.
  const undo = { key: 'z', code: 'KeyZ', keyCode: 90, ctrlKey: true };
  for (const text of ['Yes, ', '']) {
    const event = new KeyboardEvent('keydown', { ...undo, bubbles: true, cancelable: true });
    act(() => void document.activeElement?.dispatchEvent(event));
    expect(boxes(host)).toMatchObject([{ ahead: false, focused: true, text }]);
  }
});

test('with the code beside the timeline, focus stays in the box as the diff comes', async () => {
  const { reading, code } = viewCounts;
  Object.assign(viewCounts, { reading: 1, code: 1 });
  layout.setState({ beside: true });
  onTestFinished(() => {
    Object.assign(viewCounts, { reading, code });
    layout.setState(FIRST_LAYOUT, true);
  });
  const host = await opened();
  host.querySelector<HTMLElement>('[data-lo-sheet="reading"]')!.focus();
  expect([besideNow(), focusInView()]).toEqual([true, true]);
  act(() => replyInThread(TAB, 'T1'));
  type('Yes, ');
  expect(boxes(host)).toEqual([{ ahead: true, text: 'Yes, ', focused: true }]);
  await r1Comes();
  expect(boxes(host)).toEqual([{ ahead: false, text: 'Yes, ', focused: true }]);
  type('doubling');
  expect(boxes(host)).toMatchObject([{ text: 'Yes, doubling' }]);
  expect(keptAway.get(TAB.id)).toEqual([]);
});

test('the wait shows once it has gone on for a moment', async () => {
  const host = await opened();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  press('r');
  act(() => void vi.advanceTimersByTime(299));
  expect(ahead(host)?.unseen).toBe(true);
  act(() => void vi.advanceTimersByTime(1));
  expect(ahead(host)?.unseen).toBe(false);
  expect(host.querySelector('[data-lo-ahead]')?.textContent).toContain('Going to retry.ts');
});

test('no key sends from it, once or twice, with a review pending or not, until it’s in the diff', async () => {
  const host = await opened();
  act(() =>
    bridge.push('comments.review', {
      id: TAB.id,
      review: { kind: 'pending', id: 'PRR_1', commit: R2, comments: 2 },
    }),
  );
  press('r');
  type('Yes.');
  for (const held of [{ mod: true }, { mod: true, shift: true }, { alt: true }]) {
    press('Enter', held);
    press('Enter', held);
  }
  await settled();
  expect(asked('comments.send')).toEqual([]);
  expect(bridge.calls.filter(([channel]) => channel.startsWith('review.'))).toEqual([]);
  expect(boxes(host)).toEqual([{ ahead: true, text: 'Yes.', focused: true }]);
  await r1Comes();
  // None of them was kept for later.
  expect(asked('comments.send')).toEqual([]);
  press('Enter', { mod: true });
  await settled();
  expect(asked('comments.send')).toMatchObject([{ place: REPLY, text: 'Yes.' }]);
});

test('`⇥` stays in it, and `Esc` closes it with its words kept, focus back in the list', async () => {
  const host = await opened();
  press('r');
  type('Yes.');
  press('Tab');
  expect(boxes(host)).toMatchObject([{ ahead: true, focused: true }]);
  // Nor does a press on its head, which would leave focus on the view under it.
  const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
  act(() => void host.querySelector('[data-lo-ahead] [class*="__head"]')?.dispatchEvent(down));
  expect(down.defaultPrevented).toBe(true);
  escape(host);
  await settled();
  expect(boxes(host)).toEqual([]);
  expect(document.activeElement).toBe(list(host));
  expect(keptAway.get(TAB.id)).toMatchObject([{ where: 'Reply · retry.ts · line 20 · r1' }]);
  expect(asked('comments.draft').at(-1)).toMatchObject({ place: REPLY, text: expect.any(String) });
  // The diff that comes opens nothing.
  await r1Comes();
  expect(boxes(host)).toEqual([]);
});

test.each<[string, () => void]>([
  [
    'a press elsewhere',
    () => void document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })),
  ],
  ['another view', () => setViewsShown(TAB.id, ['timeline'])],
  ['another tab', () => showTabs({ tabs: [TAB, { ...TAB, id: 'other' }], active: 'other' })],
  ['another account', () => leaveBoxes(TAB.id)],
  [
    'its tab closing',
    () => {
      showTabs({ tabs: [{ ...TAB, id: 'other' }], active: 'other' });
      keepBoxesOf(new Set(['other']));
    },
  ],
])('%s keeps its words as a draft', async (_, leave) => {
  const host = await opened();
  press('r');
  type('Yes.');
  act(leave);
  expect(asked('comments.draft').at(-1)).toMatchObject({
    as: 'rozed-bot',
    place: REPLY,
    text: 'Yes.',
  });
  await settled();
  expect(boxes(host)).toEqual([]);
});

test('the window closing keeps its words as a draft', async () => {
  await opened();
  press('r');
  type('Yes.');
  saveAll();
  expect(asked('comments.draft')).toMatchObject([{ place: REPLY, text: 'Yes.' }]);
});

test.each<[string, () => void, string]>([
  ['the local copy is on its way', () => pullIs({ waitingFor: 'local' }), 'Fetching local copy…'],
  ['there’s no Git', () => pullIs({ waitingFor: 'git' }), 'Git wasn’t found'],
])('where %s, `r` says so at the press and opens nothing', async (_, now, why) => {
  const host = await opened();
  act(now);
  press('r');
  expect(boxes(host)).toEqual([]);
  expect(asked('revisions.compare')).toEqual([]);
  expect(document.activeElement).toBe(list(host));
  expect(refusal(host)).toBe(why);
});

test.each<[string, () => void]>([
  [
    'its diff can’t be read',
    () => {
      pullIs({ compared: 'now' });
      diffIs(true, { kind: 'local' });
    },
  ],
  ['the thread is deleted', () => threadsAre([])],
])('where %s, the box says why and stays with what was typed in it', async (_, ends) => {
  const host = await opened();
  press('r');
  type('Yes.');
  act(ends);
  await settled();
  expect(boxes(host)).toEqual([{ ahead: true, text: 'Yes.', focused: true }]);
  expect(ahead(host)?.label).toMatch(/^[A-Z].*\. Saved as a draft\.$/);
  expect(asked('comments.draft').at(-1)).toMatchObject({ place: REPLY, text: 'Yes.' });
  escape(host);
  await settled();
  expect(boxes(host)).toEqual([]);
  expect(document.activeElement).toBe(list(host));
});

test('a wait that ends that way with nothing typed closes the box, and says why', async () => {
  const host = await opened();
  press('r');
  act(() => {
    pullIs({ compared: 'now' });
    diffIs(true, { kind: 'local' });
  });
  await settled();
  expect(boxes(host)).toEqual([]);
  const why = refusal(host);
  expect(why).not.toBe('');
  expect(document.activeElement).toBe(list(host));
  expect(keptAway.get(TAB.id)).toEqual([]);
  // What the reader types on, not looking, was for the box: `x` resolves nothing, and `f` filters
  // nothing.
  const listed = list(host).textContent;
  for (const key of ['x', 'f']) press(key);
  await settled();
  expect(asked('comments.resolve')).toEqual([]);
  expect(list(host).textContent).toBe(listed);
  expect(refusal(host)).toBe(why);
  press('Escape');
  expect(refusal(host)).toBe('');
});

test('a thread on screen is written in there at once, with no wait', async () => {
  const host = await opened();
  act(() => threadsAre([onScreen('T2')]));
  await settled();
  for (const key of ['r', 'i', 'c']) {
    list(host).focus();
    press(key);
    if (key === 'i') await settled();
    expect(ahead(host)).toBeNull();
    expect(boxes(host).filter(({ focused }) => focused)).toHaveLength(1);
    type(` ${key}`);
  }
  // Beside its lines, each open box closed as the next opened, its words kept. The last one, still
  // open, saves its own once typing stops: maybe by now.
  await settled();
  for (const [kind, text] of [
    ['reply', ' r'],
    ['edit', 'Why? i'],
  ]) {
    const place: unknown = expect.objectContaining({ kind, thread: 'T2' });
    expect(asked('comments.draft')).toContainEqual(expect.objectContaining({ place, text }));
  }
});

test.each([
  ['r', 'split'],
  ['c', 'split'],
  ['i', 'split'],
  ['r', 'inline'],
  ['c', 'inline'],
])(
  '`%s` goes under the file’s header where the diff, %s, draws none of its lines, closing the box open beside a line',
  async (key, laidOut) => {
    settingsAre({ 'diff.layout': laidOut });
    onTestFinished(() => settingsAre({}));
    const host = await opened();
    act(() => threadsAre([{ ...onScreen('T2'), path: 'src/large.ts' }]));
    await act(() => comment(TAB, { kind: 'line', at: lineOn(3) }, 'review'));
    await settled();
    type('Another.');
    list(host).focus();
    press(key);
    await settled();
    expect(boxes(host)).toEqual([expect.objectContaining({ ahead: false, focused: true })]);
    type(' Here.');
    expect(boxes(host)[0]?.text).toContain('Here.');
    expect(asked('comments.draft')).toContainEqual(expect.objectContaining({ text: 'Another.' }));
  },
);

test('`c` on a thread whose line ends a kept draft’s opens that draft, still on its lines', async () => {
  const host = await opened();
  const lines = { start: { side: 'RIGHT', number: 18 }, end: { side: 'RIGHT', number: 20 } };
  const place = { kind: 'thread', path: 'src/retry.ts', commit: R2, lines };
  act(() => threadsAre([onScreen('T2')]));
  const { file } = lineOn(20);
  const at = { file, side: 'new', from: 18, to: 20 } as const;
  await act(() => comment(TAB, { kind: 'line', at }, 'review'));
  type('All three.');
  escapeBox(host);
  await settled();
  expect(boxes(host)).toEqual([]);
  expect(asked('comments.draft').at(-1)).toMatchObject({ place, text: 'All three.' });
  list(host).focus();
  press('c');
  await settled();
  expect(boxes(host)).toEqual([{ ahead: false, text: 'All three.', focused: true }]);
  type(' Now.');
  escapeBox(host);
  await settled();
  expect(asked('comments.draft').at(-1)).toMatchObject({ place });
  expect(asked('comments.draft')).not.toContainEqual(expect.objectContaining({ text: '' }));
});

test('`c` closed before main says whether GitHub takes a comment there opens nothing after', async () => {
  const host = await opened();
  const { promise, resolve } = Promise.withResolvers<Commentable>();
  commentable = () => promise;
  press('c');
  type('And here.');
  await r1Comes();
  expect(boxes(host)).toMatchObject([{ ahead: false, focused: true }]);
  press('Escape');
  if (boxes(host).length > 0) press('Escape');
  expect(boxes(host)).toEqual([]);
  resolve({ kind: 'diff', hunks: [] });
  await settled();
  expect(boxes(host)).toEqual([]);
  expect(asked('comments.draft').at(-1)).toMatchObject({ text: 'And here.' });
});

test('a long wait says so, closing the box only where nothing was typed, which goes in the diff all the same', async () => {
  const host = await opened();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  press('r');
  act(() => void vi.advanceTimersByTime(8000));
  expect(boxes(host)).toEqual([]);
  expect(refusal(host)).toBe('The thread’s diff is still loading');
  press('r');
  type('Yes.');
  act(() => void vi.advanceTimersByTime(8000));
  expect(ahead(host)?.label).toBe('The thread’s diff is still loading. Saved as a draft.');
  vi.useRealTimers();
  await r1Comes();
  expect(boxes(host)).toEqual([{ ahead: false, text: 'Yes.', focused: true }]);
});

test('it waits for a word an input method is halfway through', async () => {
  const host = await opened();
  press('r');
  const content = document.activeElement!;
  act(
    () => void content.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })),
  );
  await r1Comes();
  expect(boxes(host)).toMatchObject([{ ahead: true, focused: true }]);
  act(() => void content.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })));
  await vi.waitFor(async () => {
    await settled();
    expect(boxes(host)).toMatchObject([{ ahead: false, focused: true }]);
  });
});

test('`c` opens a comment on the thread’s line, on the revision that shows it', async () => {
  const host = await opened();
  press('c');
  type('And here.');
  await r1Comes();
  expect(boxes(host)).toEqual([{ ahead: false, text: 'And here.', focused: true }]);
  press('Enter', { mod: true });
  await settled();
  expect(asked('comments.send')).toMatchObject([
    {
      place: {
        kind: 'thread',
        commit: R1,
        path: 'src/retry.ts',
        lines: { start: null, end: { side: 'RIGHT', number: 20 } },
      },
      text: 'And here.',
    },
  ]);
});

test('`i` is typed in before main starts its draft, and its words are a reply where main refuses', async () => {
  const host = await opened();
  const { promise, resolve } = Promise.withResolvers<ActOutcome>();
  editing = () => promise;
  press('i');
  expect(boxes(host)).toEqual([{ ahead: true, text: 'Why?', focused: true }]);
  type(' Because.');
  // The diff is there first: it's in no box that can't be sent.
  await r1Comes();
  expect(boxes(host)).toMatchObject([{ ahead: true }]);
  resolve({ kind: 'refused', refusal: { kind: 'gone' } });
  await settled();
  // What's typed on goes with it, and is no key of the list's.
  type(' On.');
  press('x');
  expect(boxes(host)).toEqual([{ ahead: true, text: 'Because. On.', focused: true }]);
  expect(ahead(host)?.label).toBe('That comment was deleted elsewhere. Saved as a draft reply.');
  expect(asked('comments.resolve')).toEqual([]);
  expect(asked('comments.discard')).toMatchObject([{ place: EDIT }]);
  escape(host);
  await settled();
  expect(boxes(host)).toEqual([]);
  expect(document.activeElement).toBe(list(host));
  expect(asked('comments.draft').at(-1)).toMatchObject({ place: REPLY, text: 'Because. On.' });
  // Taken, it goes in the diff as an edit does.
  editing = () => ({ kind: 'done' });
  press('i');
  await settled();
  expect(boxes(host)).toContainEqual({ ahead: false, text: 'Why?', focused: true });
});

test('`i` with nothing changed leaves no draft, whenever main starts it', async () => {
  const host = await opened();
  const { promise, resolve } = Promise.withResolvers<ActOutcome>();
  editing = () => promise;
  press('i');
  escape(host);
  expect(boxes(host)).toEqual([]);
  resolve({ kind: 'done' });
  await settled();
  expect(keptAway.get(TAB.id)).toEqual([]);
  expect(asked('comments.draft')).toEqual([]);
  expect(asked('comments.discard')).toMatchObject([{ place: EDIT }]);
});

test.each([['r'], ['c'], ['i']])(
  '`%s` opens once the file’s lines come, closing the box open beside another line',
  async (key) => {
    const { promise, resolve } = Promise.withResolvers<void>();
    const host = await opened();
    await act(() => comment(TAB, { kind: 'line', at: lineOn(3) }, 'review'));
    await settled();
    type('Another.');
    list(host).focus();
    work.texts = promise;
    press(key);
    await r1Comes();
    expect(boxes(host)).toContainEqual(expect.objectContaining({ ahead: true, focused: true }));
    resolve();
    await settled();
    expect(boxes(host).filter(({ ahead: over }) => over)).toEqual([]);
    expect(boxes(host)).toContainEqual(expect.objectContaining({ focused: true }));
    // The other was on the diff that was on screen: a draft now, which the status bar counts.
    expect(keptAway.get(TAB.id)).toMatchObject([
      { where: expect.stringMatching(/^retry.ts · line 3/) },
    ]);
  },
);

/** The same thread where it is at r1 and at r2: the push leaves its line as it was. */
function onBoth(id: string): ThreadRow {
  return { ...outdated(id), line: 20, outdated: false };
}

/**
 * A comment written on line 3 of r2's diff, which r1's has no place for, with r1's ready to take the
 * place of that, or its `lines` still on their way. The review threads are `rows`.
 */
async function r1Waits(rows: readonly ThreadRow[], lines?: Promise<void>): Promise<HTMLElement> {
  const host = await opened();
  await act(() => comment(TAB, { kind: 'line', at: lineOn(3) }, 'review'));
  await settled();
  type('Another.');
  work.texts = lines;
  act(() => {
    pullIs({ compared: 'now' });
    threadsAre(rows, true);
    diffIs(true);
  });
  await settled();
  expect(drawnFor(TAB.id)?.held).toBe(true);
  list(host).focus();
  return host;
}

test('while the next diff waits for a comment, a thread that only that has brings it, and `⌘⏎` sends nothing before', async () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  const host = await r1Waits([outdated('T1')], promise);
  press('c');
  type('And here.');
  press('Enter', { mod: true });
  await settled();
  expect(drawnFor(TAB.id)?.held).toBe(true);
  expect(boxes(host)).toContainEqual({ ahead: true, text: 'And here.', focused: true });
  expect(asked('comments.send')).toEqual([]);
  resolve();
  await settled();
  expect(drawnFor(TAB.id)?.held).toBe(false);
  expect(boxes(host)).toEqual([{ ahead: false, text: 'And here.', focused: true }]);
  // The comment that was being written is a draft.
  expect(keptAway.get(TAB.id)).toMatchObject([
    { where: expect.stringMatching(/^retry.ts · line 3/) },
  ]);
  // Another key than the last, which pressed twice this fast sends once.
  press('Enter', { alt: true });
  // On the revision its thread is on.
  await vi.waitFor(() =>
    expect(asked('comments.send')).toMatchObject([
      { place: { kind: 'thread', commit: R1 }, text: 'And here.' },
    ]),
  );
});

test('a box put in the diff on screen while the next is on its way holds that back, or goes on in it', async () => {
  // Only r2 has the thread.
  const host = await r1Waits([onScreen('T2')]);
  press('r');
  await settled();
  expect(boxes(host)).toEqual([{ ahead: false, text: '', focused: true }]);
  type('Yes, ');
  await settled();
  expect(drawnFor(TAB.id)?.held).toBe(true);
  // Both have it.
  act(() => threadsAre([onBoth('T2')], true));
  await settled();
  expect(drawnFor(TAB.id)?.held).toBe(false);
  expect(boxes(host)).toEqual([{ ahead: false, text: 'Yes, ', focused: true }]);
  type('doubling');
  expect(boxes(host)).toMatchObject([{ text: 'Yes, doubling' }]);
});

test('told of its thread by the diff on screen, and again once it’s in, the box goes in once', async () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  const host = await r1Waits([outdated('T1')], promise);
  press('r');
  type('Yes.');
  const wanted = wantedIn(TAB.id);
  const waits = wanted?.kind === 'thread' ? wanted.asked : undefined;
  const told = vi.spyOn(waits!, 'shown');
  // It can't go in yet, halfway through a word.
  const content = document.activeElement!;
  const composes = (what: string) =>
    act(() => void content.dispatchEvent(new CompositionEvent(what, { bubbles: true })));
  composes('compositionstart');
  act(() => threadsAre([onBoth('T1')], true));
  await settled();
  expect([drawnFor(TAB.id)?.held, told.mock.calls.length]).toEqual([true, 1]);
  resolve();
  // Nor does the next come from under it.
  await settled();
  expect([drawnFor(TAB.id)?.held, told.mock.calls.length]).toEqual([true, 1]);
  expect(boxes(host)).toEqual([{ ahead: true, text: 'Yes.', focused: true }]);
  // It goes in the one on screen, and across to the next with that.
  composes('compositionend');
  await vi.waitFor(async () => {
    await settled();
    expect([drawnFor(TAB.id)?.held, told.mock.calls.length]).toEqual([false, 1]);
    expect(boxes(host)).toEqual([{ ahead: false, text: 'Yes.', focused: true }]);
  });
  // Told once more, it takes no focus back.
  list(host).focus();
  act(() => waits!.shown());
  await settled();
  expect(boxes(host)).toEqual([{ ahead: false, text: 'Yes.', focused: false }]);
});
