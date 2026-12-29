// A push, from the poller that hears of it to a press of the merge panel, with the stacks feature's
// finder between them: the pull requests around it are read again at once, and nothing merges before
// they say whose the new commits are.

import {
  GithubClient,
  MERGE_FACTS,
  MergeJobs,
  Poller,
  PullRef,
  Token,
  type Cached,
  type MergeRefusal,
  type MergeRequest,
  type PullSummary,
  type ReadKind,
  type ReadNeighbours,
  type Submitted,
} from '@lo/github';
import { MemoryPollCache } from '@lo/testing';
import { expect, onTestFinished, test, vi } from 'vitest';

import { Merging } from './merge/main/merging.ts';
import { Placing } from './merge/main/placing.ts';
import { PressedStore } from './merge/main/pressed.ts';
import { database } from './merge/main/test/database.ts';
import { BASE_TIP, factsOf, HEAD } from './merge/main/test/facts.ts';
import { MergeTurns } from './merge/main/turns.ts';
import { StackFinder } from './stacks/main/finder.ts';
import { changePull, E2E, recorded } from './stacks/main/test/support.ts';
import type { PullTabInfo } from './tab/service.ts';

const LOGIN = 'rozed-bot';
const PULL = PullRef.of(E2E, 138);
const PUSHED = 'c'.repeat(40);
const SQUASH = { method: 'SQUASH', title: '', message: '' } as const;

/** The account's poller, given what decides #138's merge, and noting which heads it merges. */
class Merges extends Poller {
  facts = factsOf();
  readonly merged: string[] = [];

  override cachedRead<T>(pull: PullRef, kind: ReadKind<T>): Cached<T> | undefined {
    if (kind.name !== MERGE_FACTS.name) return super.cachedRead(pull, kind);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what MERGE_FACTS reads.
    return { value: this.facts as T, fetchedAt: Date.now() };
  }

  override mergeAsync(_pull: PullRef, request: MergeRequest): Promise<Submitted | MergeRefusal> {
    this.merged.push(request.sha);
    // GitHub hasn't answered yet.
    return new Promise(() => {});
  }
}

/** #138 at `sha`, as its tab reads it. */
function summaryAt(sha: string): PullSummary {
  return {
    id: 'PR_138',
    number: 138,
    title: 'Rate limit by cost',
    state: 'open',
    draft: false,
    updated_at: '2026-11-11T14:00:00Z',
    head: { ref: 'merge/5/squash', sha },
    base: { ref: 'main', sha: BASE_TIP },
    fromFork: false,
    defaultBranch: 'main',
  };
}

/** What GitHub answers here: nothing the account may see. */
function nothing(): Promise<Response> {
  return Promise.resolve(new Response('{"message":"Not Found"}', { status: 404 }));
}

/**
 * #138, alone on `main`, open in a tab with its stack known, then pushed to: the new commits' holders
 * are read once `read` is called.
 */
async function pushed() {
  const found = await recorded('stacks_e2e', E2E);
  /** The heads the pull requests around it were read at. */
  const heads: (string | undefined)[] = [];
  const { promise: answered, resolve: read } = Promise.withResolvers<void>();
  const readNeighbours: ReadNeighbours = async (_client, _repo, { seeds: [seed] }) => {
    heads.push(seed?.oid);
    if (heads.length > 1) await answered;
    // #19, alone in the recording, stands for it.
    const list = changePull(found.list, 19, (pr) => ({
      ...pr,
      number: 138,
      baseRefName: 'main',
      headRefOid: seed?.oid ?? '',
    }));
    const known = { around: [138], leftOut: [], commits: { reading: [], unread: [] } };
    return { list: { ...list, ...known }, rules: found.rules, kept: undefined, short: [] };
  };
  const client = new GithubClient({ fetch: nothing, token: new Token('gho_FAKE') });
  const poller = new Merges({
    accounts: {
      client: () => Promise.resolve(client),
      account: () => ({}),
      isSignedOut: () => false,
      onChange: () => () => undefined,
    },
    login: LOGIN,
    cache: new MemoryPollCache(),
    readNeighbours,
  });
  const finder = new StackFinder({
    poller: () => Promise.resolve(poller),
    publish: () => undefined,
    compareFrom: () => undefined,
    log: () => undefined,
  });
  const forest = finder.forest.bind(finder);
  const placing = new Placing({ forest, changed: () => undefined, log: () => undefined });
  let shown = HEAD;
  const view = (): PullTabInfo => ({
    id: 'tab-1',
    repository: { owner: E2E.owner, name: E2E.name },
    number: 138,
    acting: { kind: 'account', login: LOGIN },
    head: { fork: null, forked: false },
    state: 'open',
    shown,
    latest: shown,
    provisional: false,
    local: { kind: 'waiting' },
    compareFrom: undefined,
    drawn: true,
    run: undefined,
  });
  const jobs = new MergeJobs();
  const merging = new Merging({
    poller: () => Promise.resolve(poller),
    view,
    headOnScreen: () => shown,
    headContainsBase: () => undefined,
    method: () => undefined,
    remember: () => undefined,
    forest,
    placing,
    offered: () => undefined,
    converting: () => undefined,
    turns: new MergeTurns(),
    approvals: {
      summary: () => 'none',
      uploading: () => undefined,
      verdict: () => undefined,
      requested: () => false,
      stands: () => false,
      onItsWay: () => undefined,
      unsure: () => false,
      approve: () => Promise.resolve({ kind: 'refused', why: '' }),
      settled: () => new Promise(() => {}),
      look: () => false,
    },
    keep: () => () => undefined,
    jobs,
    pressed: new PressedStore(database()),
    publish: () => undefined,
    log: () => undefined,
  });
  onTestFinished(() => {
    merging.stop();
    placing.stop();
    jobs.stop();
    finder.stop();
    poller.stop();
  });
  /** What the merge panel offers now, with where #138 sits as it's known. */
  const offer = async () => {
    const place = await placing.of(poller, PULL, poller.facts);
    const { merge } = merging.offers(view(), poller, poller.facts, place);
    if (merge.kind !== 'goes') throw new Error(`nothing offered: ${JSON.stringify(merge)}`);
    return merge.offer;
  };

  void poller.setOpen(PULL, Promise.resolve(summaryAt(HEAD)));
  finder.follow([
    {
      id: 'tab-1',
      pull: PULL,
      repository: E2E.name,
      login: LOGIN,
      state: 'open',
      onScreen: false,
      head: HEAD,
      compareFrom: undefined,
      drawn: true,
      missing: false,
      run: false,
    },
  ]);
  await vi.waitFor(() => expect(forest(E2E, LOGIN)?.covers(138)).toBe(true));
  expect(await offer()).toMatchObject({ head: HEAD, commits: 'read' });

  // Its tab hears of the push, and so does all that decides its merge.
  shown = PUSHED;
  poller.facts = factsOf({ head: PUSHED });
  void poller.setOpen(PULL, Promise.resolve(summaryAt(PUSHED)));
  // Its stack is read again at once, not two minutes later.
  await vi.waitFor(() => expect(heads).toEqual([HEAD, PUSHED]));
  return {
    offer,
    press: async () => {
      const { key } = await offer();
      return merging.confirm(key, SQUASH);
    },
    read,
    merged: poller.merged,
  };
}

test('a press right after a push is held until Lo knows whose the new commits are', async () => {
  const run = await pushed();
  expect(await run.offer()).toMatchObject({ head: PUSHED, commits: 'reading' });
  expect(await run.press()).toMatchObject({ kind: 'held' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(run.merged).toEqual([]);
  run.read();
  await vi.waitFor(() => expect(run.merged).toEqual([PUSHED]), { timeout: 4_000 });
});

test('a press goes at once when it’s known whose the pushed commits are', async () => {
  const run = await pushed();
  run.read();
  await vi.waitFor(async () => expect((await run.offer()).commits).toBe('read'));
  expect(await run.press()).toEqual({ kind: 'sent' });
  await vi.waitFor(() => expect(run.merged).toEqual([PUSHED]));
});
