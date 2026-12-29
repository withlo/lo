// The auto-merge watch, with a stand-in poller and the real database: auto-merge approve and ship
// turned on after your approval is kept through a restart; a push that would merge with your
// approval turns it off, once, and says so; it watches only the auto-merge this account turned on,
// with its method, and stops once there's nothing more to watch.

import {
  GithubClient,
  GithubError,
  MERGE_FACTS,
  MergeJobs,
  Poller,
  PullRef,
  Sends,
  Token,
  type Cached,
  type MergeFacts,
  type PollEvent,
  type ReadKind,
  type SinceMark,
} from '@lo/github';
import { cassette, graphqlBody, MemoryPollCache, replayFetch, type Json } from '@lo/testing';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { Database } from '../../../main/database.ts';
import { ACCOUNT_CHANGED } from '../../accounts/service.ts';
import type { Watched, Went } from '../contract.ts';
import { Merging, type AutoAnswer } from './merging.ts';
import { PressedStore } from './pressed.ts';
import { database } from './test/database.ts';
import { factsOf, HEAD } from './test/facts.ts';
import { UNPLACED } from './test/placing.ts';
import { MergeTurns } from './turns.ts';
import { ShippedStore, ShipWatch, type WatchPoller } from './watch.ts';

const NEWER = 'c'.repeat(40);
const PULL = new PullRef('rozed-dev', 'e2e', 138);

/** #138, mira-chen's, with auto-merge on as rozed-bot turned it on, at `head`. */
function on(
  head = HEAD,
  more: Partial<MergeFacts['pullRequest']> = {},
  rest: Partial<MergeFacts> = {},
): MergeFacts {
  return factsOf(
    {
      author: 'mira-chen',
      viewerDidAuthor: false,
      mergeState: 'BLOCKED',
      head,
      autoMerge: { method: 'SQUASH', enabledBy: 'rozed-bot' },
      reviews: [
        {
          author: 'rozed-bot',
          state: 'APPROVED',
          commit: HEAD,
          authorCanPush: true,
          onBehalfOf: [],
        },
      ],
      ...more,
    },
    rest,
  );
}

const watches: ShipWatch[] = [];

afterEach(() => {
  for (const each of watches.splice(0)) each.stop();
});

function setup(opened: Database = database(), facts: MergeFacts = on(), every = 1e9) {
  let cached: Cached<MergeFacts> = { value: facts, fetchedAt: 1 };
  let fetched = 1;
  /** Whether its account has it on screen, so its poller reads it. */
  let open = true;
  /** Whether its poller keeps its details, its node ID among them. */
  let details = true;
  /** What GitHub answers each read that no tab keeps with instead. */
  let failing: Error | undefined;
  /** What each read of it that no tab keeps was given, and how many are held back. */
  const once: (MergeFacts | undefined)[] = [];
  const held: (() => void)[] = [];
  let holding = false;
  let ids = 0;
  let paused = false;
  const listeners = new Set<(event: PollEvent) => void>();
  let reads = 0;
  let again = 0;
  const emit = () => {
    for (const listener of listeners)
      listener({ kind: 'read', pull: PULL, name: MERGE_FACTS.name });
  };
  const poller = {
    login: 'rozed-bot',
    presence: 'front' as const,
    get open() {
      return open ? PULL : undefined;
    },
    status: () => ({
      rateLimit: paused ? { kind: 'paused', until: 1e12 } : { kind: 'normal' },
      offline: undefined,
      signedOut: false,
    }),
    pullRequest: () => (open && details ? { details: { id: 'PR_138' } } : undefined),
    async mergeFactsOnce(_pull: PullRef, known?: MergeFacts) {
      once.push(known);
      const { value } = cached;
      if (holding) await new Promise<void>((resolve) => held.push(resolve));
      if (failing) throw failing;
      return value;
    },
    async readOnce() {
      ids += 1;
      if (holding) await new Promise<void>((resolve) => held.push(resolve));
      return { id: 'PR_138', head: '', author: undefined };
    },
    readAfresh() {
      reads += 1;
      queueMicrotask(emit);
      return { read: 1, generation: reads };
    },
    readSince<T>(_pull: PullRef, _kind: ReadKind<T>): SinceMark<Cached<T>> {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what MERGE_FACTS reads.
      return { kind: 'read', read: cached as Cached<T> };
    },
    waitOn: () => () => undefined,
    waitedOn: () => false,
    readMergeFactsAgain: () => {
      again += 1;
    },
    onEvent(listener: (event: PollEvent) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const turnedOff: string[] = [];
  let heard: ((answer: AutoAnswer) => void) | undefined;
  let answer: Went = { kind: 'sent' };
  const said: Watched[] = [];
  const over: string[] = [];
  const store = new ShippedStore(opened);
  let keys = 0;
  const watch = new ShipWatch({
    store,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only these are used.
    poller: () => Promise.resolve(poller as unknown as WatchPoller),
    turnOff(pull, login, _poller, hears, read) {
      turnedOff.push(`${login} ${pull.toString()}`);
      expect(read).toEqual({ facts: cached.value, pullRequestId: 'PR_138' });
      heard = hears;
      return answer;
    },
    publish: (each) => said.push(each),
    over: (pull) => over.push(pull.toString()),
    log: () => undefined,
    newKey: () => {
      keys += 1;
      return `key ${keys}`;
    },
    every: { front: every, back: every },
  });
  watches.push(watch);
  return {
    watch,
    store,
    turnedOff,
    said,
    over,
    reads: () => reads,
    again: () => again,
    once,
    ids: () => ids,
    /** Its tab acts as another account: its poller keeps nothing of it. */
    switched: () => {
      open = false;
    },
    /** Its tab acts as its account again. */
    back: () => {
      open = true;
    },
    /** Its poller keeps none of its details. */
    forget: () => {
      details = false;
    },
    /** GitHub answers each read that no tab keeps with `error`, until it's called without one. */
    fail: (error?: Error) => {
      failing = error;
    },
    /** Holds back each read no tab keeps. */
    hold: () => {
      holding = true;
    },
    /** Lets one of them go, the first unless said. */
    release: (at = 0) => held.splice(at, 1)[0]?.(),
    pause: (now: boolean) => {
      paused = now;
    },
    /** GitHub has `next`, which nothing has read yet. */
    has: (next: MergeFacts) => {
      fetched += 1;
      cached = { value: next, fetchedAt: fetched };
    },
    /** GitHub says `next`, as a read of the pull request, by the watch or a tab, brings it. */
    github: async (next: MergeFacts) => {
      fetched += 1;
      cached = { value: next, fetchedAt: fetched };
      emit();
      await vi.waitFor(() => undefined);
    },
    /** GitHub answers turning auto-merge off. */
    answer: (each: AutoAnswer) => heard?.(each),
    refuse: (refused: Went) => {
      answer = refused;
    },
  };
}

/** Keeps auto-merge about to be turned on by rozed-bot, with `method`, after approving `HEAD`. */
function keep(watch: ShipWatch, method: 'SQUASH' | null = 'SQUASH') {
  return watch.keep({ login: 'rozed-bot', pull: PULL, head: HEAD, base: 'main', method });
}

/** Auto-merge on, as GitHub answers turning it on. */
function onAnswer(method: 'SQUASH' | 'MERGE' = 'SQUASH', enabledBy = 'Rozed-Bot'): AutoAnswer {
  return { number: 138, head: HEAD, autoMerge: { method, enabledBy }, inQueue: false };
}

/** GitHub doesn't have the pull request, for the account that asks. */
const HIDDEN = new GithubError({ kind: 'notFound', message: 'Not Found' });

const OFF: AutoAnswer = { number: 138, head: NEWER, autoMerge: undefined, inQueue: false };

describe('the watch', () => {
  it('reads nothing until GitHub answers, then turns auto-merge off for a push that would merge with your approval, and says so', async () => {
    const { watch, store, turnedOff, said, reads, github, answer } = setup();
    const heard = keep(watch);
    expect(store.list()).toMatchObject([
      { login: 'rozed-bot', head: HEAD, enabledBy: 'rozed-bot' },
    ]);
    await vi.waitFor(() => undefined);
    expect(reads()).toBe(0);
    heard(onAnswer());
    await vi.waitFor(() => expect(reads()).toBe(1));
    expect(store.list()).toMatchObject([{ enabledBy: 'Rozed-Bot', method: 'SQUASH' }]);
    expect(turnedOff).toEqual([]);
    await github(on(NEWER));
    expect(turnedOff).toEqual(['rozed-bot rozed-dev/e2e#138']);
    // Read again before GitHub answers, it isn't sent twice.
    await github(on(NEWER));
    expect(turnedOff).toHaveLength(1);
    answer(OFF);
    expect(said).toEqual([
      expect.objectContaining({ kind: 'turnedOff', approved: HEAD, head: NEWER, number: 138 }),
    ]);
    expect(store.list()).toEqual([]);
  });

  it('watches it once it’s on, though what GitHub said of it can’t be kept', async () => {
    const { watch, store, turnedOff, github } = setup();
    const heard = keep(watch);
    vi.spyOn(store, 'put').mockImplementationOnce(() => {
      throw new Error('database or disk is full');
    });
    expect(() => heard(onAnswer())).toThrow('full');
    await github(on(NEWER));
    await vi.waitFor(() => expect(turnedOff).toHaveLength(1));
  });

  it('a Lo started again watches what it kept, and reads at once', async () => {
    const opened = database();
    const first = setup(opened);
    keep(first.watch)(onAnswer());
    first.watch.stop();
    const again = setup(opened, on(NEWER));
    again.watch.start();
    await vi.waitFor(() => expect(again.turnedOff).toHaveLength(1));
  });

  it('a push your latest review approves isn’t turned off, and is watched from', async () => {
    const { watch, store, turnedOff, github } = setup();
    keep(watch)(onAnswer());
    const yours = {
      author: 'rozed-bot',
      state: 'APPROVED',
      commit: NEWER,
      authorCanPush: true,
      onBehalfOf: [],
    };
    await github(on(NEWER, { reviews: [yours] }));
    expect(turnedOff).toEqual([]);
    expect(store.list()).toMatchObject([{ head: NEWER }]);
  });

  it('watches only the auto-merge this account turned on, with its method', async () => {
    const other = setup();
    keep(other.watch)(onAnswer());
    await other.github(on(NEWER, { autoMerge: { method: 'SQUASH', enabledBy: 'mira-chen' } }));
    expect(other.turnedOff).toEqual([]);
    expect(other.store.list()).toEqual([]);
    const method = setup();
    keep(method.watch)(onAnswer());
    await method.github(on(NEWER, { autoMerge: { method: 'MERGE', enabledBy: 'rozed-bot' } }));
    expect(method.turnedOff).toEqual([]);
    expect(method.store.list()).toEqual([]);
  });

  it('keeps the method GitHub reports turning it on, and only when this account turned it on', () => {
    const method = setup();
    keep(method.watch)(onAnswer('MERGE'));
    expect(method.store.list()).toMatchObject([{ method: 'MERGE', enabledBy: 'Rozed-Bot' }]);
    const other = setup();
    keep(other.watch)(onAnswer('SQUASH', 'mira-chen'));
    expect(other.store.list()).toEqual([]);
  });

  it('on a branch with a merge queue, GitHub’s method isn’t compared: it reports a merge commit', async () => {
    const { watch, turnedOff, store, github } = setup();
    keep(watch, null)(onAnswer('MERGE'));
    expect(store.list()).toMatchObject([{ method: null }]);
    await github(on(NEWER, { autoMerge: { method: 'MERGE', enabledBy: 'rozed-bot' } }));
    expect(turnedOff).toHaveLength(1);
  });

  it('ends when GitHub refused to turn it on, or it merged', async () => {
    const refused = setup();
    keep(refused.watch)({ refused: undefined });
    expect(refused.store.list()).toEqual([]);
    const merged = setup();
    keep(merged.watch)(onAnswer());
    await merged.github(on(NEWER, { state: 'MERGED' }));
    expect(merged.turnedOff).toEqual([]);
    expect(merged.store.list()).toEqual([]);
  });

  it('says once when it can’t tell whether a push would merge, and reads again', async () => {
    const { watch, said, again, turnedOff, github } = setup();
    keep(watch)(onAnswer());
    await github(on(NEWER, {}, { leftOut: ['reviews'] }));
    await github(on(NEWER, {}, { leftOut: ['reviews'] }));
    expect(said).toEqual([expect.objectContaining({ kind: 'cantTell', head: NEWER })]);
    expect(again()).toBeGreaterThanOrEqual(2);
    expect(turnedOff).toEqual([]);
  });

  it('says once when it couldn’t turn auto-merge off, and tries again on the next read', async () => {
    const { watch, said, turnedOff, github, refuse, store } = setup();
    keep(watch)(onAnswer());
    refuse({
      kind: 'refused',
      refusal: { kind: 'noPermission', text: 'Not allowed.', rules: [], until: null, newer: null },
    });
    await github(on(NEWER));
    await github(on(NEWER));
    expect(turnedOff).toHaveLength(2);
    expect(said).toEqual([
      expect.objectContaining({ kind: 'notTurnedOff', why: 'Not allowed.', head: NEWER }),
    ]);
    expect(store.list()).toHaveLength(1);
  });
});

/** rozed-dev/e2e#277, as `app_merge_ship_watched` has it: rozed-bot approved it, and then came a push. */
const WATCHED = new PullRef('rozed-dev', 'e2e', 277);
const SHIPPED = {
  head: '7243013b61d35e4c1b8b69b4f1868fbfdd33a0cc',
  base: 'e4/queued',
  method: null,
} as const;

/** The last answer recorded to `operation`, whose body a test may change. */
function recorded(operation: string): Json {
  const found = cassette('app_merge_ship_watched').interactions.findLast(
    ({ interaction }) => interaction.request.operation === operation,
  );
  return structuredClone(found!.interaction.response.body!);
}

/**
 * The watch over {@link WATCHED}, with merging's own turning off, on rozed-bot's real poller and the
 * app's real record of what's being sent, while a tab acts as rozed-bot on it. GitHub answers as it
 * was recorded, with the head rozed-bot approved until `push`.
 */
async function realWatch() {
  const replay = replayFetch('app_merge_ship_watched');
  const pushed = 'f81c007f901ca6da725764f0306c50585f89799b';
  let head: string = SHIPPED.head;
  const operations: string[] = [];
  const writes: { operation: string; as: string | null }[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const body = request.method === 'POST' ? await request.clone().text() : '';
    const asked = graphqlBody(new URL(request.url), body);
    const operation = asked?.operationName;
    if (operation !== undefined) operations.push(operation);
    if (asked && /\bmutation\b/.test(asked.query)) {
      writes.push({ operation: asked.operationName, as: request.headers.get('authorization') });
    }
    if (operation === 'MergeSnapshot') {
      const answer = JSON.stringify(recorded('MergeSnapshot')).replaceAll(pushed, head);
      return new Response(answer, { headers: { 'content-type': 'application/json' } });
    }
    try {
      return await replay(request);
    } catch {
      // What the recording never asked for.
      return new Response('{"message":"Not Found"}', { status: 404 });
    }
  };
  const client = new GithubClient({
    fetch,
    urls: {
      api: 'https://api.github.com',
      web: 'https://github.com',
      uploads: 'https://uploads.github.com',
    },
    token: new Token('gho_rozed-bot'),
  });
  const sends = new Sends(ACCOUNT_CHANGED);
  const poller = new Poller({
    accounts: {
      client: () => Promise.resolve(client),
      account: () => ({}),
      isSignedOut: () => false,
      onChange: () => () => undefined,
    },
    login: 'rozed-bot',
    cache: new MemoryPollCache(),
    guard: sends,
  });
  onTestFinished(() => poller.stop());
  let acting = 'rozed-bot';
  sends.follow(() => [acting]);
  const jobs = new MergeJobs();
  onTestFinished(() => jobs.stop());
  const merging = new Merging({
    poller: () => Promise.resolve(poller),
    view: () => undefined,
    headOnScreen: () => undefined,
    headContainsBase: () => undefined,
    method: () => undefined,
    remember: () => undefined,
    forest: () => undefined,
    placing: UNPLACED,
    offered: () => undefined,
    converting: () => undefined,
    turns: new MergeTurns(),
    begin: (login, repo) => sends.begin(login, repo),
    undo: (login, repo) => sends.begin(login, repo, { offScreen: true }),
    approvals: {
      summary: () => 'none',
      uploading: () => undefined,
      verdict: () => undefined,
      requested: () => false,
      stands: () => false,
      onItsWay: () => undefined,
      unsure: () => false,
      approve: () => Promise.reject(new Error('not here')),
      settled: () => Promise.reject(new Error('not here')),
      look: () => false,
    },
    keep: (shipped) => watch.keep(shipped),
    jobs,
    pressed: new PressedStore(database()),
    publish: () => undefined,
    log: () => undefined,
  });
  onTestFinished(() => merging.stop());
  const said: Watched[] = [];
  const watch = new ShipWatch({
    store: new ShippedStore(database()),
    poller: () => Promise.resolve(poller),
    turnOff: (...asked) => merging.turnOffWatched(...asked),
    publish: (each) => said.push(each),
    over: () => undefined,
    log: () => undefined,
  });
  watches.push(watch);
  // As a tab acting as rozed-bot does.
  await poller.watch(WATCHED);
  await poller.setOpen(WATCHED);
  await poller.mergeFacts(WATCHED);
  return {
    poller,
    watch,
    said,
    writes,
    pushed,
    asked: (operation: string) => operations.filter((each) => each === operation).length,
    /** As the tab does once it acts as another account. */
    async switched() {
      acting = 'elle-kzn';
      await poller.setOpen(undefined);
      poller.unwatch(WATCHED);
    },
    push: () => {
      head = pushed;
    },
  };
}

/** One that said it couldn't turn auto-merge off for a push. */
async function notTurnedOff() {
  const each = setup();
  keep(each.watch)(onAnswer());
  each.refuse({
    kind: 'refused',
    refusal: {
      kind: 'noPermission',
      text: 'Not allowed.',
      rules: [],
      until: null,
      newer: null,
    },
  });
  await each.github(on(NEWER));
  expect(each.said).toMatchObject([{ kind: 'notTurnedOff' }]);
  return each;
}

describe('the watch, once the tabs act as another account', () => {
  it('reads it itself, and turns auto-merge off for a push as the account that turned it on', async () => {
    const { watch, turnedOff, once, ids, reads, said, switched, has, answer } = setup();
    switched();
    keep(watch)(onAnswer());
    await vi.waitFor(() => expect(once).toEqual([undefined]));
    expect(reads()).toBe(0);
    expect(turnedOff).toEqual([]);

    // Another account's tab shows the push.
    has(on(NEWER));
    watch.shown(PULL, NEWER);
    await vi.waitFor(() => expect(turnedOff).toEqual(['rozed-bot rozed-dev/e2e#138']));
    // What was read before makes rules that didn't change free, and GitHub says its node ID.
    expect(once).toEqual([undefined, on()]);
    expect(ids()).toBe(1);
    answer(OFF);
    expect(said).toEqual([expect.objectContaining({ kind: 'turnedOff', head: NEWER })]);
  });

  it('reads it every turn, with no tab on it too', async () => {
    vi.useFakeTimers();
    try {
      const { watch, once, turnedOff, switched, has } = setup(database(), on(), 120_000);
      switched();
      keep(watch)(onAnswer());
      await vi.advanceTimersByTimeAsync(0);
      expect(once).toHaveLength(1);
      has(on(NEWER));
      await vi.advanceTimersByTimeAsync(119_000);
      expect(once).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1000);
      expect(once).toHaveLength(2);
      expect(turnedOff).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads nothing more for a head it has read, one shown before GitHub answered, or another pull request', async () => {
    const { watch, once, switched } = setup();
    switched();
    const heard = keep(watch);
    watch.shown(PULL, NEWER);
    await vi.waitFor(() => undefined);
    expect(once).toEqual([]);
    heard(onAnswer());
    await vi.waitFor(() => expect(once).toHaveLength(1));
    watch.shown(PULL, HEAD.toUpperCase());
    watch.shown(new PullRef('rozed-dev', 'e2e', 139), NEWER);
    await vi.waitFor(() => undefined);
    expect(once).toHaveLength(1);
  });

  it('reads again, one at a time, for a push shown while it reads', async () => {
    const { watch, once, ids, turnedOff, switched, hold, release, has } = setup();
    switched();
    hold();
    keep(watch)(onAnswer());
    await vi.waitFor(() => expect(ids()).toBe(1));
    release();
    await vi.waitFor(() => expect(once).toHaveLength(1));
    has(on(NEWER));
    watch.shown(PULL, NEWER);
    watch.shown(PULL, 'd'.repeat(40));
    expect(once).toHaveLength(1);
    release();
    await vi.waitFor(() => expect(once).toHaveLength(2));
    release();
    await vi.waitFor(() => expect(turnedOff).toHaveLength(1));
    expect(ids()).toBe(1);
  });

  it('asks for its node ID before what it’s turned off by, so someone else’s auto-merge, turned on meanwhile, stays on', async () => {
    const { watch, once, ids, turnedOff, said, store, switched, hold, release, has } = setup();
    switched();
    hold();
    has(on(NEWER));
    keep(watch)(onAnswer());
    await vi.waitFor(() => expect(ids()).toBe(1));
    expect(once).toEqual([]);
    has(on(NEWER, { autoMerge: { method: 'SQUASH', enabledBy: 'mira-chen' } }));
    release();
    await vi.waitFor(() => expect(once).toHaveLength(1));
    release();
    await vi.waitFor(() => expect(store.list()).toEqual([]));
    expect(turnedOff).toEqual([]);
    expect(said).toEqual([]);
  });

  it('reads it again once it has the node ID, for a tab’s read with none beside it', async () => {
    const theirs = { method: 'SQUASH', enabledBy: 'mira-chen' };
    for (const [autoMerge, sent] of [
      [theirs, 0],
      [undefined, 0],
      [{ method: 'SQUASH', enabledBy: 'rozed-bot' }, 1],
    ] as const) {
      const each = setup();
      each.forget();
      keep(each.watch)(onAnswer());
      each.hold();
      await each.github(on(NEWER));
      await vi.waitFor(() => expect(each.ids()).toBe(1));
      expect(each.turnedOff).toEqual([]);
      each.has(on(NEWER, { autoMerge }));
      each.release();
      await vi.waitFor(() => expect(each.once).toHaveLength(1));
      each.release();
      await new Promise((resolve) => setTimeout(resolve));
      expect(each.turnedOff).toHaveLength(sent);
      expect(each.store.list()).toHaveLength(sent);
      // Lo didn't turn off what someone else did meanwhile, and doesn't say it did.
      expect(each.said).toEqual([]);
    }
  });

  it('says whether Lo turned it off only once GitHub’s answer says, when a read finds it off first', async () => {
    const off = on(NEWER, { autoMerge: undefined });
    const ends = [
      [OFF, 'turnedOff'],
      ['lost', 'turnedOff'],
      // Someone else turned it off first: there was nothing left for Lo to turn off.
      [{ refused: undefined }, undefined],
    ] as const;
    for (const [answer, kind] of ends) {
      const each = setup();
      keep(each.watch)(onAnswer());
      await each.github(on(NEWER));
      expect(each.turnedOff).toHaveLength(1);
      await each.github(off);
      expect(each.said).toEqual([]);
      each.answer(answer);
      expect(each.said.map((said) => said.kind)).toEqual(kind === undefined ? [] : [kind]);
      expect(each.store.list()).toEqual([]);
    }
    // Its answer lost first, the read that finds it off settles it.
    const lost = setup();
    keep(lost.watch)(onAnswer());
    await lost.github(on(NEWER));
    lost.answer('lost');
    expect(lost.said).toEqual([]);
    await lost.github(off);
    expect(lost.said).toMatchObject([{ kind: 'turnedOff', head: NEWER }]);
    expect(lost.store.list()).toEqual([]);
  });

  it('reads no more, and says so, once GitHub doesn’t show the account the pull request any more', async () => {
    vi.useFakeTimers();
    try {
      const each = setup(database(), on(), 120_000);
      each.switched();
      keep(each.watch)(onAnswer());
      await vi.advanceTimersByTimeAsync(0);
      expect(each.once).toHaveLength(1);
      each.fail(HIDDEN);
      await vi.advanceTimersByTimeAsync(120_000);
      // Once may be a slip, and a read between that GitHub answers, or fails to, says it was.
      each.fail();
      await vi.advanceTimersByTimeAsync(120_000);
      each.fail(HIDDEN);
      await vi.advanceTimersByTimeAsync(120_000);
      each.fail(new GithubError({ kind: 'api', status: 502, message: '', errors: [] }));
      await vi.advanceTimersByTimeAsync(120_000);
      each.fail(HIDDEN);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(each.once).toHaveLength(6);
      expect(each.said).toEqual([]);
      expect(each.store.list()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(each.said).toMatchObject([
        {
          kind: 'cantWatch',
          login: 'rozed-bot',
          number: 138,
          cause: { kind: 'hidden', login: 'rozed-bot' },
          why: null,
        },
      ]);
      expect(each.store.list()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(600_000);
      each.watch.shown(PULL, NEWER);
      await vi.advanceTimersByTimeAsync(0);
      expect(each.once).toHaveLength(7);
      expect(each.turnedOff).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('counts a turn’s refusals once, however many pushes a tab shows meanwhile', async () => {
    vi.useFakeTimers();
    try {
      const each = setup(database(), on(), 120_000);
      each.switched();
      each.fail(HIDDEN);
      keep(each.watch)(onAnswer());
      await vi.advanceTimersByTimeAsync(0);
      expect(each.once).toHaveLength(1);
      for (const head of [NEWER, 'd'.repeat(40), 'e'.repeat(40)]) {
        each.watch.shown(PULL, head);
        await vi.advanceTimersByTimeAsync(0);
      }
      expect(each.once).toHaveLength(4);
      expect(each.said).toEqual([]);
      expect(each.store.list()).toHaveLength(1);
      // A turn later, it's the second in a row.
      await vi.advanceTimersByTimeAsync(120_000);
      expect(each.said).toMatchObject([{ kind: 'cantWatch' }]);

      // Nor one shown while a read is out, which is made again once that's refused.
      const out = setup(database(), on(), 120_000);
      out.switched();
      out.fail(HIDDEN);
      out.hold();
      keep(out.watch)(onAnswer());
      await vi.advanceTimersByTimeAsync(0);
      // Its node ID, then the facts.
      out.release();
      await vi.advanceTimersByTimeAsync(0);
      out.watch.shown(PULL, NEWER);
      out.release();
      await vi.advanceTimersByTimeAsync(0);
      expect(out.once).toHaveLength(2);
      out.release();
      await vi.advanceTimersByTimeAsync(0);
      expect(out.said).toEqual([]);
      expect(out.store.list()).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('counts refusals in a row, which a tab’s read ends', async () => {
    vi.useFakeTimers();
    try {
      const each = setup(database(), on(), 120_000);
      each.switched();
      each.fail(HIDDEN);
      keep(each.watch)(onAnswer());
      await vi.advanceTimersByTimeAsync(0);
      expect(each.once).toHaveLength(1);
      // Its account has it on screen a while, whose poller reads it.
      each.back();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(each.reads()).toBe(1);
      each.switched();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(each.once).toHaveLength(2);
      expect(each.said).toEqual([]);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(each.said).toMatchObject([{ kind: 'cantWatch' }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps it for a Lo started again, whatever GitHub refused the account with', async () => {
    vi.useFakeTimers();
    try {
      const sso = new GithubError({ kind: 'ssoRequired', message: '', url: undefined });
      const forbidden = new GithubError({ kind: 'api', status: 403, message: '', errors: [] });
      for (const [error, cause] of [
        [HIDDEN, { kind: 'hidden', login: 'rozed-bot' }],
        [sso, { kind: 'sso', org: 'rozed-dev' }],
        [forbidden, { kind: 'github' }],
      ] as const) {
        const opened = database();
        const each = setup(opened, on(), 120_000);
        each.switched();
        each.fail(error);
        keep(each.watch)(onAnswer());
        await vi.advanceTimersByTimeAsync(600_000);
        expect(each.said).toMatchObject([{ kind: 'cantWatch', cause }]);
        expect(each.once).toHaveLength(2);
        expect(each.store.list()).toHaveLength(1);
        const again = setup(opened, on(NEWER), 120_000);
        again.switched();
        again.watch.start();
        await vi.advanceTimersByTimeAsync(0);
        expect(again.turnedOff).toHaveLength(1);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('doesn’t say why it can’t watch again in a Lo started again, once it’s dismissed, until it can or for another reason', async () => {
    vi.useFakeTimers();
    try {
      const opened = database();
      const sso = new GithubError({ kind: 'ssoRequired', message: '', url: undefined });
      /** A Lo started again, whose reads GitHub refuses with `error`: what it says. */
      const startedAgain = async (error: Error | undefined) => {
        const each = setup(opened, on(), 120_000);
        each.switched();
        each.fail(error);
        each.watch.start();
        await vi.advanceTimersByTimeAsync(120_000);
        each.watch.stop();
        return each;
      };
      const each = setup(opened, on(), 120_000);
      each.switched();
      each.fail(sso);
      keep(each.watch)(onAnswer());
      await vi.advanceTimersByTimeAsync(120_000);
      each.watch.stop();
      expect(each.said).toMatchObject([{ kind: 'cantWatch', cause: { kind: 'sso' } }]);

      // Said again while it isn't dismissed.
      const undismissed = await startedAgain(sso);
      expect(undismissed.said).toHaveLength(1);
      undismissed.watch.dismiss('not its key');
      expect((await startedAgain(sso)).said).toHaveLength(1);
      undismissed.watch.dismiss(undismissed.said[0]?.key ?? '');
      const dismissed = await startedAgain(sso);
      expect(dismissed.once).toHaveLength(2);
      expect(dismissed.said).toEqual([]);
      expect(dismissed.store.list()).toHaveLength(1);
      // For another reason, it's news.
      expect((await startedAgain(HIDDEN)).said).toMatchObject([{ cause: { kind: 'hidden' } }]);
      expect((await startedAgain(sso)).said).toEqual([]);
      // And once GitHub gave it the pull request in between.
      expect((await startedAgain(undefined)).said).toEqual([]);
      expect((await startedAgain(sso)).said).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is done with what it said once another watch starts, or a tab shows it merged or closed', async () => {
    vi.useFakeTimers();
    try {
      /** One that couldn't be watched, as it said. */
      const gaveUp = async () => {
        const each = setup(database(), on(), 120_000);
        each.switched();
        each.fail(HIDDEN);
        keep(each.watch)(onAnswer());
        await vi.advanceTimersByTimeAsync(120_000);
        expect(each.said).toMatchObject([{ kind: 'cantWatch' }]);
        expect(each.over).toEqual([]);
        return each;
      };
      const again = await gaveUp();
      keep(again.watch);
      expect(again.over).toEqual(['rozed-dev/e2e#138']);
      // Said once.
      again.watch.shown(PULL, HEAD, true);
      expect(again.over).toHaveLength(1);

      const open = await gaveUp();
      open.watch.shown(PULL, HEAD);
      open.watch.shown(new PullRef('rozed-dev', 'e2e', 139), HEAD, true);
      expect(open.over).toEqual([]);
      expect(open.store.list()).toHaveLength(1);

      const done = await gaveUp();
      done.watch.shown(PULL, HEAD, true);
      expect(done.over).toEqual(['rozed-dev/e2e#138']);
      // Nor is it said at the next launch.
      expect(done.store.list()).toEqual([]);

      // Shown so before it gives up, there's nothing to say.
      const known = setup(database(), on(), 120_000);
      known.switched();
      known.fail(HIDDEN);
      keep(known.watch)(onAnswer());
      known.watch.shown(PULL, HEAD, true);
      // Still watched until then.
      expect(known.store.list()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(known.said).toEqual([]);
      expect(known.store.list()).toEqual([]);
      // Opened again meanwhile, it says so.
      const reopened = setup(database(), on(), 120_000);
      reopened.switched();
      reopened.fail(HIDDEN);
      keep(reopened.watch)(onAnswer());
      reopened.watch.shown(PULL, HEAD, true);
      reopened.watch.shown(PULL, HEAD);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(reopened.said).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  describe('once it said it couldn’t turn auto-merge off for a push', () => {
    it('leaves that said once the push merged, as its only word, or the pull request closed', async () => {
      for (const state of ['MERGED', 'CLOSED'] as const) {
        const read = await notTurnedOff();
        await read.github(on(NEWER, { state, autoMerge: undefined }));
        expect(read.store.list()).toEqual([]);
        // Nor does a tab that shows it so, before or after.
        read.watch.shown(PULL, NEWER, true);
        expect(read.over).toEqual([]);
        const shown = await notTurnedOff();
        shown.watch.shown(PULL, NEWER, true);
        await shown.github(on(NEWER, { state, autoMerge: undefined }));
        expect(shown.over).toEqual([]);
        // Until another watch of it starts.
        keep(shown.watch);
        expect(shown.over).toEqual(['rozed-dev/e2e#138']);
      }
    });

    it('leaves that said while something may still merge the push: the merge queue, or someone else’s auto-merge', async () => {
      const queued = await notTurnedOff();
      await queued.github(on(NEWER, { autoMerge: undefined, inQueue: true }));
      expect(queued.store.list()).toEqual([]);
      expect(queued.over).toEqual([]);
      const theirs = await notTurnedOff();
      await theirs.github(on(NEWER, { autoMerge: { enabledBy: 'mira-chen', method: 'SQUASH' } }));
      expect(theirs.store.list()).toEqual([]);
      expect(theirs.over).toEqual([]);
    });

    it('leaves that said where GitHub refused to turn it off as it joined the merge queue', async () => {
      for (const inQueue of [true, false]) {
        const each = await notTurnedOff();
        each.refuse({ kind: 'sent' });
        await each.github(on(NEWER));
        expect(each.turnedOff).toHaveLength(2);
        await each.github(on(NEWER, { autoMerge: undefined, inQueue }));
        each.answer({ refused: undefined });
        expect(each.said).toHaveLength(1);
        expect(each.over).toEqual(inQueue ? [] : ['rozed-dev/e2e#138']);
      }
    });

    it('is done with it once auto-merge is off', async () => {
      const each = await notTurnedOff();
      await each.github(on(NEWER, { autoMerge: undefined }));
      expect(each.over).toEqual(['rozed-dev/e2e#138']);
      expect(each.store.list()).toEqual([]);
    });
  });

  it('goes on while the account is signed out, whose reads ask GitHub nothing, or GitHub can’t be reached', async () => {
    vi.useFakeTimers();
    try {
      const { watch, said, store, switched, fail, turnedOff, has } = setup(
        database(),
        on(),
        120_000,
      );
      switched();
      fail(new GithubError({ kind: 'unauthorized', message: 'rozed-bot is signed out' }));
      keep(watch)(onAnswer());
      await vi.advanceTimersByTimeAsync(600_000);
      fail(new GithubError({ kind: 'network', failure: 'offline', message: '' }));
      await vi.advanceTimersByTimeAsync(600_000);
      expect(said).toEqual([]);
      expect(store.list()).toHaveLength(1);
      fail();
      has(on(NEWER));
      await vi.advanceTimersByTimeAsync(120_000);
      expect(turnedOff).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads nothing while GitHub’s rate limit holds reads', async () => {
    const { watch, once, switched, pause } = setup();
    switched();
    pause(true);
    keep(watch)(onAnswer());
    await vi.waitFor(() => undefined);
    expect(once).toEqual([]);
    pause(false);
    watch.shown(PULL, NEWER);
    await vi.waitFor(() => expect(once).toHaveLength(1));
  });

  it('on the account’s own poller, turns auto-merge off for a push after the switch', async () => {
    const real = await realWatch();
    // On screen as rozed-bot, its poller reads it.
    await vi.waitFor(() => expect(real.asked('MergeSnapshot')).toBeGreaterThan(0));
    real.watch.keep({ ...SHIPPED, login: 'rozed-bot', pull: WATCHED })({
      number: WATCHED.number,
      head: SHIPPED.head,
      autoMerge: { method: 'MERGE', enabledBy: 'rozed-bot' },
      inQueue: false,
    });
    const before = real.asked('MergeSnapshot');
    await vi.waitFor(() => expect(real.asked('MergeSnapshot')).toBeGreaterThan(before));

    // The repository's account is switched: its tabs act as elle-kzn, and rozed-bot's poller is
    // told nothing more of the pull request, as a tab that stops acting as it does.
    await real.switched();
    expect(real.poller.watches(WATCHED)).toBe(false);
    real.push();
    real.watch.shown(WATCHED, real.pushed);
    await vi.waitFor(() => expect(real.said).toMatchObject([{ kind: 'turnedOff' }]), 5000);
    expect(real.writes).toEqual([
      { operation: 'DisablePullRequestAutoMerge', as: 'token gho_rozed-bot' },
    ]);
    expect(real.said).toMatchObject([
      { login: 'rozed-bot', approved: SHIPPED.head, head: real.pushed },
    ]);
  });
});

it('`merge_shipped` keeps one row an account and pull request, in any case, and only GitHub’s methods', () => {
  const opened = database();
  const store = new ShippedStore(opened);
  const row = {
    login: 'rozed-bot',
    pull: PULL,
    head: HEAD,
    base: 'main',
    method: 'SQUASH' as const,
    enabledBy: 'rozed-bot',
    at: 1.4,
    dismissed: null,
  };
  store.put(row);
  store.dismiss('ROZED-BOT', PULL, 'why');
  expect(store.list()).toEqual([{ ...row, at: 1, dismissed: 'why' }]);
  // One turned on since says why it can't be watched, whatever was dismissed before.
  store.put({ ...row, login: 'Rozed-Bot', head: NEWER, method: null, at: 2 });
  expect(store.list()).toEqual([{ ...row, head: NEWER, method: null, at: 2 }]);
  store.remove('ROZED-BOT', PULL);
  expect(store.list()).toEqual([]);
  expect(() =>
    opened
      .prepare(
        "INSERT INTO merge_shipped VALUES ('a', 'o', 'r', 1, 'h', 'a', 'FAST', 'main', 1, NULL)",
      )
      .run(),
  ).toThrow('CHECK constraint failed');
});
