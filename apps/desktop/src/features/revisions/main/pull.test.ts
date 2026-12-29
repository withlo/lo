import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { type Oid, parseOid, type Repo } from '@lo/git';
import {
  type FileViewedState,
  GithubClient,
  PullRef,
  type PollEvent,
  type PullRequest,
  type PushHistory,
  readPushHistory,
  Token,
  unchecked,
} from '@lo/github';
import { fileFolders, replayFetch } from '@lo/testing';
import { APP_PULL, gitProgram, writeAppRemote } from '@lo/testing/git';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { openDatabase } from '../../../main/database.ts';
import { createGit } from '../../../main/git.ts';
import { migrate } from '../../../main/migrations.ts';
import type { LocalState } from '../../tab/contract.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import type { ComparisonView } from '../contract.ts';
import type { OnScreen } from '../service.ts';
import { Marks } from './marks.ts';
import { type HistoryPoller, RevisionsTab } from './pull.ts';

const migrations = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('../migrations/*.sql', {
      eager: true,
      query: '?raw',
      import: 'default',
    }),
  ).map(([path, sql]) => [path.replace(/^\.\.\//, '/src/features/revisions/'), sql]),
);

const PULL = new PullRef(APP_PULL.owner, APP_PULL.repo, APP_PULL.number);
const LOGIN = 'rozed-bot';

function folder(prefix = 'lo-revisions-'): string {
  const path = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  onTestFinished(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

const remoteFolder = fileFolders('lo-revisions-remote-');
const remotes = new Map<boolean, string>();

/**
 * rozed-dev/e2e's clone in a new cache with #80 fetched into it, from a remote that has the first
 * push, as GitHub does, or doesn't, as if GitHub no longer had it.
 */
async function e2eClone(firstPush = true): Promise<Repo> {
  let remote = remotes.get(firstPush);
  if (remote === undefined) {
    remote = writeAppRemote(remoteFolder(), { firstPush });
    remotes.set(firstPush, remote);
  }
  const git = createGit({
    settings: { program: gitProgram(), test: { remote } },
    root: join(folder(), 'cache'),
    env: process.env,
    platform: process.platform,
    log: () => undefined,
    cleanUp: () => Promise.resolve(),
  });
  onTestFinished(() => git.stop());
  await git.check();
  const cache = git.cache;
  if (!cache) throw new Error('the cache is closed');
  const repo = await cache.open('rozed-dev', 'e2e', {});
  onTestFinished(() => repo.close());
  await repo.fetchPull({
    number: APP_PULL.number,
    head: parseOid(APP_PULL.head),
    baseBranch: 'app/base',
    base: parseOid(APP_PULL.base),
  });
  return repo;
}

/** #80's push history, as the poller reads it, from the app's cassette. */
async function e2eHistory(): Promise<PushHistory> {
  const client = new GithubClient({
    fetch: replayFetch('app_e2e'),
    urls: {
      api: 'https://api.github.com',
      web: 'https://github.com',
      uploads: 'https://uploads.github.com',
    },
    token: new Token('gho_FAKE'),
  });
  return readPushHistory(client, PULL, LOGIN);
}

/** `history` as it was before the base moved and the second push. */
function beforeSecondPush(history: PushHistory): PushHistory {
  const later = new Set<string>([APP_PULL.head, APP_PULL.base]);
  const before = <T extends PushHistory['headActivity']>(activity: T): T => ({
    ...activity,
    pages: activity.pages.map((page) => ({
      ...page,
      entries: page.entries.filter(({ after }) => !later.has(after)),
    })),
  });
  return {
    ...history,
    head: APP_PULL.firstHead,
    headActivity: before(history.headActivity),
    baseActivity: history.baseActivity.map(before),
  };
}

const READY: LocalState = {
  kind: 'ready',
  head: APP_PULL.head,
  base: APP_PULL.base,
  mergeBase: APP_PULL.base,
  offline: false,
  folder: '/cache/e2e.git',
};

/** The local copy at the first push. */
const FIRST: LocalState = {
  ...READY,
  head: APP_PULL.firstHead,
  mergeBase: APP_PULL.firstBase,
};

/** #80's tab, shown at its head, its local copy `local`. */
function e2eInfo(local: LocalState = READY): PullTabInfo {
  return {
    id: 't1',
    repository: { owner: 'rozed-dev', name: 'e2e' },
    number: APP_PULL.number,
    acting: { kind: 'account', login: LOGIN },
    head: { fork: null, forked: false },
    state: 'open',
    shown: APP_PULL.head,
    latest: APP_PULL.head,
    provisional: false,
    local,
    compareFrom: undefined,
    drawn: false,
    run: undefined,
  };
}

/** A poller that has `history` for #80, and the listeners a test can send events to. */
function pollerOf(history: PushHistory | undefined) {
  const listeners = new Set<(event: PollEvent) => void>();
  let kept = history;
  let details: PullRequest | undefined;
  const poller: HistoryPoller = {
    pushHistory: () =>
      Promise.resolve(kept === undefined ? undefined : { value: kept, fetchedAt: Date.now() }),
    cachedRead: () => (kept === undefined ? undefined : { value: kept, fetchedAt: Date.now() }),
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    pullRequest: () =>
      details === undefined ? undefined : { details, fetchedAt: Date.now(), offlineAge: undefined },
    // Writes are viewed.test.ts's.
    writeChanging: () => Promise.reject(new Error('no writes here')),
  };
  return {
    poller,
    /**
     * A poll read #80's details at `head`, its own unless said, with `files`' viewed marks, as the
     * poller says once the tab listens to it.
     */
    async polled(files: [string, FileViewedState][], head: string = APP_PULL.head) {
      await vi.waitFor(() => expect(listeners.size).toBeGreaterThan(0));
      details = unchecked<PullRequest>({
        id: 'PR_e2e',
        headRefOid: head,
        files: {
          totalCount: files.length,
          nodes: files.map(([path, viewerViewedState]) => ({ path, viewerViewedState })),
        },
      });
      for (const listener of listeners) listener({ kind: 'details', pull: PULL, details });
    },
    /** GitHub gave another push history, as a poll that read it again would say. */
    read(next: PushHistory) {
      kept = next;
      for (const listener of listeners) listener({ kind: 'read', pull: PULL, name: 'PushHistory' });
    },
  };
}

/** What's noted of each pull request's revisions, in a fresh database. */
function marksOf(): Marks {
  const database = openDatabase(':memory:');
  migrate(database, migrations);
  return new Marks(database);
}

/** A tab's revisions, with a fresh database unless `marks` has one, and what they sent collected. */
function revisionsTab(options: {
  repo: Repo | undefined;
  history: PushHistory | undefined;
  marks?: Marks;
  /** What the tab compared as Lo quit, as it was kept. */
  kept?: string;
  holdLimit?: number;
  settleLimit?: number;
}) {
  const marks = options.marks ?? marksOf();
  const sent: ComparisonView[] = [];
  const logged: string[] = [];
  let changes = 0;
  let { kept } = options;
  const source = pollerOf(options.history);
  const tab = new RevisionsTab({
    id: 't1',
    github: { poller: () => Promise.resolve(source.poller) },
    clone: () => (options.repo ? Promise.resolve(options.repo) : undefined),
    marks,
    kept: {
      get: () => kept,
      set: (now) => {
        kept = now;
      },
    },
    publish: (view) => sent.push(view),
    changed: () => {
      changes += 1;
    },
    log: (line) => logged.push(line),
    holdLimit: options.holdLimit,
    settleLimit: options.settleLimit,
  });
  onTestFinished(() => tab.close());
  return {
    tab,
    marks,
    sent,
    logged,
    source,
    get changes() {
      return changes;
    },
    /** What's kept for the next start of what the tab compares. */
    get kept(): unknown {
      return kept === undefined ? undefined : JSON.parse(kept);
    },
    /** The last view sent, once `check` holds of it. */
    settled(check: (view: ComparisonView) => boolean) {
      return vi.waitFor(
        () => {
          const last = sent.at(-1);
          if (!last || !check(last)) throw new Error(`not yet: ${JSON.stringify(last)}`);
          return last;
        },
        { timeout: 20_000, interval: 20 },
      );
    },
    /** What the tab compares, once `check` holds of it. */
    onScreen(check: (screen: OnScreen) => boolean) {
      return vi.waitFor(
        () => {
          const screen = tab.onScreen();
          if (!check(screen)) throw new Error(`not yet: ${screen.kind}`);
          return screen;
        },
        { timeout: 20_000, interval: 20 },
      );
    },
  };
}

/**
 * Starts Lo on a pull request seen to its head, with `kept` kept of what its tab compared, Git
 * failing to compare it or not, and with a local copy or not.
 */
async function startOn(kept: unknown, { info = e2eInfo(), fails = true, local = true } = {}) {
  const repo = await e2eClone();
  if (fails) vi.spyOn(repo, 'compareRevisions').mockRejectedValue(new Error('git stopped'));
  const made = revisionsTab({
    repo: local ? repo : undefined,
    history: await e2eHistory(),
    kept: JSON.stringify(kept),
    holdLimit: 30_000,
  });
  made.marks.setLastSeen(LOGIN, PULL, APP_PULL.head, Date.now() - 60_000);
  made.tab.update(info);
  const view = await made.settled((sent) => (fails ? sent.problem !== null : sent.replay !== null));
  return { tab: made.tab, view, kept: () => made.kept };
}

/** The files shown from where they left off in `screen`, by group, with their paths. */
function sinceOf(screen: OnScreen) {
  if (screen.kind === 'waiting') return undefined;
  return screen.since?.groups.map(({ label, why, paths }) => ({ label, why, paths }));
}

describe('RevisionsTab', { timeout: 60_000 }, () => {
  it('builds the revisions from the push history, and fetches every head into the local copy', async () => {
    const made = revisionsTab({ repo: await e2eClone(), history: await e2eHistory() });
    made.tab.update(e2eInfo());
    const view = await made.settled((sent) => sent.revisions.some((revision) => revision.rebased));
    expect(view).toMatchObject({
      status: 'ready',
      base: { branch: 'app/base', commit: APP_PULL.base },
      markers: { review: null, lastSeen: null },
      shown: APP_PULL.head,
      comparison: { from: null, to: APP_PULL.head },
      pending: null,
      waitingFor: null,
      settled: true,
      problem: null,
    });
    // The first push, then the force-push that rebased it onto the moved base.
    expect(view.revisions).toEqual([
      {
        head: APP_PULL.firstHead,
        number: 1,
        pushedAt: { kind: 'exact', at: expect.any(Number) },
        forced: null,
        pusher: 'rozed-bot',
        subject: 'Add the numbers, update zod in the lockfile, and redraw the mark',
        rebased: false,
        available: true,
      },
      {
        head: APP_PULL.head,
        number: 2,
        pushedAt: { kind: 'exact', at: expect.any(Number) },
        forced: true,
        pusher: 'rozed-bot',
        subject: 'Read empty input as no lines',
        rebased: true,
        available: true,
      },
    ]);
    // The whole pull request needs no comparison of revisions.
    expect(made.tab.onScreen()).toEqual({ kind: 'head' });
  });

  it('compares two revisions across a rebase, showing only what the author changed', async () => {
    const made = revisionsTab({ repo: await e2eClone(), history: await e2eHistory() });
    made.tab.update(e2eInfo());
    await made.settled((sent) => sent.status === 'ready');
    made.tab.compare(APP_PULL.firstHead, APP_PULL.head);
    const screen = await made.onScreen((shown) => shown.kind === 'revisions');
    if (screen.kind !== 'revisions') throw new Error('not comparing');
    const { comparing } = screen;
    // Each side starts where it branched off the base as it was when it was pushed.
    expect(comparing.old).toEqual({ head: APP_PULL.firstHead, base: APP_PULL.firstBase });
    expect(comparing.new).toEqual({ head: APP_PULL.head, base: APP_PULL.base });
    const compared = await comparing.compared();
    if ('refused' in compared) throw new Error('refused');
    expect(compared.replay).toEqual({ kind: 'clean' });
    // The README the base changed, and everything the first push already had, don't show.
    expect(compared.files.map((file) => file.path.toString())).toEqual(['src/parser.ts']);
    // Made once, for every feature that shows it.
    expect(comparing.compared()).toBe(comparing.compared());
    const view = await made.settled((sent) => sent.replay !== null);
    expect(view).toMatchObject({
      comparison: { from: APP_PULL.firstHead, to: APP_PULL.head },
      pending: null,
      replay: 'clean',
      conflicted: 0,
      uncertain: false,
    });
    // The first push as replayed is no commit's, and the base it's compared with is one.
    expect(view.start).toBeUndefined();
    made.tab.compare(null, APP_PULL.firstHead);
    const whole = await made.settled((sent) => sent.comparison?.to === APP_PULL.firstHead);
    expect(whole.start).toBe(APP_PULL.firstBase);
  });

  it('opens on what changed since the reader last looked here, and draws nothing before', async () => {
    // A wait long enough for the comparison, however slow the machine.
    const made = revisionsTab({
      repo: await e2eClone(),
      history: await e2eHistory(),
      holdLimit: 30_000,
    });
    made.marks.setLastSeen(LOGIN, PULL, APP_PULL.firstHead, Date.now() - 60_000);
    made.tab.update(e2eInfo({ kind: 'fetching', progress: null, attempt: 1 }));
    // The diff waits rather than draw the whole pull request and then move.
    await made.onScreen((screen) => screen.kind === 'waiting');
    made.tab.update(e2eInfo());
    const screen = await made.onScreen((shown) => shown.kind === 'revisions');
    expect(screen.kind === 'revisions' && screen.comparing.old.head).toBe(APP_PULL.firstHead);
    const view = await made.settled((sent) => sent.comparison?.from === APP_PULL.firstHead);
    expect(view.markers).toEqual({ review: null, lastSeen: APP_PULL.firstHead });
  });

  it('opens again on what it compared as Lo quit, drawing nothing before, and keeps what’s picked since', async () => {
    const compared = { from: APP_PULL.firstHead, to: APP_PULL.head };
    const made = revisionsTab({
      repo: await e2eClone(),
      history: await e2eHistory(),
      kept: JSON.stringify(compared),
      holdLimit: 30_000,
    });
    // With nothing new since, it would have opened on the whole pull request.
    made.marks.setLastSeen(LOGIN, PULL, APP_PULL.head, Date.now() - 60_000);
    made.tab.update(e2eInfo({ kind: 'fetching', progress: null, attempt: 1 }));
    await made.onScreen((screen) => screen.kind === 'waiting');
    made.tab.update(e2eInfo());
    const screen = await made.onScreen((shown) => shown.kind === 'revisions');
    expect(screen.kind === 'revisions' && screen.comparing.old.head).toBe(APP_PULL.firstHead);
    expect(made.kept).toEqual(compared);
    made.tab.compare(null, APP_PULL.head);
    await made.onScreen((shown) => shown.kind === 'head');
    await vi.waitFor(() => expect(made.kept).toBeUndefined());
    made.tab.compare(APP_PULL.firstHead, APP_PULL.head);
    await vi.waitFor(() => expect(made.kept).toEqual(compared));
  });

  it('opens on an earlier revision each time Lo starts, the newest still last seen here, and stays there through a push', async () => {
    const compared = { from: null, to: APP_PULL.firstHead };
    const newer = 'c'.repeat(40);
    const marks = marksOf();
    marks.setLastSeen(LOGIN, PULL, APP_PULL.head, Date.now() - 60_000);
    for (const start of ['the first', 'the second']) {
      const made = revisionsTab({
        repo: await e2eClone(),
        history: await e2eHistory(),
        marks,
        kept: JSON.stringify(compared),
        holdLimit: 30_000,
      });
      // As Lo saved it, before GitHub answers.
      made.tab.update({ ...e2eInfo(), provisional: true, saved: true });
      const screen = await made.onScreen((shown) => shown.kind === 'revisions');
      if (screen.kind !== 'revisions') throw new Error('not comparing');
      expect([start, screen.comparing.new.head]).toEqual([start, APP_PULL.firstHead]);
      made.tab.drawn(APP_PULL.firstHead);
      // The head on screen stays, so GitHub's answer is a newer push to load.
      made.tab.update({ ...e2eInfo(), latest: newer });
      await made.settled((sent) => sent.revisions.length === 3);
      const still = made.tab.onScreen();
      expect(still.kind === 'revisions' && still.comparing).toBe(screen.comparing);
      made.tab.left();
      expect([start, marks.lastSeen(LOGIN, PULL)]).toEqual([start, APP_PULL.head]);
      expect(made.kept).toEqual(compared);
      made.tab.close();
    }
  });

  it('keeps what it compared as Lo quit while that’s only offered, until the reader picks another', async () => {
    const compared = { from: APP_PULL.firstHead, to: APP_PULL.head };
    const made = revisionsTab({
      repo: await e2eClone(),
      history: await e2eHistory(),
      kept: JSON.stringify(compared),
      holdLimit: 50,
    });
    made.marks.setLastSeen(LOGIN, PULL, APP_PULL.head, Date.now() - 60_000);
    // The local copy is late: the whole pull request is drawn, and the comparison offered.
    made.tab.update(e2eInfo({ kind: 'fetching', progress: null, attempt: 1 }));
    const view = await made.settled((sent) => sent.offered !== null);
    expect(view.offered).toEqual(compared);
    expect(made.kept).toEqual(compared);
    made.tab.update(e2eInfo());
    await made.settled((sent) => sent.revisions.some((revision) => revision.rebased));
    expect(made.kept).toEqual(compared);
    made.tab.compare(null, APP_PULL.head);
    expect(made.kept).toBeUndefined();
  });

  describe('with a comparison Git fails to make', () => {
    const compared = { from: APP_PULL.firstHead, to: APP_PULL.head };
    const failed = { ...compared, failed: true };

    it('keeps it once, and forgets it when it fails at the next start too', async () => {
      const first = await startOn(compared);
      expect(first.view.problem).toMatchObject({
        kind: 'compare',
        ...compared,
        why: { kind: 'unknown' },
      });
      expect(first.kept()).toEqual(failed);
      expect((await startOn(failed)).kept()).toBeUndefined();
    });

    it('counts no start without a local copy, or before GitHub answers', async () => {
      expect((await startOn(compared, { local: false })).kept()).toEqual(compared);
      expect((await startOn(failed, { local: false })).kept()).toEqual(failed);
      const saved = { ...e2eInfo(), provisional: true, saved: true };
      expect((await startOn(compared, { info: saved })).kept()).toEqual(compared);
      const made = await startOn(failed, { info: saved });
      expect(made.kept()).toEqual(failed);
      made.tab.update(e2eInfo());
      expect(made.kept()).toBeUndefined();
    });

    it('starts the count again once it’s made', async () => {
      expect((await startOn(failed, { fails: false })).kept()).toEqual(compared);
    });

    it('forgets it as a newer push is loaded', async () => {
      const made = await startOn(compared);
      const newer = 'c'.repeat(40);
      made.tab.update({ ...e2eInfo(), shown: newer, latest: newer });
      expect(made.kept()).toBeUndefined();
    });
  });

  it('opens on a push the reader hasn’t seen, from what they saw last, whatever it compared as Lo quit', async () => {
    const made = revisionsTab({
      repo: await e2eClone(),
      history: await e2eHistory(),
      kept: JSON.stringify({ from: null, to: APP_PULL.firstHead }),
      holdLimit: 30_000,
    });
    made.marks.setLastSeen(LOGIN, PULL, APP_PULL.firstHead, Date.now() - 60_000);
    made.tab.update(e2eInfo());
    const screen = await made.onScreen((shown) => shown.kind === 'revisions');
    expect(screen.kind === 'revisions' && screen.comparing.old.head).toBe(APP_PULL.firstHead);
    expect(screen.kind === 'revisions' && screen.comparing.new.head).toBe(APP_PULL.head);
  });

  it('opens on the whole pull request where a revision it compared is gone, saying so, and keeps that no longer', async () => {
    const compared = { from: APP_PULL.firstHead, to: APP_PULL.head };
    const made = revisionsTab({
      repo: await e2eClone(false),
      history: await e2eHistory(),
      kept: JSON.stringify(compared),
      holdLimit: 30_000,
    });
    made.marks.setLastSeen(LOGIN, PULL, APP_PULL.head, Date.now() - 60_000);
    made.tab.update(e2eInfo());
    const view = await made.settled((sent) => sent.problem !== null);
    expect(view.problem).toMatchObject({
      kind: 'compare',
      ...compared,
      why: { kind: 'gone', head: APP_PULL.firstHead },
    });
    expect(view.comparison).toEqual({ from: null, to: APP_PULL.head });
    expect(made.tab.onScreen()).toEqual({ kind: 'head' });
    expect(made.kept).toBeUndefined();
  });

  it('opens as it does with nothing kept where what’s kept won’t read', async () => {
    for (const kept of ['{"from":', '{"from":"r1"}']) {
      const made = revisionsTab({ repo: await e2eClone(), history: await e2eHistory(), kept });
      made.marks.setLastSeen(LOGIN, PULL, APP_PULL.head, Date.now() - 60_000);
      made.tab.update(e2eInfo());
      const view = await made.settled((sent) => sent.status === 'ready');
      expect(view.comparison).toEqual({ from: null, to: APP_PULL.head });
      expect(made.tab.onScreen()).toEqual({ kind: 'head' });
    }
  });

  it('opens again on what changed since last looked, up to GitHub’s newest, once that takes the place of the head Lo saved', async () => {
    const history = await e2eHistory();
    // As Lo saved it, before the base moved and the second push.
    const made = revisionsTab({
      repo: await e2eClone(),
      history: beforeSecondPush(history),
      holdLimit: 30_000,
    });
    made.marks.setLastSeen(LOGIN, PULL, APP_PULL.firstHead, Date.now() - 60_000);
    const opened = { ...e2eInfo(FIRST), shown: APP_PULL.firstHead, latest: APP_PULL.firstHead };
    made.tab.update({ ...opened, provisional: true, saved: true });
    const before = await made.settled((sent) => sent.status === 'ready');
    expect(before.comparison).toEqual({ from: null, to: APP_PULL.firstHead });

    // GitHub says there's a newer push: the head on screen stays, until the reader loads it.
    made.tab.update({ ...opened, latest: APP_PULL.head });
    await made.settled((sent) => sent.revisions.length === 2);
    expect(made.tab.onScreen().kind).toBe('head');
    // The local copy has the push, but the base only as it was.
    made.tab.update(e2eInfo({ ...READY, base: APP_PULL.firstBase, mergeBase: APP_PULL.firstBase }));
    const comparing = async (base: string) => {
      const screen = await made.onScreen(
        (shown) => shown.kind === 'revisions' && shown.comparing.new.base === base,
      );
      if (screen.kind !== 'revisions') throw new Error('not comparing');
      return screen.comparing;
    };
    expect((await comparing(APP_PULL.firstBase)).old.head).toBe(APP_PULL.firstHead);
    expect(made.sent.at(-1)).toMatchObject({
      comparison: { from: APP_PULL.firstHead, to: APP_PULL.head },
    });
    // Once it has the base too, what the base changed is left out.
    made.tab.update(e2eInfo());
    const right = await comparing(APP_PULL.base);
    const compared = await right.compared();
    if ('refused' in compared) throw new Error('refused');
    expect(compared.files.map((file) => file.path.toString())).toEqual(['src/parser.ts']);
    // The history that has the push says the same, so nothing on screen changes.
    made.source.read(history);
    await made.settled((sent) => sent.revisions[1]?.pusher === 'rozed-bot');
    await new Promise((resolve) => setTimeout(resolve, 300));
    const still = made.tab.onScreen();
    expect(still.kind === 'revisions' && still.comparing).toBe(right);
  });

  it('compares from the base as it’s known last, though it was still working one out from less', async () => {
    const history = await e2eHistory();
    const repo = await e2eClone();
    // Holds back where the second push meets the base it was thought to be on.
    const asked = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<void>();
    const slow = new Proxy(repo, {
      get(target, property) {
        if (property === 'mergeBase') {
          return async (a: Oid, b: Oid) => {
            if (a === APP_PULL.head && b === APP_PULL.firstBase) {
              asked.resolve();
              await answer.promise;
            }
            return target.mergeBase(a, b);
          };
        }
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const made = revisionsTab({ repo: slow, history: beforeSecondPush(history) });
    made.tab.update({ ...e2eInfo(FIRST), shown: APP_PULL.firstHead, latest: APP_PULL.firstHead });
    await made.settled((sent) => sent.revisions.length === 1);
    // The local copy has a push, which the history doesn't, but the base only as it was.
    made.tab.update(e2eInfo({ ...READY, base: APP_PULL.firstBase, mergeBase: APP_PULL.firstBase }));
    await made.settled((sent) => sent.revisions.length === 2);
    made.tab.compare(APP_PULL.firstHead, APP_PULL.head);
    await asked.promise;

    // It has the base too now, and what's worked out from it is known first.
    made.tab.update(e2eInfo());
    await made.settled((sent) => sent.revisions[1]?.rebased === true);
    answer.resolve();
    const screen = await made.onScreen((shown) => shown.kind === 'revisions');
    if (screen.kind !== 'revisions') throw new Error('not comparing');
    expect(screen.comparing.new.base).toBe(APP_PULL.base);
    expect(made.sent.at(-1)?.problem).toBe(null);
    // What came last doesn't take its place.
    expect(made.tab.view().revisions[1]?.rebased).toBe(true);
  });

  it('keeps what it compares as it’s switched to another account, and only that account’s markers', async () => {
    const history = await e2eHistory();
    const made = revisionsTab({
      repo: await e2eClone(),
      history: {
        ...history,
        viewerLastReview: { at: history.openedAt, commit: APP_PULL.firstHead, author: undefined },
      },
    });
    made.marks.setLastSeen('elle-kzn', PULL, APP_PULL.firstHead, Date.now() - 60_000);
    made.marks.noteViewed(LOGIN, PULL, 'src/parser.ts', APP_PULL.firstHead, Date.now());
    made.tab.update(e2eInfo());
    await made.source.polled([['src/parser.ts', 'DISMISSED']]);
    await made.onScreen((shown) => sinceOf(shown) !== undefined);
    made.tab.compare(APP_PULL.firstHead, APP_PULL.head);
    const before = await made.onScreen((shown) => shown.kind === 'revisions');
    const { revisions } = await made.settled((sent) => sent.markers.review !== null);
    made.tab.drawn(APP_PULL.head);

    // Read as elle-kzn, who has marked and reviewed nothing.
    made.source.read({ ...history, viewerLastReview: undefined });
    const elle: PullTabInfo['acting'] = { kind: 'account', login: 'elle-kzn' };
    made.tab.update({ ...e2eInfo(), acting: elle });
    const now = made.tab.onScreen();
    if (before.kind !== 'revisions' || now.kind !== 'revisions') throw new Error('not comparing');
    expect(now.comparing).toBe(before.comparing);
    expect(made.sent.at(-1)).toMatchObject({
      status: 'ready',
      revisions,
      markers: { review: null, lastSeen: APP_PULL.firstHead },
      offered: null,
    });
    // Where rozed-bot left off is kept, and what it marked viewed says nothing of elle-kzn's.
    expect(made.marks.lastSeen(LOGIN, PULL)).toBe(APP_PULL.head);
    // The newer head is on screen for elle-kzn too.
    made.tab.left();
    expect(made.marks.lastSeen('elle-kzn', PULL)).toBe(APP_PULL.head);
    made.tab.compare(null, APP_PULL.head);
    const whole = await made.onScreen((shown) => shown.kind === 'head');
    expect(sinceOf(whole)).toBeUndefined();
  });

  it('offers what changed since the account last reviewed, which only the push history says', async () => {
    const history = await e2eHistory();
    const reviewed: PushHistory = {
      ...history,
      viewerLastReview: { at: history.openedAt, commit: APP_PULL.firstHead, author: undefined },
    };
    const made = revisionsTab({ repo: await e2eClone(), history: reviewed });
    made.tab.update(e2eInfo());
    // Nothing held the diff for it, so it may be drawn already: the comparison is offered.
    const view = await made.settled((sent) => sent.offered !== null);
    expect(view).toMatchObject({
      markers: { review: APP_PULL.firstHead, lastSeen: null },
      comparison: { from: null, to: APP_PULL.head },
      offered: { from: APP_PULL.firstHead, to: APP_PULL.head },
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(made.tab.onScreen()).toEqual({ kind: 'head' });
    // The reader takes it.
    made.tab.compare(APP_PULL.firstHead, APP_PULL.head);
    await made.onScreen((screen) => screen.kind === 'revisions');
    expect(made.sent.at(-1)?.offered).toBe(null);
  });

  it('shows the whole pull request when a marker is on the head on screen', async () => {
    const made = revisionsTab({ repo: await e2eClone(), history: await e2eHistory() });
    made.marks.setLastSeen(LOGIN, PULL, APP_PULL.head, Date.now() - 60_000);
    made.tab.update(e2eInfo());
    const view = await made.settled((sent) => sent.status === 'ready');
    expect(view.comparison).toEqual({ from: null, to: APP_PULL.head });
    expect(made.tab.onScreen()).toEqual({ kind: 'head' });
  });

  it('shows a revision GitHub no longer has, and Lo never fetched, as no longer available', async () => {
    const made = revisionsTab({ repo: await e2eClone(false), history: await e2eHistory() });
    made.marks.setLastSeen(LOGIN, PULL, APP_PULL.firstHead, Date.now() - 60_000);
    made.tab.update(e2eInfo());
    const view = await made.settled((sent) => sent.revisions[0]?.available === false);
    expect(view.revisions.map((revision) => revision.available)).toEqual([false, true]);
    // The marker's revision is gone, and none before it is left: the whole pull request shows.
    await made.onScreen((screen) => screen.kind === 'head');
    expect(() => made.tab.compare(APP_PULL.firstHead, APP_PULL.head)).toThrow(
      expect.objectContaining({ code: 'unavailable', message: 'r1 is no longer available.' }),
    );
  });

  it('fetches the heads of revisions built before the local copy was ready, once it is', async () => {
    const made = revisionsTab({ repo: await e2eClone(false), history: await e2eHistory() });
    made.tab.update(e2eInfo({ kind: 'fetching', progress: null, attempt: 1 }));
    const before = await made.settled((sent) => sent.status === 'ready');
    // Without the copy's commits, the revisions may yet change.
    expect(before.settled).toBe(false);
    // The copy is ready: the revisions are built again with its commits while their heads fetch.
    made.tab.update(e2eInfo());
    const view = await made.settled(
      (sent) => sent.settled && sent.revisions[0]?.available === false,
    );
    expect(view.revisions.map((revision) => revision.available)).toEqual([false, true]);
  });

  it('takes revisions built without the local copy’s commits as settled once they’re late, or it waits to try again', async () => {
    const late = revisionsTab({
      repo: await e2eClone(false),
      history: await e2eHistory(),
      settleLimit: 200,
    });
    late.tab.update(e2eInfo({ kind: 'fetching', progress: null, attempt: 1 }));
    const first = await late.settled((sent) => sent.status === 'ready');
    expect(first.settled).toBe(false);
    // Past the limit, they stand without the commits, and stay settled once the commits come.
    await late.settled((sent) => sent.settled);
    late.tab.update(e2eInfo());
    await late.settled((sent) => sent.settled && sent.revisions[0]?.available === false);
    const since = late.sent.slice(late.sent.findIndex((sent) => sent.settled));
    expect(since.every((sent) => sent.settled)).toBe(true);

    const retrying = revisionsTab({ repo: await e2eClone(false), history: await e2eHistory() });
    retrying.tab.update(
      e2eInfo({
        kind: 'retrying',
        failure: 'network',
        attempt: 1,
        retryAt: Date.now() + 60_000,
      }),
    );
    const view = await retrying.settled((sent) => sent.status === 'ready');
    expect(view.settled).toBe(true);
  });

  it('compares up to a push the reader just loaded, though its push history isn’t read yet', async () => {
    const history = await e2eHistory();
    const { headActivity } = history;
    // As it was before the push.
    const before: PushHistory = {
      ...history,
      head: APP_PULL.firstHead,
      headActivity: {
        ...headActivity,
        pages: headActivity.pages.map((page) => ({
          ...page,
          entries: page.entries.filter(({ after }) => after !== APP_PULL.head),
        })),
      },
      headForcePushes: [],
      checkSuites: [],
    };
    const made = revisionsTab({ repo: await e2eClone(), history: before });
    const at = APP_PULL.firstHead;
    made.tab.update({ ...e2eInfo(), shown: at, latest: at });
    const first = await made.settled((sent) => sent.status === 'ready');
    expect(first.revisions.map((revision) => revision.head)).toEqual([APP_PULL.firstHead]);
    made.tab.update(e2eInfo());
    made.tab.compare(APP_PULL.firstHead, APP_PULL.head);
    made.source.read(history);
    const view = await made.settled((sent) => sent.comparison?.from === APP_PULL.firstHead);
    expect(view.comparison).toEqual({ from: APP_PULL.firstHead, to: APP_PULL.head });
  });

  it('refuses a comparison that isn’t from an older revision to a newer one', async () => {
    const made = revisionsTab({ repo: await e2eClone(), history: await e2eHistory() });
    made.tab.update(e2eInfo());
    await made.settled((sent) => sent.status === 'ready');
    expect(() => made.tab.compare(APP_PULL.head, APP_PULL.firstHead)).toThrow(
      expect.objectContaining({ code: 'invalid' }),
    );
    expect(() => made.tab.compare(APP_PULL.head, APP_PULL.head)).toThrow(
      expect.objectContaining({ code: 'invalid' }),
    );
    expect(() => made.tab.compare(null, APP_PULL.base)).toThrow(
      expect.objectContaining({ code: 'invalid' }),
    );
    // The whole pull request up to an older revision is a comparison of revisions too.
    made.tab.compare(null, APP_PULL.firstHead);
    const screen = await made.onScreen((shown) => shown.kind === 'revisions');
    expect(screen.kind === 'revisions' && screen.comparing.old).toEqual({
      head: APP_PULL.firstBase,
      base: APP_PULL.firstBase,
    });
  });

  it('waits for a push history whose head is GitHub’s newest', async () => {
    const history = await e2eHistory();
    const made = revisionsTab({
      repo: await e2eClone(),
      history: { ...history, head: APP_PULL.firstHead },
    });
    made.tab.update(e2eInfo());
    await made.settled((sent) => sent.shown === APP_PULL.head);
    // The history from before the second push, which the poller had, builds nothing.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(made.sent.at(-1)).toMatchObject({ status: 'loading', revisions: [] });
    made.source.read(history);
    const view = await made.settled((sent) => sent.status === 'ready');
    expect(view.revisions.at(-1)?.head).toBe(APP_PULL.head);
  });

  it('has a push as the newest revision before its history is read, the one on screen keeping its number', async () => {
    const made = revisionsTab({ repo: undefined, history: await e2eHistory() });
    const local: LocalState = { kind: 'fetching', progress: null, attempt: 1 };
    made.tab.update(e2eInfo(local));
    await made.settled((sent) => sent.revisions.length === 2);
    // A poll saw another head, which the tab hears of after what saw it says so.
    const pushed = 'c'.repeat(40);
    made.marks.noteSeen(LOGIN, PULL, [pushed], Date.now());
    made.tab.heard(PULL, [pushed]);
    made.tab.update({ ...e2eInfo(local), latest: pushed });
    const view = await made.settled((sent) => sent.revisions.length === 3);
    expect(view.revisions.map(({ head, number }) => [head, number])).toEqual([
      [APP_PULL.firstHead, 1],
      [APP_PULL.head, 2],
      [pushed, 3],
    ]);
    expect(made.sent.every(({ revisions }) => revisions[2]?.head !== APP_PULL.head)).toBe(true);
    // Another, put on screen as it's heard of, is never said by its commit.
    const next = 'd'.repeat(40);
    made.tab.update({ ...e2eInfo(local), latest: next, shown: next });
    const shown = await made.settled((sent) => sent.shown === next);
    expect(shown.revisions.at(-1)).toMatchObject({ head: next, number: 4 });
    expect(
      made.sent.every(
        ({ shown: head, revisions }) =>
          revisions.length === 0 || revisions.some((revision) => revision.head === head),
      ),
    ).toBe(true);
  });

  it('notes the newest revision the reader saw as last seen here, on leaving, never an older one', async () => {
    const made = revisionsTab({ repo: await e2eClone(), history: await e2eHistory() });
    made.tab.update(e2eInfo());
    await made.settled((sent) => sent.status === 'ready');
    made.tab.left();
    // Nothing was drawn, so nothing was seen.
    expect(made.marks.lastSeen(LOGIN, PULL)).toBeUndefined();
    made.tab.drawn(APP_PULL.head);
    made.tab.drawn(APP_PULL.firstHead);
    made.tab.left();
    expect(made.marks.lastSeen(LOGIN, PULL)).toBe(APP_PULL.head);
  });

  it('leaves last seen here where it was as an older head is drawn before the revisions are read', async () => {
    const made = revisionsTab({ repo: await e2eClone(), history: undefined });
    made.marks.setLastSeen(LOGIN, PULL, APP_PULL.head, Date.now() - 60_000);
    const older = { ...e2eInfo(FIRST), shown: APP_PULL.firstHead, latest: APP_PULL.firstHead };
    made.tab.update({ ...older, saved: true });
    made.tab.drawn(APP_PULL.firstHead);
    made.tab.left();
    expect(made.marks.lastSeen(LOGIN, PULL)).toBe(APP_PULL.head);
    // Once the head GitHub says is newest is drawn, it's that.
    const newest = 'c'.repeat(40);
    made.tab.update({ ...e2eInfo(), shown: newest, latest: newest });
    made.tab.drawn(newest);
    made.tab.left();
    expect(made.marks.lastSeen(LOGIN, PULL)).toBe(newest);
  });

  it('draws the whole pull request when the comparison last seen asks for comes late, and only offers it', async () => {
    const made = revisionsTab({
      repo: await e2eClone(),
      history: await e2eHistory(),
      holdLimit: 50,
    });
    made.marks.setLastSeen(LOGIN, PULL, APP_PULL.firstHead, Date.now() - 60_000);
    made.tab.update(e2eInfo({ kind: 'fetching', progress: null, attempt: 1 }));
    expect(made.tab.onScreen().kind).toBe('waiting');
    // The local copy is late: the whole pull request is drawn.
    await made.onScreen((screen) => screen.kind === 'head');
    const view = await made.settled((sent) => sent.offered !== null);
    expect(view.offered).toEqual({ from: APP_PULL.firstHead, to: APP_PULL.head });
    // It comes: the comparison is ready to take, but nothing on screen changes by itself.
    made.tab.update(e2eInfo());
    await made.settled((sent) => sent.revisions.some((revision) => revision.rebased));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(made.tab.onScreen()).toEqual({ kind: 'head' });
    expect(made.sent.at(-1)).toMatchObject({
      comparison: { from: null, to: APP_PULL.head },
      offered: { from: APP_PULL.firstHead, to: APP_PULL.head },
      pending: null,
    });
    // Until the reader asks.
    made.tab.compare(APP_PULL.firstHead, APP_PULL.head);
    await made.onScreen((screen) => screen.kind === 'revisions');
  });

  it('reads no revisions for a tab that acts as nobody', async () => {
    const made = revisionsTab({ repo: undefined, history: undefined });
    made.tab.update({ ...e2eInfo(), acting: { kind: 'anonymous' } });
    const view = await made.settled(() => true);
    expect(view.status).toBe('signIn');
    expect(() => made.tab.compare(null, APP_PULL.head)).toThrow(
      expect.objectContaining({ code: 'refused' }),
    );
  });

  describe('files a push changed since they were viewed', () => {
    it('a viewed file a later push changed shows what changed since it was viewed, across the rebase', async () => {
      const made = revisionsTab({ repo: await e2eClone(), history: await e2eHistory() });
      // Viewed here at the first push; one viewed elsewhere, with no review to go by.
      made.marks.noteViewed(LOGIN, PULL, 'src/parser.ts', APP_PULL.firstHead, Date.now());
      made.tab.update(e2eInfo());
      await made.source.polled([
        ['src/parser.ts', 'DISMISSED'],
        ['src/format.ts', 'DISMISSED'],
        ['src/legacy.ts', 'VIEWED'],
      ]);
      const screen = await made.onScreen((shown) => sinceOf(shown) !== undefined);
      expect(screen.kind).toBe('head');
      expect(sinceOf(screen)).toEqual([{ label: 'r1', why: 'viewed', paths: ['src/parser.ts'] }]);
      if (screen.kind !== 'head' || !screen.since) throw new Error('nothing since');
      const [group] = screen.since.groups;
      // From where the first push branched, onto the base the second rebased onto.
      expect(group?.comparing.old).toEqual({ head: APP_PULL.firstHead, base: APP_PULL.firstBase });
      expect(group?.comparing.new).toEqual({ head: APP_PULL.head, base: APP_PULL.base });
      const compared = await group?.comparing.compared();
      if (!compared || 'refused' in compared) throw new Error('refused');
      expect(compared.replay.kind).toBe('clean');
    });

    it('a file keeps showing from where it left off once it’s marked viewed again', async () => {
      const made = revisionsTab({ repo: await e2eClone(), history: await e2eHistory() });
      made.marks.noteViewed(LOGIN, PULL, 'src/parser.ts', APP_PULL.firstHead, Date.now());
      made.tab.update(e2eInfo());
      await made.source.polled([['src/parser.ts', 'DISMISSED']]);
      const screen = await made.onScreen((shown) => sinceOf(shown) !== undefined);
      const key = screen.kind === 'head' ? screen.since?.key : undefined;

      await made.source.polled([['src/parser.ts', 'VIEWED']]);
      const again = made.tab.onScreen();
      expect(again.kind === 'head' ? again.since?.key : undefined).toBe(key);
    });

    it('only narrows: a comparison that starts where a file was viewed shows it as it is', async () => {
      const made = revisionsTab({ repo: await e2eClone(), history: await e2eHistory() });
      made.marks.noteViewed(LOGIN, PULL, 'src/parser.ts', APP_PULL.firstHead, Date.now());
      made.tab.update(e2eInfo());
      await made.source.polled([['src/parser.ts', 'DISMISSED']]);
      await made.onScreen((shown) => sinceOf(shown) !== undefined);

      made.tab.compare(APP_PULL.firstHead, APP_PULL.head);
      const screen = await made.onScreen((shown) => shown.kind === 'revisions');
      expect(sinceOf(screen)).toBeUndefined();
    });

    it('waits for GitHub’s marks to be of the head on screen', async () => {
      const made = revisionsTab({ repo: await e2eClone(), history: await e2eHistory() });
      made.marks.noteViewed(LOGIN, PULL, 'src/parser.ts', APP_PULL.firstHead, Date.now());
      made.tab.update(e2eInfo());
      // GitHub's details are of a push since, which the tab hasn't heard of yet: its marks say
      // what changed since the file was viewed as of that one.
      await made.source.polled([['src/parser.ts', 'DISMISSED']], 'f'.repeat(40));
      await made.settled((sent) => sent.revisions.some((revision) => revision.rebased));
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(sinceOf(made.tab.onScreen())).toBeUndefined();

      // Once they're of the head on screen, the file shows from where it was viewed.
      await made.source.polled([['src/parser.ts', 'DISMISSED']]);
      await made.onScreen((shown) => sinceOf(shown) !== undefined);
    });
  });
});
