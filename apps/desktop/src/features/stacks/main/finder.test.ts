// The stacks pull requests' tabs show, followed with an account's poller that holds what the
// recorded cassettes say of rozed-dev/e2e: its tree (#2 a → main, #3 b → a, #4 c → b, #5 e → b and
// #6 d → main holding c), its GitHub stack (#7, #8), #11, alone on #10, which was squash-merged, and
// #19, alone.

import {
  GithubClient,
  openPullRequest,
  PullRef,
  PUSH_HISTORY,
  STACK_LAYERS,
  Token,
  type Cached,
  type ListSchedule,
  type OpenPullRequestList,
  type OverviewRefNumbers,
  type PollStatus,
  type PushHistory,
  type ReadKind,
  type ReadPriorityNow,
  type RepoRef,
  type StackLayerList,
  type TrunkRuleList,
} from '@lo/github';
import { STACK_RECORD, type StackRecord } from '@lo/stacks';
import { replayFetch } from '@lo/testing';
import { describe, expect, it } from 'vitest';

import { stack as stackSchema, type StackState } from '../contract.ts';
import {
  OVERVIEW_REFRESH,
  OVERVIEW_REFS,
  StackFinder,
  type FinderOptions,
  type FinderPoller,
  type FinderTab,
} from './finder.ts';
import {
  changeLayer,
  changePull,
  E2E,
  idsOf,
  leaving,
  recorded,
  recordOf,
} from './test/support.ts';

const LOGIN = 'rozed-bot';
const LAYERS = [2, 3, 4, 6, 5, 7, 8, 11, 19];

/** A poller that holds what a test gives it, and notes what it's asked to read. */
class FakePoller implements FinderPoller {
  readonly login: string;
  readonly lists = new Map<string, Cached<OpenPullRequestList>>();
  readonly rules = new Map<string, Cached<TrunkRuleList>>();
  readonly reads = new Map<string, Cached<StackLayerList>>();
  readonly overviews = new Map<string, Cached<OverviewRefNumbers>>();
  readonly records = new Map<string, Cached<StackRecord>>();
  readonly histories = new Map<string, Cached<unknown>>();
  /** The pull requests whose stack's record was asked to be read, and read again. */
  readonly recordsAsked: string[] = [];
  readonly afresh: string[] = [];
  /** The pull requests whose stack's record can't be read. */
  readonly failing = new Set<string>();
  /** The pull requests the repository's overviews were asked to be read for. */
  readonly overviewsAsked: string[] = [];
  /** How each of those reads asks GitHub, in the same order. */
  readonly overviewRequests: ((
    client: GithubClient,
    known: OverviewRefNumbers | undefined,
  ) => Promise<unknown>)[] = [];
  /** The priority of each read of a stack's record, in the same order as `recordsAsked`. */
  readonly recordFirsts: ReadPriorityNow[] = [];
  /** How each read of a stack's record asks GitHub, in the same order as `recordsAsked`. */
  readonly recordRequests: ((
    client: GithubClient,
    known: StackRecord | undefined,
  ) => Promise<unknown>)[] = [];
  /** Each read of layers asked for: the pull request it's for, and the layers' node IDs. */
  readonly asked: [string, string[]][] = [];
  /** The pull requests whose layers were to be read again at once. */
  readonly again: string[] = [];
  /** The pull requests whose layers were no longer to be read. */
  readonly forgotten: string[] = [];
  /** Each other read no longer to be made: the pull request it was for, and its kind. */
  readonly forgottenReads: [string, string][] = [];
  /** The repositories whose open pull requests were to be listed again at once. */
  readonly relisted: string[] = [];
  /** How often the poller lists repositories now. */
  schedule: ListSchedule = { every: 120_000, listing: true };
  readonly #listeners = new Set<() => void>();
  /** When each read was fetched, by a clock that moves on with each. */
  #clock = 0;

  constructor(login = LOGIN) {
    this.login = login;
  }

  openPullRequests(repo: RepoRef): Cached<OpenPullRequestList> | undefined {
    return this.lists.get(repo.key);
  }

  trunkRules(repo: RepoRef): Cached<TrunkRuleList> | undefined {
    return this.rules.get(repo.key);
  }

  stackLayers(pull: PullRef, ids: readonly string[]): Promise<Cached<StackLayerList> | undefined> {
    this.asked.push([pull.toString(), [...ids]]);
    return Promise.resolve(this.reads.get(pull.key));
  }

  readCached<T>(
    pull: PullRef,
    kind: ReadKind<T>,
    request: (client: GithubClient, known: T | undefined) => Promise<T>,
    first: ReadPriorityNow = 'next',
  ): Promise<Cached<T> | undefined> {
    if (kind.name === STACK_RECORD.name) {
      this.recordsAsked.push(pull.toString());
      this.recordFirsts.push(first);
      this.recordRequests.push(
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the kind asked for is this.
        request as (client: GithubClient, known: unknown) => Promise<T>,
      );
      return Promise.resolve(this.cachedRead(pull, kind));
    }
    if (kind.name !== OVERVIEW_REFS.name) throw new Error(`The finder read ${kind.name}`);
    this.overviewsAsked.push(pull.toString());
    this.overviewRequests.push(
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the kind asked for is this.
      request as (client: GithubClient, known: unknown) => Promise<T>,
    );
    return Promise.resolve(this.cachedRead(pull, kind));
  }

  cachedRead<T>(pull: PullRef, kind: ReadKind<T>): Cached<T> | undefined {
    const reads = new Map<string, Map<string, Cached<unknown>>>([
      [STACK_LAYERS.name, this.reads],
      [OVERVIEW_REFS.name, this.overviews],
      [STACK_RECORD.name, this.records],
      [PUSH_HISTORY.name, this.histories],
    ]).get(kind.name);
    if (!reads) throw new Error(`The finder read ${kind.name}`);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the read of the kind asked.
    return reads.get(pull.key) as Cached<T> | undefined;
  }

  /** Why GitHub can't be asked for anything now, if it can't. */
  paused: 'offline' | 'rateLimited' | undefined;

  status(): PollStatus {
    return {
      rateLimit:
        this.paused === 'rateLimited'
          ? { kind: 'paused', until: 0, reason: { kind: 'usedUp', resource: 'graphql' } }
          : { kind: 'normal' },
      offline:
        this.paused === 'offline'
          ? { since: 0, retryAt: 0, cause: { kind: 'offline' }, error: 'fetch failed' }
          : undefined,
      signedOut: false,
    };
  }

  readRetryAt(pull: PullRef): number | undefined {
    return this.failing.has(pull.key) ? this.#clock + 1 : undefined;
  }

  readAfresh(pull: PullRef): undefined {
    this.afresh.push(pull.toString());
  }

  readStackLayersAgain(pull: PullRef): void {
    this.again.push(pull.toString());
  }

  forgetStackLayers(pull: PullRef): void {
    this.forgotten.push(pull.toString());
  }

  forgetRead<T>(pull: PullRef, kind: ReadKind<T>): void {
    this.forgottenReads.push([pull.toString(), kind.name]);
  }

  listSchedule(): ListSchedule {
    return this.schedule;
  }

  listAgain(repo: RepoRef): void {
    this.relisted.push(repo.key);
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Lists `repo`'s open pull requests anew, or reads its rulesets, as a poll would. */
  set(repo: RepoRef, change: { list?: OpenPullRequestList; rules?: TrunkRuleList }): void {
    if (change.list) this.lists.set(repo.key, { value: change.list, fetchedAt: ++this.#clock });
    if (change.rules) this.rules.set(repo.key, { value: change.rules, fetchedAt: ++this.#clock });
    this.changed();
  }

  /** Reads which pull requests have an overview for `pull`, as the poller does once it's open. */
  readOverviews(pull: PullRef, numbers: number[], fetchedAt = 0, etag?: string): void {
    this.overviews.set(pull.key, { value: { numbers, etag }, fetchedAt });
    this.changed();
  }

  /** Reads what GitHub keeps of `pull`'s stack, as the poller does once it's open. */
  readRecord(pull: PullRef, record: StackRecord): void {
    this.records.set(pull.key, { value: record, fetchedAt: ++this.#clock });
    this.changed();
  }

  /** Reads the layers for `pull`, as the poller does once it's open. */
  read(pull: PullRef, layers: StackLayerList): void {
    this.reads.set(pull.key, { value: layers, fetchedAt: ++this.#clock });
    this.changed();
  }

  changed(): void {
    for (const listener of this.#listeners) listener();
  }
}

/**
 * A finder on `poller`, with what it sends, each checked as the window would take it, telling the
 * time by `now`.
 */
function started(
  poller: FakePoller | undefined,
  now: () => number = () => 0,
  overviews?: () => boolean,
  offers?: FinderOptions['offers'],
) {
  const sent: StackState[] = [];
  const logged: string[] = [];
  /** Each start set, by the tab it's set for: a commit, or nothing for the base branch. */
  const starts: [string, string | undefined][] = [];
  /** Where each tab's layer's own changes start, as last said. */
  const owns: [string, string | undefined][] = [];
  const finder = new StackFinder({
    poller: (login) =>
      poller && login === LOGIN
        ? Promise.resolve(poller)
        : Promise.reject(new Error(`Lo isn't signed in to ${login}`)),
    publish: (state) => sent.push(stackSchema.parse(state)),
    compareFrom: (id, commit) => starts.push([id, commit]),
    ownStart: (id, commit) => owns.push([id, commit]),
    log: (line) => logged.push(line),
    now,
    overviews,
    offers,
  });
  return { finder, sent, logged, starts, owns };
}

/** The tab of pull request `number` in rozed-dev/e2e, acting as rozed-bot. */
function tab(number: number, more: Partial<FinderTab> = {}): FinderTab {
  return {
    id: `t${number}`,
    pull: PullRef.of(E2E, number),
    repository: 'e2e',
    login: LOGIN,
    state: 'open',
    onScreen: false,
    head: undefined,
    compareFrom: undefined,
    drawn: false,
    missing: false,
    run: false,
    ...more,
  };
}

/** Runs what's waiting: the poller being got, and a refresh it asked for. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The numbers of the rows tab `id` shows, or its stack's kind. */
function rows(finder: StackFinder, id: string): number[] | string {
  const stack = finder.state(id)?.stack;
  if (!stack) return 'nothing';
  return stack.kind === 'stack' ? stack.rows.map((row) => row.number) : stack.kind;
}

describe('the stacks tabs show', () => {
  it("are unknown until the repository's rulesets are read, then sent once each change", async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const poller = new FakePoller();
    const { finder, sent } = started(poller);
    finder.follow([tab(4, { onScreen: true })]);
    expect(rows(finder, 't4')).toBe('unknown');
    await settle();
    poller.set(E2E, { list: found.list });
    await settle();
    expect(rows(finder, 't4')).toBe('unknown');
    poller.set(E2E, { rules: found.rules });
    await settle();
    expect(rows(finder, 't4')).toEqual([2, 3, 4, 6, 5]);
    // Nothing that changes the stack sends nothing more.
    poller.changed();
    await settle();
    expect(sent.map((state) => state.stack.kind)).toEqual(['unknown', 'stack']);
    expect(finder.state('t9')).toBeUndefined();
  });

  it('stay as they were while who holds their commits is read again, unless there’s more', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const poller = new FakePoller();
    poller.set(E2E, { list: found.list, rules: found.rules });
    const { finder, sent } = started(poller);
    // #6 is on #4 by its commits alone, and #19 is in no stack.
    finder.follow([tab(6, { onScreen: true }), tab(19)]);
    await settle();
    expect(rows(finder, 't6')).toEqual([2, 3, 4, 6, 5]);
    expect(rows(finder, 't19')).toBe('none');
    const told = sent.length;
    // Read again, nothing links #6 until GitHub says whose commits it has.
    const pullRequests = found.list.pullRequests.filter(
      ({ number }) => number === 6 || number === 19,
    );
    const commits = { reading: [6, 19], unread: [] };
    const part = { ...found.list, partial: true, around: [6, 19], pullRequests, commits };
    poller.set(E2E, { list: part });
    await settle();
    // Nor is anything said of a tab the list isn't around yet.
    poller.set(E2E, {
      list: { ...part, around: [6], commits: { reading: [6], unread: [] } },
    });
    await settle();
    expect(sent.slice(told)).toEqual([]);
    // More of it shows at once.
    const more = changePull(found.list, 19, (pr) => ({ ...pr, baseRefName: 'e2/d' }));
    poller.set(E2E, { list: { ...more, partial: true, commits } });
    await settle();
    expect(rows(finder, 't19')).toEqual([2, 3, 4, 6, 19, 5]);
    // Once GitHub said, it's as it is now.
    poller.set(E2E, { list: { ...part, partial: false, commits: { reading: [], unread: [] } } });
    await settle();
    expect(rows(finder, 't19')).toBe('none');
  });

  it('stay as they were once they’re old, saying on screen that they’re read again', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const poller = new FakePoller();
    poller.set(E2E, { list: found.list, rules: found.rules });
    let now = 0;
    const { finder } = started(poller, () => now);
    finder.follow([tab(4, { onScreen: true }), tab(6)]);
    await settle();
    const before = finder.state('t4')?.stack;
    const notes = (id: string) => {
      const stack = finder.state(id)?.stack;
      return stack?.kind === 'stack' ? stack.notes.map(({ kind }) => kind) : [];
    };
    const had = notes('t4');
    // An hour later, with nothing read since.
    now = 60 * 60_000;
    poller.changed();
    await settle();
    expect(rows(finder, 't4')).toEqual([2, 3, 4, 6, 5]);
    expect([notes('t4'), notes('t6')]).toEqual([[...had, 'checking'], had]);
    // Nothing reads it while GitHub can't be reached.
    poller.paused = 'offline';
    poller.changed();
    await settle();
    expect(finder.state('t4')?.stack).toEqual(before);
  });

  it('stay as they were while who holds the commits of a layer below is read again', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const poller = new FakePoller();
    poller.set(E2E, { list: found.list, rules: found.rules });
    const { finder, sent } = started(poller);
    finder.follow([tab(4, { onScreen: true })]);
    await settle();
    const told = sent.length;
    // #4 is on #3 by its branch, and what's under #3 is still to come.
    const pullRequests = found.list.pullRequests.filter(({ number }) => [3, 4].includes(number));
    const commits = { reading: [3], unread: [] };
    poller.set(E2E, {
      list: { ...found.list, partial: true, around: [4], pullRequests, commits },
    });
    await settle();
    expect(sent.slice(told)).toEqual([]);
  });

  it('are unknown for a tab that acts as nobody, or as an account without a poller', async () => {
    const { finder, sent, logged } = started(undefined);
    finder.follow([tab(4, { login: undefined }), tab(2, { id: 'other', login: 'someone' })]);
    await settle();
    expect(rows(finder, 't4')).toBe('unknown');
    expect(rows(finder, 'other')).toBe('unknown');
    expect(sent).toHaveLength(2);
    // It's asked for again as the tabs change, and said once.
    finder.follow([tab(4, { login: undefined }), tab(2, { id: 'other', login: 'someone' })]);
    await settle();
    expect(logged).toEqual(["no poller for someone: Error: Lo isn't signed in to someone"]);
  });

  it('read the layers of the stack on screen, and of no other', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const poller = new FakePoller();
    poller.set(E2E, { list: found.list, rules: found.rules });
    const { finder } = started(poller);
    finder.follow([tab(4, { onScreen: true }), tab(8), tab(19)]);
    await settle();
    expect(rows(finder, 't8')).toEqual([7, 8]);
    expect(rows(finder, 't19')).toBe('none');
    expect(poller.asked).toEqual([['rozed-dev/e2e#4', idsOf(found.list, [2, 3, 4, 6, 5])]]);
    // The GitHub stack comes on screen: its layers are read for its tab.
    finder.follow([tab(4), tab(8, { onScreen: true }), tab(19)]);
    expect(poller.asked.at(-1)).toEqual(['rozed-dev/e2e#8', idsOf(found.list, [7, 8])]);
    // A pull request on its own reads none. Which pull requests have an overview was read once,
    // for the repository.
    finder.follow([tab(4), tab(8), tab(19, { onScreen: true })]);
    expect(poller.asked).toHaveLength(2);
    expect(poller.overviewsAsked).toEqual(['rozed-dev/e2e#4']);
    // Coming back asks again, to start from the newest read.
    finder.follow([tab(4, { onScreen: true }), tab(8), tab(19)]);
    expect(poller.asked).toHaveLength(3);
    expect(poller.again).toEqual([]);
  });

  it("read which of the repository's pull requests have an overview once for it, then ask with its ETag", async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const poller = new FakePoller();
    poller.set(E2E, { list: found.list, rules: found.rules });
    let now = 1_000_000;
    const { finder } = started(poller, () => now);
    const marks = (id: string) => {
      const stack = finder.state(id)?.stack;
      return stack?.kind === 'stack' && stack.rows.map((row) => row.overview);
    };
    finder.follow([tab(4, { onScreen: true }), tab(8)]);
    await settle();
    expect(poller.overviewsAsked).toEqual(['rozed-dev/e2e#4']);
    expect(marks('t4')).toEqual([null, null, null, null, null]);
    // Another layer shown while that's read asks nothing more.
    finder.follow([tab(4), tab(8, { onScreen: true })]);
    poller.readOverviews(PullRef.of(E2E, 4), [3], now, 'W/"refs"');
    await settle();
    expect(marks('t4')).toEqual([false, true, false, false, false]);
    // One read serves every tab and layer in the repository while it's fresh.
    expect(marks('t8')).toEqual([false, false]);
    finder.follow([tab(4, { onScreen: true }), tab(8)]);
    finder.follow([tab(4), tab(8, { onScreen: true })]);
    expect(poller.overviewsAsked).toEqual(['rozed-dev/e2e#4']);

    // Past the poller's refresh, a layer that hasn't read them asks GitHub only whether they
    // changed, with the ETag of the repository's read.
    now += OVERVIEW_REFRESH;
    finder.follow([tab(4, { onScreen: true }), tab(8)]);
    finder.follow([tab(4), tab(8, { onScreen: true })]);
    expect(poller.overviewsAsked).toEqual(['rozed-dev/e2e#4', 'rozed-dev/e2e#8']);
    const sent: (string | null)[] = [];
    const client = new GithubClient({
      fetch: (_url, init) => {
        sent.push(new Headers(init?.headers).get('if-none-match'));
        return Promise.resolve(new Response(null, { status: 304 }));
      },
      token: new Token('gho_FAKE'),
    });
    expect(await poller.overviewRequests.at(-1)?.(client, undefined)).toEqual({
      numbers: [3],
      etag: 'W/"refs"',
    });
    expect(sent).toEqual(['W/"refs"']);
    // The newest read wins.
    poller.readOverviews(PullRef.of(E2E, 8), [7], now);
    await settle();
    expect(marks('t4')).toEqual([false, false, false, false, false]);
    expect(marks('t8')).toEqual([true, false]);
  });

  it('read nothing of overviews while they’re off, forget the read, and read it again once they’re on', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const poller = new FakePoller();
    poller.set(E2E, { list: found.list, rules: found.rules });
    let on = true;
    // Long after the poller read them, so they're due again once they're on.
    const { finder } = started(poller, Date.now, () => on);
    const marks = () => {
      const stack = finder.state('t4')?.stack;
      return stack?.kind === 'stack' && stack.rows.map((row) => row.overview);
    };
    finder.follow([tab(4, { onScreen: true })]);
    await settle();
    poller.readOverviews(PullRef.of(E2E, 4), [3]);
    await settle();
    expect(marks()).toEqual([false, true, false, false, false]);

    on = false;
    finder.overviewsChanged();
    expect(poller.forgottenReads).toEqual([['rozed-dev/e2e#4', OVERVIEW_REFS.name]]);
    expect(marks()).toEqual([null, null, null, null, null]);
    // Shown again, or as the poller changes, nothing is asked, and nothing it holds is shown.
    finder.follow([tab(4), tab(8, { onScreen: true })]);
    finder.follow([tab(4, { onScreen: true }), tab(8)]);
    poller.changed();
    await settle();
    expect(poller.overviewsAsked).toEqual(['rozed-dev/e2e#4']);
    expect(marks()).toEqual([null, null, null, null, null]);

    on = true;
    finder.overviewsChanged();
    expect(poller.overviewsAsked).toEqual(['rozed-dev/e2e#4', 'rozed-dev/e2e#4']);
    await settle();
    expect(marks()).toEqual([false, true, false, false, false]);
  });

  it('read the layers again when the list shows one at a newer head than its state', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const poller = new FakePoller();
    poller.set(E2E, { list: found.list, rules: found.rules });
    const pull = PullRef.of(E2E, 4);
    if (found.layers) poller.read(pull, found.layers);
    const { finder } = started(poller);
    finder.follow([tab(4, { onScreen: true })]);
    await settle();
    expect(poller.again).toEqual([]);
    poller.set(E2E, {
      list: changePull(found.list, 6, (pr) => ({ ...pr, headRefOid: 'a'.repeat(40) })),
    });
    await settle();
    expect(poller.again).toEqual(['rozed-dev/e2e#4']);
    // Once for that head, however often the poller changes before the read comes.
    poller.changed();
    await settle();
    expect(poller.again).toHaveLength(1);
    poller.set(E2E, {
      list: changePull(found.list, 6, (pr) => ({ ...pr, headRefOid: 'b'.repeat(40) })),
    });
    await settle();
    expect(poller.again).toHaveLength(2);
  });

  it('read the layers again only for a list fetched after their state', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    if (!found.layers) throw new Error('no layers');
    const poller = new FakePoller();
    poller.set(E2E, { list: found.list, rules: found.rules });
    const pull = PullRef.of(E2E, 4);
    // #6 was pushed to: the layers' state, read since, has its new head before the list does.
    const pushed = 'c'.repeat(40);
    poller.read(
      pull,
      changeLayer(found.layers, 6, (layer) => ({ ...layer, headRefOid: pushed })),
    );
    const { finder } = started(poller);
    finder.follow([tab(4, { onScreen: true })]);
    await settle();
    poller.changed();
    await settle();
    expect(poller.again).toEqual([]);
    // The list, fetched again, has it too.
    poller.set(E2E, {
      list: changePull(found.list, 6, (pr) => ({ ...pr, headRefOid: pushed })),
    });
    await settle();
    expect(poller.again).toEqual([]);
  });

  it('stop reading the layers once the tab closes, or its pull request leaves the stack', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const poller = new FakePoller();
    poller.set(E2E, { list: found.list, rules: found.rules });
    const { finder } = started(poller);
    finder.follow([tab(4, { onScreen: true }), tab(8)]);
    await settle();
    finder.follow([tab(8)]);
    expect(poller.forgotten).toEqual(['rozed-dev/e2e#4']);
    expect(finder.state('t4')).toBeUndefined();

    finder.follow([tab(8, { onScreen: true })]);
    // #7 closes, and #8 is in a GitHub stack still, by itself.
    poller.set(E2E, { list: leaving(found.list, 7, 'closed') });
    await settle();
    expect(rows(finder, 't8')).toEqual([7, 8]);
    // b's branch has none but c on it, apart from #8.
    poller.set(E2E, {
      list: changePull(found.list, 8, (pr) => ({ ...pr, stackEntry: null, baseRefName: 'e2/z' })),
    });
    await settle();
    expect(rows(finder, 't8')).toBe('none');
    expect(poller.forgotten).toEqual(['rozed-dev/e2e#4', 'rozed-dev/e2e#8']);
  });

  it('stop reading which have an overview once the tab closes, or its pull request leaves the stack', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const poller = new FakePoller();
    poller.set(E2E, { list: found.list, rules: found.rules });
    let now = 1_000_000;
    const { finder } = started(poller, () => now);
    finder.follow([tab(4, { onScreen: true }), tab(8)]);
    await settle();
    expect(poller.overviewsAsked).toEqual(['rozed-dev/e2e#4']);
    finder.follow([tab(8)]);
    expect(poller.forgottenReads).toEqual([['rozed-dev/e2e#4', OVERVIEW_REFS.name]]);

    // Past the refresh, #8's tab reads them, until #8 is in no stack.
    now += OVERVIEW_REFRESH;
    finder.follow([tab(8, { onScreen: true })]);
    expect(poller.overviewsAsked).toEqual(['rozed-dev/e2e#4', 'rozed-dev/e2e#8']);
    poller.set(E2E, {
      list: changePull(found.list, 8, (pr) => ({ ...pr, stackEntry: null, baseRefName: 'e2/z' })),
    });
    await settle();
    expect(rows(finder, 't8')).toBe('none');
    expect(poller.forgottenReads).toEqual([
      ['rozed-dev/e2e#4', OVERVIEW_REFS.name],
      ['rozed-dev/e2e#8', OVERVIEW_REFS.name],
    ]);
  });

  it('link layers through the merged pull requests their read found', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const poller = new FakePoller();
    // b merged, and the list didn't look it up: only the layers' read of c finds it, from the
    // branch GitHub moved c from. e sits on c here.
    const merged = leaving(
      changePull(found.list, 5, (pr) => ({ ...pr, baseRefName: 'e2/c' })),
      3,
      'merged',
    );
    const list = { ...merged, merged: merged.merged.filter((pr) => pr.number !== 3) };
    poller.set(E2E, { list, rules: found.rules });
    const { finder } = started(poller);
    finder.follow([tab(4, { onScreen: true })]);
    await settle();
    expect(rows(finder, 't4')).toEqual([4, 5]);
    if (!found.layers) throw new Error('no layers');
    poller.read(PullRef.of(E2E, 4), {
      ...found.layers,
      merged: merged.merged.filter((pr) => pr.number === 3),
    });
    await settle();
    expect(rows(finder, 't4')).toEqual([2, 4, 5, 6]);
  });

  it("keep the layer on screen's row once it merges", async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const poller = new FakePoller();
    poller.set(E2E, { list: found.list, rules: found.rules });
    const { finder } = started(poller);
    finder.follow([tab(3, { onScreen: true })]);
    await settle();
    poller.set(E2E, { list: leaving(found.list, 3, 'merged') });
    finder.follow([tab(3, { onScreen: true, state: 'merged' })]);
    await settle();
    const stack = finder.state('t3')?.stack;
    expect(stack?.kind === 'stack' && stack.rows.map((row) => [row.number, row.state])).toEqual([
      [2, 'open'],
      [3, 'merged'],
      [4, 'open'],
      [6, 'open'],
      [5, 'open'],
    ]);
  });

  it('stay as their tab is switched to another account, without what was the first one’s, until they’re read as it', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const pollers = new Map(
      [LOGIN, 'elle-kzn'].map((login) => [login, new FakePoller(login)] as const),
    );
    const [first, second] = [...pollers.values()];
    const { layers } = found;
    if (!layers) throw new Error('no layers');
    first?.set(E2E, { list: found.list, rules: found.rules });
    first?.read(PullRef.of(E2E, 4), layers);
    const sent: StackState[] = [];
    const finder = new StackFinder({
      poller: (login) => Promise.resolve(pollers.get(login) ?? new FakePoller()),
      publish: (state) => sent.push(stackSchema.parse(state)),
      compareFrom: () => undefined,
      log: () => undefined,
    });
    const others = () => {
      const stack = finder.state('t4')?.stack;
      if (stack?.kind !== 'stack') throw new Error('no stack');
      return stack.rows
        .filter((row) => !row.current)
        .map(({ viewed, checks }) => ({ viewed, checks }));
    };
    finder.follow([tab(4, { onScreen: true })]);
    await settle();
    const before = others();
    expect(before[0]).toMatchObject({ viewed: { source: 'layers' } });
    finder.follow([tab(4, { onScreen: true, login: 'elle-kzn' })]);
    await settle();
    const kept = before.map(({ checks }) => ({ viewed: null, checks }));
    expect(rows(finder, 't4')).toEqual([2, 3, 4, 6, 5]);
    expect(others()).toEqual(kept);
    // Its list, and then its layers' state, read as that account.
    second?.set(E2E, { list: found.list, rules: found.rules });
    await settle();
    expect(others()).toEqual(kept);
    expect(second?.asked).toHaveLength(1);
    second?.read(PullRef.of(E2E, 4), layers);
    await settle();
    expect(others()).toEqual(before);
    expect(sent.map((state) => state.stack.kind)).not.toContain('none');
    expect(sent.filter((state) => state.stack.kind === 'unknown')).toHaveLength(1);
  });

  it('aren’t held back by what their tab hadn’t found as another account', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const second = new FakePoller('elle-kzn');
    second.set(E2E, { list: found.list, rules: found.rules });
    const finder = new StackFinder({
      poller: (login) => Promise.resolve(login === LOGIN ? new FakePoller() : second),
      publish: (state) => stackSchema.parse(state),
      compareFrom: () => undefined,
      log: () => undefined,
    });
    finder.follow([tab(4, { onScreen: true })]);
    await settle();
    expect(rows(finder, 't4')).toBe('unknown');
    // Which can't read its layers' state now, as one that's rate limited.
    finder.follow([tab(4, { onScreen: true, login: 'elle-kzn' })]);
    await settle();
    expect(rows(finder, 't4')).toEqual([2, 3, 4, 6, 5]);
  });

  it("forget an account's stacks once it's removed", async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const poller = new FakePoller();
    poller.set(E2E, { list: found.list, rules: found.rules });
    const { finder } = started(poller);
    finder.follow([tab(4, { onScreen: true })]);
    await settle();
    expect(rows(finder, 't4')).toEqual([2, 3, 4, 6, 5]);
    finder.forgetAccount(LOGIN);
    // Its poller is got again, as the tab asks.
    expect(rows(finder, 't4')).toBe('unknown');
    await settle();
    expect(rows(finder, 't4')).toEqual([2, 3, 4, 6, 5]);
  });
});

/** The head pull request `number` is at, as recorded. */
const headIn = (list: OpenPullRequestList, number: number) =>
  openPullRequest(list, number)?.headRefOid ?? '';

/**
 * `list` once GitHub moved #87 onto the branch #86 merged into, still holding #86's commits; with #86's
 * head, and that branch.
 */
function movedOff(list: OpenPullRequestList) {
  const merged = list.merged.find(({ number }) => number === 86);
  const from = merged?.headRefOid ?? '';
  const base = merged?.baseRefName ?? '';
  const whole = changePull(list, 87, (pr) => ({
    ...pr,
    baseRefName: base,
    baseRef: pr.baseRef && {
      ...pr.baseRef,
      target: { __typename: 'Commit', oid: 'f'.repeat(40) },
    },
    commits: {
      ...pr.commits,
      nodes: [{ commit: { id: 'M', oid: from } }, ...(pr.commits.nodes ?? [])],
    },
  }));
  return { from, base, whole };
}

describe('where the layer on screen starts', () => {
  it('is set before its diff is drawn, offered after, and set on the banner’s button', async () => {
    const found = await recorded('app_stack', E2E);
    const { list, rules } = found;
    const poller = new FakePoller();
    const { finder, starts, owns } = started(poller);
    const c = { onScreen: true, head: headIn(list, 84) };
    // #84's diff was drawn before its stack was known.
    finder.follow([tab(84, { ...c, drawn: true })]);
    await settle();
    poller.set(E2E, { list, rules });
    await settle();
    expect(starts).toEqual([]);
    const b = headIn(list, 83);
    expect(finder.state('t84')?.offer).toEqual({
      title: 'This diff includes #83’s changes',
      action: 'Hide #83’s changes',
      commit: b,
    });
    // Its own changes start there, wherever its diff does.
    expect(owns).toEqual([['t84', b]]);
    // Only what's offered is taken.
    expect(finder.useStart('t84', null)).toBe(false);
    expect(finder.useStart('t84', b)).toBe(true);
    expect(starts).toEqual([['t84', b]]);
    expect(finder.useStart('t84', b)).toBe(false);
    // The tab starts there now, and its diff starts again: nothing is offered.
    finder.follow([tab(84, { ...c, compareFrom: b })]);
    expect(finder.state('t84')?.offer).toBeNull();
    // #87 needs a rebase, but its base branch still sits at #86's head, where GitHub's diff of it
    // already starts: its stack shows, and nothing is set or offered.
    for (const drawn of [false, true]) {
      finder.follow([
        tab(84, { ...c, compareFrom: b }),
        tab(87, { head: headIn(list, 87), drawn }),
      ]);
      expect(starts).toEqual([['t84', b]]);
      expect(finder.state('t87')).toMatchObject({
        stack: { kind: 'stack', rows: [{ number: 87 }], notes: [] },
        offer: null,
      });
    }
  });

  it('is set again, drawn or not, once the stack is known since GitHub gave a saved one another base', async () => {
    const { list, rules } = await recorded('app_stack', E2E);
    const b = headIn(list, 83);
    // As listed while #84 was on #83's branch, before GitHub said it's on the stack's root.
    const before = changePull(list, 84, (pr) => ({
      ...pr,
      baseRefName: 'stack/b',
      baseRef: pr.baseRef && { ...pr.baseRef, target: { __typename: 'Commit', oid: b } },
    }));
    const poller = new FakePoller();
    poller.set(E2E, { list: before, rules });
    const { finder, starts } = started(poller);
    const layer = tab(84, {
      onScreen: true,
      head: headIn(list, 84),
      drawn: true,
      start: { kind: 'again', base: 'stack/root', at: 10 },
    });
    finder.follow([layer]);
    await settle();
    finder.follow([layer]);
    // Nothing is set by that list, nor offered: it's read again, once.
    expect(starts).toEqual([]);
    expect(finder.state('t84')?.offer).toBeNull();
    expect(poller.relisted).toEqual([E2E.key]);
    poller.set(E2E, { list });
    await settle();
    expect(starts).toEqual([['t84', b]]);
    expect(finder.state('t84')?.offer).toBeNull();
    expect(poller.relisted).toHaveLength(1);
  });

  it('waits, as a run does, for who holds its commits, which finds a layer that merged long ago', async () => {
    const { list, rules } = await recorded('app_stack', E2E);
    const { from, base, whole } = movedOff(list);
    const poller = new FakePoller();
    const reading = { reading: [87], unread: [] };
    const part = { ...whole, partial: true, commits: reading, merged: [] };
    poller.set(E2E, { list: part, rules });
    const { finder, starts } = started(poller);
    const start = { kind: 'again', base, at: 0 } as const;
    const shown = { onScreen: true, head: headIn(list, 87), drawn: true };
    finder.follow([tab(87, { ...shown, compareFrom: from, start })]);
    await settle();
    expect(starts).toEqual([]);
    expect(finder.run('t87', 82, 83)).toEqual({ why: 'Checking stack…' });
    poller.set(E2E, { list: whole });
    await settle();
    expect(starts).toEqual([['t87', from]]);
    expect(finder.run('t87', 82, 83)).toMatchObject({ layers: [82, 83] });
  });

  it('has a layer’s own changes start where they did until it’s known that they don’t', async () => {
    const { list, rules } = await recorded('app_stack', E2E);
    const { from, whole } = movedOff(list);
    const poller = new FakePoller();
    poller.set(E2E, { list: whole, rules });
    const { finder, owns } = started(poller);
    const layer = tab(87, { onScreen: true, head: headIn(list, 87), drawn: true });
    finder.follow([layer]);
    await settle();
    expect(owns).toEqual([['t87', from]]);
    // Read again, its stack comes before who holds its commits.
    const without = { ...whole, merged: [] };
    const commits = { reading: [87], unread: [] };
    poller.set(E2E, { list: { ...without, partial: true, commits } });
    await settle();
    expect(owns).toEqual([['t87', from]]);
    // Nobody else holds them: they start at its base branch.
    poller.set(E2E, { list: without });
    await settle();
    expect(owns).toEqual([
      ['t87', from],
      ['t87', undefined],
    ]);
  });

  it("says when the local copy couldn't get the commit, under the stack's notes", async () => {
    const found = await recorded('app_stack', E2E);
    const poller = new FakePoller();
    poller.set(E2E, { list: found.list, rules: found.rules });
    const { finder } = started(poller);
    const b = headIn(found.list, 83);
    finder.follow([
      tab(84, { onScreen: true, head: headIn(found.list, 84), compareFrom: b, missing: true }),
    ]);
    await settle();
    const stack = finder.state('t84')?.stack;
    expect(stack?.kind === 'stack' && stack.notes.at(-1)).toEqual({
      kind: 'start',
      text: 'This diff includes #83’s changes.',
    });
  });
});

/** Whether tab `t84`'s stack says Lo offers to convert it to a GitHub stack, anywhere. */
function offeredHere(finder: StackFinder): boolean | undefined {
  const stack = finder.state('t84')?.stack;
  return stack?.kind === 'stack' ? stack.offered : undefined;
}

describe('what a tab offers', () => {
  it('says the offer of a GitHub stack is dismissed or turned off, where its tree makes none yet', async () => {
    const found = await recorded('app_stack', E2E);
    const poller = new FakePoller();
    const dismissed = new Set<string>();
    const off = new Set<string>();
    const { finder } = started(
      poller,
      undefined,
      undefined,
      (notice, repo, numbers) =>
        !off.has(notice) && !numbers.some((number) => dismissed.has(`${notice} ${repo} ${number}`)),
    );
    // The layers' state isn't read, so the tree makes no offer yet.
    finder.follow([tab(84, { onScreen: true, head: headIn(found.list, 84) })]);
    poller.set(E2E, { list: found.list, rules: found.rules });
    await settle();
    expect(finder.state('t84')?.stack).toMatchObject({ kind: 'stack', callout: null });
    expect(offeredHere(finder)).toBe(true);
    off.add('convert');
    finder.noticesChanged();
    expect(offeredHere(finder)).toBe(false);
    off.delete('convert');
    dismissed.add('convert rozed-dev/e2e 85');
    finder.noticesChanged();
    expect(offeredHere(finder)).toBe(false);
  });

  it('leaves out an offer dismissed for its stack or its layer, or turned off, and says so', async () => {
    const found = await recorded('app_stack', E2E, [82, 83, 84, 85]);
    const { list, rules, layers } = found;
    if (!layers) throw new Error('No layers were read.');
    const poller = new FakePoller();
    // What's dismissed, as `<notice> <repo> <number>`, and what's turned off.
    const dismissed = new Set<string>();
    const off = new Set<string>();
    const { finder, sent } = started(
      poller,
      undefined,
      undefined,
      (notice, repo, numbers) =>
        !off.has(notice) && !numbers.some((number) => dismissed.has(`${notice} ${repo} ${number}`)),
    );
    // #84's diff was drawn before its stack was known, so where it starts is offered.
    finder.follow([tab(84, { onScreen: true, head: headIn(list, 84), drawn: true })]);
    await settle();
    poller.read(PullRef.of(E2E, 84), layers);
    poller.set(E2E, { list, rules });
    await settle();
    const offered = () => {
      const state = finder.state('t84');
      const stack = state?.stack;
      return [stack?.kind === 'stack' ? stack.callout : stack?.kind, state?.offer?.title ?? null];
    };
    expect(offered()).toEqual([
      'This branch stack merges one layer at a time.',
      'This diff includes #83’s changes',
    ]);
    const before = sent.length;
    // The offer to convert is the stack's: dismissed for a layer below, it goes on #84 too, and the
    // stack says it's no longer offered, for the merge panel's.
    expect(offeredHere(finder)).toBe(true);
    dismissed.add('convert rozed-dev/e2e 82');
    finder.noticesChanged();
    expect(offered()).toEqual([null, 'This diff includes #83’s changes']);
    expect(offeredHere(finder)).toBe(false);
    // Where #84 starts is #84's own: dismissed for #83, it stays.
    dismissed.add('start rozed-dev/e2e 83');
    finder.noticesChanged();
    expect(offered()).toEqual([null, 'This diff includes #83’s changes']);
    off.add('start');
    finder.noticesChanged();
    expect(offered()).toEqual([null, null]);
    expect(sent).toHaveLength(before + 2);
    // Turned on again, it's offered again.
    off.delete('start');
    finder.noticesChanged();
    expect(offered()).toEqual([null, 'This diff includes #83’s changes']);
  });
});

describe('a run of layers', () => {
  it('is a chain of the stack as it’s known now, from where its bottom layer starts', async () => {
    const found = await recorded('app_stack', E2E);
    const poller = new FakePoller();
    const { finder } = started(poller);
    finder.follow([tab(84, { onScreen: true, head: headIn(found.list, 84) })]);
    await settle();
    expect(finder.run('t84', 83, 84)).toEqual({
      why: 'Checking stack…',
    });
    poller.set(E2E, { list: found.list, rules: found.rules });
    await settle();
    expect(finder.run('t84', 83, 84)).toEqual({ layers: [83, 84], start: headIn(found.list, 82) });
    expect(finder.run('t84', 84, 85)).toMatchObject({ why: expect.any(String) });
    expect(finder.run('gone', 83, 84)).toMatchObject({ why: expect.any(String) });
  });

  it('goes up to the layer whose head a commit is, as a stack overview’s code does', async () => {
    const found = await recorded('app_stack', E2E);
    const poller = new FakePoller();
    const { finder } = started(poller);
    finder.follow([tab(84, { onScreen: true, head: headIn(found.list, 84) })]);
    await settle();
    const head = headIn(found.list, 83);
    // Until the stacks are known, no layer is.
    expect(finder.layerAt('t84', head)).toBeUndefined();
    poller.set(E2E, { list: found.list, rules: found.rules });
    await settle();
    expect(finder.layerAt('t84', head)).toBe(83);
    expect(finder.layerAt('t84', head.toUpperCase())).toBe(83);
    expect(finder.layerAt('t84', 'f'.repeat(40))).toBeUndefined();
    expect(finder.layerAt('gone', head)).toBeUndefined();
  });

  it('is one of the stack’s layers, not another pull request at the same head', async () => {
    const found = await recorded('app_stack', E2E);
    const head = headIn(found.list, 83);
    const at83 = openPullRequest(found.list, 83);
    if (!at83) throw new Error('#83 wasn’t recorded');
    // A fork's pull request of #83's branch, listed first, into another branch: no layer.
    const twin = {
      ...at83,
      id: 'PR_twin',
      number: 70,
      isCrossRepository: true,
      baseRefName: 'elsewhere',
    };
    const list = { ...found.list, pullRequests: [twin, ...found.list.pullRequests] };
    const poller = new FakePoller();
    poller.set(E2E, { list, rules: found.rules });
    const { finder } = started(poller);
    finder.follow([tab(84, { onScreen: true, head: headIn(list, 84) })]);
    await settle();
    expect(finder.layerAt('t84', head)).toBe(83);
  });

  it('counts no layer’s files as its tab’s own, which are all its layers’', async () => {
    const found = await recorded('app_stack', E2E);
    const poller = new FakePoller();
    poller.set(E2E, { list: found.list, rules: found.rules });
    const { finder } = started(poller);
    finder.follow([tab(84), tab(84, { id: 'run', run: true })]);
    await settle();
    const counted = (id: string) => {
      const stack = finder.state(id)?.stack;
      if (stack?.kind !== 'stack') throw new Error(`${id} is in no stack.`);
      return stack.rows.filter((row) => row.viewed?.source === 'tab').map((row) => row.number);
    };
    expect(counted('t84')).toEqual([84]);
    expect(counted('run')).toEqual([]);
  });

  it('is set no start and offered none: it starts where it was made to', async () => {
    const found = await recorded('app_stack', E2E);
    const poller = new FakePoller();
    poller.set(E2E, { list: found.list, rules: found.rules });
    const { finder, starts } = started(poller);
    const a = headIn(found.list, 82);
    // A run of #83 and #84, a view of #84, drawn or not.
    for (const drawn of [false, true]) {
      finder.follow([
        tab(84, { id: 't1:83-84', onScreen: true, head: headIn(found.list, 84), drawn, run: true }),
      ]);
      await settle();
      expect(finder.state('t1:83-84')).toMatchObject({
        stack: { kind: 'stack', rows: [{ number: 82 }, { number: 83 }, { number: 84 }, {}] },
        offer: null,
      });
    }
    // It's compared with #82's head, which isn't where #84's own changes start: still nothing.
    finder.follow([
      tab(84, {
        id: 't1:83-84',
        onScreen: true,
        head: headIn(found.list, 84),
        compareFrom: a,
        drawn: true,
        run: true,
      }),
    ]);
    await settle();
    expect(finder.state('t1:83-84')?.offer).toBeNull();
    expect(starts).toEqual([]);
  });
});

describe("a repository's stacks, for the features that merge", () => {
  it('are known once the list and the rulesets are, with when the list was confirmed', async () => {
    const found = await recorded('stacks_e2e', E2E);
    const poller = new FakePoller();
    const { finder } = started(poller);
    finder.follow([tab(4)]);
    expect(finder.forest(E2E, LOGIN)).toBeUndefined();
    await settle();
    poller.set(E2E, { list: found.list });
    expect(finder.forest(E2E, LOGIN)).toBeUndefined();
    poller.set(E2E, { rules: found.rules });
    poller.schedule = { every: 240_000, listing: true };
    const forest = finder.forest(E2E, LOGIN);
    expect(forest).toMatchObject({
      listedAt: poller.lists.get(E2E.key)?.fetchedAt,
      listEvery: 240_000,
      listing: true,
      whole: true,
    });
    expect(forest?.trunks[0]).toBe('main');
    expect(forest?.stacks.stackIndex[4]).toEqual(forest?.stacks.stackIndex[2]);
    // By any case of the account's login, and for no account Lo has no poller for.
    expect(finder.forest(E2E, LOGIN.toUpperCase())?.stacks).toBe(forest?.stacks);
    expect(finder.forest(E2E, 'someone')).toBeUndefined();
  });

  it('say whether their list holds every pull request around the tabs’, and which it’s whole for', async () => {
    const found = await recorded('stacks_e2e', E2E);
    const poller = new FakePoller();
    const { finder } = started(poller);
    finder.follow([tab(4), tab(7)]);
    await settle();
    // Read around #4 alone, as #7's tab opens.
    const list = { ...found.list, around: [4], leftOut: [2] };
    poller.set(E2E, { list, rules: found.rules });
    await settle();
    const forest = finder.forest(E2E, LOGIN);
    expect(forest?.whole).toBe(true);
    expect([4, 7].map((number) => forest?.covers(number))).toEqual([true, false]);
    expect(rows(finder, 't4')).toEqual([2, 3, 4, 6, 5]);
    expect(finder.state('t7')?.stack).toEqual({ kind: 'unknown', layers: null });
    expect(finder.found('t7')).toBeUndefined();
    poller.set(E2E, { list: { ...list, around: [4, 7] } });
    await settle();
    expect(rows(finder, 't7')).toEqual([7, 8]);

    poller.set(E2E, { list: { ...found.list, truncated: true } });
    expect(finder.forest(E2E, LOGIN)).toMatchObject({
      whole: false,
      stacks: { gaps: [{ kind: 'openPullRequests' }] },
    });
  });

  it('say whether everyone who shares a layer’s commits, or those of one below it, is known', async () => {
    const found = await recorded('stacks_e2e', E2E);
    const poller = new FakePoller();
    const { finder } = started(poller);
    finder.follow([tab(4)]);
    await settle();
    /** A layer, at the head it's listed at. */
    const at = (number: number) => ({
      number,
      head: openPullRequest(found.list, number)?.headRefOid ?? '',
    });
    // #2 is below #3, that below #4, and #5 and #6 are on #4 and #2.
    const known = (reading: number[], unread: number[], around = [2, 3, 4, 5, 6]) => {
      const list = { ...found.list, around, leftOut: [1], commits: { reading, unread } };
      poller.set(E2E, { list, rules: found.rules });
      const forest = finder.forest(E2E, LOGIN);
      return [2, 3, 4].map((number) => forest?.commits(at(number)));
    };
    expect(known([], [])).toEqual(['read', 'read', 'read']);
    expect(known([5, 6], [])).toEqual(['read', 'read', 'read']);
    expect(known([3], [])).toEqual(['read', 'reading', 'reading']);
    expect(known([4], [2])).toEqual(['unread', 'unread', 'unread']);
    // Nothing is known of one whose tab just opened.
    expect(known([], [], [4])).toEqual(['reading', 'reading', 'read']);

    // Nor of a push, to it or to a layer GitHub merges with it, until it's listed there.
    const pushed = 'f'.repeat(40);
    for (const unread of [[], [4]]) {
      known([], unread);
      const forest = finder.forest(E2E, LOGIN);
      expect(forest?.commits({ number: 4, head: pushed })).toBe('reading');
      expect(forest?.commits(at(4), [at(2), { number: 3, head: pushed }])).toBe('reading');
      expect(forest?.commits(at(4), [at(2), at(3)])).toBe(unread.length > 0 ? 'unread' : 'read');
    }
  });

  it("say what converting a layer's chain to a GitHub stack would do, or why it can't, in words", async () => {
    const found = await recorded('stacks_e2e', E2E);
    const poller = new FakePoller();
    const { finder } = started(poller);
    finder.follow([tab(4)]);
    await settle();
    poller.set(E2E, { list: found.list, rules: found.rules });
    const forest = finder.forest(E2E, LOGIN);
    expect(forest?.conversion(6, { stacksApi: true, queued: [] })).toMatchObject({
      kind: 'plan',
      plan: { path: [2, 3, 4, 6] },
      offer: 'This branch stack merges one layer at a time.',
    });
    expect(forest?.conversion(6, { stacksApi: false, queued: [3] })).toMatchObject({
      kind: 'notOffered',
      words: ['GitHub stacks aren’t available for e2e', '#3 is in the merge queue'],
    });
  });
});

/** A push history that says its pull request was moved from branch `from` onto `main`. */
const movedFrom = (from: string): Pick<PushHistory, 'retargets'> => ({
  retargets: [{ from, to: 'main', at: '2026-11-07T12:00:00Z', automatic: true }],
});

describe('what GitHub keeps of a stack', () => {
  it('is read for a layer that merged or closed, on screen, and serves the stack’s other layers', async () => {
    const poller = new FakePoller();
    const { finder, sent } = started(poller);
    const merged = { state: 'merged', stackSize: 2 } as const;
    finder.follow([tab(288, merged)]);
    await settle();
    expect(poller.recordsAsked).toEqual([]);
    finder.follow([tab(288, { ...merged, onScreen: true })]);
    await settle();
    expect(poller.recordsAsked).toEqual(['rozed-dev/e2e#288']);
    expect(finder.state('t288')?.stack).toEqual({ kind: 'unknown', layers: 2 });
    // It comes before the open pull requests do, and has every layer.
    poller.readRecord(PullRef.of(E2E, 288), await recordOf('landed_github_stacks', 288));
    await settle();
    expect(rows(finder, 't288')).toEqual([287, 288]);
    // Another layer's tab has its tree at once.
    finder.follow([tab(288, merged), tab(287, { ...merged, onScreen: true })]);
    expect(rows(finder, 't287')).toEqual([287, 288]);
    expect(sent.filter(({ id }) => id === 't287').map(({ stack }) => stack.kind)).toEqual([
      'stack',
    ]);
    // Nothing of it is open, so no layer's state is read.
    expect(poller.asked).toEqual([]);
  });

  it('stays as its tab is switched to another account, until it’s read as it or can’t be', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const { layers } = found;
    if (!layers) throw new Error('no layers');
    const record = await recordOf('landed_github_stacks', 288);
    const pollers = new Map(
      [LOGIN, 'elle-kzn', 'mira-chen'].map((login) => [login, new FakePoller(login)] as const),
    );
    // It's read around its tab's pull request, whatever became of it.
    const list = { ...found.list, around: [288] };
    for (const poller of pollers.values()) {
      poller.set(E2E, { list, rules: found.rules });
      // What its layers' state said once, which says nothing of when they merged.
      poller.read(PullRef.of(E2E, 288), { ...layers, layers: [] });
    }
    const finder = new StackFinder({
      poller: (login) => Promise.resolve(pollers.get(login) ?? new FakePoller()),
      publish: (state) => stackSchema.parse(state),
      compareFrom: () => undefined,
      log: () => undefined,
      now: () => 0,
    });
    const merged = { state: 'merged', stackSize: 2, onScreen: true } as const;
    const ended = () => {
      const stack = finder.state('t288')?.stack;
      if (stack?.kind !== 'stack') throw new Error('no stack');
      return stack.rows.map(({ number, endedAt }) => [number, endedAt !== null]);
    };
    const whole = [
      [287, true],
      [288, true],
    ];
    finder.follow([tab(288, merged)]);
    await settle();
    pollers.get(LOGIN)?.readRecord(PullRef.of(E2E, 288), record);
    await settle();
    expect(ended()).toEqual(whole);
    const switchTo = async (login: string) => {
      finder.follow([tab(288, { ...merged, login })]);
      await settle();
      return pollers.get(login) ?? new FakePoller();
    };
    const elle = await switchTo('elle-kzn');
    expect(ended()).toEqual(whole);
    expect(elle.recordsAsked).toEqual(['rozed-dev/e2e#288']);
    elle.readRecord(PullRef.of(E2E, 288), record);
    await settle();
    expect(ended()).toEqual(whole);
    const mira = await switchTo('mira-chen');
    expect(ended()).toEqual(whole);
    mira.failing.add(PullRef.of(E2E, 288).key);
    mira.changed();
    await settle();
    expect(finder.state('t288')?.stack).toMatchObject({ notes: [{ kind: 'mergedFailed' }] });
  });

  it('is shown as failed once it can’t be read, and read again when asked', async () => {
    const poller = new FakePoller();
    const { finder } = started(poller);
    poller.failing.add(PullRef.of(E2E, 288).key);
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    poller.set(E2E, { list: found.list, rules: found.rules });
    finder.follow([tab(288, { state: 'merged', stackSize: 2, onScreen: true })]);
    await settle();
    expect(finder.state('t288')?.stack).toMatchObject({
      kind: 'none',
      lone: { layers: 2, notes: [{ kind: 'mergedFailed' }] },
    });
    finder.look('t288', true);
    expect(poller.afresh).toEqual(['rozed-dev/e2e#288']);
    // Nothing follows the tab.
    finder.look('t9', true);
    expect(poller.afresh).toHaveLength(1);
  });

  it('is read for an open layer only when something says it isn’t whole without', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const poller = new FakePoller();
    poller.set(E2E, { list: found.list, rules: found.rules });
    const { finder } = started(poller);
    for (const number of [4, 8, 19]) {
      finder.follow([tab(number, { onScreen: true })]);
      await settle();
    }
    expect(poller.recordsAsked).toEqual([]);
    // Its overview names a stack it isn't found in.
    finder.look('t19', false);
    expect(poller.recordsAsked).toEqual(['rozed-dev/e2e#19']);
    // GitHub says its stack has a layer more than are open.
    finder.follow([tab(8, { onScreen: true, stackSize: 3 })]);
    await settle();
    expect(poller.recordsAsked).toEqual(['rozed-dev/e2e#19', 'rozed-dev/e2e#8']);
    expect(finder.state('t8')?.stack).toEqual({ kind: 'unknown', layers: 3 });
    // #11 needs a rebase past #10, which merged.
    finder.follow([tab(11, { onScreen: true })]);
    await settle();
    expect(poller.recordsAsked).toContain('rozed-dev/e2e#11');
  });

  it('is read for a layer whose branch GitHub moved off one that merged', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const poller = new FakePoller();
    poller.set(E2E, { list: found.list, rules: found.rules });
    const { finder } = started(poller);
    // Off a trunk, as one cut from the wrong branch is, or off the branch of a layer still open.
    poller.histories.set(PullRef.of(E2E, 2).key, { value: movedFrom('main'), fetchedAt: 1 });
    finder.follow([tab(2, { onScreen: true })]);
    await settle();
    poller.histories.set(PullRef.of(E2E, 2).key, { value: movedFrom('e2/b'), fetchedAt: 1 });
    poller.changed();
    await settle();
    expect(poller.recordsAsked).toEqual([]);
    poller.histories.set(PullRef.of(E2E, 2).key, { value: movedFrom('e2/below'), fetchedAt: 2 });
    poller.changed();
    await settle();
    expect(poller.recordsAsked).toEqual(['rozed-dev/e2e#2']);
    // Its tree of open layers, which the reader has seen, stays while it's read.
    expect(rows(finder, 't2')).toEqual([2, 3, 4, 6, 5]);
  });

  it('is read again, once, as a layer leaves the open pull requests', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const poller = new FakePoller();
    poller.set(E2E, { list: found.list, rules: found.rules });
    const { finder } = started(poller);
    const pull = PullRef.of(E2E, 4);
    finder.follow([tab(4, { onScreen: true })]);
    await settle();
    expect(poller.recordsAsked).toEqual([]);
    poller.set(E2E, { list: leaving(found.list, 3, 'merged') });
    await settle();
    expect(rows(finder, 't4')).toEqual([2, 3, 4, 6, 5]);
    expect(poller.recordsAsked).toEqual(['rozed-dev/e2e#4']);
    poller.readRecord(pull, {
      number: 4,
      defaultBranch: 'main',
      pulls: [],
      limited: null,
      failed: null,
    });
    await settle();
    poller.set(E2E, { list: leaving(leaving(found.list, 3, 'merged'), 2, 'closed') });
    await settle();
    poller.changed();
    await settle();
    expect(poller.afresh).toEqual(['rozed-dev/e2e#4']);
  });

  it('shows the open layers while the rest is read, or GitHub can’t be asked', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const poller = new FakePoller();
    poller.set(E2E, { list: found.list, rules: found.rules });
    const { finder } = started(poller);
    // #7 and #8 are open, of a stack GitHub said has three.
    const open = tab(8, { stackSize: 3, onScreen: true });
    finder.follow([open]);
    await settle();
    expect(poller.recordsAsked).toEqual(['rozed-dev/e2e#8']);
    expect(finder.state('t8')?.stack).toEqual({ kind: 'unknown', layers: 3 });
    for (const paused of ['offline', 'rateLimited'] as const) {
      poller.paused = paused;
      finder.follow([{ ...open, id: paused }]);
      await settle();
      expect(rows(finder, paused)).toEqual([7, 8]);
    }
    poller.paused = undefined;
    // One linked by its branches, whose search takes a while.
    poller.histories.set(PullRef.of(E2E, 4).key, {
      value: { retargets: [{ from: 'gone', to: 'b' }] },
      fetchedAt: 1,
    });
    finder.follow([tab(4, { onScreen: true })]);
    await settle();
    expect(poller.recordsAsked).toContain('rozed-dev/e2e#4');
    expect(rows(finder, 't4')).toEqual([2, 3, 4, 6, 5]);
  });

  it('is gone from its stack’s trees once a newer read of the stack hasn’t it', async () => {
    const poller = new FakePoller();
    const { finder } = started(poller);
    const record = await recordOf('landed_chains', 331);
    finder.follow([
      tab(331, { state: 'merged', onScreen: true }),
      tab(330, { state: 'merged' }),
      tab(332, { state: 'merged' }),
    ]);
    const found = await recorded('stacks_e2e', E2E);
    const list = { ...found.list, around: [331, 330, 332] };
    poller.set(E2E, { list, rules: found.rules });
    poller.readRecord(PullRef.of(E2E, 331), record);
    await settle();
    expect(rows(finder, 't330')).toEqual([330, 331, 332]);
    const without = {
      ...record,
      number: 330,
      pulls: record.pulls.filter(({ number }) => number !== 332),
    };
    // One that stopped short says nothing of what it hasn't.
    poller.readRecord(PullRef.of(E2E, 330), { ...without, limited: 'searched' });
    await settle();
    expect(rows(finder, 't331')).toEqual([330, 331, 332]);
    poller.readRecord(PullRef.of(E2E, 330), without);
    await settle();
    expect(rows(finder, 't330')).toEqual([330, 331]);
    expect(rows(finder, 't331')).toEqual([330, 331]);
    // Its own tree is as it was read for it.
    expect(rows(finder, 't332')).toEqual([330, 331, 332]);
  });

  it('is read again once a layer it has as closed was open since, and as one is pushed to', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const closed = await recordOf('landed_github_stacks', 75);
    const [first] = closed.pulls;
    if (!first) throw new Error('not recorded');
    const poller = new FakePoller();
    const { finder } = started(poller);
    // GitHub stack #9, its upper layer closed.
    const layers = [7, 8].map((number, index) => {
      const pr = found.list.pullRequests.find((each) => each.number === number);
      return {
        ...first,
        number,
        id: pr?.id ?? '',
        headOid: pr?.headRefOid ?? '',
        state: number === 8 ? ('closed' as const) : ('open' as const),
        nativeStack: { stack: 9, position: index + 1 },
      };
    });
    poller.set(E2E, { list: leaving(found.list, 8, 'closed'), rules: found.rules });
    finder.follow([tab(7, { stackSize: 2, onScreen: true })]);
    await settle();
    poller.readRecord(PullRef.of(E2E, 7), { ...closed, number: 7, pulls: layers });
    await settle();
    expect(rows(finder, 't7')).toEqual([7, 8]);
    expect(poller.afresh).toEqual([]);
    // It opens again, then merges.
    poller.set(E2E, { list: found.list });
    await settle();
    poller.set(E2E, { list: leaving(found.list, 8, 'closed') });
    await settle();
    expect(poller.afresh).toEqual(['rozed-dev/e2e#7']);
    const merged = layers.map((each) =>
      each.number === 8 ? { ...each, state: 'merged' as const } : each,
    );
    poller.readRecord(PullRef.of(E2E, 7), { ...closed, number: 7, pulls: merged });
    await settle();
    expect(finder.state('t7')?.stack).toMatchObject({ rows: [{}, { number: 8, state: 'merged' }] });
    // A push to #7 is in no read of its stack yet.
    const pushed = changePull(leaving(found.list, 8, 'closed'), 7, (pr) => ({
      ...pr,
      headRefOid: 'e'.repeat(40),
    }));
    poller.set(E2E, { list: pushed });
    await settle();
    expect(poller.afresh).toEqual(['rozed-dev/e2e#7', 'rozed-dev/e2e#7']);
  });

  it('is searched for in the background once its first request is answered', async () => {
    const poller = new FakePoller();
    const { finder } = started(poller);
    finder.follow([tab(331, { state: 'merged', onScreen: true })]);
    await settle();
    const first = poller.recordFirsts.at(-1);
    const priorities: (string | undefined)[] = [];
    const replay = replayFetch('landed_chains');
    const client = new GithubClient({
      fetch: (input, init) => {
        priorities.push(typeof first === 'function' ? first() : first);
        return replay(input, init);
      },
      token: new Token('gho_FAKE'),
    });
    const read = () => poller.recordRequests.at(-1)?.(client, undefined);
    await read();
    expect(priorities[0]).toBe('next');
    expect(priorities.length).toBeGreaterThan(1);
    expect(new Set(priorities.slice(1))).toEqual(new Set(['background']));
    // Read again, its first request is waited on as before.
    const before = priorities.length;
    await read();
    expect(priorities[before]).toBe('next');
  });

  it('goes on being read for the other views of its pull request as one closes', async () => {
    const poller = new FakePoller();
    const { finder } = started(poller);
    const layer = tab(288, { state: 'merged', stackSize: 2, onScreen: true });
    const run = { ...layer, id: 'run', run: true };
    finder.follow([layer]);
    await settle();
    finder.follow([{ ...layer, onScreen: false }, run]);
    await settle();
    finder.follow([layer]);
    await settle();
    expect(poller.forgottenReads).toEqual([]);
    expect(poller.forgotten).toEqual([]);
    finder.look('t288', true);
    expect(poller.afresh).toEqual(['rozed-dev/e2e#288']);
    finder.follow([]);
    expect(poller.forgottenReads).toEqual([['rozed-dev/e2e#288', STACK_RECORD.name]]);
  });

  it('is read as the account its tab acts as, and let go of as the one before', async () => {
    const before = new FakePoller();
    const after = new FakePoller('elle-kzn');
    const finder = new StackFinder({
      poller: (login) => Promise.resolve(login === LOGIN ? before : after),
      publish: () => undefined,
      compareFrom: () => undefined,
      log: () => undefined,
    });
    const landed = tab(288, { state: 'merged', stackSize: 2, onScreen: true });
    finder.follow([landed]);
    await settle();
    before.readRecord(landed.pull, await recordOf('landed_github_stacks', 288));
    await settle();
    expect(rows(finder, 't288')).toEqual([287, 288]);
    finder.follow([{ ...landed, login: 'elle-kzn' }]);
    await settle();
    expect(before.forgottenReads).toContainEqual(['rozed-dev/e2e#288', STACK_RECORD.name]);
    expect(before.recordsAsked).toEqual(['rozed-dev/e2e#288']);
    expect(after.recordsAsked).toEqual(['rozed-dev/e2e#288']);
    finder.look('t288', true);
    expect(after.afresh).toEqual(['rozed-dev/e2e#288']);
    expect(before.afresh).toEqual([]);
  });

  it('gives a run of its layers, and the layer at a commit, from their heads', async () => {
    const poller = new FakePoller();
    const { finder } = started(poller);
    const record = await recordOf('landed_github_stacks', 288);
    finder.follow([tab(288, { state: 'merged', stackSize: 2, onScreen: true })]);
    await settle();
    expect(finder.run('t288', 287, 288)).toEqual({ why: 'Checking stack…' });
    poller.readRecord(PullRef.of(E2E, 288), record);
    await settle();
    const bottom = record.pulls.find(({ number }) => number === 287);
    expect(finder.run('t288', 288, 287)).toEqual({ layers: [287, 288], start: bottom?.baseOid });
    expect(finder.layerAt('t288', (bottom?.headOid ?? '').toUpperCase())).toBe(287);
    expect(finder.layerAt('t288', 'f'.repeat(40))).toBeUndefined();
  });

  it('is let go of as its tab closes, and what an account read as it’s removed', async () => {
    const poller = new FakePoller();
    const { finder } = started(poller);
    const open = [tab(288, { state: 'merged', stackSize: 2, onScreen: true })];
    finder.follow(open);
    await settle();
    poller.readRecord(PullRef.of(E2E, 288), await recordOf('landed_github_stacks', 288));
    await settle();
    finder.follow([]);
    expect(poller.forgottenReads).toContainEqual(['rozed-dev/e2e#288', STACK_RECORD.name]);
    poller.records.clear();
    finder.follow(open);
    await settle();
    // Nothing in the repository was open, so what was kept for it went.
    expect(finder.state('t288')?.stack).toEqual({ kind: 'unknown', layers: 2 });
  });
});
