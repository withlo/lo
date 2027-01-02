// How the window words a merge status: the header's line for each kind, the panel's head and
// reasons, and the methods; and a GitHub stack's merge, as one, a chain's, a layer at a time, and one
// that your approval goes before.

import { expect, test } from 'vitest';

import type {
  Approval,
  Blocker,
  JobView,
  MergeState,
  MoveStatus,
  Named,
  Offer,
  Placement,
  PlanKind,
  Progress,
  QueuePlace,
  Together,
} from '../contract.ts';
import { NO_OFFERS, jobOf } from './test/states.ts';
import {
  cancelledMerge,
  cantAutoMerge,
  cantMerge,
  cantOverride,
  cantShip,
  chainSteps,
  confirmLabel,
  couldntCancel,
  doneLine,
  headerLine,
  layerLine,
  leftLayers,
  methodNote,
  methodsOf,
  moveLabel,
  nextOf,
  onceLine,
  ordinal,
  outcomeDetail,
  outcomeTitle,
  panelHead,
  panelLabel,
  passedLine,
  queueLine,
  refusalText,
  rowPage,
  rowsOf,
  shipSteps,
  shipWarning,
  shownMethod,
  skipsOf,
  stays,
  steppedMethod,
  thenGoes,
  type Said,
  type Who,
} from './words.ts';

/** When the tests' statuses were read: now, so none is out of date unless a test says. */
const NOW = Date.now();

const PULL_PAGE = 'https://github.com/rozed-dev/e2e/pull/148';
const RUN = 'https://github.com/rozed-dev/e2e/actions/runs/1';

/** The account and repo a merge acts as, by name. */
const WHO: Who = { login: 'rozed-bot', repo: 'rozed-dev/e2e' };

/** A pull request ready to squash into `main`, with `change`. */
function state(change: Partial<MergeState> = {}): MergeState {
  return {
    verdict: 'ready',
    position: null,
    blockers: [],
    autoMerge: null,
    partial: false,
    incomplete: null,
    action: { kind: 'merge', methods: ['MERGE', 'SQUASH', 'REBASE'], method: 'SQUASH' },
    auto: { kind: 'notPossible', reason: 'ready' },
    override: { kind: 'notPossible', reason: 'nothingToSkip' },
    ship: { kind: 'notPossible', reason: 'own' },
    afterPush: 'noReview',
    pastChanges: false,
    picked: 'SQUASH',
    methods: { merge: true, squash: true, rebase: true },
    signedCommits: false,
    unchecked: [],
    base: 'main',
    queue: { required: false, method: null },
    yours: null,
    approvedBy: [],
    checks: { passed: 0, total: 0 },
    url: PULL_PAGE,
    head: 'a'.repeat(40),
    readAt: NOW,
    stale: null,
    stall: null,
    off: null,
    place: { kind: 'alone' },
    commits: 'read',
    offers: NO_OFFERS,
    ...change,
  };
}

/** Blocked by `e4/gated`'s rules: a failed check, an approval from a code owner, a conversation. */
const GATED = state({
  verdict: 'blocked',
  base: 'e4/gated',
  action: { kind: 'notPossible', reason: 'blocked' },
  blockers: [
    { kind: 'check', check: { name: 'ci', state: 'failed', url: RUN } },
    { kind: 'conversations', unresolved: 1, cutShort: false },
    {
      kind: 'approvals',
      more: 1,
      codeOwners: [{ kind: 'user', login: 'rozed-bot' }],
      codeOwnerRule: true,
    },
    { kind: 'check', check: { name: 'e2e', state: 'running', url: null } },
    { kind: 'check', check: { name: 'lint', state: 'running', url: null } },
  ],
});

const known = (value: MergeState) => headerLine({ kind: 'known', state: value });

test('the header says each kind in one line, and opens the panel while it can merge', () => {
  expect(known(state())).toEqual({
    kind: 'ready',
    verdict: 'Ready to merge',
    detail: 'Squash into main',
    opens: true,
  });
  expect(known(GATED)).toMatchObject({
    kind: 'blocked',
    verdict: 'Can’t merge',
    detail: '1 check failed · 1 unresolved · review required · 2 checks running',
  });
  expect(
    known(
      state({
        verdict: 'waiting',
        blockers: [
          { kind: 'approvals', more: 1, codeOwners: [], codeOwnerRule: false },
          { kind: 'check', check: { name: 'ci', state: 'running', url: null } },
        ],
      }),
    ),
  ).toMatchObject({
    kind: 'waiting',
    verdict: 'Can’t merge yet',
    detail: 'Review required · 1 check running',
  });
  expect(
    known(
      state({
        verdict: 'blocked',
        blockers: [{ kind: 'conflicts' }, { kind: 'draft' }],
      }),
    )?.detail,
  ).toBe('Conflicts · draft');
  expect(
    known(
      state({
        verdict: 'blocked',
        autoMerge: { method: 'SQUASH', by: 'rozed-bot' },
        blockers: [{ kind: 'outOfDate' }],
      }),
    )?.detail,
  ).toBe('Branch out of date · auto-merge is on');
  expect(known(state({ verdict: 'queued', position: 3 }))).toMatchObject({
    kind: 'queued',
    verdict: 'Queued, 3rd',
    opens: true,
  });
  const auto = state({
    verdict: 'waiting',
    autoMerge: { method: 'SQUASH', by: 'rozed-bot' },
    blockers: [{ kind: 'approvals', more: 1, codeOwners: [], codeOwnerRule: false }],
  });
  // The verdict says it all, but where it joins a merge queue first.
  expect(known(auto)).toEqual({
    kind: 'auto',
    verdict: 'Auto-merge is on',
    detail: undefined,
    opens: true,
  });
  expect(known({ ...auto, queue: { required: true, method: 'SQUASH' } })).toMatchObject({
    verdict: 'Auto-merge is on',
    detail: 'waiting to join',
  });
  expect(known(state({ verdict: 'merged' }))).toEqual({
    kind: 'merged',
    verdict: 'Merged',
    detail: 'into main',
    opens: false,
  });
  expect(known(state({ verdict: 'closed' }))).toMatchObject({ verdict: 'Closed', opens: false });
  expect(
    known(
      state({
        action: { kind: 'enqueue', method: 'SQUASH' },
        queue: { required: true, method: 'SQUASH' },
      }),
    ),
  ).toMatchObject({ verdict: 'Ready for merge queue', detail: 'Merge queue for main' });
});

test('the header says what merges it past changes requested, where no rule stops that', () => {
  const asked: Blocker = { kind: 'changesRequested', by: ['mira-chen'] };
  const running: Blocker = { kind: 'check', check: { name: 'ci', state: 'running', url: null } };
  const failed: Blocker = { kind: 'check', check: { name: 'lint', state: 'failed', url: null } };
  const auto = state({
    verdict: 'blocked',
    autoMerge: { method: 'SQUASH', by: 'jun-park' },
    blockers: [asked, running],
    pastChanges: true,
  });
  expect(known(auto)).toEqual({
    kind: 'auto',
    verdict: 'Changes requested',
    detail: 'auto-merge is on',
    opens: true,
  });
  expect(panelHead(auto)).toMatchObject({
    kind: 'auto',
    verdict: 'Changes requested',
    after: 'Auto-merge is on · squash · turned on by jun-park',
  });
  const unknown = { ...auto, autoMerge: { method: null, by: null } };
  expect(panelHead(unknown)).toMatchObject({ after: 'Auto-merge is on' });
  // Where one may, or something else is in the way, it can't merge.
  const blocked = { kind: 'blocked', verdict: 'Can’t merge' };
  expect(known({ ...auto, pastChanges: false })).toMatchObject({
    ...blocked,
    detail: 'Changes requested · 1 check running · auto-merge is on',
  });
  expect(known({ ...auto, blockers: [asked, failed] })).toMatchObject(blocked);
  expect(known({ ...auto, blockers: [failed] })).toMatchObject(blocked);
  expect(known({ ...auto, blockers: [] })).toMatchObject(blocked);
  expect(known({ ...auto, autoMerge: null })).toMatchObject(blocked);
  // In the queue, whatever the rules, the request comes before when it merges.
  const queued = state({ verdict: 'queued', position: 2, blockers: [asked] });
  const place: QueuePlace = {
    kind: 'listed',
    position: 2,
    state: 'QUEUED',
    timeToMerge: 720,
    failed: [],
    partial: false,
  };
  expect(known(queued)).toMatchObject({ verdict: 'Queued, 2nd', detail: 'changes requested' });
  expect(headerLine({ kind: 'known', state: queued }, { place, left: null })).toMatchObject({
    verdict: 'Queued, 2nd',
    detail: 'changes requested · merges in about 12 min',
  });
});

test('the header says it’s checking before the first read, and that it can’t when that fails', () => {
  expect(headerLine(undefined)).toBeUndefined();
  expect(headerLine({ kind: 'none', why: 'Sign in to merge' })).toBeUndefined();
  // The panel opens on either, saying the same, with the reason for a failure.
  expect(headerLine({ kind: 'loading' })).toEqual({
    kind: 'waiting',
    verdict: 'Checking…',
    detail: undefined,
    opens: true,
  });
  expect(headerLine({ kind: 'failed', why: 'GitHub answered 502' })).toEqual({
    kind: 'waiting',
    verdict: 'Can’t check merge status',
    detail: undefined,
    opens: true,
  });
});

test('a ready pull request GitHub may not have told all of never looks clean, and says why', () => {
  const unsure = [
    [state({ incomplete: 'checksCutShort' }), 'Over 1,000 checks'],
    [state({ incomplete: 'readAgain' }), 'Checking…'],
    [state({ partial: true }), 'Some rules aren’t shown'],
  ] as const;
  for (const [value, detail] of unsure) {
    expect(known(value)).toMatchObject({ kind: 'waiting', verdict: 'Ready to merge', detail });
    expect(panelHead(value).kind).toBe('waiting');
  }
});

test('a status Lo couldn’t read again, or hasn’t for long, says when it was checked in its panel', () => {
  const failed = state({ stale: 'GitHub answered 502', readAt: NOW - 3 * 60_000 });
  // The header's line is the verdict and its one detail, however old.
  expect(headerLine({ kind: 'known', state: failed })).toEqual({
    kind: 'ready',
    verdict: 'Ready to merge',
    detail: 'Squash into main',
    opens: true,
  });
  expect(rowsOf(failed, NOW).at(-1)).toMatchObject({
    key: 'stale',
    title: 'Checked 3 min ago',
    detail: 'GitHub answered 502',
    inTheWay: false,
  });
  const old = state({ verdict: 'queued', position: 1, readAt: NOW - 12 * 60_000 });
  expect(headerLine({ kind: 'known', state: old })).toMatchObject({
    verdict: 'Queued, 1st',
    detail: undefined,
  });
  expect(rowsOf(old, NOW).at(-1)).toMatchObject({ title: 'Checked 12 min ago', detail: undefined });
  // The poller can't read, worded by why GitHub gave no answer.
  const hung = state({ stall: { kind: 'timeout' }, readAt: NOW - 60_000 });
  expect(rowsOf(hung, NOW).at(-1)).toMatchObject({
    title: 'Checked 1 min ago',
    detail: 'GitHub didn’t respond.',
  });
  // A merge stays merged.
  expect(rowsOf(state({ verdict: 'merged', readAt: 0 }), NOW).at(-1)?.key).not.toBe('stale');
});

test('the panel has a row for each reason, checks of a state together with their runs', () => {
  const rows = rowsOf(GATED);
  expect(rows.map((row) => [row.key, row.title])).toEqual([
    ['checks-failed', '1 required check failed'],
    ['conversations', '1 unresolved thread'],
    ['approvals', 'Review required'],
    ['checks-running', '2 checks running'],
  ]);
  expect(rows[0]?.subs).toEqual([
    {
      key: '0',
      name: 'ci',
      note: 'failed',
      tone: 'fail',
      link: { label: 'Open in browser', url: RUN },
    },
  ]);
  expect(rows[1]?.nextThread).toBe(true);
  expect(rows[2]?.detail).toBe('1 more approval, and 1 from a code owner: @rozed-bot.');
  // `gx` opens a reason's page, or its first check's run.
  expect(rows[0] && rowPage(rows[0])).toBe(RUN);
  expect(rows[3] && rowPage(rows[3])).toBeUndefined();
  expect(panelHead(GATED)).toEqual({
    kind: 'blocked',
    verdict: 'Can’t merge',
    before: 'Into',
    branch: 'e4/gated',
    after: undefined,
  });
});

test('rules Lo doesn’t check, and a block it may not see all of, are said and linked', () => {
  const rows = rowsOf({
    ...GATED,
    blockers: [{ kind: 'unexplained', url: PULL_PAGE }],
    unchecked: [
      { kind: 'signatures' },
      { kind: 'locked' },
      { kind: 'other', type: 'max_file_size' },
    ],
  });
  expect(rows.map((row) => [row.title, row.detail])).toEqual([
    ['Blocked by GitHub', undefined],
    ['Commits must be signed', 'Not checked.'],
    ['e4/gated is locked', 'Not checked.'],
    ['Another rule on e4/gated', 'Not checked.'],
  ]);
  expect(rows[0]?.link).toEqual({ label: 'Open on GitHub', url: PULL_PAGE });
  expect(rows.filter((row) => row.inTheWay)).toHaveLength(1);
  const partial = rowsOf({ ...GATED, partial: true });
  expect(partial.at(-1)).toMatchObject({
    title: 'Some rules aren’t shown',
    link: { label: 'Open on GitHub', url: PULL_PAGE },
    inTheWay: false,
  });
  const cutShort = rowsOf({ ...GATED, incomplete: 'checksCutShort' });
  expect(cutShort.at(-1)).toMatchObject({
    title: 'Over 1,000 checks',
    detail: 'The first 1,000 are shown.',
  });
});

test('commits it may take from a pull request Lo couldn’t read are said once that’s sure, where it can merge', () => {
  expect(rowsOf(state({ commits: 'unread' }), NOW, WHO)).toEqual([
    expect.objectContaining({
      kind: 'info',
      title: 'May include commits from other open pull requests Lo couldn’t read',
      inTheWay: false,
    }),
  ]);
  const above = { kind: 'refused', why: 'Merge #137 first', again: false } as const;
  const quiet: Partial<MergeState>[] = [
    { commits: 'reading' },
    { commits: 'read' },
    { commits: 'unread', place: above },
    { commits: 'unread', place: { kind: 'convert', offer: 'x' } },
    { commits: 'unread', place: { kind: 'unread', why: 'x', details: null, tries: 1 } },
    { commits: 'unread', place: null },
    { commits: 'unread', verdict: 'merged' },
  ];
  for (const change of quiet) {
    expect(rowsOf(state(change), NOW, WHO)).toEqual([]);
  }
});

test('a ready pull request that can’t merge names the account or the repo why', () => {
  const noPermission = state({ action: { kind: 'notPossible', reason: 'noPermission' } });
  expect(rowsOf(noPermission, NOW, WHO)).toEqual([
    expect.objectContaining({
      key: 'noPermission',
      title: 'rozed-bot can’t merge into main',
      detail: 'Merging requires write access.',
      inTheWay: true,
    }),
  ]);
  // Who, when the window can't say.
  expect(rowsOf(noPermission)[0]?.title).toBe('This account can’t merge into main');
  expect(
    rowsOf(state({ action: { kind: 'notPossible', reason: 'noMethod' } }), NOW, WHO)[0]?.title,
  ).toBe('rozed-dev/e2e allows no merge method');
});

test('the panel’s head says which revision merges into what, and as whom', () => {
  const goes = { revision: 'r5', login: 'rozed-bot' };
  expect(panelHead(state(), goes)).toEqual({
    kind: 'ready',
    verdict: 'Ready to merge',
    before: 'r5 into',
    branch: 'main',
    after: 'as rozed-bot',
  });
  // Held until Lo has checked it, it says what it does then.
  const then = (kind: PlanKind, approves?: 'first' | 'alone') =>
    thenGoes({ kind, base: 'main', approves }, goes);
  expect(then('merge')).toEqual({
    before: 'Then merges r5 into',
    branch: 'main',
    after: 'as rozed-bot',
  });
  expect(then('enqueue').before).toBe('Then adds r5 to the merge queue for');
  expect(then('autoMerge').before).toBe('Then turns on auto-merge into');
  expect(then('merge', 'first').before).toBe('Then approves and merges r5 into');
  expect(then('autoMerge', 'alone')).toEqual({
    before: 'Then approves r5',
    branch: undefined,
    after: 'as rozed-bot',
  });
  expect(panelHead(state())).toEqual({
    kind: 'ready',
    verdict: 'Ready to merge',
    before: 'Into',
    branch: 'main',
    after: undefined,
  });
  expect(
    panelHead(
      state({
        verdict: 'waiting',
        autoMerge: { method: 'SQUASH', by: 'tess-okafor' },
        blockers: [{ kind: 'approvals', more: 1, codeOwners: [], codeOwnerRule: false }],
      }),
    ),
  ).toEqual({
    kind: 'auto',
    verdict: 'Auto-merge is on',
    before: undefined,
    branch: undefined,
    after: 'Squash · turned on by tess-okafor',
  });
  expect(
    panelHead(
      state({ action: { kind: 'enqueue', method: null }, queue: { required: true, method: null } }),
    ),
  ).toEqual({
    kind: 'ready',
    verdict: 'Ready for merge queue',
    before: 'Into',
    branch: 'main',
    after: undefined,
  });
});

test('a ready pull request’s panel says who approved it and what passed', () => {
  expect(passedLine(state({ approvedBy: ['jun-park'], checks: { passed: 12, total: 12 } }))).toBe(
    'Approved by jun-park · 12 checks passed',
  );
  expect(passedLine(state({ checks: { passed: 1, total: 1 } }))).toBe('1 check passed');
  expect(passedLine(state())).toBeUndefined();
  // Blocked, its reasons say how it stands.
  expect(passedLine({ ...GATED, approvedBy: ['jun-park'] })).toBeUndefined();
});

test('the methods step round those allowed, and say which are off', () => {
  const two = state({
    action: { kind: 'merge', methods: ['SQUASH', 'REBASE'], method: 'SQUASH' },
    methods: { merge: false, squash: true, rebase: true },
  });
  expect(shownMethod(two, undefined, 'merge')).toBe('SQUASH');
  expect(steppedMethod(two, undefined, 'merge', 1)).toBe('REBASE');
  expect(steppedMethod(two, 'REBASE', 'merge', 1)).toBe('SQUASH');
  expect(steppedMethod(two, undefined, 'merge', -1)).toBe('REBASE');
  // A method chosen that's no longer allowed falls back to the one picked first.
  expect(shownMethod(two, 'MERGE', 'merge')).toBe('SQUASH');
  expect(methodNote(two)).toBe('Merge commit is off in this repo.');
  expect(methodNote(state({ methods: { merge: true, squash: false, rebase: false } }))).toBe(
    'Squash and Rebase are off in this repo.',
  );
  expect(methodNote(state({ signedCommits: true }))).toBe(
    'main requires signed commits, so Rebase is off.',
  );
  expect(methodNote(state())).toBeUndefined();
});

test('auto-merge and a merge past the rules choose among what the repo allows, blocked as it is', () => {
  const blocked = state({
    verdict: 'waiting',
    action: { kind: 'notPossible', reason: 'blocked' },
    methods: { merge: false, squash: true, rebase: true },
    picked: 'SQUASH',
  });
  expect(methodsOf(blocked, 'merge')).toEqual([]);
  expect(steppedMethod(blocked, undefined, 'merge', 1)).toBeUndefined();
  for (const asked of ['autoMerge', 'override'] as const) {
    expect(methodsOf(blocked, asked)).toEqual(['SQUASH', 'REBASE']);
    expect(shownMethod(blocked, undefined, asked)).toBe('SQUASH');
    expect(shownMethod(blocked, 'REBASE', asked)).toBe('REBASE');
    expect(methodsOf({ ...blocked, signedCommits: true }, asked)).toEqual(['SQUASH']);
  }
  // Into a merge queue, its settings choose, but not for a merge straight past it.
  const queued = { ...blocked, queue: { required: true, method: 'REBASE' } } as const;
  expect(methodsOf(queued, 'autoMerge')).toEqual([]);
  expect(shownMethod(queued, 'SQUASH', 'autoMerge')).toBe('REBASE');
  expect(methodsOf(queued, 'override')).toEqual(['SQUASH', 'REBASE']);
  expect(shownMethod(queued, undefined, 'override')).toBe('SQUASH');
});

test('a pull request blocked from a merge queue shows the queue’s method, or none', () => {
  const blocked = {
    verdict: 'blocked',
    base: 'e4/queued',
    action: { kind: 'notPossible', reason: 'blocked' },
    picked: 'MERGE',
  } as const;
  // The queue squashes, whatever was picked for the repository.
  expect(
    shownMethod(
      state({ ...blocked, queue: { required: true, method: 'SQUASH' } }),
      'MERGE',
      'merge',
    ),
  ).toBe('SQUASH');
  // Its settings hidden from the account, it names none.
  expect(
    shownMethod(state({ ...blocked, queue: { required: true, method: null } }), undefined, 'merge'),
  ).toBeUndefined();
  // Straight in, it's the one picked.
  expect(shownMethod(state(blocked), undefined, 'merge')).toBe('MERGE');
  // Where the method control would be, the queue's settings choose it.
  expect(queueLine('SQUASH')).toBe('Squash, set by the merge queue');
  expect(queueLine(null)).toBe('Method set by the merge queue');
});

test('places in a queue read as ordinals', () => {
  expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101].map(ordinal)).toEqual([
    '1st',
    '2nd',
    '3rd',
    '4th',
    '11th',
    '12th',
    '13th',
    '21st',
    '22nd',
    '101st',
  ]);
});

test('a queued pull request’s place, as Lo last read its queue, says when it should merge, or that it’s leaving', () => {
  const queued = { kind: 'known', state: state({ verdict: 'queued', position: 2 }) } as const;
  expect(headerLine(queued)).toMatchObject({ verdict: 'Queued, 2nd', detail: undefined });
  const place = {
    kind: 'listed',
    position: 3,
    state: 'AWAITING_CHECKS',
    timeToMerge: 720,
    failed: [],
    partial: false,
  } satisfies QueuePlace;
  expect(headerLine(queued, { place, left: null })).toEqual({
    kind: 'queued',
    verdict: 'Queued, 3rd',
    detail: 'merges in about 12 min',
    opens: true,
  });
  expect(headerLine(queued, { place: { ...place, timeToMerge: null }, left: null })).toMatchObject({
    verdict: 'Queued, 3rd',
    detail: undefined,
  });
  const failed = { ...place, state: 'UNMERGEABLE', timeToMerge: null } satisfies QueuePlace;
  expect(
    headerLine(queued, {
      place: { ...failed, failed: [{ name: 'ci', state: 'failed', url: RUN }] },
      left: null,
    }),
  ).toMatchObject({
    kind: 'blocked',
    verdict: 'Leaving merge queue',
    detail: 'ci failed',
  });
  expect(headerLine(queued, { place: failed, left: null })).toMatchObject({
    verdict: 'Leaving merge queue',
    detail: undefined,
  });
  // GitHub left part of the queue out: where Lo can't see it, GitHub's own read of its place stands.
  expect(
    headerLine(queued, { place: { kind: 'unlisted', partial: true }, left: null }),
  ).toMatchObject({ verdict: 'Queued, 2nd' });
  // The queue no longer lists it: it left, never the place it had, until its status says how.
  expect(headerLine(queued, { place: { kind: 'unlisted', partial: false }, left: null })).toEqual({
    kind: 'waiting',
    verdict: 'Left merge queue',
    detail: 'Checking…',
    opens: true,
  });
  // No longer queued, its queue's last read says nothing in the header.
  expect(headerLine({ kind: 'known', state: state() }, { place, left: null })).toMatchObject({
    verdict: 'Ready to merge',
  });
});

test('a refusal for GitHub giving no answer says its cause as a dimmed control does, else main’s words', () => {
  expect(refusalText({ text: '', cause: { kind: 'timeout' } })).toBe('No response');
  expect(refusalText({ text: '', cause: { kind: 'offline' } })).toBe('Offline');
  expect(refusalText({ text: '', cause: { kind: 'unknown' } })).toBe('Can’t reach GitHub');
  expect(refusalText({ text: 'This tab’s account has changed.' })).toBe(
    'This tab’s account has changed.',
  );
});

test('merging is off, with why, offline, while GitHub’s rate limit holds, signed out, or while it can’t merge', () => {
  expect(cantMerge(state(), 138)).toBeUndefined();
  expect(cantMerge(state({ off: { kind: 'offline', cause: { kind: 'offline' } } }), 138)).toBe(
    'Offline',
  );
  expect(cantMerge(state({ off: { kind: 'offline', cause: { kind: 'timeout' } } }), 138)).toBe(
    'No response',
  );
  const at = new Date(2026, 10, 16, 14, 5).getTime();
  expect(cantMerge(state({ off: { kind: 'paused', until: at } }), 138)).toBe(
    'GitHub’s rate limit resets at 14:05',
  );
  expect(cantMerge(state({ off: { kind: 'signedOut' } }), 138, WHO)).toBe(
    'rozed-bot is signed out',
  );
  expect(cantMerge(state({ off: { kind: 'signedOut' } }), 138)).toBe('This account is signed out');
  // Blocked, it's the reasons' titles, a line each.
  expect(
    cantMerge(
      state({
        verdict: 'blocked',
        action: { kind: 'notPossible', reason: 'blocked' },
        blockers: [{ kind: 'draft' }, { kind: 'conflicts' }],
      }),
      142,
    ),
  ).toBe('Draft pull request\nConflicts with main');
  expect(
    cantMerge(
      state({ verdict: 'blocked', action: { kind: 'notPossible', reason: 'blocked' } }),
      142,
    ),
  ).toBe('Blocked by GitHub');
  expect(
    cantMerge(state({ verdict: 'closed', action: { kind: 'notPossible', reason: 'closed' } }), 9),
  ).toBe('#9 is closed');
  expect(
    cantMerge(state({ verdict: 'merged', action: { kind: 'notPossible', reason: 'merged' } }), 9),
  ).toBe('#9 is already merged');
  expect(
    cantMerge(state({ verdict: 'queued', action: { kind: 'notPossible', reason: 'queued' } }), 9),
  ).toBe('#9 is already in the merge queue');
  expect(
    cantMerge(state({ action: { kind: 'notPossible', reason: 'noPermission' } }), 9, WHO),
  ).toBe('rozed-bot can’t merge into main');
  expect(cantMerge(state({ action: { kind: 'notPossible', reason: 'noMethod' } }), 9, WHO)).toBe(
    'rozed-dev/e2e allows no merge method',
  );
  expect(cantMerge(state({ incomplete: 'checksCutShort' }), 138)).toBe(
    '#138 has over 1,000 checks',
  );
});

test('auto-merge and a merge past the rules say in a few words why they can’t', () => {
  const auto = (reason: Extract<MergeState['auto'], { kind: 'notPossible' }>['reason']) =>
    cantAutoMerge(state({ auto: { kind: 'notPossible', reason } }), 138, WHO);
  expect(cantAutoMerge(state({ auto: { kind: 'on' } }), 138)).toBeUndefined();
  expect(auto('ready')).toBe('#138 can merge now');
  expect(auto('noPermission')).toBe('rozed-bot can’t add to the merge queue');
  expect(auto('notAllowed')).toBe(
    'rozed-dev/e2e doesn’t allow auto-merge, or rozed-bot can’t merge',
  );
  expect(auto('cantTurnOff')).toBe('rozed-bot can’t turn off auto-merge');
  // Blocked, only what waiting won't clear.
  expect(
    cantAutoMerge(
      state({
        verdict: 'blocked',
        auto: { kind: 'notPossible', reason: 'blocked' },
        blockers: [
          { kind: 'conflicts' },
          { kind: 'check', check: { name: 'ci', state: 'running', url: null } },
        ],
      }),
      138,
    ),
  ).toBe('Conflicts with main');
  expect(
    cantAutoMerge(
      state({ auto: { kind: 'on' }, off: { kind: 'offline', cause: { kind: 'offline' } } }),
      138,
    ),
  ).toBe('Offline');

  const override = (reason: Extract<MergeState['override'], { kind: 'notPossible' }>['reason']) =>
    cantOverride(state({ override: { kind: 'notPossible', reason } }), 138, WHO);
  expect(cantOverride(state({ override: { kind: 'override' } }), 138)).toBeUndefined();
  expect(override('nothingToSkip')).toBe('No rule blocks #138');
  expect(override('noPermission')).toBe('rozed-bot can’t bypass rules for main');
  expect(override('draft')).toBe('Draft pull requests can’t merge');
  expect(override('conflicts')).toBe('#138 conflicts with main');
  expect(override('stackLayer')).toBe('Only a GitHub stack’s bottom layer can bypass rules');

  // Where it sits, in main's words.
  const where = { kind: 'where', why: 'Merge #137 first' } as const;
  expect(cantAutoMerge(state({ auto: where }), 138, WHO)).toBe(where.why);
  expect(cantOverride(state({ override: where }), 138, WHO)).toBe(where.why);
});

/** A merge of #138 into `main` that went, standing as `now`, with `change`. */
function job(now: JobView['state'], change: Partial<JobView> = {}): JobView {
  return {
    key: '00000000-0000-4000-8000-000000000001',
    owner: 'rozed-dev',
    repo: 'e2e',
    number: 138,
    login: 'rozed-bot',
    kind: 'merge',
    method: 'SQUASH',
    base: 'main',
    head: 'a'.repeat(40),
    already: false,
    together: null,
    state: now,
    ...change,
  };
}

test('a merge that went says how it ended: done, refused, or not known', () => {
  expect(doneLine(job({ kind: 'merged' }))).toBe('Merged #138');
  expect(doneLine(job({ kind: 'enqueued' }, { kind: 'enqueue', base: 'e4/queued' }))).toBe(
    'Added #138 to merge queue',
  );
  expect(doneLine(job({ kind: 'autoMergeOn' }, { kind: 'autoMerge' }))).toBe(
    'Turned on auto-merge for #138',
  );
  expect(doneLine(job({ kind: 'autoMergeOff' }, { kind: 'autoMergeOff' }))).toBe(
    'Turned off auto-merge for #138',
  );
  expect(doneLine(job({ kind: 'pending', trouble: null }))).toBeUndefined();
  const refusal = { kind: 'conflict', text: 'It conflicts.', rules: [], until: null, newer: null };
  const refused = job({ kind: 'refused', refusal });
  expect(outcomeTitle(refused)).toBe('Couldn’t merge #138');
  expect(outcomeDetail(refused)).toBe('It conflicts.');
  expect(outcomeTitle(job({ kind: 'refused', refusal }, { kind: 'enqueue' }))).toBe(
    'Couldn’t add #138 to the merge queue',
  );
  expect(outcomeTitle(job({ kind: 'refused', refusal }, { kind: 'autoMerge' }))).toBe(
    'Couldn’t turn on auto-merge',
  );
  expect(outcomeTitle(job({ kind: 'refused', refusal }, { kind: 'autoMergeOff' }))).toBe(
    'Couldn’t turn off auto-merge',
  );
  const lost = {
    kind: 'unknown',
    why: 'noAnswer',
    text: 'Its answer was lost.',
    askAgain: false,
    shows: 'open',
  } as const;
  // Following a merge GitHub was already running says nothing more.
  const unknown = job(lost, { already: true });
  expect(outcomeTitle(unknown)).toBe('Merge not confirmed');
  expect(outcomeDetail(unknown)).toBe('Its answer was lost. #138 is still open.');
  expect(outcomeTitle(job(lost, { kind: 'whenReady' }))).toBe('Auto-merge not confirmed');
  expect(outcomeTitle(job({ kind: 'merged' }))).toBeUndefined();
});

const STACK: Together = {
  kind: 'stack',
  stack: 90,
  below: [
    { number: 136, title: '', head: 'c'.repeat(40), review: null, checks: null },
    { number: 137, title: '', head: 'd'.repeat(40), review: null, checks: null },
  ],
  above: [139],
};

/** How #90's merge went, its three layers as the Stacks API said. */
function stacked(landed: number[] | null): Progress {
  return {
    kind: 'stack',
    layers: [136, 137, 138].map((number) => ({ number, title: '', state: 'open' })),
    above: [139],
    takenAt: NOW,
    landed,
  };
}

test('a merge’s button names the pull request, or a GitHub stack’s layers, planned yet or not', () => {
  const plan = { kind: 'merge', number: 138 } as const;
  expect(confirmLabel({ ...plan, together: null })).toBe('Merge #138');
  expect(confirmLabel({ ...plan, together: STACK })).toBe('Merge 3 layers');
  expect(confirmLabel({ ...plan, kind: 'enqueue' })).toBe('Add to merge queue');
  expect(confirmLabel({ ...plan, kind: 'enqueue', together: STACK })).toBe(
    'Add 3 layers to merge queue',
  );
  for (const kind of ['autoMerge', 'whenReady'] as const) {
    expect(confirmLabel({ ...plan, kind })).toBe('Turn on auto-merge');
  }
  expect(confirmLabel({ ...plan, kind: 'override' })).toBe('Bypass rules and merge');

  const placed: Placement = { kind: 'stack', stack: 90, below: [136, 137] };
  expect(panelLabel(placed, false, 138)).toBe('Merge 3 layers');
  expect(panelLabel(placed, true, 138)).toBe('Add 3 layers to merge queue');
  expect(panelLabel({ kind: 'alone' }, false, 138)).toBe('Merge #138');
  expect(panelLabel(undefined, true, 138)).toBe('Add to merge queue');
});

test('turning on auto-merge says what GitHub does, and once what', () => {
  const named: Named = {
    blockers: [
      { kind: 'check', check: { name: 'e2e (chromium)', state: 'running', url: null } },
      { kind: 'check', check: { name: 'typecheck', state: 'running', url: null } },
    ],
    unchecked: [],
    partial: false,
    afterPush: 'keepsApprovals',
    queue: { required: false, method: null },
  };
  expect(onceLine({ kind: 'autoMerge', base: 'main', named }, 138)).toBe(
    'GitHub merges #138 into main once e2e (chromium) and typecheck pass.',
  );
  expect(onceLine({ kind: 'whenReady', base: 'e4/queued', named }, 138)).toBe(
    '#138 joins the merge queue for e4/queued once e2e (chromium) and typecheck pass.',
  );
});

test('a GitHub stack’s merge says it merged its layers', () => {
  expect(doneLine(job({ kind: 'merged' }, { together: stacked(null) }))).toBe('Merged 3 layers');
  expect(doneLine(job({ kind: 'enqueued' }, { kind: 'enqueue', together: stacked(null) }))).toBe(
    'Added 3 layers to merge queue',
  );
  expect(
    doneLine(job({ kind: 'pending', trouble: null }, { together: stacked(null) })),
  ).toBeUndefined();
});

test('a GitHub stack’s merge GitHub stopped says which layers went in, if any did', () => {
  const refusal = { kind: 'failed', text: 'GitHub stopped.', rules: [], until: null, newer: null };
  const stopped = (landed: number[] | null) =>
    job({ kind: 'refused', refusal }, { together: stacked(landed) });
  expect(outcomeTitle(stopped([]))).toBe('Couldn’t merge 3 layers');
  expect(outcomeTitle(stopped([136]))).toBe('Merged #136 only');
  expect(outcomeTitle(stopped([136, 137]))).toBe('Merged #136 and #137 only');
  expect(outcomeTitle(stopped(null))).toBe('Merge not confirmed');
  // The title says which; the reason is GitHub's.
  for (const landed of [[], [136], null]) {
    expect(outcomeDetail(stopped(landed))).toBe('GitHub stopped.');
  }
});

/** #138's merge, which went, its chain's run as far as `phase`, saying `text`. */
function ran(phase: 'moving' | 'done' | 'stopped', text: string | null): JobView {
  return job(
    { kind: 'merged' },
    { together: { kind: 'chain', phase, moves: [], needsRebase: [139], text } },
  );
}

test('a chain’s merge a layer at a time lists each move, and says how its run ended', () => {
  const chain: Extract<Together, { kind: 'chain' }> = {
    kind: 'chain',
    before: { pr: 138, from: 'feature', to: 'main' },
    after: [{ pr: 139, from: 'chain-1', to: 'main' }],
    needsRebase: [139, 140],
  };
  expect(chainSteps({ number: 138, base: 'main', method: 'SQUASH' }, chain)).toEqual([
    { key: 'before', title: 'Move #138 onto main.', detail: 'From feature.', branch: 'main' },
    { key: 'merge', title: 'Merge #138 into main.', detail: undefined, branch: 'main' },
    {
      key: 'after-139',
      title: 'Move #139 onto main.',
      detail: 'From chain-1. Needs a rebase.',
      branch: 'main',
    },
    { key: 'rebase-140', title: '#140 stays on main.', detail: 'Needs a rebase.', branch: 'main' },
  ]);
  // A merge commit lands #138's commits as they are: no rebase after one, and #140 isn't moved.
  expect(chainSteps({ number: 138, base: 'main', method: 'MERGE' }, chain)).toEqual([
    { key: 'before', title: 'Move #138 onto main.', detail: 'From feature.', branch: 'main' },
    { key: 'merge', title: 'Merge #138 into main.', detail: undefined, branch: 'main' },
    { key: 'after-139', title: 'Move #139 onto main.', detail: 'From chain-1.', branch: 'main' },
  ]);
  // Into a merge queue whose method Lo can't read, it says nothing of a rebase.
  expect(chainSteps({ number: 138, base: 'main', method: null }, chain).slice(2)).toEqual([
    { key: 'after-139', title: 'Move #139 onto main.', detail: 'From chain-1.', branch: 'main' },
    { key: 'rebase-140', title: '#140 stays on main.', detail: undefined, branch: 'main' },
  ]);

  expect(doneLine(ran('moving', null))).toBeUndefined();
  expect(doneLine(ran('done', null))).toBe('Merged #138');
  expect(outcomeTitle(ran('done', null))).toBeUndefined();
  // Moved once the reader asked, after it had stopped without them.
  expect(doneLine(ran('done', 'Moved #139 onto main'))).toBe('Moved #139 onto main');
  const stopped = ran('stopped', 'GitHub didn’t respond.');
  expect(outcomeTitle(stopped)).toBe('Couldn’t move the layers above #138');
  expect(outcomeDetail(stopped)).toBe('GitHub didn’t respond.');
});

/** #138's merge, at `now`, whose run stopped with the moves of #139 and up at `statuses`. */
function left(statuses: MoveStatus[], now: JobView['state'] = { kind: 'merged' }): JobView {
  const moves = statuses.map((status, at) => ({
    move: { pr: 139 + at, from: 'chain-1', to: 'main' },
    before: false,
    status,
    detail: null,
  }));
  const text = '#138 merged.';
  return job(now, {
    together: { kind: 'chain', phase: 'stopped', moves, needsRebase: [], text },
  });
}

test('a chain’s merge that left layers where they were names them, with what moves them', () => {
  const one = left(['unchanged', 'skipped']);
  expect(outcomeTitle(one)).toBe('#140 wasn’t moved onto main');
  expect(outcomeDetail(one)).toBe('#138 merged.');
  expect(moveLabel(one)).toBe('Move #140');
  const two = left(['skipped', 'skipped']);
  expect(outcomeTitle(two)).toBe('#139 and #140 weren’t moved onto main');
  expect(moveLabel(two)).toBe('Move 2 layers');
  // GitHub refused the first, so the second was never sent.
  const refused = left(['failed', 'skipped']);
  expect(outcomeTitle(refused)).toBe('Couldn’t move the layers above #138');
  expect(moveLabel(refused)).toBe('Move 2 layers');
  // Still in the queue, or refused, there's nothing to move them for.
  expect(leftLayers(left(['skipped'], { kind: 'enqueued' }))).toEqual([]);
});

/** The title of a press of `kind` that never went, for `why`. */
function unsent(kind: JobView['kind'], why: string): string | undefined {
  return outcomeTitle(jobOf({ kind: 'notSent', why }, { kind }));
}

test('a press that never went says what it didn’t do, and why, but one taken back', () => {
  const late = 'Couldn’t check it in time.';
  expect(unsent('merge', late)).toBe('#138 not merged');
  expect(unsent('enqueue', late)).toBe('#138 not added to merge queue');
  expect(unsent('autoMerge', late)).toBe('Auto-merge not turned on');
  expect(unsent('autoMergeOff', late)).toBe('Auto-merge not turned off');
  expect(outcomeDetail(jobOf({ kind: 'notSent', why: late }))).toBe(late);
  expect(unsent('merge', '')).toBeUndefined();
});

test('a chain’s merge that isn’t confirmed says Lo still checks, and what moves then', () => {
  const lost = { kind: 'unknown', why: 'noAnswer', text: 'GitHub didn’t respond.' } as const;
  const waits = jobOf(
    { ...lost, askAgain: false, shows: null },
    {
      together: { kind: 'chain', phase: 'waiting', moves: [], needsRebase: [139], text: null },
    },
  );
  expect(outcomeDetail(waits)).toBe(
    'GitHub didn’t respond. Still checking. The layers above move once it merges.',
  );
  expect(outcomeDetail({ ...waits, together: null })).toBe('GitHub didn’t respond.');
});

/** What's next after a merge that took `together` with it. */
function nextAfter(together: JobView['together']): number | undefined {
  return nextOf(jobOf({ kind: 'merged' }, { together }));
}

test('what’s next after a merge is the pull request above it, where one sat on it', () => {
  expect(nextAfter(null)).toBeUndefined();
  expect(
    nextAfter({ kind: 'stack', layers: [], above: [139, 140], takenAt: null, landed: [138] }),
  ).toBe(139);
  const chain = { kind: 'chain', phase: 'done', text: null } as const;
  const move = { pr: 139, from: 'merge/5/squash', to: 'main' };
  expect(
    nextAfter({
      ...chain,
      moves: [{ move, before: false, status: 'done', detail: null }],
      needsRebase: [139, 140],
    }),
  ).toBe(139);
  expect(nextAfter({ ...chain, moves: [], needsRebase: [139] })).toBe(139);
  expect(nextOf(jobOf({ kind: 'pending', trouble: null }))).toBeUndefined();
});

test('a GitHub stack’s layer says where it stands as it merges, once its state was read', () => {
  expect(layerLine({ review: 'approved', checks: 'passing' })).toBe('Approved · checks passed');
  expect(layerLine({ review: 'youRequestedChanges', checks: 'passing' })).toBe(
    'You requested changes · checks passed',
  );
  expect(layerLine({ review: 'changesRequested', checks: 'failing' })).toBe(
    'Changes requested · checks failed',
  );
  expect(layerLine({ review: null, checks: 'running' })).toBe('Checks running');
  expect(layerLine({ review: 'reviewRequired', checks: null })).toBe('Review required');
  expect(layerLine({ review: null, checks: null })).toBeUndefined();
});

test('a merge past the rules bypasses each reason, and the merge queue it merges straight past', () => {
  const said: Omit<Said, 'queue'> = {
    blockers: [
      { kind: 'approvals', more: 1, codeOwners: [], codeOwnerRule: false },
      { kind: 'check', check: { name: 'ci', state: 'running', url: null } },
    ],
    unchecked: [],
    partial: false,
    afterPush: 'keepsApprovals',
    base: 'e4/queued',
  };
  expect(skipsOf({ ...said, queue: { required: false, method: null } })).toEqual([
    '1 more approval',
    '1 check running: ci',
  ]);
  expect(skipsOf({ ...said, queue: { required: true, method: 'SQUASH' } })).toEqual([
    'The merge queue for e4/queued',
    '1 more approval',
    '1 check running: ci',
  ]);
  // The rules want a code owner's approval GitHub asks nobody for: the count says it.
  expect(
    skipsOf({
      ...said,
      blockers: [{ kind: 'approvals', more: 1, codeOwners: [], codeOwnerRule: true }],
      queue: { required: false, method: null },
    }),
  ).toEqual(['1 more approval']);
  expect(
    skipsOf({
      ...said,
      blockers: [{ kind: 'check', check: { name: 'test (node 20)', state: 'failed', url: RUN } }],
      unchecked: [{ kind: 'signatures' }],
      partial: true,
      queue: { required: false, method: null },
    }),
  ).toEqual([
    '1 required check failed: test (node 20)',
    'Commits must be signed',
    'Some rules aren’t shown',
  ]);
});

/**
 * What the panel says of the review blocked `e4/gated`'s pull request needs, with `more` approvals
 * to come and no code owner asked: the only one is its author, or one approved already, and GitHub
 * requests nobody.
 */
function gated(more: number, codeOwnerRule: boolean): string | undefined {
  return rowsOf(
    state({
      verdict: 'blocked',
      base: 'e4/gated',
      action: { kind: 'notPossible', reason: 'blocked' },
      blockers: [{ kind: 'approvals', more, codeOwners: [], codeOwnerRule }],
    }),
  ).find((row) => row.key === 'approvals')?.detail;
}

test('a code owner’s approval the rules require is named, though GitHub asked no one for it', () => {
  expect(gated(1, true)).toBe('1 more approval. e4/gated requires a code owner’s approval.');
  expect(gated(2, false)).toBe('2 more approvals.');
  expect(gated(0, true)).toBe('e4/gated requires a code owner’s approval.');
  // The title, "Review required", says the rest.
  expect(gated(0, false)).toBeUndefined();
});

/** What approving and merging #138 names, with `change`. */
function shipping(change: Partial<Offer> = {}, approval: Partial<Approval> = {}): Offer {
  return {
    key: '00000000-0000-4000-8000-000000000004',
    login: 'rozed-bot',
    kind: 'merge',
    method: 'SQUASH',
    base: 'main',
    head: 'a'.repeat(40),
    named: null,
    together: null,
    commits: 'read',
    approval: { again: false, comments: null, summary: false, alone: false, ...approval },
    ...change,
  };
}

/** What's left once you've approved: `ci` running, and with `more`, others' approvals. */
function remaining(more: number): NonNullable<Offer['named']> {
  const ci: Blocker = { kind: 'check', check: { name: 'ci', state: 'running', url: null } };
  const others: Blocker = { kind: 'approvals', more, codeOwners: [], codeOwnerRule: false };
  return {
    blockers: more > 0 ? [others, ci] : [ci],
    unchecked: [],
    partial: false,
    afterPush: 'keepsApprovals',
    queue: { required: false, method: null },
  };
}

/** The steps of approving r5 and merging #138 as `offer` names them, each with its detail. */
function steps(offer: Offer): [string, string | undefined][] {
  return shipSteps(offer, 138, 'r5').map(({ title, detail }) => [title, detail]);
}

test('approving and merging is a step for each: the approval with what goes with it, then what follows', () => {
  expect(steps(shipping())).toEqual([
    ['Approve r5.', undefined],
    ['Merge #138 into main.', undefined],
  ]);
  expect(steps(shipping({}, { again: true, comments: 2, summary: true }))[0]).toEqual([
    'Approve r5 again.',
    'Your summary and 2 pending comments go with it.',
  ]);
  expect(steps(shipping({}, { comments: 1 }))[0]?.[1]).toBe('1 pending comment goes with it.');
  expect(steps(shipping({}, { summary: true }))[0]?.[1]).toBe('Your summary goes with it.');

  // What it waits for once you've approved, others' approvals among it.
  const waits = shipping({ kind: 'autoMerge', named: remaining(1) });
  expect(steps(waits)[1]?.[0]).toBe(
    'Merge #138 into main once it has 1 more approval and ci passes.',
  );
  const ready = shipping({ kind: 'whenReady', base: 'e4/queued', named: remaining(0) });
  expect(steps(ready)[1]?.[0]).toBe('Add #138 to the merge queue for e4/queued once ci passes.');
  // On already, the rest is GitHub's.
  const on = shipping({ kind: 'autoMerge', named: remaining(0) }, { alone: true });
  expect(steps(on)[1]).toEqual(['Merge #138 into main once ci passes.', 'Auto-merge is on.']);
  const queued = shipping({ kind: 'enqueue' }, { alone: true });
  expect(steps(queued)[1]).toEqual(['Merge #138 into main.', 'It’s in the merge queue.']);

  const after = [{ pr: 139, from: 'chain-1', to: 'main' }];
  const chain: Together = { kind: 'chain', before: null, after, needsRebase: [139] };
  expect(steps(shipping({ together: chain })).map(([title]) => title)).toEqual([
    'Approve r5.',
    'Merge #138 into main.',
    'Move #139 onto main.',
  ]);
});

test('it warns of a push after your approval only where auto-merge Lo turns on would merge it', () => {
  const waits = shipping({ kind: 'autoMerge', named: remaining(0) });
  expect(shipWarning(waits)).toBe(
    'A commit pushed before it merges will merge with the same approvals. While Lo is open, auto-merge turns off if a commit is pushed after your approval.',
  );
  expect(shipWarning(shipping())).toBeUndefined();
  expect(shipWarning(shipping({ kind: 'autoMerge', named: remaining(0) }, { alone: true }))).toBe(
    undefined,
  );
  const asks = { ...remaining(0), afterPush: 'newApproval' } as const;
  expect(shipWarning(shipping({ kind: 'autoMerge', named: asks }))).toBeUndefined();
});

test('it says why it can’t approve and merge, but nothing while that’s read again', () => {
  const why = (reason: Extract<MergeState['ship'], { kind: 'notPossible' }>['reason']) =>
    cantShip(state({ ship: { kind: 'notPossible', reason } }), 138, WHO);
  expect(why('approved')).toBe('rozed-bot already approved #138');
  expect(why('cantApprove')).toBe('rozed-bot can’t approve #138');
  expect(why('elsewhere')).toBe('Your pending review is on another revision');
  expect(why('noAutoMerge')).toBe(
    'rozed-dev/e2e doesn’t allow auto-merge, or rozed-bot can’t merge',
  );
  expect(why('unread')).toBeUndefined();
  const unread = { ship: { kind: 'notPossible', reason: 'unread' } } as const;
  expect(cantShip(state({ ...unread, incomplete: 'checksCutShort' }), 138)).toBe(
    '#138 has over 1,000 checks',
  );
  const blockers: Blocker[] = [
    { kind: 'approvals', more: 1, codeOwners: [], codeOwnerRule: false },
    { kind: 'conflicts' },
  ];
  const blocked = { ship: { kind: 'notPossible', reason: 'blocked' }, blockers } as const;
  expect(cantShip(state({ verdict: 'blocked', ...blocked }), 138)).toBe('Conflicts with main');
  const where = { kind: 'where', why: '#137 would merge too' } as const;
  expect(cantShip(state({ ship: where }), 138)).toBe(where.why);
});

test('your approval that went first is said with how what followed it ended', () => {
  const done = (now: JobView['state'], change: Partial<JobView> = {}) =>
    job(now, { approval: 'done', ...change });
  const refusal = { kind: 'failed', text: 'No.', rules: [], until: null, newer: null };
  expect(doneLine(done({ kind: 'merged' }))).toBe('Approved and merged #138');
  expect(doneLine(done({ kind: 'enqueued' }))).toBe('Approved #138 and added it to merge queue');
  expect(doneLine(done({ kind: 'autoMergeOn' }))).toBe('Approved #138 and turned on auto-merge');
  // It was on, or in the queue, before.
  for (const kind of ['enqueued', 'autoMergeOn'] as const) {
    expect(doneLine(done({ kind }, { already: true }))).toBe('Approved #138');
  }
  const refused = { kind: 'refused', refusal } as const;
  // Held, and refused before it went.
  expect(outcomeTitle(job(refused, { approval: 'waits' }))).toBe('Couldn’t approve #138');
  const never = { kind: 'notSent', why: 'Couldn’t check it in time.' } as const;
  expect(outcomeTitle(job(never, { approval: 'waits' }))).toBe('#138 not approved');
  expect(outcomeTitle(done(refused))).toBe('Approved #138, but couldn’t merge it');
  expect(outcomeTitle(done(never))).toBe('Approved #138, but couldn’t merge it');
  expect(outcomeTitle(done(refused, { kind: 'whenReady' }))).toBe(
    'Approved #138, but couldn’t turn on auto-merge',
  );
  expect(outcomeTitle(job(refused, { approval: 'failed' }))).toBe('Couldn’t approve #138');
  const lost = { why: 'approval', text: '', askAgain: true, shows: null } as const;
  expect(outcomeTitle(job({ kind: 'unknown', ...lost }, { approval: 'unknown' }))).toBe(
    'Approval not confirmed',
  );
});

/** What's said of a press with `change`, cancelled before it merged anything, and once all of it had left. */
function cancels(change: Partial<JobView>): string[] {
  const press = jobOf({ kind: 'sending' }, change);
  return [cancelledMerge(press), couldntCancel(press)];
}

test('a press that’s cancelled is named by what follows the approval, or as that where nothing does', () => {
  expect(cancels({})).toEqual(['Cancelled the merge of #138', 'Couldn’t cancel the merge of #138']);
  expect(cancels({ kind: 'enqueue' })).toEqual([
    'Cancelled adding #138 to the merge queue',
    'Couldn’t cancel adding #138 to the merge queue',
  ]);
  for (const kind of ['autoMerge', 'whenReady'] as const) {
    expect(cancels({ kind })).toEqual([
      'Didn’t turn on auto-merge for #138',
      'Couldn’t cancel turning on auto-merge for #138',
    ]);
  }
  for (const kind of ['enqueue', 'autoMerge'] as const) {
    expect(cancels({ kind, already: true })).toEqual([
      'Cancelled the approval of #138',
      'Couldn’t cancel the approval of #138',
    ]);
  }
});

test('what stays of a press that’s cancelled is named by its number: a base branch it moved, or may have', () => {
  const moved = { pr: 138, to: 'main' };
  expect(stays({ ...moved, sure: true })).toBe('#138’s base branch is now main.');
  expect(stays({ ...moved, sure: false })).toBe('#138’s base branch move isn’t confirmed.');
});
