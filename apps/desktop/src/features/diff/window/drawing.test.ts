// @vitest-environment jsdom
import { diffText, type FileDiff } from '@lo/diff';
import type { DiffEvents, DiffInit, DiffView, Probe, ThreadView, Viewport } from '@lo/ui/code';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { PullTab } from '../../tab/window/shared.ts';
import type { DiffState, FileVersions, Source, Start } from '../contract.ts';
import { draw, type Drawing, type DrawOptions, Pacer, type Place, samePlace } from './drawing.ts';
import { setThreader, threadsChanged } from './shared.ts';
import type { DrawnDiff, ThreadCounts } from './threads.ts';
import { Loader, type LoaderWork } from './loader.ts';
import { followLabel } from './moved.ts';
import { drawnFor, onLines, revealWhenDrawn } from './tabs.ts';
import { wantedIn, wantThread } from './wanted.ts';

/** What the stand-in view was told, in order, and the files it says are on screen. */
const told: string[] = [];
let onScreen: string[] = [];
/** The whole lines the stand-in view was told wait for files that stay as they are. */
const waits: string[] = [];
/** Where the stand-in view's cursor went and what it scrolled to, and its headers, in order. */
const moved: string[] = [];
const headers: string[] = [];
/** The tags on each header the stand-in view was given that has any, in order. */
const tagged: string[] = [];
/** What the stand-in view had last moved to each time it was given focus. */
const focused: string[] = [];
/** The threads the stand-in view was given, and what each header counts of them, in order. */
const threadsTold: string[] = [];
const counted: string[] = [];
/** The files the stand-in view was made with whose lines were still coming. */
let madeComing: string[] = [];
/** The files of the stand-in view last made that are closed in it. */
let closed = new Set<string>();
/** How many moves the stand-in view was given each time. */
const movesTold: number[] = [];
/** Whether the stand-in view was told that more files are to come than it has, last. */
let partial: boolean | undefined;
/** What's at the top of the stand-in's screen. */
const HEADER_ON_TOP: Viewport = { at: { kind: 'header', file: 'd0', side: 'new' }, offset: 0 };
let onTop = HEADER_ON_TOP;
/** Where the line of the comment box focus is in is on the stand-in's screen. */
let written: Viewport | undefined;
/** How far down the page each file's header is drawn, by its id. */
const tops = new Map<string, number>();
/** How tall the stand-in's headers are, in pixels. */
const HEADER = 38;
/** What a file taking its lines does to the page, as one that grows moves the headers below it. */
let tookLines: ((id: string) => void) | undefined;
/** Whether a file's new lines draw in the rows it has, which swaps a file on screen in place. */
let keeps = false;
/** What the stand-in view last made tells of the reader. */
let events: DiffEvents | undefined;
/** Each diff's name, to say which one the view was given. */
const names = new WeakMap<FileDiff, string>();

vi.mock('@lo/ui/code', () => ({
  createDiffView: (
    _parent: HTMLElement,
    init: DiffInit,
    on: DiffEvents,
  ): Partial<Omit<DiffView, 'probe'>> & {
    probe: Pick<Probe, 'spotTop' | 'spotBottom'>;
  } => {
    events = on;
    madeComing = init.files.flatMap(({ id, coming }) => (coming ? [id] : []));
    closed = new Set(init.files.flatMap(({ id, collapsed }) => (collapsed ? [id] : [])));
    const opened = { lines: [], whole: false };
    return {
      left: () => ({
        files: new Map(init.files.map(({ id }) => [id, { closed: closed.has(id), opened }])),
        threads: new Map(),
        pinned: undefined,
      }),
      goOn: () => undefined,
      viewport: () => onTop,
      writing: () => written,
      emptyUnder: () => 40,
      scrollTo: (viewport, empty) => {
        const { at } = viewport;
        const most = empty === undefined ? '' : `, ${empty} empty`;
        moved.push(
          `scroll ${at.kind === 'header' ? at.file : at.at.file} ${viewport.offset}${most}`,
        );
        return true;
      },
      // A change made with the page kept where it is, which the stand-in has none of.
      keepStill: (change) => change(),
      probe: {
        spotTop: (spot) => (spot.kind === 'header' ? tops.get(spot.file) : undefined),
        spotBottom: (spot) => {
          const top = spot.kind === 'header' ? tops.get(spot.file) : undefined;
          return top === undefined ? undefined : top + HEADER;
        },
      },
      fold: (_at, how) => void told.push(`fold ${how}`),
      uncover: ({ file, line }) => void told.push(`uncover ${file} ${line}`),
      filesOnScreen: () => onScreen,
      keysFile: () => onScreen[0] ?? 'd0',
      // As a swap that adds a row would, unless the test says otherwise.
      keepsShape: () => keeps,
      setWaiting: (id, lines, diff) =>
        void waits.push(`${id} ${lines.new.join(' ')} ${names.get(diff) ?? ''}`),
      keyState: () => ({ mode: 'normal', pending: false, target: { kind: 'none' } }),
      setLines: (files) => {
        for (const { id, lines, diff, tokens } of files) {
          told.push(`lines ${id} ${lines.new.join(' ')} ${diff ? (names.get(diff) ?? '') : ''}`);
          if (tokens?.new) told.push(`tokens ${id} new`);
          tookLines?.(id);
        }
      },
      setSkip: (id, skip) => void told.push(`skip ${id} ${skip}`),
      setDiff: (id, diff) => void told.push(`diff ${id} ${names.get(diff) ?? ''}`),
      setTokens: (id, side) => void told.push(`tokens ${id} ${side}`),
      setCollapsed: (id, collapsed) => {
        told.push(`collapsed ${id} ${String(collapsed)}`);
        if (collapsed) closed.add(id);
        else closed.delete(id);
      },
      setHeader: (id, header) => {
        headers.push(`${id} ${header.viewed ?? 'none'}`);
        if (header.tags) tagged.push(`${id} ${header.tags.join(', ')}`);
        const threads = header.threads;
        counted.push(`${id} ${threads ? `${threads.unresolved} of ${threads.total}` : 'none'}`);
      },
      setThreads: (threads, _render, options) => {
        const described = threads.map(({ id, at }) =>
          'line' in at ? `${id} ${at.file} ${at.side} ${at.line}` : `${id} ${at.file}`,
        );
        threadsTold.push(`${described.join(', ')}${options?.now ? ' now' : ''}`);
      },
      setThreadsMode: () => undefined,
      setMoves: (moves) => void movesTold.push(moves.length),
      setPartial: (now) => void (partial = now),
      loadFailed: (id) => void told.push(`failed ${id}`),
      focus: () => void focused.push(moved.at(-1) ?? ''),
      openThread: () => true,
      showThread: (id) => {
        moved.push(`show ${id}`);
        return true;
      },
      walkFrom: (id) => void moved.push(`walk from ${id}`),
      reveal: (target) => {
        moved.push(`reveal ${target.kind === 'file' ? target.file : target.kind}`);
        // The view says so of any jump, whoever asked for it.
        on.strayed?.('jump');
        return true;
      },
      revealAtTop: (target) => {
        moved.push(`top ${target.kind === 'file' ? target.file : target.kind}`);
        return true;
      },
      otherEnd: () => undefined,
      setVimKeys: () => undefined,
      destroy: () => undefined,
    };
  },
}));

vi.mock('../../../window/commands/registry.ts', () => ({
  registry: () => ({
    vimKeys: () => [],
    history: { record: () => undefined, register: () => () => undefined },
    subscribe: () => () => undefined,
  }),
  focusAgain: (_root: Element, focus: () => void) => focus(),
  setMiddle: () => () => undefined,
}));

vi.mock('../../../window/commands/menus.tsx', () => ({ openMenu: () => undefined }));

vi.mock('./main.ts', () => ({
  main: () => ({ drawn: () => Promise.resolve() }),
  diffJobs: () => ({}),
}));

const HEAD = 'a'.repeat(40);
const START = 'b'.repeat(40);
const NEXT = 'c'.repeat(40);
const TAB: PullTab = { kind: 'pull', id: 't1', owner: 'o', repo: 'r', number: 1 };

function versions(start: Start, path = 'src/a.ts'): FileVersions {
  return {
    path: { text: path },
    previous: null,
    change: 'modified',
    additions: 1,
    deletions: 1,
    old: { blob: 'c'.repeat(40), size: 10 },
    new: { blob: 'd'.repeat(40), size: 10 },
    start,
    generated: start === 'collapsed' ? 'attribute' : null,
    large: null,
    submodule: null,
    reach: 0,
    conflicted: false,
    since: null,
  };
}

function state(start: Start, from: Source, paths = ['src/a.ts']): DiffState {
  return {
    id: TAB.id,
    at: HEAD,
    comparison: null,
    compareFrom: null,
    since: null,
    waiting: null,
    from,
    files: paths.map((path) => versions(start, path)),
    start: null,
    partial: false,
    uncompared: false,
    problem: null,
  };
}

/** `src/a.ts`, shown, and `src/b.ts`, starting out as `start` says. */
function aAndB(start: Start): FileVersions[] {
  return [versions('shown', 'src/a.ts'), versions(start, 'src/b.ts')];
}

/** Five files, the first on screen as the tests that use them start. */
const FIVE = ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts', 'src/e.ts'];

/**
 * The work behind a loader: GitHub's lines say `github`, the local copy's `local`, and each diff
 * is named by whether whitespace showed.
 */
const work: LoaderWork = {
  texts: ({ from, files }) =>
    Promise.resolve(files.map(() => ({ kind: 'texts', old: 'x\n', new: `${from}\n` }))),
  files: (input) =>
    Promise.resolve(
      input.files.map((file) => {
        const diff = diffText('x\n', file.kind === 'texts' ? (file.new ?? '') : '');
        names.set(diff, input.whitespace ? 'shown' : 'hidden');
        return { ok: true, diff, tokens: {}, changes: { deleted: [], added: [] } };
      }),
    ),
  moves: () => Promise.resolve([]),
  highlight: ({ files }) =>
    Promise.resolve(highlighting ? files.map(() => ({ new: Uint32Array.from([0, 1, 1]) })) : []),
  order: () => [],
  writing: () => false,
  log: () => undefined,
};

/** `work`, whose files come with their highlighting once the view is drawn, as Lo's do. */
const colored: LoaderWork = {
  ...work,
  files: (input) =>
    Promise.resolve(
      input.files.map((file) => {
        const diff = diffText('x\n', file.kind === 'texts' ? (file.new ?? '') : '');
        names.set(diff, input.whitespace ? 'shown' : 'hidden');
        const tokens = input.highlight ? { new: Uint32Array.from([0, 1, 1]) } : {};
        return { ok: true, diff, tokens, changes: { deleted: [], added: [] } };
      }),
    ),
};

/** Lets the loader's and the drawing's work run, a frame at a time. */
async function frames(count = 8): Promise<void> {
  for (let at = 0; at < count; at++) await new Promise((resolve) => setTimeout(resolve, 20));
}

/** Lets the loader's and the drawing's work run until `done`, a frame at a time, 2 s at most. */
async function waitFor(done: () => boolean): Promise<void> {
  for (let at = 0; at < 100 && !done(); at++) await frames(1);
}

let drawing: Drawing | undefined;
/** Whether highlighting answers: off, as when it's dropped before it comes. */
let highlighting = true;

/**
 * Draws GitHub's diff of the tab's one file, and has the local copy's list follow, in which it
 * starts out closed, as generated: its lines come while the reader is on it.
 */
async function swapUnderReader(): Promise<Loader> {
  const loader = await drawnGithub(work, ['src/a.ts']);
  told.length = 0;
  loader.take(state('collapsed', 'local'));
  await frames();
  return loader;
}

/** Draws GitHub's diff of files at `paths`, with `work`, as the diff's component does. */
async function drawnGithub(
  given: LoaderWork,
  paths: readonly string[],
  before?: Place,
): Promise<Loader> {
  const loader = new Loader(given);
  loader.setWhitespace(true);
  loader.take(state('shown', 'github', [...paths]));
  await frames();
  drawing = drawReady(loader, before);
  // As the diff's component does: each new list goes to the drawing.
  loader.subscribe(() => drawing?.update(loader.snapshot().ready?.entries ?? []));
  return loader;
}

/** Draws what `loader` has ready, where the reader was in the diff `before` it, if they were. */
function drawReady(loader: Loader, before?: Place, more: Partial<DrawOptions> = {}): Drawing {
  const { ready } = loader.snapshot();
  if (!ready) throw new Error('The diff isn’t ready');
  return draw({
    parent: document.body.appendChild(document.createElement('div')),
    tab: TAB,
    loader,
    entries: ready.entries,
    at: HEAD,
    comparison: null,
    compareFrom: null,
    layout: 'split',
    tight: 'inline',
    nonce: '',
    packaged: true,
    shown: true,
    before,
    marks: { byPath: new Map(), count: undefined },
    ...more,
  });
}

/**
 * What the stand-in view was told in each frame from here on, its headers too, until `stop`: a
 * frame's share of the drawing's work each, as each share runs just after a frame.
 */
function byFrame(): { stop: () => Promise<string[][]> } {
  const seen: string[][] = [];
  let toldAt = told.length;
  let headersAt = headers.length;
  const each = () => {
    seen.push([...told.slice(toldAt), ...headers.slice(headersAt).map((one) => `header ${one}`)]);
    toldAt = told.length;
    headersAt = headers.length;
    frame = requestAnimationFrame(each);
  };
  let frame = requestAnimationFrame(each);
  return {
    // Once the frame after the last share, which says what it did.
    stop: async () => {
      await frames(2);
      cancelAnimationFrame(frame);
      return seen;
    },
  };
}

beforeEach(() => {
  told.length = 0;
  waits.length = 0;
  moved.length = 0;
  focused.length = 0;
  headers.length = 0;
  tagged.length = 0;
  movesTold.length = 0;
  partial = undefined;
  tops.clear();
  tookLines = undefined;
  keeps = false;
  onTop = HEADER_ON_TOP;
  onScreen = ['d0'];
  highlighting = true;
});

afterEach(() => {
  drawing?.stop();
  drawing = undefined;
  document.body.replaceChildren();
});

describe('the pacer', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs a task that changes a lot of what’s drawn with a frame’s share to itself', async () => {
    vi.useFakeTimers();
    const pacer = new Pacer();
    /** The tasks each frame's share ran, by when it ran. */
    const shares = new Map<number, string[]>();
    const task = (name: string) => () => {
      const now = performance.now();
      shares.set(now, [...(shares.get(now) ?? []), name]);
    };
    pacer.run(task('colors'));
    pacer.alone(task('lines'));
    pacer.run(task('diff'));
    pacer.run(task('moves'));
    pacer.alone(task('more lines'));
    await vi.advanceTimersByTimeAsync(200);
    expect([...shares.values()]).toEqual([
      ['colors'],
      ['lines'],
      ['diff', 'moves'],
      ['more lines'],
    ]);
  });
});

describe('the local copy’s files swapped in place', () => {
  it('go in together, one on screen among them, each with its colors', async () => {
    // The file on screen draws its new lines in the rows it has, so it isn't held.
    keeps = true;
    const loader = await drawnGithub(colored, FIVE);
    await frames();
    told.length = 0;
    const watched = byFrame();
    loader.take(state('shown', 'local', FIVE));
    await waitFor(() => told.length > 0);
    const seen = await watched.stop();
    expect(seen.filter((share) => share.length > 0)).toEqual([
      ['d0', 'd1', 'd2', 'd3', 'd4'].flatMap((id) => [
        `lines ${id} local shown`,
        `tokens ${id} new`,
      ]),
    ]);
  });

  it('wait while an input method has a word half written in a box, however many it writes', async () => {
    keeps = true;
    const loader = await drawnGithub(work, FIVE);
    await frames();
    told.length = 0;
    const box = document.createElement('div');
    document.body.lastElementChild!.append(box);
    const says = (type: string) => box.dispatchEvent(new Event(type, { bubbles: true }));
    says('compositionstart');
    loader.take(state('shown', 'local', FIVE));
    await frames();
    // The next word starts in the keystroke that ends the first.
    says('compositionend');
    says('compositionstart');
    await frames();
    expect(told).toEqual([]);
    says('compositionend');
    await waitFor(() => told.some((each) => each.startsWith('lines ')));
  });

  it('take a frame’s share of their own past what one takes in lines', async () => {
    highlighting = false;
    const long = Array.from({ length: 6_000 }, (_, index) => `line ${index}`).join('\n');
    const loader = await drawnGithub(
      {
        ...work,
        texts: ({ files }) =>
          Promise.resolve(files.map(() => ({ kind: 'texts', old: 'x\n', new: long }))),
        // Only how many lines there are matters here, not what's found to differ in them.
        files: (input, signal) => {
          const files = input.files.map(
            ({ path }) => ({ kind: 'texts', path, old: 'x\n', new: 'y\n' }) as const,
          );
          return work.files({ ...input, files }, signal);
        },
      },
      FIVE.slice(0, 3),
    );
    onScreen = [];
    await frames();
    told.length = 0;
    const watched = byFrame();
    loader.take(state('shown', 'local', FIVE.slice(0, 3)));
    await waitFor(() => told.length >= 3);
    const seen = await watched.stop();
    expect(
      seen.flatMap((share) => (share.length > 0 ? [share.map((each) => each.slice(0, 8))] : [])),
    ).toEqual([['lines d0'], ['lines d1'], ['lines d2']]);
  });

  it('come in a frame’s share each once they’re off screen, after the work queued before', async () => {
    const loader = await drawnGithub(work, FIVE);
    await frames();
    const ready = loader.snapshot().ready;
    if (!ready) throw new Error('GitHub’s diff isn’t ready');
    onScreen = [];
    told.length = 0;
    const watched = byFrame();
    // Every file now starts out closed, as generated, which changes its header too: the headers
    // are queued first, then the files closed a file a share.
    drawing?.update(
      ready.entries.map((entry) => ({
        ...entry,
        versions: versions('collapsed', entry.versions.path.text),
      })),
    );
    await waitFor(() => told.filter((each) => each.startsWith('collapsed ')).length >= 5);
    const seen = await watched.stop();
    const closing = seen.filter((share) => share.some((each) => each.startsWith('collapsed ')));
    expect(closing.map((share) => share.join(', '))).toEqual(
      ['d0', 'd1', 'd2', 'd3', 'd4'].map((id) => `collapsed ${id} true`),
    );
  });
});

describe('files whose lines come after the view is drawn', () => {
  /** More files than the first screen's, and what's held back of the last two. */
  const MANY = Array.from({ length: 14 }, (_, index) => `src/${index}.ts`);

  /** Draws GitHub's diff of {@link MANY}, the last two still coming, and what lets them come. */
  async function drawnFirst(): Promise<{ loader: Loader; come: () => void }> {
    const rest = Promise.withResolvers<void>();
    const loader = await drawnGithub(
      {
        ...work,
        async files(input, signal) {
          if (input.highlight) await rest.promise;
          return work.files(input, signal);
        },
      },
      MANY,
    );
    expect(madeComing).toEqual(['d12', 'd13']);
    told.length = 0;
    return { loader, come: () => rest.resolve() };
  }

  it('take them at once, though the reader is looking at one, and say so', async () => {
    const { come } = await drawnFirst();
    const said: string[] = [];
    const stop = onLines((tab) => said.push(tab));
    onScreen = ['d12'];
    expect(drawnFor(TAB.id)?.awaits('d12')).toBe(true);
    expect(drawnFor(TAB.id)?.awaits('d0')).toBe(false);
    come();
    await waitFor(() => told.length >= 4);
    await frames();
    stop();
    // Their colors come with them, or after, and once either way.
    expect(told.toSorted()).toEqual([
      'lines d12 github shown',
      'lines d13 github shown',
      'tokens d12 new',
      'tokens d13 new',
    ]);
    expect(drawnFor(TAB.id)?.awaits('d12')).toBe(false);
    expect(new Set(said)).toEqual(new Set([TAB.id]));
  });

  it('go into the view drawn in place of the first, which stops once that one is drawn', async () => {
    const { loader, come } = await drawnFirst();
    const first = drawing;
    drawing = drawReady(loader);
    first?.stop();
    come();
    await waitFor(() => linesOf('d13').length > 0);
    await frames();
    expect(linesOf('d12')).toEqual(['lines d12 github shown']);
    expect(linesOf('d13')).toEqual(['lines d13 github shown']);
  });

  it('close and open meanwhile, and say so where the local copy shows none of their lines', async () => {
    const { loader, come } = await drawnFirst();
    drawnFor(TAB.id)?.viewedHere('d12', true, undefined);
    expect(told).toEqual(['collapsed d12 true']);
    loader.take({
      ...state('shown', 'local'),
      files: MANY.map((path, index) => versions(index === 13 ? 'binary' : 'shown', path)),
    });
    come();
    await waitFor(() => told.some((each) => each.startsWith('lines d12')));
    expect(told).toContain('skip d13 binary');
    expect(linesOf('d13')).toEqual([]);
  });
});

/** Whether each file's threads are placed as it shows from where the reader left off. */
function placedSince(): boolean[] | undefined {
  return drawnFor(TAB.id)
    ?.threaded?.()
    .files.map(({ since }) => since);
}

describe('a file that comes to show from where the reader left off', () => {
  it('says so, and has its threads placed so, once the lines from there are in', async () => {
    const texts = Promise.withResolvers<void>();
    const loader = await drawnGithub(
      {
        ...work,
        async texts(input) {
          if (input.since !== null) await texts.promise;
          return work.texts(input);
        },
      },
      ['src/a.ts', 'src/b.ts'],
    );
    loader.take({ ...state('shown', 'local'), files: aAndB('shown') });
    await waitFor(() => linesOf('d1').length > 0);

    const [a, b] = aAndB('shown');
    const files = [a!, { ...b!, since: { label: 'r1', why: 'viewed' as const } }];
    loader.take({ ...state('shown', 'local'), files, since: 'since:1' });
    await frames();
    // Its whole diff is under its header still.
    expect(tagged).toEqual([]);
    expect(placedSince()).toEqual([false, false]);

    texts.resolve();
    await waitFor(() => tagged.length > 0);
    expect(linesOf('d1')).toHaveLength(2);
    expect(tagged).toEqual(['d1 since r1']);
    expect(placedSince()).toEqual([false, true]);
  });
});

it('has the view say more files are to come where GitHub listed some, until the local copy’s take their place', async () => {
  const loader = new Loader(work);
  loader.setWhitespace(true);
  loader.take({ ...state('shown', 'github'), partial: true });
  await frames();
  drawing = drawReady(loader);
  expect(partial).toBe(true);
  loader.take(state('shown', 'local'));
  await frames();
  expect(partial).toBe(false);
});

describe('moved code found once the view is drawn', () => {
  it('waits at a file on screen until the reader moves, which hides what its label moves', async () => {
    const { found } = await drawnLooking();
    expect(drawnFor(TAB.id)?.movesOn(MOVED)).toBe('looking');
    found();
    await frames();
    expect(movesTold).toEqual([0]);
    expect(drawnFor(TAB.id)?.movesOn(MOVED)).toBe('found');
    expect(drawnFor(TAB.id)?.movesOn({ ...MOVED, line: 2 })).toBeUndefined();

    // Lines that come in above scroll the page, with the same line at the top.
    document.body.firstElementChild?.dispatchEvent(new Event('scroll'));
    await frames(15);
    expect(movesTold).toEqual([0]);

    // A key, the wheel or a jump: whatever scrolls it.
    onTop = { ...HEADER_ON_TOP, offset: 40 };
    document.body.firstElementChild?.dispatchEvent(new Event('scroll'));
    await frames();
    expect(movesTold).toEqual([0, 1]);
  });

  it('shows where it waits as the reader asks for it there', async () => {
    const { found } = await drawnLooking();
    found();
    await frames();
    expect(movesTold).toEqual([0]);
    drawnFor(TAB.id)?.showMovesOn(MOVED);
    expect(movesTold).toEqual([0, 1]);
  });
});

/** Moved code: the first line of the first file, on screen, now that of the last, still coming. */
const MOVED = { file: 'd0', side: 'old', line: 1 } as const;

/** The first line of the file at `file` in main's list, as an end of moved code. */
function endIn(file: number) {
  return { file, path: '', first: 1, last: 1 };
}

/** Draws 13 files, whose moved code is looked for until it's `found`. */
async function drawnLooking(): Promise<{ found: () => void }> {
  const found = Promise.withResolvers<void>();
  let looks = 0;
  await drawnGithub(
    {
      ...work,
      async moves() {
        looks += 1;
        if (looks === 1) return [];
        await found.promise;
        return [{ from: endIn(0), to: endIn(12), edits: [], words: { old: [], new: [] } }];
      },
    },
    Array.from({ length: 13 }, (_, index) => `src/${index}.ts`),
  );
  return { found: () => found.resolve() };
}

describe('the line at the top of the screen', () => {
  it('stays shown as a change comes from the background, which opens no fold beside it', async () => {
    keeps = true;
    const loader = await drawnGithub(work, ['src/a.ts']);
    onTop = { at: { kind: 'line', at: { file: 'd0', side: 'new', line: 4 } }, offset: 6 };
    told.length = 0;
    loader.take(state('shown', 'local'));
    await waitFor(() => told.includes('uncover d0 4'));
    expect(told).toContain('lines d0 local shown');
    expect(told.filter((each) => each.startsWith('fold'))).toEqual([]);
  });
});

describe('the comment box being written in', () => {
  it('has its line put back where it was in the next view, wherever the cursor is, and otherwise what was at the top', async () => {
    const loader = await drawnGithub(work, ['src/a.ts', 'src/b.ts']);
    written = { at: { kind: 'header', file: 'd1', side: 'new' }, offset: -200 };
    const writing = drawing?.place();
    written = undefined;
    const reading = drawing!.place();
    const cursorAt = { at: { kind: 'header', file: 'd1', side: 'new' }, offset: -90 } as const;
    moved.length = 0;
    // One kept by an older Lo doesn't say how full the screen was.
    const kept = { ...reading, empty: undefined };
    for (const place of [writing, { ...reading, cursorAt }, reading, kept]) {
      drawing?.stop();
      drawing = drawReady(loader, place);
    }
    expect(moved.filter((each) => each.startsWith('scroll'))).toEqual([
      // Each says how empty the screen may be, as what's put back does, and a jump doesn't.
      'scroll d1 -200, Infinity empty',
      // As full a screen as it was, whatever's left under it.
      'scroll d1 -90, 40 empty',
      'scroll d0 0, 40 empty',
      'scroll d0 0, Infinity empty',
    ]);
  });
});

describe('a file under the reader that starts out otherwise in the local copy', () => {
  it('keeps GitHub’s lines and diff while it’s held, and takes the latest once it’s let go', async () => {
    const loader = await swapUnderReader();
    expect(told).toEqual([]);

    // Whitespace hidden meanwhile: the local copy's new diff waits with its lines.
    loader.setWhitespace(false);
    await frames();
    expect(told).toEqual([]);

    // The reader opens or closes it: the latest comes in.
    drawnFor(TAB.id)?.acted('d0');
    await frames();
    expect(told[0]).toBe('lines d0 local hidden');
  });

  it('gives the view the lines its folds open to, and what’s found by them, but not a patch that leaves some out as well', async () => {
    const patched: LoaderWork = {
      ...work,
      files: async (input, signal) => {
        const gaps = [{ side: 'new' as const, from: 1, to: 1 }];
        const files = await work.files(input, signal);
        const local = input.files.some((file) => file.kind === 'texts' && file.new === 'local\n');
        return local ? files : files.map((file) => ({ ...file, gaps }));
      },
    };
    const loader = await drawnGithub(patched, ['src/a.ts']);
    told.length = 0;
    // GitHub's list again, from where the reader left off, with another patch of the file.
    const files = [{ ...versions('shown'), additions: 2 }];
    loader.take({ ...state('shown', 'github'), files, since: 'since:1' });
    await waitFor(() => loader.shown('d0')?.versions.additions === 2);
    expect(loader.shown('d0')).toMatchObject({ versions: { additions: 2 }, gaps: [{ to: 1 }] });
    await frames();
    expect(waits).toEqual([]);
    const made = drawing!;
    expect(made.linesOf('d0')).toBe(made.shownAs('d0'));

    loader.take(state('shown', 'local'));
    await waitFor(() => waits.length > 0);
    expect(waits).toEqual(['d0 local shown']);
    expect(made.shownAs('d0')?.from).toBe('github');
    expect(made.linesOf('d0')?.from).toBe('local');
    // They're all it's given: the file stays as it was.
    expect(told).toEqual([]);

    // Shown from where the reader left off, its older lines are others.
    const since = { label: 'r1', why: 'viewed' as const };
    const again = [{ ...versions('shown'), since }];
    loader.take({ ...state('shown', 'local'), files: again, since: 'since:1' });
    await waitFor(() => loader.shown('d0')?.versions.since === since);
    expect(made.linesOf('d0')).toBe(made.shownAs('d0'));
  });

  it('is numbered as GitHub’s patch has it until the local copy’s lines are drawn', async () => {
    const texts = Promise.withResolvers<undefined>();
    const later: LoaderWork = {
      ...work,
      texts: async (input) => {
        if (input.from === 'local') await texts.promise;
        return work.texts(input);
      },
    };
    const loader = await drawnGithub(later, ['src/a.ts']);
    const drawn = () => {
      const shown = drawnFor(TAB.id);
      return { start: shown?.threaded?.().start, from: shown?.shownAs?.('d0')?.from };
    };
    // Its files are listed, their lines on their way.
    loader.take({ ...state('shown', 'local'), start: START });
    await frames();
    expect(drawn()).toEqual({ start: null, from: 'github' });
    // They've come, and the reader is looking at the file.
    texts.resolve(undefined);
    await frames();
    expect(drawn()).toEqual({ start: null, from: 'github' });
    drawnFor(TAB.id)?.acted('d0');
    expect(drawn()).toEqual({ start: START, from: 'local' });
  });

  it('comes in once it’s off screen and the reader has stopped scrolling', async () => {
    await swapUnderReader();
    expect(told).toEqual([]);

    // Scrolled away, with no cursor or top file to say so.
    onScreen = [];
    document.body.firstElementChild?.dispatchEvent(new Event('scroll'));
    await frames(15);
    expect(told).toContain('lines d0 local shown');
    expect(told).toContain('collapsed d0 true');
  });

  it('asks for its colors again when it’s let go without them', async () => {
    highlighting = false;
    await swapUnderReader();
    expect(told).toEqual([]);

    highlighting = true;
    drawnFor(TAB.id)?.acted('d0');
    await frames();
    expect(told).toContain('tokens d0 new');
  });
});

describe('a file the reader acts on', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('takes its new lines waiting their turn at once, so the key acts on them', async () => {
    highlighting = false;
    const loader = await drawnGithub(work, FIVE);
    await frames();
    // Frames come only as the test runs them: until then, each file's turn waits.
    const waiting: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      waiting.push(callback),
    );
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    // The reader is on the last file, whose new lines don't draw in the rows it has.
    onScreen = ['d4'];
    told.length = 0;
    loader.take(state('shown', 'local', FIVE));
    await waitFor(() => loader.shown('d4')?.from === 'local');
    expect(told).toEqual([]);

    // A key on it, as `zR`: its lines come in first.
    drawnFor(TAB.id)?.acted('d4');
    expect(told).toEqual(['lines d4 local shown']);

    // The other files take their turns, and its own has nothing left to do.
    while (waiting.length > 0) {
      waiting.shift()?.(performance.now());
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(told.filter((each) => each.startsWith('lines '))).toEqual([
      'lines d4 local shown',
      'lines d3 local shown',
      'lines d2 local shown',
      'lines d1 local shown',
      'lines d0 local shown',
    ]);
  });

  it('takes them first when the reader goes into it, as from moved code', async () => {
    highlighting = false;
    const loader = await drawnGithub(work, FIVE);
    await frames();
    const waiting: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      waiting.push(callback),
    );
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    onScreen = ['d4'];
    told.length = 0;
    loader.take(state('shown', 'local', FIVE));
    await waitFor(() => loader.shown('d4')?.from === 'local');
    expect(told).toEqual([]);

    drawnFor(TAB.id)?.enter('d4');
    expect(told).toEqual(['lines d4 local shown']);
  });

  it('kept out, takes the lines that came for it at once when the reader goes into it', async () => {
    const loader = await drawKeptOut();
    // The reader is on it, so its lines wait for it to go off screen.
    onScreen = ['d1'];
    await takeLocal(loader);
    expect(linesOf('d1')).toEqual([]);

    drawnFor(TAB.id)?.enter('d1');
    expect(linesOf('d1')).toEqual(['lines d1 local shown']);
  });

  it('kept out and marked viewed here, stays out as its lines come, until the reader goes into it', async () => {
    const loader = await drawKeptOut();
    drawnFor(TAB.id)?.viewedHere('d1', true, undefined);
    // Off screen, though nothing on screen waits for it to go: how it shows is the reader's.
    await takeLocal(loader);
    expect(linesOf('d1')).toEqual([]);

    drawnFor(TAB.id)?.enter('d1');
    expect(linesOf('d1')).toEqual(['lines d1 local shown']);
  });

  it('kept out and viewed, opens as the reader goes into it, and a new list leaves it open', async () => {
    const loader = await drawKeptOut();
    drawing?.setMarks(marksOf([['src/b.ts', 'viewed']]));
    // The reader is on it, so its lines wait for it to go off screen.
    onScreen = ['d1'];
    await takeLocal(loader);
    expect(linesOf('d1')).toEqual([]);

    // A moved label's click into it.
    followLabel(drawnFor(TAB.id)!, { file: 'd1', side: 'new', line: 1 }, () => {});
    expect(linesOf('d1')).toEqual(['lines d1 local shown']);
    expect(told.filter((each) => each.startsWith('collapsed d1')).at(-1)).toBe(
      'collapsed d1 false',
    );

    // Off screen, the same list again: it stays open.
    onScreen = ['d0'];
    told.length = 0;
    drawing?.update(loader.snapshot().ready?.entries ?? []);
    await frames();
    expect(told.filter((each) => each.startsWith('collapsed d1'))).toEqual([]);
  });
});

/**
 * Draws GitHub's diff of `src/a.ts` and `src/b.ts`, which it keeps out, as large, as the diff's
 * component does.
 */
async function drawKeptOut(): Promise<Loader> {
  const loader = new Loader(work);
  loader.setWhitespace(true);
  loader.take({ ...state('shown', 'github'), files: aAndB('large') });
  await frames();
  const ready = loader.snapshot().ready;
  if (!ready) throw new Error('GitHub’s diff isn’t ready');
  drawing = draw({
    parent: document.body.appendChild(document.createElement('div')),
    tab: TAB,
    loader,
    entries: ready.entries,
    at: HEAD,
    comparison: null,
    compareFrom: null,
    layout: 'split',
    tight: 'inline',
    nonce: '',
    packaged: true,
    shown: true,
    before: undefined,
    marks: { byPath: new Map(), count: undefined },
  });
  loader.subscribe(() => drawing?.update(loader.snapshot().ready?.entries ?? []));
  return loader;
}

/** Has the local copy's list come, in which `src/b.ts` starts out shown, and its lines with it. */
async function takeLocal(loader: Loader): Promise<void> {
  loader.take({ ...state('shown', 'local'), files: aAndB('shown') });
  await waitFor(() => loader.shown('d1')?.from === 'local');
  await frames();
}

/** The lines file `id` was given, as the stand-in view was told. */
function linesOf(id: string): string[] {
  return told.filter((each) => each.startsWith(`lines ${id} `));
}

/** A line of file `d5`, and a column on it if given. */
const at = (line: number, column?: number, side: 'old' | 'new' = 'new') => ({
  kind: 'line' as const,
  at: { file: 'd5', side, line, ...(column === undefined ? {} : { column }) },
});

describe('a file the tree shows', () => {
  it('comes to the top of the screen, with the cursor on its header, wherever it is', async () => {
    await drawTwo();
    tops.set('d1', 300);
    expect(drawnFor(TAB.id)?.toTop('d1')).toBe(true);
    expect(moved).toEqual(['top d1']);
  });

  it('asked for before the diff is drawn, comes to the top as it’s drawn, where a place only shows', async () => {
    revealWhenDrawn(TAB.id, { target: { kind: 'file', file: 'd1' }, focus: false, top: true });
    await drawnGithub(work, ['src/a.ts', 'src/b.ts']);
    expect(moved).toEqual(['top d1']);
    drawing?.stop();
    moved.length = 0;
    // A place `⌃o` goes back to is shown as it was, not brought to the top.
    revealWhenDrawn(TAB.id, { target: { kind: 'file', file: 'd1' }, focus: false });
    await drawnGithub(work, ['src/a.ts', 'src/b.ts']);
    expect(moved).toEqual(['reveal d1']);
  });
});

describe('a thread asked for before the diff is drawn', () => {
  it('shows as it’s drawn, with focus in the code where a link asked for it', async () => {
    // Focus somewhere of its own, as on the timeline, so only the ask gives the code focus.
    const timeline = document.body.appendChild(document.createElement('button'));
    timeline.focus();
    wantThread(TAB.id, 'T1', true);
    await drawnGithub(work, ['src/a.ts']);
    expect(moved).toContain('show T1');
    expect(focused).toContain('show T1');
    drawing?.stop();
    moved.length = 0;
    focused.length = 0;
    timeline.focus();
    // As the threads panel asks: focus stays where it is. What's asked of the thread comes after.
    wantThread(TAB.id, 'T2', false, { shown: () => moved.push('reply'), ours: () => false });
    await drawnGithub(work, ['src/a.ts']);
    expect(moved.filter((each) => ['show T2', 'reply'].includes(each))).toEqual([
      'show T2',
      'reply',
    ]);
    expect(focused).toEqual([]);
  });
});

/**
 * `src/a.ts`, and `src/b.ts`, which is large, drawn and then held as a push loads, which is in.
 */
async function drawnHeld(): Promise<Loader> {
  const loader = new Loader(work);
  loader.setWhitespace(true);
  const files = aAndB('large');
  loader.take({ ...state('shown', 'local'), files });
  await frames();
  drawing = drawReady(loader);
  told.length = 0;
  loader.take({ ...state('shown', 'local'), at: NEXT, files });
  drawing.hold(loader.held()!);
  await frames();
  return loader;
}

describe('a diff that goes on while the loader is on the next', () => {
  it('is of its own files, and takes none of the next one’s lines', async () => {
    const loader = await drawnHeld();
    expect(loader.snapshot().ready?.at).toBe(NEXT);
    expect(told).toEqual([]);
    expect(drawnFor(TAB.id)).toMatchObject({ held: true });
    expect(drawnFor(TAB.id)?.loader).toBe(loader.held());
    expect(drawnFor(TAB.id)?.loader.snapshot().ready?.at).toBe(HEAD);
  });

  it('has a large file asked for in it loaded there, and by the next', async () => {
    const loader = await drawnHeld();
    const loads = vi.spyOn(loader, 'load');
    events?.load('d1');
    await frames();
    expect(told).toEqual(['lines d1 local shown']);
    expect(loads).toHaveBeenCalledExactlyOnceWith('d1');
    const last = drawing!;
    // Open in it as it was, or closed.
    for (const isClosed of [false, true]) {
      if (isClosed) closed.add('d1');
      const left = last.left();
      drawing = drawReady(loader, undefined, { at: NEXT, left });
      expect(drawing.shownAs('d1')).toBeDefined();
      expect(closed.has('d1')).toBe(isClosed);
      drawing.stop();
    }
    last.stop();
  });

  it('shows a thread asked for once, and so does the next', async () => {
    const loader = await drawnHeld();
    wantThread(TAB.id, 'T1');
    threadsChanged(TAB.id);
    threadsChanged(TAB.id);
    expect(moved).toEqual(['show T1']);
    expect(wantedIn(TAB.id)).toMatchObject({ thread: 'T1' });
    const last = drawing;
    drawing = drawReady(loader, undefined, { at: NEXT });
    last?.stop();
    expect(moved).toEqual(['show T1', 'show T1']);
    expect(wantedIn(TAB.id)).toBeUndefined();
  });
});

describe('a place asked for as the diff comes back', () => {
  it('is the cursor’s own when it’s on the same line of the same side, whatever the column', () => {
    expect(samePlace(at(12, 4), at(12))).toBe(true);
    // A span is on the line its cursor is on, its end.
    expect(
      samePlace({ kind: 'line', at: { file: 'd5', side: 'new', from: 9, to: 12 } }, at(12)),
    ).toBe(true);
    expect(samePlace(at(12), at(13))).toBe(false);
    expect(samePlace(at(12, 0, 'old'), at(12))).toBe(false);
    const header = { kind: 'header', file: 'd5', side: 'new' } as const;
    expect(samePlace(header, { kind: 'header', side: 'new', file: 'd5' })).toBe(true);
    expect(samePlace(header, { kind: 'file', file: 'd5' })).toBe(false);
  });
});

/** Marks as the revisions feature shows them, by path. */
function marksOf(entries: [string, 'viewed' | 'unviewed' | 'dismissed'][]) {
  return { byPath: new Map(entries), count: undefined };
}

/**
 * Draws two files from the local copy, `src/a.ts` and `src/b.ts`, both showing their lines, in a
 * box 800 pixels tall, with the stand-in's own record cleared once they're drawn. From GitHub's
 * first, `swapped`, the local copy's lines come while both are on screen, so the view holds them
 * back: what the stand-in was told as they came stays in its record.
 */
async function drawTwo(swapped = false): Promise<Drawing> {
  const loader = new Loader(work);
  loader.setWhitespace(true);
  const files = [versions('shown', 'src/a.ts'), versions('shown', 'src/b.ts')];
  loader.take({ ...state('shown', swapped ? 'github' : 'local'), files });
  await frames();
  const ready = loader.snapshot().ready;
  if (!ready) throw new Error('the diff isn’t ready');
  const parent = document.body.appendChild(document.createElement('div'));
  parent.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 800, height: 800 });
  const made = draw({
    parent,
    tab: TAB,
    loader,
    entries: ready.entries,
    at: HEAD,
    comparison: null,
    compareFrom: null,
    layout: 'split',
    tight: 'inline',
    nonce: '',
    packaged: true,
    before: undefined,
    shown: true,
    marks: marksOf([
      ['src/a.ts', 'unviewed'],
      ['src/b.ts', 'unviewed'],
    ]),
  });
  drawing = made;
  await frames(2);
  told.length = 0;
  moved.length = 0;
  headers.length = 0;
  if (swapped) {
    onScreen = ['d0', 'd1'];
    loader.subscribe(() => drawing?.update(loader.snapshot().ready?.entries ?? []));
    loader.take({ ...state('shown', 'local'), files });
    await frames();
  }
  return made;
}

describe('viewed files', () => {
  it('a file marked viewed elsewhere closes once it’s off screen, its header’s ball at once', async () => {
    const made = await drawTwo();
    onScreen = ['d0', 'd1'];
    made.setMarks(
      marksOf([
        ['src/a.ts', 'unviewed'],
        ['src/b.ts', 'viewed'],
      ]),
    );
    await frames();
    expect(headers).toEqual(['d1 viewed']);
    expect(told).toEqual([]);

    onScreen = ['d0'];
    document.body.firstElementChild?.dispatchEvent(new Event('scroll'));
    await frames(15);
    expect(told).toContain('collapsed d1 true');
    expect(told).not.toContain('collapsed d0 true');
  });

  it('e closes the file at once, and the next file’s header stays where it is on screen', async () => {
    await drawTwo();
    tops.set('d1', 300);
    drawnFor(TAB.id)?.viewedHere('d0', true, 'd1');
    expect(told).toEqual(['collapsed d0 true']);
    expect(moved).toEqual(['reveal d1', 'scroll d1 -300']);
  });

  it('e keeps the next file’s header where the reader saw it, though the file closed takes its held lines', async () => {
    await drawTwo(true);
    expect(told).toEqual([]);
    tops.set('d1', 300);
    // The local copy's lines of src/a.ts, held back while the reader looked at it, are taller.
    tookLines = (id) => {
      if (id === 'd0') tops.set('d1', 328);
    };
    drawnFor(TAB.id)?.viewedHere('d0', true, 'd1');
    expect(told[0]).toBe('lines d0 local shown');
    expect(told).toContain('collapsed d0 true');
    expect(moved.slice(-2)).toEqual(['reveal d1', 'scroll d1 -300']);
  });

  it('e brings the next file’s header up to show whole when the foot of the screen cuts it off', async () => {
    await drawTwo();
    tops.set('d1', 790);
    drawnFor(TAB.id)?.viewedHere('d0', true, 'd1');
    expect(moved).toEqual(['reveal d1', `scroll d1 -${800 - HEADER}`]);
  });

  it('e brings the next file’s header to the top when it isn’t on screen', async () => {
    await drawTwo();
    tops.set('d1', 2400);
    drawnFor(TAB.id)?.viewedHere('d0', true, 'd1');
    expect(moved).toEqual(['reveal d1', 'scroll d1 0']);

    // With every other file viewed, the cursor goes to the file's own header.
    moved.length = 0;
    tops.set('d0', 100);
    drawnFor(TAB.id)?.viewedHere('d0', true, undefined);
    expect(moved).toEqual(['reveal d0', 'scroll d0 -100']);
  });

  it('e on the last file leaves its header clear of the line that comes under the diff', async () => {
    const root = document.documentElement;
    root.style.setProperty('--lo-diffnote-h', '40px');
    onTestFinished(() => void root.style.removeProperty('--lo-diffnote-h'));
    await drawTwo();
    tops.set('d1', 800 - HEADER);
    drawnFor(TAB.id)?.viewedHere('d1', true, undefined);
    expect(moved).toEqual(['reveal d1', `scroll d1 -${800 - 40 - HEADER}`]);
  });

  it('a failed write takes the mark back, but not the closing, the cursor or the scroll', async () => {
    const made = await drawTwo();
    drawnFor(TAB.id)?.viewedHere('d0', true, 'd1');
    made.setMarks(
      marksOf([
        ['src/a.ts', 'viewed'],
        ['src/b.ts', 'unviewed'],
      ]),
    );
    await frames();
    told.length = 0;
    moved.length = 0;
    // GitHub didn't take it: the mark goes back.
    made.setMarks(
      marksOf([
        ['src/a.ts', 'unviewed'],
        ['src/b.ts', 'unviewed'],
      ]),
    );
    onScreen = ['d1'];
    document.body.firstElementChild?.dispatchEvent(new Event('scroll'));
    await frames(15);
    expect(headers).toEqual(['d0 viewed', 'd0 unviewed']);
    expect(told).not.toContain('collapsed d0 false');
    expect(moved.filter((each) => each.startsWith('reveal'))).toEqual([]);
  });

  it('leave a large file the reader loaded open, once it’s off screen too, and in the next view', async () => {
    const loader = new Loader(work);
    loader.setWhitespace(true);
    loader.take({ ...state('shown', 'local'), files: aAndB('large') });
    await frames();
    drawing = drawReady(loader);
    events?.load('d1');
    await waitFor(() => loader.shown('d1') !== undefined);
    await frames();
    expect(told).toContain('lines d1 local shown');
    onScreen = ['d0'];
    for (const mark of ['viewed', 'unviewed'] as const) {
      drawing.setMarks(marksOf([['src/a.ts', mark]]));
      await frames(15);
      expect(told).not.toContain('collapsed d1 true');
      drawing.stop();
      drawing = drawReady(loader);
    }
    // Marked viewed, it's closed there as any is.
    drawnFor(TAB.id)?.viewedHere('d1', true, undefined);
    const left = drawing.left();
    drawing.stop();
    drawing = drawReady(loader, undefined, { marks: marksOf([['src/b.ts', 'viewed']]), left });
    expect([...closed]).toEqual(['d1']);
  });

  it('put a large file the reader loads in once, though a mark changes as it’s on its way', async () => {
    const loader = new Loader(work);
    loader.setWhitespace(true);
    loader.take({ ...state('shown', 'local'), files: aAndB('large') });
    await frames();
    drawing = drawReady(loader);
    onScreen = ['d0', 'd1'];
    events?.load('d1');
    drawing.setMarks(marksOf([['src/a.ts', 'viewed']]));
    await waitFor(() => linesOf('d1').length > 0);
    onScreen = ['d0'];
    events?.file('d0');
    await frames();
    expect(linesOf('d1')).toHaveLength(1);
  });

  it('go to the next view as they are: closed by its mark, open once cleared, and opened again', async () => {
    const loader = new Loader(work);
    loader.setWhitespace(true);
    // Generated, they'd all start out closed.
    const paths = ['src/a.ts', 'src/b.ts', 'src/c.ts'];
    loader.take(state('collapsed', 'local', paths));
    await frames();
    const before = marksOf([
      ['src/a.ts', 'unviewed'],
      ['src/b.ts', 'viewed'],
      ['src/c.ts', 'viewed'],
    ]);
    drawing = drawReady(loader, undefined, { marks: before });
    drawnFor(TAB.id)?.viewedHere('d0', true, 'd1');
    drawnFor(TAB.id)?.viewedHere('d1', false, undefined);
    // `za` on the third.
    closed.delete('d2');
    const left = drawing.left();
    drawing.stop();
    const after = marksOf([
      ['src/a.ts', 'viewed'],
      ['src/b.ts', 'unviewed'],
      ['src/c.ts', 'viewed'],
    ]);
    drawing = drawReady(loader, undefined, { marks: after, left });
    expect([...closed]).toEqual(['d0']);
  });

  it('clearing a mark opens the file again in place', async () => {
    await drawTwo();
    drawnFor(TAB.id)?.viewedHere('d0', false, undefined);
    expect(told).toEqual(['collapsed d0 false']);
    expect(moved.filter((each) => each.startsWith('reveal'))).toEqual([]);
  });
});

describe('review threads', () => {
  it('with none, the view is given how to draw them all the same, which a box beside lines opens in', async () => {
    const stop = setThreader({
      threadsIn: () => ({ threads: [], counts: new Map() }),
      render: () => () => ({ update: () => undefined, destroy: () => undefined }),
      popover: () => () => ({ update: () => undefined, destroy: () => undefined }),
      settled: () => true,
    });
    try {
      await drawnGithub(work, ['src/a.ts']);
      expect(threadsTold).toEqual([' now']);
      // Asked again with nothing new, the view is told nothing.
      threadsChanged(TAB.id);
      expect(threadsTold).toHaveLength(1);
    } finally {
      stop();
      threadsTold.length = 0;
      counted.length = 0;
    }
  });

  it('that come once it’s drawn wait there for their lines, as the view decides', async () => {
    let placed: ThreadView[] = [];
    const stop = setThreader({
      threadsIn: () => ({ threads: placed, counts: new Map() }),
      render: () => () => ({ update: () => undefined, destroy: () => undefined }),
      settled: () => placed.length > 0,
    });
    try {
      await drawnGithub(work, ['src/a.ts']);
      expect(threadsTold).toEqual([' now']);
      placed = [{ id: 'T1', at: { file: 'd0', side: 'new', line: 2 }, open: true, version: 1 }];
      threadsChanged(TAB.id);
      // Not `now`, which moves the lines on screen.
      expect(threadsTold.slice(1)).toEqual(['T1 d0 new 2']);
    } finally {
      stop();
      threadsTold.length = 0;
      counted.length = 0;
    }
  });

  it('are placed as the threader says, those of a new view at once, and counted on headers', async () => {
    const asked: DrawnDiff[] = [];
    let placed: ThreadView[] = [
      { id: 'T1', at: { file: 'd0', side: 'new', line: 2 }, open: true, version: 1 },
    ];
    let counts = new Map<string, ThreadCounts>([
      ['d0', { threads: 1, unresolved: 1, comments: 2 }],
    ]);
    const stop = setThreader({
      threadsIn(tab, drawn) {
        expect(tab).toBe(TAB.id);
        asked.push(drawn);
        return { threads: placed, counts };
      },
      render: () => () => ({ update: () => undefined, destroy: () => undefined }),
      settled: () => true,
    });
    try {
      const loader = await drawnGithub(work, ['src/a.ts']);
      expect(asked[0]).toEqual({
        at: HEAD,
        comparison: null,
        compareFrom: null,
        start: null,
        files: [
          {
            id: 'd0',
            key: expect.any(String),
            path: 'src/a.ts',
            old: 'src/a.ts',
            since: false,
            blobs: { old: 'c'.repeat(40), new: 'd'.repeat(40) },
          },
        ],
      });
      expect(threadsTold).toEqual(['T1 d0 new 2 now']);
      await frames();
      expect(counted.at(-1)).toBe('d0 1 of 1');

      // Threads that change after it's drawn wait, as the view decides, for their lines to leave.
      placed = [
        ...placed,
        { id: 'T2', at: { file: 'd0', side: 'old', line: 1 }, open: false, version: 1 },
      ];
      counts = new Map([['d0', { threads: 2, unresolved: 1, comments: 3 }]]);
      threadsChanged(TAB.id);
      expect(threadsTold.at(-1)).toBe('T1 d0 new 2, T2 d0 old 1');
      await frames();
      expect(counted.at(-1)).toBe('d0 1 of 2');
      // Asked again with nothing new, the view is told nothing.
      threadsChanged(TAB.id);
      expect(threadsTold).toHaveLength(2);

      // The local copy's files, drawn in GitHub's place, say where their changes start.
      keeps = true;
      loader.take({ ...state('shown', 'local', ['src/a.ts']), start: START });
      await frames();
      threadsChanged(TAB.id);
      expect(asked.at(-1)).toMatchObject({ at: HEAD, start: START });

      // Its changes come to start elsewhere: held until the next diff takes its place, it still says
      // where its own do, and the next says where its do.
      loader.take({ ...state('shown', 'local', ['src/a.ts']), start: NEXT });
      threadsChanged(TAB.id);
      expect(asked.at(-1)).toMatchObject({ start: START });
      await frames();
      threadsChanged(TAB.id);
      expect(asked.at(-1)).toMatchObject({ start: START });
      drawing?.stop();
      drawing = drawReady(loader);
      expect(asked.at(-1)).toMatchObject({ at: HEAD, start: NEXT });
    } finally {
      stop();
      threadsTold.length = 0;
      counted.length = 0;
    }
  });

  it('in a diff drawn anew, the cursor is on none, and `]t` goes on from the last until the reader goes elsewhere', async () => {
    const landed = vi.fn<(tab: string, thread: string | undefined) => void>();
    const strayed = vi.fn<(tab: string, by: string) => void>();
    const stop = setThreader({
      threadsIn: () => ({ threads: [], counts: new Map() }),
      render: () => () => ({ update: () => undefined, destroy: () => undefined }),
      settled: () => true,
      landed,
      strayed,
      lastStop: () => 'T1',
    });
    try {
      await drawnGithub(work, ['src/a.ts'], {
        cursor: { kind: 'file', file: 'd0' },
        viewport: HEADER_ON_TOP,
      });
      expect(landed.mock.calls).toEqual([[TAB.id, undefined]]);
      // Where the one before was, which the reader didn't ask for.
      expect(moved).toContain('reveal d0');
      expect(strayed).not.toHaveBeenCalled();
      expect(moved.at(-1)).toBe('walk from T1');
      drawing?.view.reveal({ kind: 'file', file: 'd0' });
      expect(strayed.mock.calls).toEqual([[TAB.id, 'jump']]);
    } finally {
      stop();
      threadsTold.length = 0;
      counted.length = 0;
    }
  });
});
