// Each view's merge status, from what its account's poller reads: read once the view is on screen,
// followed as the poller reads it again, mapped with the head on screen and what the local copy
// says, and none for a view that reads nothing.

import {
  type Cached,
  MERGE_FACTS,
  type MergeFacts,
  type PollEvent,
  type PollStatus,
  type ReadKind,
  PullRef,
  noBranchRules,
} from '@lo/github';
import { expect, test } from 'vitest';

import type { PullTabInfo } from '../../tab/service.ts';
import type { MergeStatusView, Offers, YourVerdict } from '../contract.ts';
import { backoff } from './merging.ts';
import type { Place, Placing } from './placing.ts';
import { MergeReads, NO_STATUS, type MergePoller, type MergeReadsOptions } from './reads.ts';
import { NO_OFFERS } from './status.ts';
import { BASE_TIP, factsOf, HEAD } from './test/facts.ts';
import { UNPLACED } from './test/placing.ts';

const PULL = new PullRef('rozed-dev', 'e2e', 138);

/** #138's view `t1`, on screen at `HEAD` as rozed-bot, its local copy ready. */
function info(overrides: Partial<PullTabInfo> = {}): PullTabInfo {
  return {
    id: 't1',
    repository: { owner: 'rozed-dev', name: 'e2e' },
    number: 138,
    acting: { kind: 'account', login: 'rozed-bot' },
    head: { fork: null, forked: false },
    state: 'open',
    shown: HEAD,
    latest: HEAD,
    provisional: false,
    local: {
      kind: 'ready',
      head: HEAD,
      base: BASE_TIP,
      mergeBase: null,
      offline: false,
      folder: '/cache/e2e.git',
    },
    compareFrom: undefined,
    drawn: false,
    run: undefined,
    ...overrides,
  };
}

/** A poller holding `facts`, with events the test sends, and what it was asked. */
function fakePoller(facts: MergeFacts | Error) {
  const listeners = new Set<(event: PollEvent) => void>();
  const changes = new Set<() => void>();
  const asked: string[] = [];
  const held: { facts: Cached<MergeFacts> | Error } = {
    facts: facts instanceof Error ? facts : { value: facts, fetchedAt: 1 },
  };
  const status: PollStatus = {
    rateLimit: { kind: 'normal' },
    offline: undefined,
    signedOut: false,
  };
  const poller: MergePoller = {
    login: 'rozed-bot',
    listAgain: () => undefined,
    openPullRequests: () => undefined,
    readMergeFactsAgain: (pull) => {
      asked.push(`${pull.key} again`);
    },
    waitOn: () => () => undefined,
    waitedOn: () => false,
    mergeFacts(pull) {
      asked.push(pull.key);
      return held.facts instanceof Error ? Promise.reject(held.facts) : Promise.resolve(held.facts);
    },
    cachedRead<T>(_: PullRef, kind: ReadKind<T>): Cached<T> | undefined {
      if (held.facts instanceof Error || kind.name !== MERGE_FACTS.name) return undefined;
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what MERGE_FACTS reads.
      return held.facts as Cached<T>;
    },
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onChange(listener) {
      changes.add(listener);
      return () => changes.delete(listener);
    },
    status: () => status,
    writesHeldUntil: () => undefined,
    readOnce: (request) => Promise.reject(new Error(`not here: ${String(request)}`)),
  };
  return {
    poller,
    asked,
    /** How many listen to its reads now. */
    listening: () => listeners.size,
    /** GitHub can't be reached, or, with nothing, it can again. */
    offline(error: string | undefined) {
      status.offline =
        error === undefined
          ? undefined
          : { since: 0, retryAt: 0, cause: { kind: 'offline' }, error };
      for (const listener of changes) listener();
    },
    /** GitHub gives `next` on a read again. */
    read(next: MergeFacts, fetchedAt = 2) {
      held.facts = { value: next, fetchedAt };
      for (const listener of listeners) {
        listener({ kind: 'read', pull: PULL, name: MERGE_FACTS.name });
      }
    },
    /** The rulesets that say which branches are trunks are read again. */
    trunks() {
      for (const listener of listeners) listener({ kind: 'trunkRules', repo: PULL.repo });
    },
    fail() {
      for (const listener of listeners) {
        listener({
          kind: 'readFailed',
          pull: PULL,
          name: MERGE_FACTS.name,
          error: { kind: 'api', status: 404, message: 'Not Found', errors: [] },
        });
      }
    },
  };
}

/** Lets what's waiting settle. */
async function settled(): Promise<void> {
  for (let round = 0; round < 5; round++) await new Promise((resolve) => setTimeout(resolve, 0));
}

function reads(
  options: {
    poller?: ReturnType<typeof fakePoller>;
    /** Each account's poller, in place of `poller`'s for every account. */
    pollerOf?: (login: string) => Promise<MergePoller>;
    view?: PullTabInfo | undefined;
    onScreen?: string | undefined;
    holds?: (tip: string, head: string) => boolean | undefined;
    /** The verdict on the head that GitHub took and a read may be from before of: none. */
    verdict?: MergeReadsOptions<MergePoller>['verdict'];
    /** Where each pull request sits: not known yet by default. */
    known?: Placing['known'];
    /** Works out where one sits again. */
    again?: Placing['again'];
    /** What the merge panel offers: nothing by default. */
    offers?: MergeReadsOptions<MergePoller>['offers'];
  } = {},
) {
  const fake = options.poller ?? fakePoller(factsOf());
  const sent: MergeStatusView[] = [];
  const asked: string[] = [];
  const clock = { now: 1_000 };
  let view = 'view' in options ? options.view : info();
  const followed = new MergeReads({
    poller: options.pollerOf ?? (() => Promise.resolve(fake.poller)),
    view: () => view,
    onScreen: () => ('onScreen' in options ? options.onScreen : 't1'),
    headOnScreen: () => view?.shown,
    method: () => undefined,
    holds(_, tip, head) {
      asked.push(`${tip}:${head}`);
      return Promise.resolve(options.holds?.(tip, head));
    },
    verdict: options.verdict ?? (() => undefined),
    placing: {
      ...UNPLACED,
      ...(options.known && { known: options.known }),
      ...(options.again && { again: options.again }),
    },
    offers: options.offers ?? (() => NO_OFFERS),
    publish: (status) => sent.push(status),
    log: () => undefined,
    now: () => clock.now,
  });
  return {
    followed,
    fake,
    sent,
    asked,
    clock,
    setView(next: PullTabInfo | undefined) {
      view = next;
    },
  };
}

test('a view acting as nobody, or a run of layers, reads nothing and says why', () => {
  const anonymous = reads({ view: info({ acting: { kind: 'anonymous' } }) });
  anonymous.followed.follow('t1');
  expect(anonymous.fake.asked).toEqual([]);
  expect(anonymous.followed.current('t1')).toEqual({ kind: 'none', why: NO_STATUS.anonymous });
  const run = reads({ view: info({ run: [137, 138] }) });
  run.followed.follow('t1');
  expect(run.fake.asked).toEqual([]);
  expect(run.sent.at(-1)?.view).toEqual({ kind: 'none', why: NO_STATUS.run });
});

test('a view reads once it’s on screen, and follows the poller’s reads after', async () => {
  const off = reads({ onScreen: 't2' });
  off.followed.follow('t1');
  await settled();
  expect(off.fake.asked).toEqual([]);
  expect(off.followed.current('t1')).toEqual({ kind: 'loading' });

  const on = reads();
  on.followed.follow('t1');
  await settled();
  expect(on.fake.asked).toEqual([PULL.key]);
  const first = on.followed.current('t1');
  expect(first.kind === 'known' && first.state.verdict).toBe('ready');
  on.fake.read(factsOf({ state: 'MERGED' }));
  const after = on.sent.at(-1)?.view;
  expect(after?.kind === 'known' && after.state.verdict).toBe('merged');
  // Following again reads nothing more.
  on.followed.follow('t1');
  await settled();
  expect(on.fake.asked).toEqual([PULL.key]);
});

test('what’s read before GitHub says which head it’s at shows once it does', async () => {
  const opening = reads({ view: info({ shown: undefined, latest: undefined }) });
  opening.followed.follow('t1');
  await settled();
  expect(opening.fake.asked).toEqual([PULL.key]);
  // It says nothing of a head before there's one on screen.
  expect(opening.followed.current('t1')).toEqual({ kind: 'loading' });
  opening.setView(info());
  opening.followed.follow('t1');
  const view = opening.followed.current('t1');
  expect(view.kind === 'known' && view.state.verdict).toBe('ready');
  expect(opening.fake.asked).toEqual([PULL.key]);
});

test('a first read that fails says why, and a later failure keeps what was read', async () => {
  const failing = reads({ poller: fakePoller(new Error('GitHub answered 502')) });
  failing.followed.follow('t1');
  await settled();
  // What it said, with no cause to tell, is behind Details.
  expect(failing.followed.current('t1')).toEqual({
    kind: 'failed',
    why: '',
    details: 'GitHub answered 502',
  });

  const kept = reads();
  kept.followed.follow('t1');
  await settled();
  kept.fake.fail();
  expect(kept.followed.current('t1').kind).toBe('known');
});

/** mira-chen's #138, into a base that asks for `approvals`. */
function reviewing(approvals: number, pull: Partial<MergeFacts['pullRequest']>): MergeFacts {
  const rule = {
    requiredApprovals: approvals,
    codeOwnerReview: false,
    conversationResolution: false,
    dismissStaleReviews: false,
    lastPushApproval: false,
    allowedMethods: undefined,
    requiredReviewers: false,
    extraApprovalForCopilot: false,
  };
  return factsOf(
    { author: 'mira-chen', viewerDidAuthor: false, ...pull },
    { rules: { ...noBranchRules('main'), rules: [{ kind: 'pullRequest', rule }] } },
  );
}

test('an approval GitHub took counts as soon as Lo is told, without a read', async () => {
  const owed = reviewing(1, { mergeState: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' });
  const taken = new Map<string, YourVerdict>();
  const poller = fakePoller(owed);
  const { followed, fake } = reads({
    poller,
    verdict: (login, pull, { value }) =>
      value === owed ? taken.get(`${login} ${pull.key}`) : undefined,
  });
  followed.follow('t1');
  await settled();
  const now = () => {
    const view = followed.current('t1');
    return view.kind === 'known' ? view.state : undefined;
  };
  expect(now()).toMatchObject({ verdict: 'waiting', yours: null });
  taken.set(`rozed-bot ${PULL.key}`, { event: 'APPROVE', on: HEAD });
  followed.placed(PULL, 'rozed-bot');
  expect(now()).toMatchObject({
    verdict: 'ready',
    yours: { event: 'APPROVE', on: HEAD },
    approvedBy: ['rozed-bot'],
  });
  expect(fake.asked).toHaveLength(1);
});

/** rozed-bot's review of #138's head. */
function mine(state: string): MergeFacts['pullRequest']['reviews'] {
  return [{ author: 'rozed-bot', state, commit: HEAD, authorCanPush: true, onBehalfOf: [] }];
}

test('a request for changes says from its press all that it does once GitHub shows it', async () => {
  const autoMerge = { method: 'SQUASH', enabledBy: 'mira-chen' };
  const cases: [approvals: number, Partial<MergeFacts['pullRequest']>, now: string][] = [
    // No review is required, so GitHub would merge it.
    [0, { mergeState: 'CLEAN' }, 'CLEAN'],
    [0, { mergeState: 'BLOCKED', checksPending: true, autoMerge }, 'BLOCKED'],
    [0, { mergeState: 'CLEAN', queueRequired: true, inQueue: true, queuePosition: 2 }, 'CLEAN'],
    [1, { mergeState: 'CLEAN', reviewDecision: 'APPROVED' }, 'BLOCKED'],
    [1, { mergeState: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' }, 'BLOCKED'],
  ];
  for (const [approvals, pull, mergeState] of cases) {
    const asked = { reviewer: 'rozed-bot', team: false, asCodeOwner: false };
    const reviews = pull.reviewDecision === 'APPROVED' ? mine('APPROVED') : [];
    const before = reviewing(approvals, { ...pull, reviews, reviewRequests: [asked] });
    let pressed = false;
    const { followed, fake } = reads({
      poller: fakePoller(before),
      verdict: (_login, _pull, { value }) =>
        pressed && value === before ? { event: 'REQUEST_CHANGES', on: HEAD } : undefined,
    });
    followed.follow('t1');
    await settled();
    const now = () => {
      const view = followed.current('t1');
      return view.kind === 'known' ? { ...view.state, readAt: 0 } : undefined;
    };
    pressed = true;
    followed.placed(PULL, 'rozed-bot');
    const atPress = now();
    expect(atPress).toMatchObject({
      verdict: pull.inQueue ? 'queued' : 'blocked',
      yours: { event: 'REQUEST_CHANGES', on: HEAD },
      approvedBy: [],
      action: { kind: 'notPossible' },
      auto: { kind: 'notPossible' },
    });
    const decided = { mergeState, reviewDecision: 'CHANGES_REQUESTED' };
    fake.read(reviewing(approvals, { ...pull, ...decided, reviews: mine('CHANGES_REQUESTED') }));
    expect(now()).toEqual(atPress);
  }
});

/** #138 blocked, into a base whose rules want the head up to date with it. */
function strictFacts(): MergeFacts {
  return factsOf(
    { mergeState: 'BLOCKED' },
    {
      rules: {
        ...noBranchRules('main'),
        rules: [
          {
            kind: 'requiredStatusChecks',
            rule: { strict: true, checks: [{ name: 'ci', app: undefined }] },
          },
        ],
      },
    },
  );
}

/** What blocks view `t1` now, by kind. */
function blockersOf(followed: MergeReads<MergePoller>): string[] | undefined {
  const view = followed.current('t1');
  return view.kind === 'known' ? view.state.blockers.map((blocker) => blocker.kind) : undefined;
}

test('where the rules want the head up to date, the local copy says whether it is', async () => {
  const strict = strictFacts();
  const behind = reads({ poller: fakePoller(strict), holds: () => false });
  behind.followed.follow('t1');
  await settled();
  expect(behind.asked).toEqual([`${BASE_TIP}:${HEAD}`]);
  const view = behind.followed.current('t1');
  expect(view.kind === 'known' && view.state.blockers.map((blocker) => blocker.kind)).toContain(
    'outOfDate',
  );
  // Asked once for a tip and head.
  behind.followed.follow('t1');
  await settled();
  expect(behind.asked).toHaveLength(1);

  // Not before the local copy is ready, and then it can't tell, so Lo may not see every rule.
  const early = reads({
    poller: fakePoller(strict),
    view: info({ local: { kind: 'fetching', progress: null, attempt: 1 } }),
  });
  early.followed.follow('t1');
  await settled();
  expect(early.asked).toEqual([]);
  const unsure = early.followed.current('t1');
  expect(unsure.kind === 'known' && unsure.state.partial).toBe(true);

  // Never where the rules don't ask for it.
  const loose = reads();
  loose.followed.follow('t1');
  await settled();
  expect(loose.asked).toEqual([]);
});

test('what the local copy said of a base branch’s tip says nothing of the next one', async () => {
  const strict = strictFacts();
  const views = reads({ poller: fakePoller(strict), holds: () => true });
  views.followed.follow('t1');
  await settled();
  expect(views.followed.headContainsBase('t1', strict)).toBe(true);
  // Someone merged into the base, or pushed to the pull request, since.
  const { pullRequest } = strict;
  for (const moved of [
    { baseTip: 'f'.repeat(40) },
    { head: 'e'.repeat(40) },
    { baseTip: undefined },
  ]) {
    const now = { ...strict, pullRequest: { ...pullRequest, ...moved } };
    expect(views.followed.headContainsBase('t1', now)).toBeUndefined();
  }
  expect(views.followed.headContainsBase('t2', strict)).toBeUndefined();
});

test('only the pages a view’s status links open', async () => {
  const blocked = factsOf({
    mergeState: 'BLOCKED',
    checks: [
      {
        kind: 'checkRun',
        name: 'ci',
        status: 'COMPLETED',
        conclusion: 'FAILURE',
        url: 'https://github.com/rozed-dev/e2e/actions/runs/7',
      },
    ],
  });
  const followed = reads({ poller: fakePoller(blocked) });
  followed.followed.follow('t1');
  await settled();
  expect(followed.followed.links('t1', 'https://github.com/rozed-dev/e2e/actions/runs/7')).toBe(
    true,
  );
  expect(followed.followed.links('t1', 'https://github.com/rozed-dev/e2e/pull/138')).toBe(true);
  expect(followed.followed.links('t1', 'https://example.com/')).toBe(false);
  expect(followed.followed.links('t2', 'https://github.com/rozed-dev/e2e/pull/138')).toBe(false);
});

test('a closed view is let go', async () => {
  const closing = reads();
  closing.followed.follow('t1');
  await settled();
  closing.setView(undefined);
  closing.followed.follow('t1');
  expect(closing.followed.current('t1')).toEqual({ kind: 'none', why: NO_STATUS.closed });
});

test('a local copy that can’t tell is asked again at a later read, waiting longer each time', async () => {
  const strict = strictFacts();
  const answers: (boolean | undefined)[] = [undefined, false];
  const later = reads({ poller: fakePoller(strict), holds: () => answers.shift() });
  later.followed.follow('t1');
  await settled();
  expect(later.asked).toHaveLength(1);
  expect(blockersOf(later.followed)).not.toContain('outOfDate');
  // A read before the wait is over asks nothing.
  later.fake.read(strict, 3);
  await settled();
  expect(later.asked).toHaveLength(1);
  later.clock.now += backoff(1);
  later.fake.read(strict, 4);
  await settled();
  expect(later.asked).toHaveLength(2);
  expect(blockersOf(later.followed)).toContain('outOfDate');
  // Once it's said, it's not asked again for that tip and head.
  later.clock.now += backoff(9);
  later.fake.read(strict, 5);
  await settled();
  expect(later.asked).toHaveLength(2);
  expect([1, 2, 3, 10].map(backoff)).toEqual([10_000, 20_000, 40_000, 300_000]);
});

test('a status read before a failed read, or while GitHub can’t be reached, says why it may be old, and merging is off while it can’t', async () => {
  const followed = reads();
  followed.followed.follow('t1');
  await settled();
  const known = () => {
    const view = followed.followed.current('t1');
    if (view.kind !== 'known') throw new Error('not known');
    return view.state;
  };
  expect(known().stale).toBeNull();
  followed.fake.fail();
  expect(known().stale).toBe('GitHub returned an error.');
  followed.fake.read(factsOf(), 3);
  expect(known().stale).toBeNull();
  expect(known().off).toBeNull();
  followed.fake.offline('getaddrinfo ENOTFOUND api.github.com');
  // Why, as a cause, for the window to word.
  expect(known()).toMatchObject({ stale: null, stall: { kind: 'offline' } });
  expect(known().off).toEqual({ kind: 'offline', cause: { kind: 'offline' } });
  followed.fake.offline(undefined);
  expect(known()).toMatchObject({ stale: null, stall: null });
  expect(known().off).toBeNull();
});

test('a view whose account’s poller couldn’t be had starts again once it’s shown, or later', async () => {
  const fake = fakePoller(factsOf());
  let signedIn = false;
  const logins: string[] = [];
  const starting = reads({
    pollerOf(login) {
      logins.push(login);
      return signedIn
        ? Promise.resolve(fake.poller)
        : Promise.reject(new Error('rozed-bot isn’t signed in.'));
    },
  });
  starting.followed.follow('t1');
  await settled();
  expect(starting.followed.current('t1')).toEqual({
    kind: 'failed',
    why: 'rozed-bot isn’t signed in.',
  });
  // Followed again at once, as a view is as anything about it changes, it waits.
  signedIn = true;
  starting.followed.follow('t1');
  await settled();
  expect(logins).toEqual(['rozed-bot']);
  // Shown again, as after signing in, it starts at once.
  starting.followed.shown('t1');
  await settled();
  expect(logins).toEqual(['rozed-bot', 'rozed-bot']);
  expect(starting.followed.current('t1').kind).toBe('known');

  // Or, followed once the wait is over.
  let asked = 0;
  const again = reads({
    pollerOf() {
      asked += 1;
      return asked === 1 ? Promise.reject(new Error('No poller.')) : Promise.resolve(fake.poller);
    },
  });
  again.followed.follow('t1');
  await settled();
  again.clock.now += backoff(1);
  again.followed.follow('t1');
  await settled();
  expect(asked).toBe(2);
  expect(again.followed.current('t1').kind).toBe('known');
});

test('a view that changes account reads as the new one, and lets the old one’s poller go', async () => {
  const first = fakePoller(factsOf());
  const second = fakePoller(factsOf({ state: 'MERGED' }));
  const switching = reads({
    pollerOf: (login) => Promise.resolve(login === 'rozed-bot' ? first.poller : second.poller),
  });
  switching.followed.follow('t1');
  await settled();
  expect(first.listening()).toBe(1);
  switching.setView(info({ acting: { kind: 'account', login: 'jun-park' } }));
  switching.followed.follow('t1');
  expect(first.listening()).toBe(0);
  expect(switching.followed.current('t1')).toEqual({ kind: 'loading' });
  await settled();
  expect(second.asked).toEqual([PULL.key]);
  const verdict = () => {
    const view = switching.followed.current('t1');
    return view.kind === 'known' ? view.state.verdict : view.kind;
  };
  expect(verdict()).toBe('merged');
  // What the first account's poller reads now changes nothing.
  first.read(factsOf({ state: 'CLOSED' }));
  expect(verdict()).toBe('merged');
});

test('a status says where an open pull request sits once Lo knows, and again as that changes', async () => {
  let place: Place | undefined;
  const known = (): Place | undefined => place;
  const placed = reads({ known });
  placed.followed.follow('t1');
  await settled();
  const said = () => {
    const view = placed.followed.current('t1');
    return view.kind === 'known' ? view.state.place : view.kind;
  };
  expect(said()).toBeNull();

  const moves = { onto: (facts: MergeFacts) => facts, commits: 'read', tries: 1 } as const;
  place = { ...moves, where: { kind: 'alone' }, taking: { kind: 'alone' } };
  // Another account's, or another pull request's, isn't this view's.
  placed.followed.placed(PULL, 'jun-park');
  placed.followed.placed(new PullRef('rozed-dev', 'e2e', 1), 'rozed-bot');
  expect(said()).toBeNull();
  placed.followed.placed(PULL, 'rozed-bot');
  expect(said()).toEqual({ kind: 'alone' });

  // One of a layer that its merge takes is too: a review of that changes what the panel says of it.
  const under = (number: number) => new PullRef('rozed-dev', 'e2e', number);
  const below = [{ number: 137, title: '', head: 'e'.repeat(40), review: null, checks: null }];
  place = {
    ...moves,
    where: { kind: 'alone' },
    taking: { kind: 'stack', stack: 90, below, above: [] },
  };
  placed.followed.placed(PULL, 'rozed-bot');
  const stack = said();
  expect(stack).toEqual({ kind: 'stack', stack: 90, below: [137] });
  place = { ...moves, where: { kind: 'alone' }, taking: { kind: 'alone' } };
  placed.followed.placed(under(136), 'rozed-bot');
  placed.followed.placed(new PullRef('rozed-dev', 'other', 137), 'rozed-bot');
  expect(said()).toBe(stack);
  placed.followed.placed(under(137), 'rozed-bot');
  expect(said()).toEqual({ kind: 'alone' });

  // Asked again as what the stacks are found from is read again.
  place = {
    ...moves,
    where: { kind: 'chainAbove', bottom: 137 },
    taking: { kind: 'refused', why: 'Merge #137 first' },
  };
  placed.fake.trunks();
  expect(said()).toEqual({ kind: 'refused', why: 'Merge #137 first', again: false });

  // Once it's merged there's nothing to say.
  placed.fake.read(factsOf({ state: 'MERGED' }));
  expect(said()).toBeNull();
});

test('where a pull request sits is worked out only while its view is on screen', async () => {
  let front = 't1';
  const seen: (boolean | undefined)[] = [];
  const known: Placing['known'] = (_poller, _pull, _facts, on) => {
    seen.push(on);
    return undefined;
  };
  const tab = reads({
    known,
    get onScreen() {
      return front;
    },
  });
  tab.followed.follow('t1');
  await settled();
  expect(new Set(seen)).toEqual(new Set([true]));
  // Another tab is shown. This one is pushed to, and GitHub can't be reached for a while.
  front = 't2';
  seen.length = 0;
  tab.setView(info({ latest: 'f'.repeat(40) }));
  tab.followed.follow('t1');
  tab.fake.offline('getaddrinfo ENOTFOUND api.github.com');
  tab.fake.offline(undefined);
  expect(seen).toEqual([false, false, false]);
  front = 't1';
  tab.followed.shown('t1');
  expect(seen.at(-1)).toBe(true);
});

/** `facts` under the rules of main, which has a merge queue. */
function ontoQueue(facts: MergeFacts): MergeFacts {
  return {
    ...facts,
    pullRequest: {
      ...facts.pullRequest,
      base: 'main',
      queueRequired: true,
      queueMethod: 'SQUASH',
    },
    rules: noBranchRules('main'),
  };
}

test('a chain’s bottom layer that moves onto the root first is judged by the root’s rules, or says why not', async () => {
  let onto: Place['onto'] = ontoQueue;
  const chain: Place['taking'] = {
    kind: 'chain',
    plan: {
      pr: 138,
      into: 'main',
      retargetBefore: { pr: 138, from: 'm137', to: 'main' },
      retargetAfter: [],
      needsRebase: [],
    },
    reasons: [],
  };
  const moving = reads({
    poller: fakePoller(factsOf({ base: 'm137' }, { rules: noBranchRules('m137') })),
    known: () => ({
      where: { kind: 'chainBottom', above: [] },
      taking: chain,
      onto,
      commits: 'read',
      tries: 1,
    }),
  });
  moving.followed.follow('t1');
  await settled();
  const said = () => {
    const view = moving.followed.current('t1');
    return view.kind === 'known' ? view.state : undefined;
  };
  // It merges into main, whose queue picks the method, not m137, which has none.
  expect(said()).toMatchObject({
    base: 'main',
    action: { kind: 'enqueue', method: 'SQUASH' },
    place: { kind: 'chain', into: 'main' },
  });
  // The root's rules couldn't be read: nothing says it can merge, and there's a reason.
  onto = { why: 'GitHub returned an error.', details: 'GitHub answered 502: Bad gateway' };
  moving.fake.trunks();
  expect(said()?.place).toEqual({
    kind: 'unread',
    why: 'GitHub returned an error.',
    details: 'GitHub answered 502: Bad gateway',
    tries: 1,
  });
});

test('a view tried again has what decides its merge read again, and where it sits, and nothing else is read', async () => {
  const again: unknown[] = [];
  const facts = factsOf();
  const tried = reads({
    poller: fakePoller(facts),
    again: async (poller, pull, read) => {
      again.push([poller.login, pull.key, read]);
    },
  });
  // Not read yet, there's nothing to try again; nor is there of a view that isn't open.
  expect(await tried.followed.tryAgain('t1')).toBe(false);
  tried.followed.follow('t1');
  await settled();
  expect(await tried.followed.tryAgain('t1')).toBe(true);
  expect(await tried.followed.tryAgain('t9')).toBe(false);
  expect(again).toEqual([['rozed-bot', PULL.key, facts]]);
  expect(tried.fake.asked).toEqual([PULL.key, `${PULL.key} again`]);
});

test('a status carries what its panel offers, from what was read and where it sits, and again as that changes', async () => {
  const place: Place = {
    where: { kind: 'alone' },
    taking: { kind: 'alone' },
    onto: (facts) => facts,
    commits: 'read',
    tries: 1,
  };
  const asked: unknown[] = [];
  let offers: Offers = NO_OFFERS;
  const facts = factsOf();
  const offering = reads({
    poller: fakePoller(facts),
    known: () => place,
    offers(view, poller, read, sits) {
      asked.push([view.id, poller.login, read, sits]);
      return offers;
    },
  });
  offering.followed.follow('t1');
  await settled();
  expect(asked.at(-1)).toEqual(['t1', 'rozed-bot', facts, place]);
  const said = () => {
    const view = offering.sent.at(-1)?.view;
    return view?.kind === 'known' ? view.state.offers : undefined;
  };
  expect(said()).toEqual(NO_OFFERS);
  offers = {
    ...NO_OFFERS,
    merge: {
      kind: 'goes',
      offer: {
        key: '11111111-2222-3333-4444-555555555555',
        login: 'rozed-bot',
        kind: 'merge',
        method: 'SQUASH',
        base: 'main',
        head: HEAD,
        named: null,
        together: null,
        commits: 'read',
      },
    },
  };
  // As once one was sent, whose key is spent.
  offering.followed.placed(PULL, 'rozed-bot');
  expect(said()).toEqual(offers);
});
