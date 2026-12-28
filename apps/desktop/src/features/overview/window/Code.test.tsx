// @vitest-environment jsdom
// An overview's code blocks and walkthrough steps, with main answered by a stand-in bridge: a
// block asks for its file once it knows where it is, draws its code once it's all in, as the pull
// request's diff of it when it changed it, near the screen; far from it, it draws once, in turn,
// for its height, and lets its code go, keeping its room, for when its tab is back on screen too, as
// long as its code would be as high. Blocks on one file read and diff it once.
// Near the screen as the overview is first laid out, a block draws before it's seen. One that
// couldn't be read says why; one that doesn't resolve offers, in its head, to find a file of the
// name it gave; and a walkthrough's step shows its file whole, its lines marked.

import type { CodeRange, CodeState, Excerpt } from '@lo/artifact';
import { parseArtifact } from '@lo/artifact';
import { diffText } from '@lo/diff';
import type { RenderThread, ThreadsMode, ThreadView } from '@lo/ui/code';
import { OverviewDocument } from '@lo/ui/overview';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { createRegistry } from '../../../window/commands/registry.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import type { LocalState } from '../../tab/contract.ts';
import type { BlockText, FileSinceText } from '../contract.ts';
import type { CodeRead } from './checking.ts';
import { ExcerptBlock, WalkthroughBlock, type CodeContext } from './Code.tsx';
import { drawing, FirstDrawContext } from './drawing.ts';
import { blockThreadsWith, changed, writingBlocksOf } from './threaded.ts';

const findFile = vi.hoisted(() => vi.fn<(name: string) => void>());

vi.mock(import('../../tree/window/shared.ts'), async (original) => ({
  ...(await original()),
  findFile,
}));
/** The tab's local copy, as main last said it: read as a block is drawn again. */
const copy = vi.hoisted(() => ({ local: undefined as LocalState | undefined }));

vi.mock(import('../../tab/window/shared.ts'), async (original) => ({
  ...(await original()),
  useLocalCopy: () => copy.local,
}));
/** Whether the find bar is open over the overview. */
const search = vi.hoisted(() => ({ on: false }));

vi.mock(import('../../find/window/shared.ts'), async (original) => ({
  ...(await original()),
  useSearching: () => search.on,
}));
/** How many times files were diffed. */
const diffs = vi.hoisted(() => ({ count: 0 }));

vi.mock(import('../../diff/window/shared.ts'), async (original) => ({
  ...(await original()),
  // Diffed here, as the diff's background jobs diff.
  diffTexts: (files) => {
    diffs.count += files.length;
    return Promise.resolve(
      files.map((file) => ({
        ok: true as const,
        diff: diffText(file.old ?? undefined, file.new ?? undefined),
        tokens: {},
        changes: { deleted: [], added: [] },
      })),
    );
  },
}));

/** How many times a code block's code was drawn. */
const drawings = vi.hoisted(() => ({ count: 0 }));

vi.mock(import('@lo/ui/code'), async (original) => {
  const real = await original();
  return {
    ...real,
    createExcerptView: (...given) => {
      drawings.count += 1;
      return real.createExcerptView(...given);
    },
  };
});

/** What main answers for each file, by its path, and for what changed in it since. */
const texts = new Map<string, BlockText>();
const since = new Map<string, FileSinceText>();

const bridge = installBridge({
  'app.info': () => ({ nonce: 'n' }),
  'overview.texts': (input) => {
    const path: unknown = Reflect.get(Object(input), 'path');
    const found = typeof path === 'string' ? texts.get(path) : undefined;
    if (!found) throw new Error(`No text for ${String(path)}.`);
    return found;
  },
  'overview.sinceFile': (input) => {
    const found = since.get(String(Reflect.get(Object(input), 'path')));
    if (!found) throw new Error('No file.');
    return found;
  },
});

/** An intersection observer the test tells what's near, by the margin it watches. */
class Observer implements IntersectionObserver {
  static all: Observer[] = [];
  readonly root = null;
  readonly rootMargin: string;
  readonly scrollMargin = '0px';
  readonly thresholds = [0];
  readonly targets: Element[] = [];
  readonly #callback: IntersectionObserverCallback;

  constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit = {}) {
    this.#callback = callback;
    this.rootMargin = options.rootMargin ?? '0px';
    Observer.all.push(this);
  }

  observe(target: Element): void {
    this.targets.push(target);
  }

  unobserve(target: Element): void {
    this.targets.splice(this.targets.indexOf(target), 1);
  }

  disconnect(): void {
    Observer.all = Observer.all.filter((observer) => observer !== this);
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  tell(isIntersecting: boolean): void {
    const rect = new DOMRect();
    const entries = this.targets.map((target) => ({
      target,
      isIntersecting,
      intersectionRatio: isIntersecting ? 1 : 0,
      boundingClientRect: rect,
      intersectionRect: rect,
      rootBounds: null,
      time: 0,
    }));
    this.#callback(entries, this);
  }
}

/** Says each block is within a screen of the screen, or not, and within three, or not. */
function place(near: boolean, far = near): void {
  act(() => {
    for (const observer of Observer.all.slice()) {
      if (observer.rootMargin === '100% 0px') observer.tell(near);
      else if (observer.rootMargin === '300% 0px') observer.tell(far);
    }
  });
}

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  createRegistry([], 'mac');
  // jsdom has no fonts or layout: the editor needs only that they exist.
  if (!('fonts' in document)) {
    Object.defineProperty(document, 'fonts', {
      value: { addEventListener() {}, removeEventListener() {} },
    });
  }
  if (!('getClientRects' in Range.prototype)) {
    Object.defineProperty(Range.prototype, 'getClientRects', {
      value: () => Object.assign([], { item: () => null }),
    });
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', { value: () => new DOMRect() });
  }
});

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', Observer);
  texts.clear();
  since.clear();
  copy.local = undefined;
  search.on = false;
  bridge.calls.length = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
  Observer.all = [];
  findFile.mockClear();
});

const COMMIT = 'c'.repeat(40);
/** Where the pull request's changes start at `COMMIT`, then once its base branch changed. */
const START = '1'.repeat(40);
const CHANGED = '2'.repeat(40);
/** Where a stack's layer's own changes start, and a push after `COMMIT`. */
const LAYER = '3'.repeat(40);
const PUSHED = '4'.repeat(40);
const LATER = '5'.repeat(40);

type Ready = Extract<LocalState, { kind: 'ready' }>;

/** The local copy with `COMMIT` in it, whose changes start at `mergeBase`. */
function ready(mergeBase: string, more: Partial<Ready> = {}): Ready {
  return {
    kind: 'ready',
    head: COMMIT,
    base: START,
    mergeBase,
    offline: false,
    folder: '~/lo',
    ...more,
  };
}

/** Each test's own tab, so none reads a file another kept. */
let tab = 't0';
let tabs = 0;
beforeEach(() => {
  tabs += 1;
  tab = `t${tabs}`;
  diffs.count = 0;
});

/** The blocks' context: the files the check read, and each block's state. */
function contextOf(state: CodeState, read: CodeRead = { kind: 'read', commit: COMMIT, files: [] }) {
  return {
    tab,
    pull: { id: tab, kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 80 },
    tree: 1,
    commit: COMMIT,
    written: 'r1',
    read,
    target: () => ({ code: state, answer: undefined }),
  } satisfies CodeContext;
}

const RESOLVED: CodeState = { state: 'resolved' };

/** What a test draws, which it can draw again. */
type Page = HTMLElement & { again: (node: ReactNode) => void };

/** Draws `node` on the page, until the test ends. */
function draw(node: ReactNode): Page {
  const host = document.createElement('div');
  host.className = 'lo-app';
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(node));
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  return Object.assign(host, { again: (next: ReactNode) => act(() => root.render(next)) });
}

/** Lets what's waiting on main settle, until `done` holds. */
async function until(done: () => boolean): Promise<void> {
  for (let round = 0; round < 200 && !done(); round++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
  expect(done()).toBe(true);
}

function excerpt(path: string, start: number, end: number): Excerpt {
  const target: CodeRange = { kind: 'code', path, lines: { start, end } };
  return { kind: 'excerpt', target };
}

/** The first `lines` lines of `src/a.ts`, as a block. */
function blockOf(lines: number): ReactNode {
  return <ExcerptBlock node={excerpt('src/a.ts', 1, lines)} context={contextOf(RESOLVED)} />;
}

/** The first two lines of `src/a.ts` and of `src/b.ts`, a block each. */
function twoBlocks(): ReactNode {
  return (
    <>
      <ExcerptBlock node={excerpt('src/a.ts', 1, 2)} context={contextOf(RESOLVED)} />
      <ExcerptBlock node={excerpt('src/b.ts', 1, 2)} context={contextOf(RESOLVED)} />
    </>
  );
}

/** The first two lines of `src/a.ts`, as a block, with `head` on screen. */
function pushedTo(head: string): ReactNode {
  const context = { ...contextOf(RESOLVED), head };
  return <ExcerptBlock node={excerpt('src/a.ts', 1, 2)} context={context} />;
}

/** What the flag of the block on `page` says, while it has one. */
function flagOf(page: Page): string | null | undefined {
  return page.querySelector('[data-lo-code-flag]')?.textContent;
}

/** `src/a.ts`, whose second line was `was` where the pull request's changes start. */
function changedFrom(was: string): BlockText {
  return {
    kind: 'text',
    text: 'one\nTWO\n',
    base: { kind: 'changed', path: 'src/a.ts', text: `one\n${was}\n` },
  };
}

/** Lays every block's code out `width` pixels wide, which a test may change, and 90 high. */
function laidOut(): { width: number } {
  const size = { width: 640 };
  const layout = vi.spyOn(Element.prototype, 'getBoundingClientRect');
  layout.mockImplementation(function (this: Element) {
    const code = this.matches('.lo-codeblock__body, [data-lo-code]');
    return code ? new DOMRect(0, 0, size.width, 90) : new DOMRect();
  });
  onTestFinished(() => layout.mockRestore());
  return size;
}

/** Has every line of code drawn with `rule` as well, until the test ends. */
function styled(rule: string): void {
  const style = document.createElement('style');
  style.textContent = `.lo-codeblock__space .cm-line { ${rule} }`;
  document.head.append(style);
  onTestFinished(() => style.remove());
}

/** Waits until the block on `page`, far from the screen, has its height and holds no code. */
async function hasRoom(page: Page): Promise<void> {
  await until(() => page.querySelector('[data-lo-code="measured"]') !== null);
}

/**
 * Shows `node`, a block, far from the screen, as its tab comes on screen again, and says how many
 * times its code was drawn for its height.
 */
async function backFar(page: Page, node = blockOf(2)): Promise<number> {
  const before = drawings.count;
  page.again(null);
  page.again(node);
  place(false);
  await hasRoom(page);
  return drawings.count - before;
}

/** A thread's card, which says only its id. */
const card: RenderThread = (host, thread) => {
  host.textContent = thread.id;
  return { update() {}, destroy() {} };
};

/** Has threads by `ids` on every block's second line, shown as `mode` says, until the test ends. */
function threaded(mode: ThreadsMode = 'between'): (...ids: string[]) => void {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  let on: readonly string[] = [];
  const stop = blockThreadsWith({
    threadsOn: ({ file }) =>
      on.map((id): ThreadView => ({
        id,
        at: { file, side: 'new', line: 2 },
        open: true,
        version: 1,
      })),
    settled: () => true,
    render: () => card,
    mode: () => mode,
    drawn() {},
  });
  onTestFinished(stop);
  return (...ids) => {
    on = ids;
    act(() => changed(tab));
  };
}

/** Where each block drawn starts from, as a comment on it names its lines. */
function startsOf(): [string | null, string | null][] {
  return writingBlocksOf(tab).map(({ block }) => [block.from, block.start]);
}

/** What the blocks asked main for. */
const asked = () => bridge.calls.filter(([channel]) => channel === 'overview.texts');

/** The lines a block has drawn, of `kind`. */
const drawnLines = (page: HTMLElement, kind = '') =>
  [...page.querySelectorAll(`[data-lo-code] .cm-line${kind}`)].map((line) => line.textContent);

describe('a code block', () => {
  it('reads its file once it’s near the screen, and draws it once, as the pull request changed it', async () => {
    texts.set('src/a.ts', {
      kind: 'text',
      text: 'one\nTWO\nthree\n',
      base: { kind: 'changed', path: 'src/a.ts', text: 'one\ntwo\nthree\n' },
    });
    const page = draw(
      <ExcerptBlock node={excerpt('src/a.ts', 1, 3)} context={contextOf(RESOLVED)} />,
    );
    const body = page.querySelector('[data-lo-code]')!;
    expect(body.getAttribute('data-lo-code')).toBe('waiting');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    // Until it knows where it is, it reads nothing.
    expect(asked()).toEqual([]);

    place(true);
    await until(() => body.getAttribute('data-lo-code') === 'drawn');
    expect(asked()).toEqual([
      ['overview.texts', { id: tab, commit: COMMIT, path: 'src/a.ts', base: true }],
    ]);
    expect(drawnLines(page, '.lo-line-del')).toEqual(['two']);
    expect(drawnLines(page, '.lo-line-add')).toEqual(['TWO']);

    // Checked again, it's drawn as it was, and asks for nothing.
    const view = page.querySelector('[data-lo-code] .cm-editor');
    page.again(<ExcerptBlock node={excerpt('src/a.ts', 1, 3)} context={contextOf(RESOLVED)} />);
    expect(page.querySelector('[data-lo-code] .cm-editor')).toBe(view);
    expect(asked()).toHaveLength(1);

    // A screen away, it's still drawn; three, and its code goes, its room kept.
    place(false, true);
    expect(body.getAttribute('data-lo-code')).toBe('drawn');
    place(false);
    await until(() => body.getAttribute('data-lo-code') === 'measured');
    expect(page.querySelector('[data-lo-code] .cm-editor')).toBeNull();
    expect(body instanceof HTMLElement && body.style.minHeight).not.toBe('');

    // Near again, it draws again from what was kept, asking main nothing.
    place(true);
    await until(() => body.getAttribute('data-lo-code') === 'drawn');
    expect(asked()).toHaveLength(1);
    expect(diffs.count).toBe(1);
  });

  it('draws once far from the screen, in turn, for its height, then lets its code go', async () => {
    texts.set('src/a.ts', { kind: 'text', text: 'a\nb\n', base: { kind: 'same' } });
    texts.set('src/b.ts', { kind: 'text', text: 'c\nd\n', base: { kind: 'same' } });
    const page = draw(twoBlocks());
    place(false);
    const bodies = [...page.querySelectorAll('[data-lo-code]')];
    await until(() => bodies.every((body) => body.getAttribute('data-lo-code') === 'measured'));
    expect(asked()).toHaveLength(2);
    expect(page.querySelector('[data-lo-code] .cm-editor')).toBeNull();
    for (const body of bodies) {
      expect(body instanceof HTMLElement && body.style.minHeight).not.toBe('');
    }
    // Measured once, it reads nothing more while it's far.
    place(false);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(asked()).toHaveLength(2);
  });

  it('draws in turn and stays while the overview is searched, however far, and says when it isn’t in', async () => {
    texts.set('src/a.ts', { kind: 'text', text: 'a\nb\n', base: { kind: 'same' } });
    texts.set('src/b.ts', { kind: 'text', text: 'c\nd\n', base: { kind: 'same' } });
    const page = draw(twoBlocks());
    const bodies = [...page.querySelectorAll('[data-lo-code]')];
    const all = (state: string) =>
      bodies.every((body) => body.getAttribute('data-lo-code') === state);
    place(false);
    await until(() => all('measured'));
    expect(page.querySelectorAll('[data-lo-unsearched="code"]')).toHaveLength(2);
    search.on = true;
    page.again(twoBlocks());
    await until(() => all('drawn'));
    expect(page.querySelector('[data-lo-unsearched]')).toBeNull();
    // Gone past, each stays drawn, and holds up no other's turn.
    const views = [...page.querySelectorAll('.cm-editor')];
    place(true);
    place(false);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect([...page.querySelectorAll('.cm-editor')]).toEqual(views);
    search.on = false;
    page.again(twoBlocks());
    await until(() => all('measured'));
  });

  it('keeps the height it had while its tab was away, and draws its code there once it’s near', async () => {
    laidOut();
    texts.set('src/a.ts', changedFrom('two'));
    const page = draw(null);
    expect(await backFar(page)).toBe(1);

    // From its first frame, it has the room it had until its code is laid out in it, so nothing
    // around it moves: the only change to that is that it goes.
    page.again(null);
    page.again(blockOf(2));
    const body = page.querySelector<HTMLElement>('.lo-codeblock__body')!;
    expect(body.style.minHeight).toBe('90px');
    const rooms: [string, boolean][] = [];
    const watch = new MutationObserver(() => {
      rooms.push([body.style.minHeight, page.querySelector('[data-lo-code] .cm-editor') !== null]);
    });
    watch.observe(body, { attributes: true, attributeFilter: ['style'] });
    const before = drawings.count;
    place(false);
    await hasRoom(page);
    expect(drawings.count).toBe(before);
    place(true);
    await until(() => body.style.minHeight === '');
    await until(() => rooms.length > 0);
    watch.disconnect();
    expect(rooms).toEqual([['', true]]);
    expect(drawnLines(page)).toEqual(['one', 'two', 'TWO']);
    // Gone from near the screen, it's as high too.
    expect(await backFar(page)).toBe(0);
  });

  it.each<[string, (size: { width: number }) => void]>([
    [
      'its width',
      (size) => {
        size.width = 500;
      },
    ],
    ['the window’s zoom', () => vi.stubGlobal('devicePixelRatio', 1.25)],
    ['the size of code', () => styled('font-size: 15px')],
    ['the face of code', () => styled('font-family: monospace')],
    ['how high a line of code is', () => styled('line-height: 24px')],
    [
      'where the pull request’s changes start',
      () => {
        copy.local = ready(CHANGED);
      },
    ],
  ])('draws for its height once more when %s is another', async (_, change) => {
    const size = laidOut();
    copy.local = ready(START);
    texts.set('src/a.ts', changedFrom('two'));
    const page = draw(null);
    await backFar(page);
    expect(await backFar(page)).toBe(0);
    change(size);
    expect(await backFar(page)).toBe(1);
    expect(await backFar(page)).toBe(0);
  });

  it('says from the start which of its lines a push changed, and draws once more for a newer one', async () => {
    laidOut();
    texts.set('src/a.ts', { kind: 'text', text: 'one\ntwo\n', base: { kind: 'same' } });
    since.set('src/a.ts', {
      kind: 'changed',
      path: 'src/a.ts',
      pushed: true,
      texts: { old: 'one\ntwo\n', new: 'one\nTWO\n' },
    });
    const page = draw(null);
    expect(await backFar(page, pushedTo(PUSHED))).toBe(1);
    page.again(null);
    page.again(pushedTo(PUSHED));
    expect(flagOf(page)).toContain('Line 2 changed');
    expect(await backFar(page, pushedTo(PUSHED))).toBe(0);

    page.again(null);
    page.again(pushedTo(LATER));
    expect(flagOf(page)).toBeUndefined();
    expect(await backFar(page, pushedTo(LATER))).toBe(1);
  });

  it('draws for its height each time while a thread is between its lines, and as one comes or goes', async () => {
    laidOut();
    const on = threaded();
    texts.set('src/a.ts', changedFrom('two'));
    const page = draw(null);
    await backFar(page);
    expect(await backFar(page)).toBe(0);
    // While it's away, and then while its code isn't drawn.
    page.again(null);
    on('one');
    expect(await backFar(page)).toBe(1);
    expect(await backFar(page)).toBe(1);
    on();
    await until(() => page.querySelector('[data-lo-code="measured"]') === null);
    await hasRoom(page);
    expect(await backFar(page)).toBe(0);
    const before = drawings.count;
    on('two');
    await until(() => drawings.count > before);
    await hasRoom(page);
    expect(drawings.count - before).toBe(1);
  });

  it.each<[string, ThreadsMode, number]>([
    ['beside its lines', 'beside', 2],
    ['between the file’s other lines', 'between', 1],
  ])('is as high with a thread %s', async (_, mode, lines) => {
    laidOut();
    const on = threaded(mode);
    texts.set('src/a.ts', changedFrom('two'));
    const page = draw(null);
    on('one');
    await backFar(page, blockOf(lines));
    expect(await backFar(page, blockOf(lines))).toBe(0);
  });

  it('reads and diffs a file once for every block on it', async () => {
    texts.set('src/a.ts', {
      kind: 'text',
      text: 'one\nTWO\nthree\nfour\n',
      base: { kind: 'changed', path: 'src/a.ts', text: 'one\ntwo\nthree\nfour\n' },
    });
    const page = draw(
      <>
        <ExcerptBlock node={excerpt('src/a.ts', 1, 2)} context={contextOf(RESOLVED)} />
        <ExcerptBlock node={excerpt('src/a.ts', 3, 4)} context={contextOf(RESOLVED)} />
      </>,
    );
    place(true);
    await until(() => page.querySelectorAll('[data-lo-code="drawn"]').length === 2);
    expect(asked()).toHaveLength(1);
    expect(diffs.count).toBe(1);
    expect(drawnLines(page)).toEqual(['one', 'two', 'TWO', 'three', 'four']);
  });

  it('draws before the overview is first seen when it’s near the screen then', async () => {
    texts.set('src/a.ts', { kind: 'text', text: 'a\n', base: { kind: 'same' } });
    texts.set('src/b.ts', { kind: 'text', text: 'b\n', base: { kind: 'same' } });
    const opened = vi.fn<() => void>();
    const first = drawing(opened);
    const page = draw(
      <FirstDrawContext value={first}>
        <ExcerptBlock node={excerpt('src/a.ts', 1, 1)} context={contextOf(RESOLVED)} />
      </FirstDrawContext>,
    );
    first.settle();
    expect(opened).not.toHaveBeenCalled();
    place(true);
    await until(() => opened.mock.calls.length === 1);
    expect(page.querySelector('[data-lo-code="drawn"]')).not.toBeNull();

    // One far from the screen doesn't keep the overview from being seen.
    const later = vi.fn<() => void>();
    const second = drawing(later);
    draw(
      <FirstDrawContext value={second}>
        <ExcerptBlock node={excerpt('src/b.ts', 1, 1)} context={contextOf(RESOLVED)} />
      </FirstDrawContext>,
    );
    second.settle();
    expect(later).not.toHaveBeenCalled();
    place(false);
    expect(later).toHaveBeenCalledTimes(1);
  });

  it('shows a file the pull request doesn’t change as plain lines', async () => {
    texts.set('README.md', { kind: 'text', text: '# Read me\n\nMore.\n', base: { kind: 'same' } });
    const page = draw(
      <ExcerptBlock node={excerpt('README.md', 1, 3)} context={contextOf(RESOLVED)} />,
    );
    place(true);
    await until(() => page.querySelector('[data-lo-code="drawn"]') !== null);
    expect(drawnLines(page)).toEqual(['# Read me', '', 'More.']);
    expect(
      page.querySelector('[data-lo-code] .lo-line-add, [data-lo-code] .lo-line-del'),
    ).toBeNull();
  });

  it('reads its file again once the pull request’s changes start elsewhere, and says where its removed lines are from', async () => {
    copy.local = ready(START);
    texts.set('src/a.ts', changedFrom('two'));
    const page = draw(blockOf(2));
    const removed = () => drawnLines(page, '.lo-line-del').join();
    place(true);
    await until(() => removed() === 'two');
    expect(startsOf()).toEqual([[null, START]]);

    // Its base branch changed, at the same head: until it's read again, the code drawn is the last
    // start's, and says so.
    texts.set('src/a.ts', changedFrom('three'));
    copy.local = ready(CHANGED);
    page.again(blockOf(2));
    expect(startsOf()).toEqual([[null, START]]);
    await until(() => removed() === 'three');
    expect(startsOf()).toEqual([[null, CHANGED]]);
    expect(asked()).toHaveLength(2);
  });

  it('keeps a stack’s layer’s code as it is while a push is fetched, and once it’s in', async () => {
    const from = { commit: LAYER, missing: false };
    texts.set('src/a.ts', { kind: 'text', text: 'a\n', base: { kind: 'same' } });
    copy.local = ready(LAYER, { from });
    const page = draw(blockOf(1));
    place(true);
    await until(() => page.querySelector('[data-lo-code="drawn"]') !== null);
    expect(startsOf()).toEqual([[LAYER, LAYER]]);
    const view = page.querySelector('[data-lo-code] .cm-editor');
    const push: LocalState[] = [{ kind: 'waiting' }, ready(CHANGED, { head: PUSHED, from })];
    for (const local of push) {
      copy.local = local;
      page.again(blockOf(1));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
    expect(asked()).toHaveLength(1);
    expect(page.querySelector('[data-lo-code] .cm-editor')).toBe(view);
  });

  it('says why it couldn’t read its file', async () => {
    texts.set('src/a.ts', { kind: 'unread', why: 'binary' });
    const page = draw(
      <ExcerptBlock node={excerpt('src/a.ts', 1, 3)} context={contextOf(RESOLVED)} />,
    );
    place(true);
    await until(() => page.querySelector('.lo-codeblock__msg') !== null);
    expect(page.querySelector('.lo-codeblock__msg')?.textContent).toBe(
      'Can’t show this codesrc/a.ts isn’t text.',
    );
    // The code read again, it asks again.
    texts.set('src/a.ts', { kind: 'text', text: 'a\nb\nc\n', base: { kind: 'same' } });
    page.again(<ExcerptBlock node={excerpt('src/a.ts', 1, 3)} context={contextOf(RESOLVED)} />);
    place(true);
    await until(() => page.querySelector('[data-lo-code="drawn"]') !== null);
    expect(asked()).toHaveLength(2);
  });

  it('offers, in its head, to find a file of the name it gave when it doesn’t resolve, reading nothing', () => {
    const page = draw(
      <ExcerptBlock
        node={excerpt('src/cache.ts', 1, 4)}
        context={contextOf({ state: 'broken', why: 'missing' })}
      />,
    );
    place(true);
    expect(page.querySelector('.lo-codeblock--unresolved')).not.toBeNull();
    const button = [...page.querySelectorAll<HTMLElement>('.lo-codeblock__head button')].find(
      (each) => each.textContent?.startsWith('Go to file…'),
    );
    expect(page.querySelector('.lo-codeblock__msg button')).toBeNull();
    act(() => {
      button?.click();
    });
    expect(findFile).toHaveBeenCalledWith('cache.ts');
    expect(asked()).toEqual([]);
  });

  it('waits for the local copy as a skeleton of its lines, as tall as they are, and busy', () => {
    const page = draw(
      <ExcerptBlock
        node={excerpt('src/a.ts', 3, 9)}
        context={contextOf({ state: 'unread', why: 'failed' }, { kind: 'waiting' })}
      />,
    );
    expect(page.querySelector('.lo-codeblock__msg')).toBeNull();
    const skeleton = page.querySelector('.lo-codeblock__skeleton');
    expect(skeleton?.getAttribute('aria-busy')).toBe('true');
    expect(skeleton?.querySelectorAll('.cm-line .skeleton')).toHaveLength(7);
    expect(page.querySelectorAll('.lo-codeblock__space .cm-line')).toHaveLength(7);
  });
});

describe('a walkthrough', () => {
  const { tree } = parseArtifact(
    [
      `---\nformat: 1\npr: 1\ncommit: ${COMMIT}\n---\n`,
      '## tl;dr\n\nA.\n',
      ':::walkthrough Through it',
      ':::step src/a.ts#L2-L3',
      'First.',
      ':::',
      ':::step src/b.ts#L1',
      'Second.',
      ':::',
      ':::',
      '',
    ].join('\n'),
  );

  it('shows each step’s file whole, its lines marked', async () => {
    texts.set('src/a.ts', {
      kind: 'text',
      text: 'one\ntwo\nthree\nfour\n',
      base: { kind: 'same' },
    });
    texts.set('src/b.ts', { kind: 'text', text: 'bee\n', base: { kind: 'added' } });
    // Its steps' words are Markdown, which the document draws.
    const context = contextOf(RESOLVED);
    const page = draw(
      <OverviewDocument
        tree={tree}
        views={{ walkthrough: (node) => <WalkthroughBlock node={node} context={context} /> }}
      />,
    );
    place(true);
    const marked = () =>
      [...page.querySelectorAll('.cm-line.lo-line-marked')].map((line) => line.textContent);
    await until(() => marked().length > 0);
    expect(marked()).toEqual(['two', 'three']);
    expect(asked()).toEqual([
      ['overview.texts', { id: tab, commit: COMMIT, path: 'src/a.ts', base: true }],
    ]);
    const next = [...page.querySelectorAll('button')].find((each) => each.textContent === 'Next');
    act(() => next?.click());
    await until(() => marked()[0] === 'bee');
    expect(page.querySelector('.lo-walk__codehead')?.textContent).toBe('src/b.ts:1');
  });
});
