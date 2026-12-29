// @vitest-environment jsdom
// What main says on `jobs` of a merge write it sends, as it answers, can come after the answer: the
// control that asked stays at work until it comes. Turning auto-merge off, sent, is "Turning off…"
// until main says the write it sent; asking GitHub again how a merge went, which main does about
// the merge itself, is "Checking…" until main says the merge is pending again. Refused, or only a
// read, it's the control's own again as the answer comes. How a merge ended is said once: by its
// pull request's header while that has it on screen, and in a toast otherwise, one confirmed before Lo
// last quit once Lo has started. And the newer push to offer after a refusal, and what's said of an
// approve and merge the reader takes back.

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { notices, withdraw } from '../../../window/commands/notices.tsx';
import { installBridge } from '../../../window/test/bridge.ts';
import type { Tab } from '../../tab/contract.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { Confirmed, JobView, Refusal, TakenBack } from '../contract.ts';
import {
  askAgain,
  catchUpJobs,
  checking,
  heardJob,
  moveLayers,
  newerFrom,
  turnOffAutoMerge,
  turningOff,
} from './merging.ts';
import { headerDrawn } from './sent.ts';
import { shipIn, stopShip } from './shared.ts';
import { merging, pullKey } from './store.ts';

/** The tab on screen: none until main says. */
const screen = vi.hoisted(() => ({
  tab: undefined as Tab | undefined,
  heard: new Set<(tab: Tab | undefined) => void>(),
}));

vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => screen.tab,
  onActiveTab: (listener: (tab: Tab | undefined) => void) => {
    screen.heard.add(listener);
    return () => screen.heard.delete(listener);
  },
  pullOf: () => ({
    acting: { kind: 'account', login: 'rozed-bot' },
    connection: { kind: 'live' },
  }),
  namedIn: (id: string) => (id === TAB.id ? TAB : undefined),
}));

const HEAD = 'a'.repeat(40);
const TAB = { id: 't1', owner: 'rozed-dev', repo: 'e2e', number: 225 };

/** A merge write of #225, named `key`, standing as `state`. */
function job(key: string, kind: JobView['kind'], state: JobView['state']): JobView {
  return {
    key,
    owner: 'rozed-dev',
    repo: 'e2e',
    number: 225,
    login: 'rozed-bot',
    kind,
    method: null,
    base: 'main',
    head: HEAD,
    already: false,
    state,
    together: null,
  };
}

const ON = '00000000-0000-4000-8000-000000000001';
const OFF = '00000000-0000-4000-8000-000000000002';

let off: Confirmed = { kind: 'sent' };
let asks = true;
let moves: Confirmed = { kind: 'sent' };
let letsGo: () => TakenBack = () => ({ went: 'all', moved: null });

/** The merges main has as the window loads. */
let sent: JobView[] = [];

const bridge = installBridge({
  'merge.sent': () => sent,
  'tab.open': () => 't2',
  'merge.autoMergeOff': () => off,
  'merge.askAgain': () => asks,
  'merge.dismiss': () => undefined,
  'merge.moveLayers': () => moves,
  'merge.letGo': () => letsGo(),
});

/** Lets main's answers to what was asked come. */
async function answered(): Promise<void> {
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
}

beforeEach(() => {
  off = { kind: 'sent' };
  asks = true;
  moves = { kind: 'sent' };
  // Auto-merge turned on by an earlier write, which ended.
  const on = job(ON, 'autoMerge', { kind: 'autoMergeOn' });
  merging.setState({
    seen: new Set(),
    jobs: new Map([[pullKey('rozed-dev', 'e2e', 225), on]]),
    turningOff: new Set(),
    checking: new Set(),
  });
});

test('turning auto-merge off, sent, is at work until main says the write it sent, however late', async () => {
  let done = false;
  const turned = turnOffAutoMerge(TAB).then((went) => {
    done = went;
  });
  await answered();
  // Main's answer came first: what it said as it answered is still to come.
  expect(turningOff(TAB)).toBe(true);
  heardJob(job(OFF, 'autoMergeOff', { kind: 'sending' }), true);
  await turned;
  expect(done).toBe(true);
  expect(turningOff(TAB)).toBe(true);
  heardJob(job(OFF, 'autoMergeOff', { kind: 'autoMergeOff' }), true);
  expect(turningOff(TAB)).toBe(false);
});

test('turning auto-merge off, refused, is the button’s own again as the answer comes', async () => {
  off = {
    kind: 'refused',
    refusal: { kind: 'busy', text: '', rules: [], until: null, newer: null },
  };
  await expect(turnOffAutoMerge(TAB)).resolves.toBe(false);
  expect(turningOff(TAB)).toBe(false);
});

test('asking GitHub again about the merge is at work until main says it’s pending again', async () => {
  const pull = pullKey('rozed-dev', 'e2e', 225);
  heardJob(
    job(OFF, 'merge', {
      kind: 'unknown',
      why: 'stillPending',
      text: '',
      askAgain: true,
      shows: null,
    }),
    true,
  );
  let over = false;
  const asked = askAgain(OFF).then(() => {
    over = true;
  });
  await answered();
  expect(over).toBe(false);
  expect(checking(OFF)).toBe(true);
  heardJob(job(OFF, 'merge', { kind: 'pending', trouble: null }), true);
  await asked;
  expect(checking(OFF)).toBe(false);
  expect(merging.getState().jobs.get(pull)?.state.kind).toBe('pending');
});

test('asking again by a read of the pull request is the button’s own again as the answer comes', async () => {
  heardJob(
    job(OFF, 'merge', { kind: 'unknown', why: 'noAnswer', text: '', askAgain: false, shows: null }),
    true,
  );
  asks = false;
  await askAgain(OFF);
  expect(checking(OFF)).toBe(false);
});

/** #225's merge named `key`, confirmed before Lo last quit, as `state` says. */
function earlier(key: string, state: JobView['state']): JobView {
  return { ...job(key, 'merge', state), earlier: true };
}

/** Brings `tab` on screen, as main says. */
function shown(tab: Tab): void {
  screen.tab = tab;
  for (const listener of screen.heard) listener(tab);
}

const RECENT: Tab = { id: 'recent', kind: 'recent' };
const UNSENT: JobView['state'] = { kind: 'notSent', why: 'It wasn’t sent before Lo quit.' };

/** Its pull request's header, while a test has it on screen. */
let hidden: (() => void) | undefined;

afterEach(() => {
  hidden?.();
  hidden = undefined;
  for (const { title, body } of notices()) withdraw(title, body);
  screen.tab = undefined;
  screen.heard.clear();
  bridge.calls.length = 0;
});

test('a merge confirmed before Lo last quit that merged says so as Lo starts, and is forgotten', async () => {
  shown(RECENT);
  merging.setState({ jobs: new Map() });
  const key = '00000000-0000-4000-8000-000000000010';
  sent = [earlier(key, { kind: 'merged' })];
  catchUpJobs();
  await vi.waitFor(() => expect(notices()).toMatchObject([{ title: 'Merged #225', done: true }]));
  await vi.waitFor(() => expect(bridge.calls).toContainEqual(['merge.dismiss', { key }]));
  // One from this run of Lo said it already, as the window before heard it.
  withdraw('Merged #225', '');
  merging.setState({ jobs: new Map() });
  sent = [job('00000000-0000-4000-8000-000000000011', 'merge', { kind: 'merged' })];
  catchUpJobs();
  await vi.waitFor(() => expect(merging.getState().jobs.size).toBe(1));
  expect(notices()).toEqual([]);
});

test('one that needs the reader is said once a tab is on screen, away from its own, with a way there', () => {
  const key = '00000000-0000-4000-8000-000000000012';
  heardJob(earlier(key, UNSENT));
  // Main hasn't said which tab is on screen.
  expect(notices()).toEqual([]);
  shown(RECENT);
  expect(notices()).toMatchObject([
    {
      title: '#225 not merged',
      body: 'It wasn’t sent before Lo quit.',
      tone: 'warning',
      action: { label: 'Open #225' },
    },
  ]);
  notices()[0]?.action?.onClick();
  expect(notices()).toEqual([]);
  expect(bridge.calls).toContainEqual([
    'tab.open',
    { kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 225 },
  ]);
  heardJob(earlier(key, UNSENT));
  expect(notices()).toEqual([]);
});

test('one GitHub gives no answer about says so once, and how it ended once GitHub does', () => {
  shown(RECENT);
  const key = '00000000-0000-4000-8000-000000000017';
  const silent = { kind: 'pending', trouble: 'offline' } as const;
  // One confirmed since is still merging, as its tab's header says.
  heardJob(job(key, 'merge', silent));
  expect(notices()).toEqual([]);
  heardJob(earlier(key, { kind: 'pending', trouble: null }));
  expect(notices()).toEqual([]);
  for (let ask = 0; ask < 2; ask++) heardJob(earlier(key, silent));
  expect(notices()).toMatchObject([
    {
      title: 'Merge not confirmed',
      body: 'GitHub didn’t respond.',
      tone: 'warning',
      action: { label: 'Open #225' },
    },
  ]);
  notices()[0]?.action?.onClick();
  heardJob(earlier(key, { kind: 'merged' }));
  expect(notices()).toMatchObject([{ title: 'Merged #225', done: true }]);
});

test('a chain’s merge that left a layer says so, and that it moved once asked', async () => {
  shown(RECENT);
  const key = '00000000-0000-4000-8000-000000000014';
  const chain = (phase: 'stopped' | 'done', text: string): JobView => ({
    ...earlier(key, { kind: 'merged' }),
    together: {
      kind: 'chain',
      phase,
      moves: [
        {
          move: { pr: 226, from: 'chain-1', to: 'main' },
          before: false,
          status: phase === 'done' ? 'done' : 'skipped',
          detail: null,
        },
      ],
      needsRebase: [],
      text,
    },
  });
  const left = chain('stopped', '#225 merged.');
  heardJob(left);
  expect(notices()).toMatchObject([
    { title: '#226 wasn’t moved onto main', body: '#225 merged.', action: { label: 'Open #225' } },
  ]);
  notices()[0]?.action?.onClick();
  moveLayers(TAB.id, left);
  await vi.waitFor(() =>
    expect(bridge.calls).toContainEqual(['merge.moveLayers', { key, as: 'rozed-bot' }]),
  );
  heardJob(chain('done', 'Moved #226 onto main'));
  expect(notices()).toMatchObject([{ title: 'Moved #226 onto main', done: true }]);
  withdraw('Moved #226 onto main', '');

  moves = {
    kind: 'refused',
    refusal: { kind: 'busy', text: '#226 is still merging', rules: [], until: null, newer: null },
  };
  moveLayers(TAB.id, left);
  await vi.waitFor(() => expect(notices()).toHaveLength(1));
  expect(JSON.stringify(notices()[0])).toContain('#226 is still merging');
});

test('one whose header is on screen leaves it to that, which says how it ended too', () => {
  shown({ ...TAB, kind: 'pull' });
  hidden = headerDrawn(TAB.id);
  const key = '00000000-0000-4000-8000-000000000013';
  const unknown = { why: 'stopped', text: '', askAgain: false } as const;
  heardJob(earlier(key, { kind: 'unknown', ...unknown, shows: 'open' }));
  expect(notices()).toEqual([]);
  heardJob(earlier(key, { kind: 'merged' }));
  expect(notices()).toEqual([]);
  // Said now, main keeps nothing more of it.
  expect(bridge.calls).toContainEqual(['merge.dismiss', { key }]);
});

test('one whose tab is on screen without its header, as on a run of layers, says so in a toast', () => {
  shown({ ...TAB, kind: 'pull' });
  hidden = headerDrawn(TAB.id);
  hidden();
  const key = '00000000-0000-4000-8000-000000000017';
  heardJob(job(key, 'merge', { kind: 'sending' }));
  heardJob(
    job(key, 'merge', {
      kind: 'unknown',
      why: 'noAnswer',
      text: 'x',
      askAgain: false,
      shows: null,
    }),
  );
  expect(notices()).toMatchObject([
    { title: 'Merge not confirmed', action: { label: 'Open #225' } },
  ]);
});

test('an approval that can only go from GitHub has a button that opens it there on its toast', () => {
  shown(RECENT);
  const text = 'Couldn’t read every comment in your pending review.';
  const refusal = { kind: 'pendingUnread', text, rules: [], until: null, newer: null };
  const key = '00000000-0000-4000-8000-000000000021';
  heardJob({ ...job(key, 'merge', { kind: 'refused', refusal }), approval: 'failed' });
  expect(notices()).toMatchObject([
    { title: 'Couldn’t approve #225', body: text, action: { label: 'Submit it on GitHub' } },
  ]);
});

test('a press that was held and never went says so out of sight, but not one the reader took back', () => {
  shown(RECENT);
  const key = '00000000-0000-4000-8000-000000000018';
  heardJob(job(key, 'merge', { kind: 'checking' }));
  expect(notices()).toEqual([]);
  heardJob(job(key, 'merge', { kind: 'notSent', why: 'Couldn’t check it in time.' }));
  expect(notices()).toMatchObject([
    { title: '#225 not merged', body: 'Couldn’t check it in time.', tone: 'warning' },
  ]);
  withdraw('#225 not merged', 'Couldn’t check it in time.');
  heardJob(job(key, 'merge', { kind: 'checking' }));
  heardJob(job(key, 'merge', { kind: 'notSent', why: '' }));
  expect(notices()).toEqual([]);
});

test('a merge that ends with another tab on screen says so in a toast, once', () => {
  shown(RECENT);
  const key = '00000000-0000-4000-8000-000000000015';
  heardJob(job(key, 'merge', { kind: 'sending' }));
  heardJob(job(key, 'merge', { kind: 'pending', trouble: null }));
  expect(notices()).toEqual([]);
  heardJob(job(key, 'merge', { kind: 'merged' }));
  heardJob(job(key, 'merge', { kind: 'merged' }));
  expect(notices()).toMatchObject([{ title: 'Merged #225', done: true }]);
});

test('a merge refused once its tab is closed says why in a toast, with a way back to it', () => {
  shown({ ...TAB, kind: 'pull' });
  const key = '00000000-0000-4000-8000-000000000016';
  heardJob(job(key, 'override', { kind: 'sending' }));
  shown(RECENT);
  heardJob(
    job(key, 'override', {
      kind: 'refused',
      refusal: {
        kind: 'bypassChanged',
        text: 'The rules it bypasses have changed.',
        rules: [],
        until: null,
        newer: null,
      },
    }),
  );
  expect(notices()).toMatchObject([
    {
      title: 'Couldn’t merge #225',
      body: 'The rules it bypasses have changed.',
      tone: 'danger',
      action: { label: 'Open #225' },
    },
  ]);
});

test('offers the newer push a refusal names, or one Lo read since a refusal that names none', () => {
  const refusal: Omit<Refusal, 'newer'> = {
    kind: 'failed',
    text: 'Pull Request is not mergeable',
    rules: [],
    until: null,
  };
  const NEWER = 'b'.repeat(40);
  // GitHub's "not mergeable" just after a push names none: only a newer push read since is offered.
  expect(newerFrom({ ...refusal, newer: null }, HEAD, undefined)).toBeUndefined();
  expect(newerFrom({ ...refusal, newer: null }, HEAD, HEAD)).toBeUndefined();
  expect(newerFrom({ ...refusal, newer: null }, HEAD, NEWER)).toEqual({ from: HEAD, to: NEWER });
  // One that names it offers it, with the newer head as GitHub said, else as Lo read it since.
  const moved: Refusal = { ...refusal, kind: 'headMoved', newer: { from: HEAD, to: null } };
  expect(newerFrom(moved, HEAD, undefined)).toEqual({ from: HEAD, to: undefined });
  expect(newerFrom(moved, HEAD, NEWER)).toEqual({ from: HEAD, to: NEWER });
  expect(newerFrom({ ...moved, newer: { from: HEAD, to: 'c'.repeat(40) } }, HEAD, NEWER)).toEqual({
    from: HEAD,
    to: 'c'.repeat(40),
  });
});

/** What main was asked to take back. */
const takenBack = () => bridge.calls.filter(([channel]) => channel === 'merge.letGo');

/** Main has a write of `kind` to #225, which starts with an approval, as `change` says. */
function ships(kind: JobView['kind'], change: Partial<JobView> = {}): void {
  const ship: JobView = {
    ...job(ON, kind, { kind: 'sending' }),
    approval: 'now',
    stoppable: true,
    ...change,
  };
  merging.setState({ jobs: new Map([[pullKey('rozed-dev', 'e2e', 225), ship]]) });
}

test('an approve and merge says what it’s at for the submit dialog, from the press until it’s over, and whether it can be stopped', () => {
  expect(shipIn(TAB.id)).toBeUndefined();
  const says = (kind: JobView['kind'], change: Partial<JobView>) => {
    ships(kind, change);
    const { at, working, says: whole, stoppable } = shipIn(TAB.id) ?? {};
    return [at, working, whole, stoppable];
  };
  const checking = { state: { kind: 'checking' }, approval: 'waits' } as const;
  const held = 'Checking… then approves and merges into main';
  expect(says('merge', checking)).toEqual(['held', 'Checking…', held, true]);
  expect(says('merge', {})).toEqual(['approving', 'Approving…', 'Approving…', true]);
  for (const [kind, working, whole] of [
    ['merge', 'Merging…', 'Approved. Merging…'],
    ['enqueue', 'Adding…', 'Approved. Adding to the merge queue…'],
    ['autoMerge', 'Turning on…', 'Approved. Turning on auto-merge…'],
    ['whenReady', 'Turning on…', 'Approved. Turning on auto-merge…'],
  ] as const) {
    expect(says(kind, { approval: 'done' })).toEqual(['merging', working, whole, true]);
    const gone = { approval: 'done', stoppable: undefined } as const;
    expect(says(kind, gone)).toEqual(['merging', working, whole, false]);
  }
  const pending = { kind: 'pending', trouble: null } as const;
  expect(says('merge', { approval: 'done', state: pending })[0]).toBe('merging');
  expect(says('merge', { approval: 'done', state: { kind: 'merged' } })[0]).toBe('over');
  const never = { kind: 'notSent', why: '' } as const;
  expect(says('merge', { approval: 'done', state: never })[0]).toBe('over');
  for (const approval of ['waits', 'failed', 'unknown'] as const) {
    expect(says('merge', { approval, state: never })[0]).toBe('unapproved');
  }
  expect(shipIn('t9')).toBeUndefined();
  ships('merge', { approval: undefined });
  expect(shipIn(TAB.id)).toBeUndefined();
});

test('an approve and merge the submit dialog cancels is taken back only while main says it can be, and says how much of it never goes', async () => {
  ships('merge', { stoppable: undefined });
  stopShip(TAB.id);
  ships('merge');
  stopShip('t9');
  expect(takenBack()).toEqual([]);

  const had = 'Your approval had already gone.';
  for (const [went, kind, said] of [
    ['all', 'merge', [['Cancelled your approval', '']]],
    ['rest', 'merge', [['Cancelled the merge of #225', had]]],
    ['rest', 'enqueue', [['Cancelled adding #225 to the merge queue', had]]],
    ['left', 'merge', [['Couldn’t cancel the merge of #225', 'It had already gone.']]],
    // How it ended says itself.
    ['over', 'merge', []],
  ] as const) {
    letsGo = () => ({ went, moved: null });
    ships(kind);
    stopShip(TAB.id);
    await answered();
    expect(notices().map(({ title, body }) => [title, body])).toEqual(said);
    for (const { title, body } of notices()) withdraw(title, body);
  }
  expect(takenBack()).toEqual(Array.from({ length: 5 }, () => ['merge.letGo', { key: ON }]));
});

test('a cancel main never answers says that it may still go, with why', async () => {
  letsGo = () => {
    throw new Error('Main is gone.');
  };
  ships('merge');
  stopShip(TAB.id);
  await answered();
  expect(notices()).toMatchObject([
    {
      title: 'Couldn’t cancel the merge of #225',
      body: 'It may still go.',
      tone: 'danger',
      details: 'Main is gone.',
    },
  ]);
});
