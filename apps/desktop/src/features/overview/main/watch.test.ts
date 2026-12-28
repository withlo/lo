// A pull request's tab's overview in main: the ref watched with ETags, base then fork, on the tab's
// cadence; a commit's text read before it's shown, its byline after, and a newer one read whole
// before it's offered, with their limits checked before any file comes; what a tab opening waits
// for ahead of background reads; files kept only once they hash to their IDs; and what was read
// shown at once the next time, offline too.

import { ARTIFACT_READ, LIMITS, SIZE_ONLY } from '@lo/artifact';
import { GithubClient, Token, type ReadPriority } from '@lo/github';
import { cassette, Replay, replayFetch } from '@lo/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Acting } from '../../tab/contract.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import type { OverviewState, Problem } from '../contract.ts';
import { Blobs } from './blobs.ts';
import { SavedRefs } from './saved.ts';
import {
  artifactText,
  database,
  FakeGithub,
  fakeId,
  idOf,
  notFound,
  overview,
  type Item,
} from './test/support.ts';
import { BACKGROUND_EVERY, FOREGROUND_EVERY, OverviewTab, type OverviewSubject } from './watch.ts';

const ROZED: Acting = { kind: 'account', login: 'rozed-bot' };

/** #80's overview, as `testing/fixtures/app.sh` writes it and GitHub served it. */
const E2E = {
  commit: 'ad1cfa3d053a10b8fc8e46ad786f284509e4b8a9',
  artifact: 'a481067b4846c72fa4b637d20e40108b20985b66',
  figure: '9e34eac2018965ce2375440252619e90d6b45b33',
};

/** A pull request's tab as the tab feature tells it, on rozed-dev/e2e. */
function info(overrides: Partial<PullTabInfo> = {}): PullTabInfo {
  return {
    id: 't1',
    repository: { owner: 'rozed-dev', name: 'e2e' },
    number: 5,
    acting: ROZED,
    head: { fork: null, forked: false },
    state: 'open',
    shown: fakeId('head'),
    latest: fakeId('head'),
    provisional: false,
    local: { kind: 'waiting' },
    compareFrom: undefined,
    drawn: false,
    run: undefined,
    ...overrides,
  };
}

/**
 * A tab's overview reading with `client`, keeping what it reads in `db`, with what it sends, of
 * `subject`, and each read it says it made.
 */
function tabWith(client: GithubClient, db = database(), subject?: OverviewSubject) {
  const sent: OverviewState[] = [];
  const lines: string[] = [];
  const reads: { priority: ReadPriority; shown: boolean }[] = [];
  const failures: Problem[] = [];
  const blobs = new Blobs(db);
  const saved = new SavedRefs(db, { of: subject?.kind ?? 'pull' });
  const tab = new OverviewTab({
    id: 't1',
    subject,
    reads: { github: (_acting, request) => request(client), blobs, saved },
    publish: (state) => sent.push(state),
    log: (line) => lines.push(line),
    onRead: (priority, shown) =>
      reads.push({ priority: typeof priority === 'function' ? priority() : priority, shown }),
    onFailed: (problem) => failures.push(problem),
  });
  return { tab, sent, lines, reads, failures, blobs, saved, db, last: () => sent.at(-1) };
}

/** Lets what the tab started run: its reads, and the timers due by now. */
async function settle(): Promise<void> {
  for (let round = 0; round < 5; round++) await vi.advanceTimersByTimeAsync(0);
}

const signedIn = (fetch: typeof globalThis.fetch) =>
  new GithubClient({ fetch, token: new Token('gho_FAKE') });

/** An SVG `size` units square. */
function svg(size: number): string {
  return `<svg viewBox="0 0 ${size} ${size}"/>`;
}

/** A figure block that shows `path`. */
function named(path: string): string {
  return `:::figure ${path}\nA figure.\n:::\n`;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(new Date('2026-11-12T00:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('watching', () => {
  it("reads #80's overview, then asks again with its ETag, which costs nothing", async () => {
    const recorded = [cassette('rest_overview_refs_e2e'), cassette('rest_overview_e2e')];
    const fetch = replayFetch(
      new Replay(
        'overview',
        recorded.flatMap(({ interactions }) => interactions.map(({ interaction }) => interaction)),
      ),
    );
    const { tab, last, sent } = tabWith(signedIn(fetch));
    tab.update(info({ number: 80 }), true, true);
    await settle();

    // Sent once its text is read, then again with its byline.
    const shown = sent.map((state) => state.overview).filter((each) => each !== null);
    expect(shown.map(({ byline }) => byline?.login ?? null)).toEqual([null, 'rozed-bot']);
    // That there's one is said before it's read.
    expect(sent.find(({ found }) => found === 'commit')).toMatchObject({ overview: null });
    expect(last()).toEqual({
      id: 't1',
      ref: 'refs/lo/pr/80',
      watching: true,
      found: 'commit',
      overview: {
        id: E2E.commit,
        source: 'base',
        repository: { owner: 'rozed-dev', name: 'e2e' },
        byline: { login: 'rozed-bot', name: 'rozed-bot', at: Date.parse('2026-11-11T09:30:00Z') },
        entries: [
          { path: 'artifact.md', kind: 'file', size: 2016, id: E2E.artifact },
          {
            path: 'figures',
            kind: 'folder',
            size: null,
            id: 'ab0d16cb3f2e36a7b0bce947f0f7641ec18817e8',
          },
          { path: 'figures/flow.svg', kind: 'file', size: 1389, id: E2E.figure },
        ],
        truncated: false,
        read: true,
      },
      newer: null,
      saved: false,
      problem: null,
      code: 'waiting',
    });
    const urls = () =>
      fetch.seen.map(({ url }) => url.replace('https://api.github.com/repos/', ''));
    // The tree by the commit's ID, then the text: no read of the commit comes before it. Then the
    // figure the text names first, for the window's first frame, and the commit, for the byline.
    expect(urls()).toEqual([
      'rozed-dev/e2e/git/matching-refs/lo/pr/80',
      `rozed-dev/e2e/git/trees/${E2E.commit}?recursive=1`,
      `rozed-dev/e2e/git/blobs/${E2E.artifact}`,
      `rozed-dev/e2e/git/blobs/${E2E.figure}`,
      `rozed-dev/e2e/commits/${E2E.commit}`,
    ]);
    expect(fetch.seen[2]?.headers.get('accept')).toBe('application/vnd.github.raw+json');
    expect(fetch.seen[3]?.headers.get('accept')).toBe('application/vnd.github.raw+json');

    // GitHub asked for 5 minutes between reads: then the ref is asked about with its ETag, and
    // GitHub says nothing changed.
    await vi.advanceTimersByTimeAsync(5 * 60_000 - 1);
    expect(urls()).toHaveLength(5);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(urls()).toHaveLength(6);
    expect(fetch.seen.at(-1)?.headers.get('if-none-match')).toMatch(/^W\/"/);
    expect(last()?.found).toBe('commit');

    // The window's ask for the text and the figure costs nothing: both are kept.
    const files = await tab.files(E2E.commit, ['artifact.md', 'figures/flow.svg']);
    expect(files.map((file) => (file.kind === 'file' ? file.size : file.kind))).toEqual([
      2016, 1389,
    ]);
    expect(urls()).toHaveLength(6);
    tab.close();
  });

  it('reads every 30 s on screen in front, every 5 minutes behind, and not at all hidden', async () => {
    const github = new FakeGithub();
    github.push('rozed-dev/e2e', 5, overview('one', { 'artifact.md': artifactText(5) }));
    const { tab } = tabWith(github.client);
    const reads = () => github.paths().filter((path) => path.includes('matching-refs')).length;

    // Nothing is read until the tab's on screen.
    tab.update(info(), false, true);
    await settle();
    expect(reads()).toBe(0);
    tab.update(info(), true, true);
    await settle();
    expect(reads()).toBe(1);
    await vi.advanceTimersByTimeAsync(FOREGROUND_EVERY - 1);
    expect(reads()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(reads()).toBe(2);
    // Every one after the first sends its ETag.
    expect(github.asked.filter(({ path }) => path.includes('matching-refs')).at(-1)?.etag).toMatch(
      /^"/,
    );

    // Behind another window, every 5 minutes.
    tab.setForeground(false);
    await vi.advanceTimersByTimeAsync(BACKGROUND_EVERY - 1);
    expect(reads()).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(reads()).toBe(3);
    // Brought to the front 10 s after a read, it's read 30 s after it.
    await vi.advanceTimersByTimeAsync(10_000);
    tab.setForeground(true);
    await vi.advanceTimersByTimeAsync(FOREGROUND_EVERY - 10_001);
    expect(reads()).toBe(3);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(reads()).toBe(4);
    // Brought to the front a minute after one, it's read at once.
    tab.setForeground(false);
    await vi.advanceTimersByTimeAsync(60_000);
    tab.setForeground(true);
    await settle();
    expect(reads()).toBe(5);

    // Hidden, it's left alone; shown again, it's read at once.
    tab.update(info(), false, true);
    await vi.advanceTimersByTimeAsync(10 * BACKGROUND_EVERY);
    expect(reads()).toBe(5);
    tab.update(info(), true, true);
    await settle();
    expect(reads()).toBe(6);
    tab.close();
    await vi.advanceTimersByTimeAsync(10 * BACKGROUND_EVERY);
    expect(reads()).toBe(6);
  });

  it("reads no sooner than GitHub's x-poll-interval asks, but at once when shown or in front", async () => {
    const github = new FakeGithub();
    github.pollInterval = '300';
    github.push('rozed-dev/e2e', 5, overview('slow', { 'artifact.md': artifactText(5) }));
    const { tab, last } = tabWith(github.client);
    const reads = () => github.paths().filter((path) => path.includes('matching-refs')).length;
    tab.update(info(), true, true);
    await settle();
    expect(reads()).toBe(1);

    // In front, 5 minutes rather than 30 s; the `304` that follows doesn't say it again, and
    // still counts.
    for (const read of [2, 3]) {
      await vi.advanceTimersByTimeAsync(5 * 60_000 - 1);
      expect(reads()).toBe(read - 1);
      await vi.advanceTimersByTimeAsync(1);
      await settle();
      expect(reads()).toBe(read);
    }
    expect(github.asked.at(-1)?.etag).toMatch(/^"/);

    // A new overview pushed meanwhile still arrives at once as Lo comes to the front, or as the
    // tab is shown.
    const pushed = overview('pushed', { 'artifact.md': artifactText(5, '## tl;dr\n\nNew.\n') });
    github.push('rozed-dev/e2e', 5, pushed);
    tab.setForeground(false);
    await vi.advanceTimersByTimeAsync(60_000);
    tab.setForeground(true);
    await settle();
    expect(reads()).toBe(4);
    expect(last()?.newer?.id).toBe(pushed.commit);
    // Coming to the front again at once reads nothing more.
    tab.setForeground(false);
    tab.setForeground(true);
    await settle();
    expect(reads()).toBe(4);
    tab.update(info(), false, true);
    tab.update(info(), true, true);
    await settle();
    expect(reads()).toBe(5);

    // Once GitHub no longer asks, it's every 30 s again.
    github.pollInterval = undefined;
    github.push('rozed-dev/e2e', 5, overview('again', { 'artifact.md': artifactText(5, 'x') }));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await settle();
    expect(reads()).toBe(6);
    await vi.advanceTimersByTimeAsync(FOREGROUND_EVERY);
    await settle();
    expect(reads()).toBe(7);
    tab.close();
  });

  it('waits to read until the tab knows who it acts as, and for its head only to ask the fork', async () => {
    const github = new FakeGithub();
    const made = overview('base', { 'artifact.md': artifactText(5) });
    github.push('rozed-dev/e2e', 5, made);
    const { tab, last } = tabWith(github.client);
    tab.update(info({ acting: undefined, head: undefined }), true, true);
    await settle();
    expect(github.paths()).toEqual([]);
    expect(last()?.found).toBe('unknown');
    // Once it knows who it acts as, the pull request's own repository is read at once.
    tab.update(info({ head: undefined }), true, true);
    await settle();
    expect(github.paths()[0]).toBe('rozed-dev/e2e/git/matching-refs/lo/pr/5');
    expect(last()?.overview?.id).toBe(made.commit);
    tab.close();

    // Where that holds none, the fork is asked once the tab knows it.
    const fork = new FakeGithub();
    const fromFork = overview('fork', { 'artifact.md': artifactText(6) });
    fork.push('contributor/e2e', 6, fromFork);
    const other = tabWith(fork.client);
    other.tab.update(info({ number: 6, head: undefined }), true, true);
    await settle();
    expect(fork.paths()).toEqual(['rozed-dev/e2e/git/matching-refs/lo/pr/6']);
    expect(other.last()?.found).toBe('unknown');
    other.tab.update(
      info({ number: 6, head: { fork: { owner: 'contributor', name: 'e2e' }, forked: true } }),
      true,
      true,
    );
    await settle();
    expect(fork.paths()[1]).toBe('contributor/e2e/git/matching-refs/lo/pr/6');
    expect(other.last()?.overview).toMatchObject({ id: fromFork.commit, source: 'fork' });
    other.tab.close();
  });

  it('says there’s none as soon as the tab knows its head is in the repository itself, asking nothing more', async () => {
    const github = new FakeGithub();
    const sent: OverviewState[] = [];
    let asked = 0;
    const db = database();
    const tab = new OverviewTab({
      id: 't1',
      reads: {
        github: (_acting, request) => {
          asked += 1;
          return request(github.client);
        },
        blobs: new Blobs(db),
        saved: new SavedRefs(db),
      },
      publish: (state) => sent.push(state),
      log: () => {},
    });
    tab.update(info({ head: undefined }), true, true);
    await settle();
    expect(sent.at(-1)).toMatchObject({ found: 'unknown' });
    tab.update(info(), true, true);
    await settle();
    expect(sent.at(-1)).toMatchObject({ found: 'none', overview: null, problem: null });
    expect(asked).toBe(1);
    tab.close();
  });

  it('reads what a tab waits for ahead of the rest, and its polls with the rest of what’s on screen', async () => {
    const github = new FakeGithub();
    const made = overview('order', {
      'artifact.md': artifactText(5, '## tl;dr\n\n:::figure figures/a.svg\nA figure.\n:::\n'),
      'figures/a.svg': '<svg viewBox="0 0 1 1"/>',
      'figures/b.svg': '<svg viewBox="0 0 2 2"/>',
      'figures/c.svg': '<svg viewBox="0 0 3 3"/>',
    });
    github.push('rozed-dev/e2e', 5, made);
    // Each request as it goes: its priority then and what it asks GitHub.
    const went: string[] = [];
    /** What each request waits for before it goes. */
    let held = Promise.resolve();
    const db = database();
    const tab = new OverviewTab({
      id: 't1',
      reads: {
        github: async (_acting, request, priority) => {
          await held;
          const before = github.asked.length;
          const answered = request(github.client);
          const [path = ''] = github.paths().slice(before);
          const kind = path.replace(/^[^/]+\/[^/]+\/(git\/)?/, '').split('/')[0];
          went.push(`${typeof priority === 'function' ? priority() : priority} ${kind}`);
          return answered;
        },
        blobs: new Blobs(db),
        saved: new SavedRefs(db),
      },
      publish: () => {},
      log: () => {},
    });

    // The ref, the listing by the commit, the text, the figure it names first and the byline.
    tab.update(info(), true, true);
    await settle();
    expect(went).toEqual([
      'foreground matching-refs',
      'foreground trees',
      'foreground blobs',
      'foreground blobs',
      'foreground commits',
    ]);
    expect(github.paths()[3]).toBe(`rozed-dev/e2e/git/blobs/${idOf('<svg viewBox="0 0 1 1"/>')}`);

    // The figures the window asks for on screen are waited on too.
    went.length = 0;
    await tab.files(made.commit, ['figures/b.svg']);
    expect(went).toEqual(['foreground blobs']);

    // The tab's own polls of the ref aren't, and those of a tab nobody sees go behind everything,
    // as do its figures.
    went.length = 0;
    await vi.advanceTimersByTimeAsync(FOREGROUND_EVERY);
    await settle();
    expect(went).toEqual(['next matching-refs']);
    tab.update(info(), false, true);
    await tab.files(made.commit, ['figures/c.svg']);
    expect(went.at(-1)).toBe('background blobs');

    // Hidden as its read waits to go, and shown again: the read goes as someone waits for it, and
    // so does the one after it.
    went.length = 0;
    let letGo!: () => void;
    held = new Promise<void>((resolve) => (letGo = resolve));
    tab.update(info(), true, true);
    await settle();
    tab.update(info(), false, true);
    tab.update(info(), true, true);
    letGo();
    await settle();
    expect(went).toEqual(['foreground matching-refs', 'foreground matching-refs']);
    tab.close();
  });

  it('reads the first figures its text names with it, and a figure failing there fails nothing', async () => {
    const made = overview('first', {
      'artifact.md': artifactText(
        5,
        ['## tl;dr\n', named('figures/c.svg'), named('figures/a.svg'), named('figures/b.svg')].join(
          '\n',
        ),
      ),
      'figures/a.svg': svg(1),
      'figures/b.svg': svg(2),
      'figures/c.svg': svg(3),
    });
    const github = new FakeGithub();
    github.push('rozed-dev/e2e', 5, made);
    const failing = `rozed-dev/e2e/git/blobs/${idOf(svg(3))}`;
    github.answer.set(failing, () => Response.json({ message: 'Server Error' }, { status: 500 }));
    const { tab, last, lines } = tabWith(github.client);
    tab.update(info(), true, true);
    await settle();
    // The first two it names, in its order, before the byline; the third waits for the window.
    expect(github.paths().slice(3)).toEqual([
      failing,
      `rozed-dev/e2e/git/blobs/${idOf(svg(1))}`,
      `rozed-dev/e2e/commits/${made.commit}`,
    ]);
    expect(last()).toMatchObject({ overview: { id: made.commit }, problem: null });
    expect(lines.some((line) => line.includes('figures/c.svg'))).toBe(true);

    // The window asks for the one that failed again, and for the one not read yet.
    github.answer.delete(failing);
    const files = await tab.files(made.commit, ['figures/c.svg', 'figures/a.svg', 'figures/b.svg']);
    expect(files.map((file) => file.kind)).toEqual(['file', 'file', 'file']);
    expect(github.paths().slice(6)).toEqual([failing, `rozed-dev/e2e/git/blobs/${idOf(svg(2))}`]);
    tab.close();
  });

  it('fetches a text it reads and the window asks for meanwhile once', async () => {
    // What was kept of the overview is on screen, but not its text, which the store let go of; a
    // newer push changed only its figure, so it has the same text.
    const text = artifactText(5);
    const kept = overview('kept', {
      'artifact.md': text,
      'figures/a.svg': '<svg viewBox="0 0 1 1"/>',
    });
    const newer = overview('newer', {
      'artifact.md': text,
      'figures/a.svg': '<svg viewBox="0 0 2 2"/>',
    });
    const shown = (await fetched(kept)).last()?.overview;
    if (!shown) throw new Error('The kept overview was never read.');
    const github = new FakeGithub();
    github.push('rozed-dev/e2e', 5, newer);
    const db = database();
    new SavedRefs(db).set({ repository: 'rozed-dev/e2e', number: 5 }, shown);
    const blob = `rozed-dev/e2e/git/blobs/${idOf(text)}`;
    let letGo!: () => void;
    const held = new Promise<void>((resolve) => (letGo = resolve));
    const tab = new OverviewTab({
      id: 't1',
      reads: {
        github: async (_acting, request) => {
          await held;
          return request(github.client);
        },
        blobs: new Blobs(db),
        saved: new SavedRefs(db),
      },
      publish: () => {},
      log: () => {},
    });

    tab.update(info(), true, true);
    const read = tab.files(shown.id, ['artifact.md']);
    await settle();
    letGo();
    await settle();
    expect(tab.state().newer?.id).toBe(newer.commit);
    await expect(read).resolves.toMatchObject([{ kind: 'file', size: text.length }]);
    expect(github.paths().filter((path) => path === blob)).toHaveLength(1);
    tab.close();
  });

  it("asks the fork only when the pull request's repository has none", async () => {
    const github = new FakeGithub();
    const fromFork = overview('fork', { 'artifact.md': artifactText(5) });
    github.push('contributor/e2e', 5, fromFork);
    const { tab, last } = tabWith(github.client);
    const forked = info({ head: { fork: { owner: 'contributor', name: 'e2e' }, forked: true } });
    tab.update(forked, true, true);
    await settle();
    expect(last()?.overview).toMatchObject({
      id: fromFork.commit,
      source: 'fork',
      repository: { owner: 'contributor', name: 'e2e' },
    });
    expect(github.paths()).toEqual([
      'rozed-dev/e2e/git/matching-refs/lo/pr/5',
      'contributor/e2e/git/matching-refs/lo/pr/5',
      'rozed-dev/e2e/git/matching-refs/lo/kept/pr/5',
      `contributor/e2e/git/trees/${fromFork.commit}?recursive=1`,
      `contributor/e2e/git/blobs/${idOf(artifactText(5))}`,
      `contributor/e2e/commits/${fromFork.commit}`,
    ]);

    // Once the repository has one, the fork isn't asked, and the repository's is offered.
    const fromBase = overview('base', { 'artifact.md': artifactText(5, '## tl;dr\n\nNewer.\n') });
    github.push('rozed-dev/e2e', 5, fromBase);
    const before = github.asked.length;
    await vi.advanceTimersByTimeAsync(FOREGROUND_EVERY);
    await settle();
    expect(github.paths().slice(before)[0]).toBe('rozed-dev/e2e/git/matching-refs/lo/pr/5');
    expect(
      github
        .paths()
        .slice(before)
        .some((path) => path.startsWith('contributor/')),
    ).toBe(false);
    expect(last()?.overview?.id).toBe(fromFork.commit);
    expect(last()?.newer).toMatchObject({ id: fromBase.commit, source: 'base' });

    // A fork GitHub no longer has holds none.
    const gone = tabWith(github.client);
    github.answer.set('gone/e2e/git/matching-refs/lo/pr/6', notFound);
    gone.tab.update(
      info({ number: 6, head: { fork: { owner: 'gone', name: 'e2e' }, forked: true } }),
      true,
      true,
    );
    await settle();
    expect(gone.last()).toMatchObject({ found: 'none', overview: null, problem: null });
    tab.close();
    gone.tab.close();
  });

  it('offers a newer commit, read whole first, and never puts it in place until loaded', async () => {
    const github = new FakeGithub();
    const first = overview('first', { 'artifact.md': artifactText(5) });
    github.push('rozed-dev/e2e', 5, first);
    const { tab, last, saved } = tabWith(github.client);
    tab.update(info(), true, true);
    await settle();
    expect(last()?.overview?.id).toBe(first.commit);

    const second = overview('second', { 'artifact.md': artifactText(5, '## tl;dr\n\nAgain.\n') });
    github.push('rozed-dev/e2e', 5, second);
    await vi.advanceTimersByTimeAsync(FOREGROUND_EVERY);
    await settle();
    expect(last()).toMatchObject({
      overview: { id: first.commit },
      newer: { id: second.commit, read: true },
    });
    // Its text came before it was offered, and it's what's kept for next time.
    expect(github.paths()).toContain(
      `rozed-dev/e2e/git/blobs/${idOf(artifactText(5, '## tl;dr\n\nAgain.\n'))}`,
    );
    expect(saved.get({ repository: 'rozed-dev/e2e', number: 5 })?.id).toBe(second.commit);
    // Either commit's files can be asked for; no other's.
    expect(await tab.files(first.commit, ['artifact.md'])).toMatchObject([{ kind: 'file' }]);
    await expect(tab.files(fakeId('another'), ['artifact.md'])).rejects.toMatchObject({
      code: 'moved',
    });

    tab.load();
    expect(last()).toMatchObject({ overview: { id: second.commit }, newer: null });
    await expect(tab.files(first.commit, ['artifact.md'])).rejects.toMatchObject({
      code: 'moved',
    });

    // The ref going back to the one on screen takes the offer away.
    const third = overview('third', { 'artifact.md': artifactText(5, '## tl;dr\n\nThird.\n') });
    github.push('rozed-dev/e2e', 5, third);
    await vi.advanceTimersByTimeAsync(FOREGROUND_EVERY);
    await settle();
    expect(last()?.newer?.id).toBe(third.commit);
    github.push('rozed-dev/e2e', 5, second);
    await vi.advanceTimersByTimeAsync(FOREGROUND_EVERY);
    await settle();
    expect(last()).toMatchObject({ overview: { id: second.commit }, newer: null });
    tab.close();
  });

  it('keeps the overview on screen when the ref holds none any more, a saved copy, for next time too', async () => {
    const github = new FakeGithub();
    const made = overview('kept', { 'artifact.md': artifactText(5) });
    github.push('rozed-dev/e2e', 5, made);
    const { tab, last, saved, db } = tabWith(github.client);
    tab.update(info(), true, true);
    await settle();
    github.remove('rozed-dev/e2e', 5);
    await vi.advanceTimersByTimeAsync(FOREGROUND_EVERY);
    await settle();
    expect(last()).toMatchObject({ found: 'none', overview: { id: made.commit }, newer: null });
    expect(saved.get({ repository: 'rozed-dev/e2e', number: 5 })).toMatchObject({
      id: made.commit,
    });
    tab.close();

    // Opened again, it shows at once, and stays once GitHub says there's none.
    const again = tabWith(github.client, db);
    again.tab.update(info(), true, true);
    expect(again.last()).toMatchObject({ found: 'unknown', overview: { id: made.commit } });
    await settle();
    expect(again.last()).toMatchObject({ found: 'none', overview: { id: made.commit } });
    again.tab.close();
  });

  it('forgets a saved copy whose text is no longer kept, which leaves nothing to show', async () => {
    const github = new FakeGithub();
    const made = overview('gone', { 'artifact.md': artifactText(5) });
    github.push('rozed-dev/e2e', 5, made);
    const { tab, last, saved, db } = tabWith(github.client);
    tab.update(info(), true, true);
    await settle();
    github.remove('rozed-dev/e2e', 5);
    db.prepare('DELETE FROM overview_blobs').run();
    await vi.advanceTimersByTimeAsync(FOREGROUND_EVERY);
    await settle();
    expect(last()).toMatchObject({ found: 'none', overview: null });
    expect(saved.get({ repository: 'rozed-dev/e2e', number: 5 })).toBeNull();
    tab.close();
  });

  it('says at once the next time that there was none, until GitHub says there’s one', async () => {
    const github = new FakeGithub();
    const first = tabWith(github.client);
    first.tab.update(info(), true, true);
    expect(first.last()).toMatchObject({ found: 'unknown' });
    await settle();
    expect(first.last()).toMatchObject({ found: 'none', overview: null });
    first.tab.close();

    const made = overview('since', { 'artifact.md': artifactText(5) });
    github.push('rozed-dev/e2e', 5, made);
    const again = tabWith(github.client, first.db);
    // Before it knows who it acts as, or where the head is.
    again.tab.update(info({ acting: undefined, head: undefined }), true, true);
    expect(again.last()).toMatchObject({ found: 'none', overview: null });
    again.tab.update(info(), true, true);
    await settle();
    expect(again.last()).toMatchObject({ found: 'commit', overview: { id: made.commit } });
    again.tab.close();
  });

  it('takes a ref that holds a tag, a tree or a blob for no overview, and reads nothing of it', async () => {
    for (const type of ['tag', 'tree', 'blob']) {
      const github = new FakeGithub();
      github.point('rozed-dev/e2e', 5, fakeId(type), type);
      // Were it asked, the fork would have one.
      github.push('contributor/e2e', 5, overview('fork', { 'artifact.md': artifactText(5) }));
      const { tab, last } = tabWith(github.client);
      tab.update(
        info({ head: { fork: { owner: 'contributor', name: 'e2e' }, forked: true } }),
        true,
        true,
      );
      await settle();
      expect(last()).toMatchObject({ found: 'notCommit', overview: null, problem: null });
      expect(github.paths()).toEqual(['rozed-dev/e2e/git/matching-refs/lo/pr/5']);
      tab.close();
    }
  });

  it('reads again at once as the account its tab is switched to, whatever the last one’s read came to', async () => {
    const github = new FakeGithub();
    const path = 'rozed-dev/e2e/git/matching-refs/lo/pr/5';
    github.push('rozed-dev/e2e', 5, overview('kept', { 'artifact.md': artifactText(5) }));
    const as: string[] = [];
    let answered: (() => void) | undefined;
    const last: OverviewState[] = [];
    const db = database();
    const tab = new OverviewTab({
      id: 't1',
      reads: {
        github(acting, request) {
          as.push(acting.kind === 'account' ? acting.login : 'nobody');
          return request(github.client);
        },
        blobs: new Blobs(db),
        saved: new SavedRefs(db, { of: 'pull' }),
      },
      publish: (state) => last.push(state),
      log: () => undefined,
    });
    tab.update(info(), true, true);
    await settle();
    const shown = last.at(-1)?.overview?.id;
    expect(shown).toBeDefined();
    // rozed-bot's read is under way as its tab is switched, and fails after.
    const refused = Response.json({ message: 'Bad credentials' }, { status: 401 });
    github.answer.set(path, () => new Promise((resolve) => (answered = () => resolve(refused))));
    void tab.retry();
    await settle();
    github.answer.delete(path);
    tab.update(info({ acting: { kind: 'account', login: 'elle-kzn' } }), true, true);
    const before = as.length;
    answered?.();
    await settle();
    expect(as.slice(before)).toEqual(['elle-kzn']);
    expect(last.at(-1)).toMatchObject({ problem: null, overview: { id: shown } });
    tab.close();
  });

  it('reads a public pull request once without an account, and never watches it', async () => {
    const github = new FakeGithub();
    github.push('rozed-dev/e2e', 5, overview('public', { 'artifact.md': artifactText(5) }));
    const { tab, last } = tabWith(github.client);
    tab.update(info({ acting: { kind: 'anonymous' } }), true, true);
    await settle();
    expect(last()).toMatchObject({ watching: false, found: 'commit' });
    const asked = github.asked.length;
    await vi.advanceTimersByTimeAsync(10 * BACKGROUND_EVERY);
    tab.update(info({ acting: { kind: 'anonymous' } }), false, true);
    tab.update(info({ acting: { kind: 'anonymous' } }), true, true);
    await settle();
    expect(github.asked.length).toBe(asked);
    tab.close();
  });

  it('reads a public pull request again without an account when asked, once each time', async () => {
    const github = new FakeGithub();
    const { tab, last } = tabWith(github.client);
    tab.update(info({ acting: { kind: 'anonymous' } }), true, true);
    await settle();
    expect(last()).toMatchObject({ watching: false, found: 'none' });
    const asked = github.asked.length;
    github.push('rozed-dev/e2e', 5, overview('public', { 'artifact.md': artifactText(5) }));
    const retried = tab.retry();
    await settle();
    await retried;
    expect(github.asked.length).toBeGreaterThan(asked);
    expect(last()).toMatchObject({ watching: false, found: 'commit' });
    // Read once more, it's still not watched.
    const again = github.asked.length;
    await vi.advanceTimersByTimeAsync(10 * BACKGROUND_EVERY);
    expect(github.asked.length).toBe(again);
    tab.close();
  });
});

describe('failing', () => {
  it('tries again after 5 s, doubling to 5 minutes, saying why, while the tab is on screen', async () => {
    const github = new FakeGithub();
    github.answer.set('rozed-dev/e2e/git/matching-refs/lo/pr/5', () => {
      throw new TypeError('fetch failed', {
        cause: Object.assign(new Error('x'), { code: 'ENOTFOUND' }),
      });
    });
    const { tab, last } = tabWith(github.client);
    tab.update(info(), true, true);
    await settle();
    expect(last()?.problem).toEqual({
      kind: 'offline',
      cause: { kind: 'offline' },
      message: expect.stringContaining('fetch failed'),
      retryAt: Date.now() + 5_000,
    });
    const counts: number[] = [];
    for (const wait of [5_000, 10_000, 20_000, 40_000, 80_000, 160_000, 300_000, 300_000]) {
      await vi.advanceTimersByTimeAsync(wait - 1);
      counts.push(github.asked.length);
      await vi.advanceTimersByTimeAsync(1);
      await settle();
      counts.push(github.asked.length);
    }
    expect(counts).toEqual([1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9]);

    // Hidden, it waits; asked to, it tries now, from 5 s again.
    tab.update(info(), false, true);
    await vi.advanceTimersByTimeAsync(10 * BACKGROUND_EVERY);
    expect(github.asked.length).toBe(9);
    tab.update(info(), true, true);
    await settle();
    expect(github.asked.length).toBe(10);
    const retried = tab.retry();
    await settle();
    // What asked for it hears once the read is done.
    await retried;
    expect(github.asked.length).toBe(11);
    expect(last()?.problem?.retryAt).toBe(Date.now() + 5_000);

    // Once it reads, the problem goes.
    github.answer.delete('rozed-dev/e2e/git/matching-refs/lo/pr/5');
    await vi.advanceTimersByTimeAsync(5_000);
    await settle();
    expect(last()).toMatchObject({ found: 'none', problem: null });
    tab.close();
  });

  it('tries at once as the tab is shown or Lo comes back on screen while offline, without putting the retry off', async () => {
    const github = new FakeGithub();
    github.answer.set('rozed-dev/e2e/git/matching-refs/lo/pr/5', () => {
      throw new TypeError('fetch failed', {
        cause: Object.assign(new Error('x'), { code: 'ENOTFOUND' }),
      });
    });
    const { tab, last } = tabWith(github.client);
    tab.update(info(), true, true);
    await settle();
    const retryAt = Date.now() + 5_000;
    expect(last()?.problem?.retryAt).toBe(retryAt);

    // Shown again, then back on screen, a second apart: each tries at once, and the retry stays.
    for (let round = 0; round < 2; round++) {
      await vi.advanceTimersByTimeAsync(1_000);
      tab.update(info(), false, true);
      tab.update(info(), true, true);
      await settle();
      await vi.advanceTimersByTimeAsync(1_000);
      tab.setForeground(false);
      tab.setForeground(true);
      await settle();
    }
    expect(github.asked).toHaveLength(5);
    expect(last()?.problem?.retryAt).toBe(retryAt);
    // The retry goes when it was due, and the one after it waits 10 s, as if none had been tried.
    await vi.advanceTimersByTimeAsync(retryAt - Date.now() - 1);
    expect(github.asked).toHaveLength(5);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(github.asked).toHaveLength(6);
    expect(last()?.problem?.retryAt).toBe(Date.now() + 10_000);

    // Shown again once the retry was due while it was hidden, the read is that retry, and counts.
    tab.update(info(), false, true);
    await vi.advanceTimersByTimeAsync(60_000);
    tab.update(info(), true, true);
    await settle();
    expect(github.asked).toHaveLength(7);
    expect(last()?.problem?.retryAt).toBe(Date.now() + 20_000);
    tab.close();
  });

  it.each<[string, Acting]>([
    ['an account', ROZED],
    ['nobody, which reads the ref once', { kind: 'anonymous' }],
  ])(
    'shows and keeps an overview whose byline failed to come as %s, and reads the byline again by itself',
    async (_who, acting) => {
      const db = database();
      const github = new FakeGithub();
      const made = overview('byline', { 'artifact.md': artifactText(5) });
      github.push('rozed-dev/e2e', 5, made);
      const commitPath = `rozed-dev/e2e/commits/${made.commit}`;
      github.answer.set(commitPath, () =>
        Response.json({ message: 'Server Error' }, { status: 500 }),
      );
      const { tab, last, saved } = tabWith(github.client, db);
      tab.update(info({ acting }), true, true);
      await settle();
      // The ref was read: nothing failed but the byline, which shows nothing wrong.
      expect(last()).toMatchObject({
        overview: { id: made.commit, byline: null },
        problem: null,
      });
      // Kept as it is, so it shows at once the next time too.
      expect(saved.get({ repository: 'rozed-dev/e2e', number: 5 })).toMatchObject({
        byline: null,
      });

      // The byline alone, 5 s later, which fails again; then 10 s after that, which comes.
      const before = github.asked.length;
      await vi.advanceTimersByTimeAsync(4_999);
      expect(github.asked).toHaveLength(before);
      await vi.advanceTimersByTimeAsync(1);
      await settle();
      expect(github.paths().slice(before)).toEqual([commitPath]);
      github.answer.delete(commitPath);
      await vi.advanceTimersByTimeAsync(9_999);
      expect(github.asked).toHaveLength(before + 1);
      await vi.advanceTimersByTimeAsync(1);
      await settle();
      expect(github.paths().slice(before)).toEqual([commitPath, commitPath]);
      expect(last()).toMatchObject({
        overview: { id: made.commit, byline: { login: 'rozed-bot' } },
        problem: null,
      });
      expect(saved.get({ repository: 'rozed-dev/e2e', number: 5 })).toMatchObject({
        byline: { login: 'rozed-bot' },
      });
      tab.close();
    },
  );

  it('says an account is signed out, an organization blocks it, or the rate limit is used up', async () => {
    const path = 'rozed-dev/e2e/git/matching-refs/lo/pr/5';
    const cases: [() => Response, unknown][] = [
      [
        () => Response.json({ message: 'Bad credentials' }, { status: 401 }),
        { kind: 'signedOut', login: 'rozed-bot', retryAt: Date.now() + 5_000 },
      ],
      [
        () =>
          Response.json(
            { message: 'Resource protected by organization SAML enforcement.' },
            {
              status: 403,
              headers: {
                'x-github-sso':
                  'required; url=https://github.com/orgs/rozed-dev/sso?authorization_request=x',
              },
            },
          ),
        {
          kind: 'blocked',
          why: 'sso',
          org: 'rozed-dev',
          message: 'Resource protected by organization SAML enforcement.',
          links: [
            {
              label: 'Authorize on GitHub',
              url: 'https://github.com/orgs/rozed-dev/sso?authorization_request=x',
            },
          ],
          retryAt: Date.now() + 5_000,
        },
      ],
      [
        () =>
          Response.json(
            { message: 'API rate limit exceeded' },
            {
              status: 403,
              headers: {
                'x-ratelimit-remaining': '0',
                'x-ratelimit-reset': String(Math.round(Date.now() / 1000) + 600),
              },
            },
          ),
        {
          kind: 'rateLimited',
          secondary: false,
          retryAt: (Math.round(Date.now() / 1000) + 600) * 1000,
        },
      ],
      [
        () => Response.json({ message: 'Server Error' }, { status: 502 }),
        {
          kind: 'failed',
          // What GitHub said, for Details.
          message: '502 Bad Gateway\nServer Error',
          retryAt: Date.now() + 5_000,
        },
      ],
    ];
    for (const [answer, problem] of cases) {
      const github = new FakeGithub();
      github.answer.set(path, answer);
      const { tab, last } = tabWith(github.client);
      tab.update(info(), true, true);
      await settle();
      expect(last()?.problem).toEqual(problem);
      tab.close();
    }
  });

  it('waits as long as the rate limit asks before reading again', async () => {
    const github = new FakeGithub();
    const path = 'rozed-dev/e2e/git/matching-refs/lo/pr/5';
    github.answer.set(path, () =>
      Response.json(
        { message: 'You have exceeded a secondary rate limit.' },
        {
          status: 403,
          headers: { 'retry-after': '120' },
        },
      ),
    );
    const { tab, last } = tabWith(github.client);
    tab.update(info(), true, true);
    await settle();
    expect(last()?.problem).toEqual({
      kind: 'rateLimited',
      secondary: true,
      retryAt: Date.now() + 120_000,
    });
    await vi.advanceTimersByTimeAsync(119_999);
    expect(github.asked).toHaveLength(1);
    github.answer.delete(path);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(github.asked).toHaveLength(2);
    expect(last()?.problem).toBeNull();
    tab.close();
  });
});

/** What the tab read of `made`, pushed as #5's overview, and what it asked GitHub. */
async function fetched(made: ReturnType<typeof overview>, options?: { truncated?: boolean }) {
  const github = new FakeGithub();
  github.push('rozed-dev/e2e', 5, made, options);
  const opened = tabWith(github.client);
  opened.tab.update(info(), true, true);
  await settle();
  const blobs = github.paths().filter((path) => path.includes('/git/blobs/'));
  return { ...opened, github, blobs };
}

describe('fetching', () => {
  it('refuses an overview by its listing before any of its files comes', async () => {
    const text = artifactText(5);
    const many: Record<string, string> = { 'artifact.md': text };
    for (let at = 0; at < LIMITS.entries - 1; at++) many[`figures/f${at}.svg`] = `<svg>${at}</svg>`;
    const large = overview('large', { 'artifact.md': text }, [
      {
        path: 'figures/huge.png',
        mode: '100644',
        type: 'blob',
        sha: fakeId('huge'),
        size: LIMITS.commit,
      },
      { path: 'figures', mode: '040000', type: 'tree', sha: fakeId('figures') },
    ]);
    const long: Item[] = [
      {
        path: 'artifact.md',
        mode: '100644',
        type: 'blob',
        sha: fakeId('long'),
        size: ARTIFACT_READ + 1,
      },
    ];
    const cases = [
      // 501 files and folders: 499 figures, their folder and artifact.md.
      { made: overview('many', many), options: undefined },
      { made: large, options: undefined },
      { made: { ...overview('long', {}), items: long }, options: undefined },
      { made: overview('truncated', { 'artifact.md': text }), options: { truncated: true } },
    ];
    for (const { made, options } of cases) {
      const { tab, last, blobs } = await fetched(made, options);
      expect(last()).toMatchObject({ found: 'commit', overview: { id: made.commit, read: false } });
      expect(blobs).toEqual([]);
      // And none comes when asked for.
      expect(await tab.files(made.commit, ['artifact.md', 'figures/f1.svg'])).toEqual([
        { kind: 'refused' },
        { kind: 'refused' },
      ]);
      expect(blobs).toEqual([]);
      tab.close();
    }
  });

  it('lists only one past the most an overview may hold, with artifact.md wherever it is', async () => {
    const items: Item[] = Array.from({ length: 3 * LIMITS.entries }, (_, at) => ({
      path: `figures/f${String(at).padStart(4, '0')}.svg`,
      mode: '100644',
      type: 'blob',
      sha: fakeId(`f${at}`),
      size: 10,
    }));
    items.push({ path: 'artifact.md', mode: '100644', type: 'blob', sha: fakeId('a'), size: 10 });
    const { last, blobs, tab } = await fetched({ ...overview('wide', {}), items });
    const entries = last()?.overview?.entries ?? [];
    expect(entries).toHaveLength(LIMITS.entries + 2);
    expect(entries.at(-1)?.path).toBe('artifact.md');
    expect(blobs).toEqual([]);
    tab.close();
  });

  it("reads no artifact.md that isn't a file, and takes no overview without one", async () => {
    const link: Item[] = [
      { path: 'artifact.md', mode: '120000', type: 'blob', sha: fakeId('link'), size: 9 },
    ];
    for (const made of [
      overview('none', { 'figures/a.svg': '<svg/>' }),
      { ...overview('link', {}), items: link },
    ]) {
      const { last, blobs, tab } = await fetched(made);
      expect(last()?.overview).toMatchObject({ read: false });
      expect(blobs).toEqual([]);
      tab.close();
    }
  });

  it("refuses a file that doesn't hash to its ID as it arrives, and tries again", async () => {
    const made = overview('bad', { 'artifact.md': artifactText(5) });
    const github = new FakeGithub();
    github.push('rozed-dev/e2e', 5, made);
    const [id] = [...made.files.keys()];
    github.blobs.set(id ?? '', new TextEncoder().encode(artifactText(5).replace('It', 'He')));
    const { tab, last, blobs } = tabWith(github.client);
    tab.update(info(), true, true);
    await settle();
    expect(last()).toMatchObject({
      overview: null,
      problem: {
        kind: 'failed',
        message: 'GitHub sent a file of the overview that isn’t the one its ID names.',
      },
    });
    expect(blobs.has(id ?? '')).toBe(false);

    github.blobs.set(id ?? '', new TextEncoder().encode(artifactText(5)));
    await vi.advanceTimersByTimeAsync(5_000);
    await settle();
    expect(last()).toMatchObject({ overview: { id: made.commit, read: true }, problem: null });
    expect(blobs.has(id ?? '')).toBe(true);
    tab.close();
  });

  it("reads a kept file again from GitHub when its bytes aren't its ID's any more", async () => {
    const figure = '<svg viewBox="0 0 1 1"/>';
    const made = overview('kept', { 'artifact.md': artifactText(5), 'figures/a.svg': figure });
    const { tab, github, db } = await fetched(made);
    expect(await tab.files(made.commit, ['figures/a.svg'])).toMatchObject([{ kind: 'file' }]);
    const before = github.asked.length;
    db.prepare('UPDATE overview_blobs SET bytes = ? WHERE id = ?').run(
      new TextEncoder().encode('<svg/>'),
      idOf(figure),
    );
    const [answer] = await tab.files(made.commit, ['figures/a.svg']);
    expect(
      answer?.kind === 'file' ? new TextDecoder().decode(answer.bytes ?? undefined) : answer,
    ).toBe(figure);
    expect(github.paths().slice(before)).toEqual([`rozed-dev/e2e/git/blobs/${idOf(figure)}`]);
    tab.close();
  });

  it('answers each file as a reader would, reading only what an overview shows', async () => {
    const figure = '<svg viewBox="0 0 1 1"/>';
    const made = overview(
      'files',
      {
        'artifact.md': artifactText(5),
        'figures/a.svg': figure,
        'notes.txt': "not an overview's",
      },
      [
        { path: 'figures/link.svg', mode: '120000', type: 'blob', sha: fakeId('link'), size: 6 },
        {
          path: 'figures/big.png',
          mode: '100644',
          type: 'blob',
          sha: fakeId('big'),
          size: SIZE_ONLY + 1,
        },
        { path: 'figures/sub.svg', mode: '160000', type: 'commit', sha: fakeId('sub') },
        // A name GitHub wrote for bytes that weren't UTF-8.
        {
          path: 'figures/caf\uFFFD.svg',
          mode: '100644',
          type: 'blob',
          sha: idOf(figure),
          size: figure.length,
        },
      ],
    );
    const { tab, github, last } = await fetched(made);
    // A name GitHub mangled is only a stray entry: the text is still read.
    expect(last()?.overview?.read).toBe(true);
    const before = github.asked.length;
    expect(
      await tab.files(made.commit, [
        'figures/a.svg',
        'figures/missing.svg',
        'figures/link.svg',
        'figures/sub.svg',
        'figures/big.png',
        'notes.txt',
        'figures/caf\uFFFD.svg',
        'figures/a.svg',
      ]),
    ).toEqual([
      { kind: 'file', size: figure.length, bytes: new TextEncoder().encode(figure) },
      { kind: 'missing' },
      { kind: 'notFile', is: 'link' },
      { kind: 'notFile', is: 'submodule' },
      { kind: 'file', size: SIZE_ONLY + 1, bytes: null },
      { kind: 'refused' },
      { kind: 'refused' },
      { kind: 'file', size: figure.length, bytes: new TextEncoder().encode(figure) },
    ]);
    // Only the figure that's there and small enough was asked for, once.
    expect(github.paths().slice(before)).toEqual([`rozed-dev/e2e/git/blobs/${idOf(figure)}`]);
    tab.close();
  });

  it('shows what was kept at once, offline too, and its files from the table', async () => {
    const db = database();
    const made = overview('kept', { 'artifact.md': artifactText(5) });
    const online = new FakeGithub();
    online.push('rozed-dev/e2e', 5, made);
    const first = tabWith(online.client, db);
    first.tab.update(info(), true, true);
    await settle();
    first.tab.close();

    const offline = new FakeGithub();
    offline.answer.set('rozed-dev/e2e/git/matching-refs/lo/pr/5', () => {
      throw new TypeError('fetch failed');
    });
    const again = tabWith(offline.client, db);
    // Before GitHub is asked, from what was kept.
    again.tab.update(info({ head: undefined }), true, true);
    expect(again.last()).toMatchObject({ overview: { id: made.commit }, saved: true });
    again.tab.update(info(), true, true);
    await settle();
    expect(again.last()).toMatchObject({
      overview: { id: made.commit },
      saved: true,
      problem: { kind: 'offline' },
    });
    expect(await again.tab.files(made.commit, ['artifact.md'])).toMatchObject([
      { kind: 'file', size: artifactText(5).length },
    ]);
    expect(offline.paths()).toEqual(['rozed-dev/e2e/git/matching-refs/lo/pr/5']);

    // Once GitHub says the ref holds it, it isn't only what was kept.
    offline.answer.clear();
    offline.push('rozed-dev/e2e', 5, made);
    await vi.advanceTimersByTimeAsync(5_000);
    await settle();
    expect(again.last()).toMatchObject({
      overview: { id: made.commit },
      saved: false,
      problem: null,
    });
    expect(offline.paths().filter((path) => !path.includes('matching-refs'))).toEqual([]);
    again.tab.close();
  });

  it('serves the overview it kept to a tab opened again before it knows who it acts as, and reads the rest once it does', async () => {
    const db = database();
    const made = overview('kept', {
      'artifact.md': artifactText(5),
      'figures/later.svg': svg(2),
      'figures/never.svg': svg(3),
    });
    const github = new FakeGithub();
    github.push('rozed-dev/e2e', 5, made);
    const first = tabWith(github.client, db);
    first.tab.update(info(), true, true);
    await settle();
    first.tab.close();

    // Opened again, the tab shows what was kept while it works out its account.
    const again = tabWith(github.client, db);
    again.tab.update(info({ acting: undefined, head: undefined }), true, true);
    expect(again.last()).toMatchObject({ overview: { id: made.commit }, saved: true });
    const asked = github.paths().length;
    expect(await again.tab.files(made.commit, ['artifact.md'])).toMatchObject([
      { kind: 'file', size: artifactText(5).length },
    ]);
    // A figure it never read waits for the account, and is read as it once the tab knows it.
    let figure: unknown;
    void again.tab.files(made.commit, ['figures/later.svg']).then((files) => {
      figure = files;
    });
    await settle();
    expect(figure).toBeUndefined();
    expect(github.paths()).toHaveLength(asked);
    again.tab.update(info({ head: undefined }), true, true);
    await settle();
    expect(figure).toMatchObject([{ kind: 'file', size: svg(2).length }]);
    expect(github.paths()).toContain(`rozed-dev/e2e/git/blobs/${idOf(svg(2))}`);

    again.tab.close();

    // One still waiting as the tab closes is refused, as for a tab that's gone.
    const third = tabWith(github.client, db);
    third.tab.update(info({ acting: undefined, head: undefined }), true, true);
    const waiting = third.tab.files(made.commit, ['figures/never.svg']);
    third.tab.close();
    await expect(waiting).rejects.toMatchObject({ code: 'missing' });
    expect(github.paths()).not.toContain(`rozed-dev/e2e/git/blobs/${idOf(svg(3))}`);
  });
});

describe('the code', () => {
  it('says whether the code an overview names can be read, as the local copy comes', () => {
    const github = new FakeGithub();
    const { tab, sent } = tabWith(github.client);
    const ready = {
      kind: 'ready',
      head: fakeId('head'),
      base: fakeId('base'),
      mergeBase: null,
      folder: '/cache/e2e.git',
    };
    // Hidden, the tab reads nothing, and says only what changed.
    tab.update(info(), false, true);
    expect(sent.at(-1)?.code).toBe('waiting');
    tab.update(info({ local: { kind: 'fetching', progress: null, attempt: 1 } }), false, true);
    expect(sent).toHaveLength(1);
    tab.update(info({ local: { ...ready, kind: 'ready', offline: true } }), false, true);
    expect(sent.at(-1)?.code).toBe('offline');
    tab.update(info({ local: { ...ready, kind: 'ready', offline: false } }), false, true);
    expect(sent.at(-1)?.code).toBe('ready');
    tab.update(
      info({
        local: { kind: 'noGit', git: { status: 'missing', install: { commands: [], page: null } } },
      }),
      false,
      true,
    );
    expect(sent.at(-1)?.code).toBe('noGit');
    expect(sent).toHaveLength(4);
    expect(github.asked).toEqual([]);
    tab.close();
  });

  it('stops reading the code as the tab closes, and reads none after', async () => {
    const github = new FakeGithub();
    const { tab } = tabWith(github.client);
    let stopped = false;
    const reading = tab.readCode(
      'a',
      (signal) =>
        new Promise((resolve) => {
          signal.addEventListener('abort', () => {
            stopped = true;
            resolve({ kind: 'failed', why: 'unknown' });
          });
        }),
    );
    tab.close();
    await reading;
    expect(stopped).toBe(true);
    expect(() => tab.readCode('a', () => Promise.resolve({ kind: 'waiting' }))).toThrow(
      'There’s no pull request’s tab with that id.',
    );
  });
});

describe('copies', () => {
  const FORKED = { fork: { owner: 'contributor', name: 'e2e' }, forked: true };

  it("reads the repository's copy of a fork's overview once neither has one, as a copy", async () => {
    const github = new FakeGithub();
    const copy = overview('copy', { 'artifact.md': artifactText(5) });
    github.push('rozed-dev/e2e', 'refs/lo/kept/pr/5', copy);
    const { tab, last } = tabWith(github.client);
    tab.update(info({ head: FORKED }), true, true);
    await settle();
    expect(last()).toMatchObject({
      found: 'commit',
      overview: {
        id: copy.commit,
        source: 'kept',
        repository: { owner: 'rozed-dev', name: 'e2e' },
      },
    });
    expect(github.paths()).toEqual([
      'rozed-dev/e2e/git/matching-refs/lo/pr/5',
      'contributor/e2e/git/matching-refs/lo/pr/5',
      'rozed-dev/e2e/git/matching-refs/lo/kept/pr/5',
      `rozed-dev/e2e/git/trees/${copy.commit}?recursive=1`,
      `rozed-dev/e2e/git/blobs/${idOf(artifactText(5))}`,
      `rozed-dev/e2e/commits/${copy.commit}`,
    ]);
    // Asked again, each with its own ETag.
    const before = github.asked.length;
    await vi.advanceTimersByTimeAsync(FOREGROUND_EVERY);
    await settle();
    expect(github.asked.slice(before).map(({ etag }) => etag !== null)).toEqual([true, true, true]);
    tab.close();
  });

  it("shows the fork's own without waiting for the copy, asked for with it, or minding how that went", async () => {
    const github = new FakeGithub();
    const own = overview('own', { 'artifact.md': artifactText(5) });
    github.push('contributor/e2e', 5, own);
    const copy = Promise.withResolvers<Response>();
    github.answer.set('rozed-dev/e2e/git/matching-refs/lo/kept/pr/5', () => copy.promise);
    const { tab, last } = tabWith(github.client);
    tab.update(info({ head: FORKED }), true, true);
    await settle();
    expect(last()).toMatchObject({ overview: { id: own.commit, source: 'fork' }, problem: null });
    copy.resolve(Response.json({ message: 'Server Error' }, { status: 502 }));
    await settle();
    expect(last()).toMatchObject({ overview: { id: own.commit, source: 'fork' }, problem: null });
    tab.close();
  });

  it("holds a copy back while the fork can't say whether it has its own", async () => {
    const github = new FakeGithub();
    const copy = overview('copy', { 'artifact.md': artifactText(5) });
    github.push('rozed-dev/e2e', 'refs/lo/kept/pr/5', copy);
    const fork = Promise.withResolvers<Response>();
    github.answer.set('contributor/e2e/git/matching-refs/lo/pr/5', () => fork.promise);
    const { tab, last } = tabWith(github.client);
    tab.update(info({ head: FORKED }), true, true);
    await settle();
    expect(github.paths().slice(1)).toEqual([
      'contributor/e2e/git/matching-refs/lo/pr/5',
      'rozed-dev/e2e/git/matching-refs/lo/kept/pr/5',
    ]);
    expect(last()?.overview ?? null).toBeNull();
    fork.resolve(Response.json({ message: 'Server Error' }, { status: 502 }));
    await settle();
    expect(last()).toMatchObject({ overview: null, problem: { kind: 'failed' } });

    const own = overview('own', { 'artifact.md': artifactText(5, '## tl;dr\n\nIts own.\n') });
    github.answer.delete('contributor/e2e/git/matching-refs/lo/pr/5');
    github.push('contributor/e2e', 5, own);
    await vi.advanceTimersByTimeAsync(FOREGROUND_EVERY);
    await settle();
    expect(last()?.overview).toMatchObject({ id: own.commit, source: 'fork' });
    tab.close();
  });

  it("reads the copy of a fork GitHub no longer has, and never a copy for a repository's own", async () => {
    const github = new FakeGithub();
    const copy = overview('copy', { 'artifact.md': artifactText(5) });
    github.push('rozed-dev/e2e', 'refs/lo/kept/pr/5', copy);
    const gone = tabWith(github.client);
    gone.tab.update(info({ head: { fork: null, forked: true } }), true, true);
    await settle();
    expect(gone.last()?.overview).toMatchObject({ id: copy.commit, source: 'kept' });
    expect(github.paths().slice(0, 2)).toEqual([
      'rozed-dev/e2e/git/matching-refs/lo/pr/5',
      'rozed-dev/e2e/git/matching-refs/lo/kept/pr/5',
    ]);
    gone.tab.close();

    const own = new FakeGithub();
    own.push('rozed-dev/e2e', 'refs/lo/kept/pr/5', copy);
    const tab = tabWith(own.client);
    tab.tab.update(info(), true, true);
    await settle();
    expect(tab.last()).toMatchObject({ found: 'none', overview: null });
    expect(own.paths()).toEqual(['rozed-dev/e2e/git/matching-refs/lo/pr/5']);
    tab.tab.close();
  });

  it("takes the fork's overview, once found in the copy, as the same one, offering nothing", async () => {
    const github = new FakeGithub();
    const made = overview('same', { 'artifact.md': artifactText(5) });
    github.push('contributor/e2e', 5, made);
    const { tab, last, saved } = tabWith(github.client);
    tab.update(info({ head: FORKED }), true, true);
    await settle();
    expect(last()?.overview).toMatchObject({ source: 'fork' });
    // The fork goes, and the workflow had copied the same commit.
    github.remove('contributor/e2e', 5);
    github.push('rozed-dev/e2e', 'refs/lo/kept/pr/5', made);
    const before = github.asked.length;
    await vi.advanceTimersByTimeAsync(FOREGROUND_EVERY);
    await settle();
    expect(last()).toMatchObject({
      overview: { id: made.commit, source: 'kept', repository: { owner: 'rozed-dev' } },
      newer: null,
    });
    // Nothing of it is read again.
    expect(github.paths().slice(before)).toEqual([
      'rozed-dev/e2e/git/matching-refs/lo/pr/5',
      'contributor/e2e/git/matching-refs/lo/pr/5',
      'rozed-dev/e2e/git/matching-refs/lo/kept/pr/5',
    ]);
    expect(saved.get({ repository: 'rozed-dev/e2e', number: 5 })?.source).toBe('kept');
    tab.close();
  });

  it("keeps a closed pull request's overview's files when the cache needs room", async () => {
    const github = new FakeGithub();
    const text = artifactText(5, '## tl;dr\n\n:::figure figures/a.svg\nA figure.\n:::\n');
    const figure = svg(4);
    const made = overview('closed', { 'artifact.md': text, 'figures/a.svg': figure });
    github.push('rozed-dev/e2e', 5, made);
    const db = database();
    const { tab, saved } = tabWith(github.client, db);
    tab.update(info({ state: 'merged' }), true, true);
    await settle();
    await tab.files(made.commit, ['figures/a.svg']);
    const key = { repository: 'rozed-dev/e2e', number: 5 };
    expect(saved.get(key)).toBeDefined();

    // A cache with room for nothing more forgets what isn't held.
    const tight = new Blobs(db, { cap: 1 });
    const other = new TextEncoder().encode('another overview');
    expect(tight.put(idOf(other), other)).toBe(true);
    const more = new TextEncoder().encode('and another');
    tight.put(idOf(more), more);
    expect(tight.has(idOf(other))).toBe(false);
    expect(tight.has(idOf(text))).toBe(true);
    expect(tight.has(idOf(figure))).toBe(true);

    // Open again, its files go as any others do.
    tab.update(info({ state: 'open' }), true, true);
    tight.put(idOf(other), other);
    expect(tight.has(idOf(text))).toBe(false);
    expect(tight.has(idOf(figure))).toBe(false);
    tab.close();
  });

  it("counts a closed pull request's overview's files toward no cap, so they crowd out nothing", async () => {
    const github = new FakeGithub();
    const text = artifactText(5, '## tl;dr\n\nLong enough to be past the cap alone.\n');
    const made = overview('closed', { 'artifact.md': text });
    github.push('rozed-dev/e2e', 5, made);
    const db = database();
    const { tab } = tabWith(github.client, db);
    tab.update(info({ state: 'closed' }), true, true);
    await settle();

    // Room for these two, and not for the closed one's text besides.
    const other = new TextEncoder().encode('another overview');
    const more = new TextEncoder().encode('and another');
    const tight = new Blobs(db, { cap: other.length + more.length });
    expect(text.length).toBeGreaterThan(other.length + more.length);
    tight.put(idOf(other), other);
    // Used later than the other.
    vi.setSystemTime(Date.now() + 1000);
    tight.put(idOf(more), more);
    expect([tight.has(idOf(text)), tight.has(idOf(other)), tight.has(idOf(more))]).toEqual([
      true,
      true,
      true,
    ]);
    expect(tight.counted()).toBe(other.length + more.length);
    // Past the cap, the least used of the rest goes.
    const third = new TextEncoder().encode('a third');
    tight.put(idOf(third), third);
    expect([tight.has(idOf(other)), tight.has(idOf(more)), tight.has(idOf(third))]).toEqual([
      false,
      true,
      true,
    ]);
    tab.close();
  });

  it('says each read it made, and whether the tab was just shown', async () => {
    const github = new FakeGithub();
    github.push('rozed-dev/e2e', 5, overview('reads', { 'artifact.md': artifactText(5) }));
    const { tab, reads } = tabWith(github.client);
    tab.update(info(), true, true);
    await settle();
    expect(reads).toEqual([{ priority: 'foreground', shown: true }]);
    await vi.advanceTimersByTimeAsync(FOREGROUND_EVERY);
    await settle();
    expect(reads.at(-1)).toEqual({ priority: 'next', shown: false });
    tab.close();
  });

  it('says none while there’s no overview to show, or GitHub is out of reach, which it says', async () => {
    const github = new FakeGithub();
    const { tab, reads, failures } = tabWith(github.client);
    tab.update(info(), true, true);
    await settle();
    expect(reads).toEqual([]);
    github.push('rozed-dev/e2e', 5, overview('later', { 'artifact.md': artifactText(5) }));
    github.answer.set(
      'rozed-dev/e2e/git/matching-refs/lo/pr/5',
      () => new Response('{"message":"Server Error"}', { status: 500 }),
    );
    await vi.advanceTimersByTimeAsync(FOREGROUND_EVERY);
    await settle();
    expect(reads).toEqual([]);
    expect(failures).toEqual([expect.objectContaining({ kind: 'failed' })]);
    github.answer.delete('rozed-dev/e2e/git/matching-refs/lo/pr/5');
    await tab.retry();
    await settle();
    expect(reads).toEqual([{ priority: 'foreground', shown: true }]);
    tab.close();
  });
});

describe("a stack's overview", () => {
  it('is read as a pull request’s is, from its own refs, and kept by its id', async () => {
    const github = new FakeGithub();
    const made = overview('stack', { 'artifact.md': artifactText(5) });
    github.push('rozed-dev/e2e', 'refs/lo/kept/stack/12', made);
    const db = database();
    const stack: OverviewSubject = { kind: 'stack', id: 12 };
    const { tab, last, saved } = tabWith(github.client, db, stack);
    tab.update(
      info({ head: { fork: { owner: 'contributor', name: 'e2e' }, forked: true } }),
      true,
      true,
    );
    await settle();
    expect(last()).toMatchObject({
      ref: 'refs/lo/stack/12',
      found: 'commit',
      overview: { id: made.commit, source: 'kept' },
    });
    expect(github.paths().slice(0, 3)).toEqual([
      'rozed-dev/e2e/git/matching-refs/lo/stack/12',
      'contributor/e2e/git/matching-refs/lo/stack/12',
      'rozed-dev/e2e/git/matching-refs/lo/kept/stack/12',
    ]);
    expect(saved.get({ repository: 'rozed-dev/e2e', number: 12 })?.id).toBe(made.commit);
    // The pull request's own, #5, is kept apart.
    expect(new SavedRefs(db).get({ repository: 'rozed-dev/e2e', number: 12 })).toBeUndefined();
    expect(new SavedRefs(db).get({ repository: 'rozed-dev/e2e', number: 5 })).toBeUndefined();
    expect(tab.holds(made.commit)).toBe(true);
    tab.close();
  });
});
