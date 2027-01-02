// @vitest-environment jsdom
import { StateEffect } from '@codemirror/state';
import { BlockInfo, EditorView } from '@codemirror/view';
import { diffPullRequest, diffText } from '@lo/diff';
import { getCM, Vim } from '@replit/codemirror-vim';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  type Mock,
  onTestFinished,
  test,
  vi,
} from 'vitest';

import { testCommands, type Ran } from '../../test/commands.ts';
import { drawnLane } from '../../test/lanes.ts';
import { plainNotes } from '../../test/notes.ts';
import {
  defineCommands,
  findScope,
  hiddenOf,
  holdRegistry,
  isKeySource,
  KEY_EVENT,
  Registry,
} from '../commands/index.ts';
import { isOn } from '../commands/targets.ts';
import { dragEdge } from '../drag.ts';
import { Finder, type Found } from '../find.ts';
import { iconElement } from '../iconElement.ts';
import { menuOpener } from '../opener.ts';
import type {
  BoxFrame,
  ComposeOptions,
  Composer,
  ComposerEvents,
  DiffEvents,
  DiffFile,
  DiffInit,
  DiffLayout,
  DiffView,
  FileProblem,
  InHand,
  JumpTo,
  Mark,
  OverviewMark,
  PeekFrame,
  PeekView,
  Place,
  PopoverView,
  RenderPopover,
  RenderProblem,
  RenderThread,
  Spot,
  ThreadMark,
  ThreadsMode,
  ThreadView,
  VimKey,
} from './api.ts';
import { viewControls } from './api.ts';
import { Aligner } from './aligner.ts';
import { createComposer } from './composer.ts';
import { editsText, setVim } from './keys.ts';
import { focusedMode } from './mode.ts';
import { LEAVES_OPEN, REST, ThreadPop } from './popover.ts';
import { swapping } from './lines.ts';
import { TIP_DELAY } from './tip.ts';
import { createDiffView } from './view.ts';

const noRects = (): DOMRectList => Object.assign([], { item: () => null });

/** jsdom has no fonts, no resize observer and no layout: the view needs only that they exist. */
beforeAll(() => {
  // These are the code views with Vim keys on. `plain.test.ts` has them off, as Lo starts.
  setVim(true);
  if (!('fonts' in document)) {
    Object.defineProperty(document, 'fonts', {
      value: { addEventListener() {}, removeEventListener() {} },
    });
  }
  if (!('getClientRects' in Range.prototype)) {
    Object.defineProperty(Range.prototype, 'getClientRects', { value: noRects });
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
      value: () => new DOMRect(),
      configurable: true,
      writable: true,
    });
  }
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
});

const numbered = (count: number, word = 'line'): string[] =>
  Array.from({ length: count }, (_, index) => `${word} ${index + 1}`);

/**
 * File `a`: line 5 changed, two lines added after 20, and line 35 removed. Its changes start on new
 * lines 5, 21 and 37, and three runs of unchanged lines are collapsed: new lines 9 to 17, 26 to 33
 * and 40 to 41.
 */
const aOld = numbered(40);
const aNew = [
  ...aOld.slice(0, 4),
  'line 5, changed',
  ...aOld.slice(5, 20),
  'added one',
  'added two',
  ...aOld.slice(20, 34),
  ...aOld.slice(35),
];

const files: DiffFile[] = [
  {
    id: 'a',
    path: 'src/a.ts',
    change: 'modified',
    lines: { old: aOld, new: aNew },
    header: { additions: 3, deletions: 2 },
  },
  {
    id: 'b',
    path: 'src/b.ts',
    change: 'added',
    lines: { old: [], new: numbered(10, 'b') },
    header: { additions: 10, deletions: 0 },
  },
  {
    id: 'c',
    path: 'src/c.ts',
    change: 'deleted',
    lines: { old: numbered(8, 'c'), new: [] },
    header: { additions: 0, deletions: 8 },
  },
  {
    id: 'd',
    path: 'big.json',
    change: 'modified',
    skip: 'large',
    header: { additions: 9000, deletions: 9000 },
  },
];

const motions: VimKey[] = [
  { kind: 'motion', command: 'diff.nextChange', keys: ']c' },
  { kind: 'motion', command: 'diff.previousChange', keys: '[c' },
  { kind: 'motion', command: 'diff.nextFile', keys: ']f' },
  { kind: 'motion', command: 'diff.previousFile', keys: '[f' },
  { kind: 'motion', command: 'diff.nextThread', keys: ']t' },
  { kind: 'motion', command: 'diff.previousThread', keys: '[t' },
];

let view: DiffView | undefined;
let parent: HTMLElement | undefined;

afterEach(() => {
  view?.destroy();
  parent?.remove();
  view = undefined;
});

type Spied<T> = { [K in keyof T]: T[K] extends (...args: never[]) => unknown ? Mock<T[K]> : never };

function events(): Spied<DiffEvents> {
  return {
    cursor: vi.fn<DiffEvents['cursor']>(),
    mode: vi.fn<DiffEvents['mode']>(),
    file: vi.fn<DiffEvents['file']>(),
    jumped: vi.fn<DiffEvents['jumped']>(),
    load: vi.fn<DiffEvents['load']>(),
    menu: vi.fn<DiffEvents['menu']>(),
  };
}

function composerEvents(): Spied<ComposerEvents> {
  return {
    change: vi.fn<ComposerEvents['change']>(),
    submit: vi.fn<ComposerEvents['submit']>(),
    close: vi.fn<ComposerEvents['close']>(),
  };
}

/** A diff view of the files above, every diff in. */
function open(on: DiffEvents = events(), init: Partial<DiffInit> = {}): DiffView {
  parent = document.createElement('div');
  parent.className = 'lo-app';
  document.body.append(parent);
  view = createDiffView(
    parent,
    {
      files,
      layout: 'split',
      vimKeys: motions,
      nonce: 'n',
      renderProblem: problemTitle,
      renderNotes: plainNotes,
      ...init,
    },
    on,
  );
  for (const file of init.files ?? files) {
    if (file.lines) view.setDiff(file.id, diffOf(file.lines));
  }
  focusable();
  return view;
}

function diffOf(lines: { old: readonly string[]; new: readonly string[] }) {
  return diffText(textOf(lines.old), textOf(lines.new));
}

function textOf(lines: readonly string[]): string | undefined {
  // A line break ends every line, so blank lines at the end count.
  return lines.length === 0 ? undefined : `${lines.join('\n')}\n`;
}

/** jsdom focuses only what it knows can take focus. */
function focusable(): void {
  for (const content of parent!.querySelectorAll<HTMLElement>('.cm-content')) content.tabIndex = 0;
}

/** Vim in the editor labelled `label`: `Before`, `After`, `Changes` or `Comment`. */
function vimIn(label: string) {
  focusable();
  const content = parent!.querySelector<HTMLElement>(`.cm-content[aria-label="${label}"]`);
  if (!content) throw new Error(`No editor is labelled ${label}.`);
  // The editor itself, as only this folder's tests may reach it.
  const editor: unknown = Reflect.get(Reflect.get(Reflect.get(content, 'cmTile'), 'root'), 'view');
  const cm = editor instanceof EditorView ? getCM(editor) : null;
  if (!cm) throw new Error(`The editor labelled ${label} has no Vim.`);
  return {
    content,
    keys(...keys: string[]): void {
      for (const key of keys) Vim.handleKey(cm, key, 'user');
    },
    get mode(): string {
      const vim = cm.state.vim!;
      return vim.insertMode ? 'insert' : vim.visualMode ? 'visual' : 'normal';
    },
    get text(): string {
      return cm.getValue();
    },
    get cursor(): number {
      return cm.indexFromPos(cm.getCursor());
    },
  };
}

/**
 * Presses a key in `element`, as the page sends it: the key listener's event first, as it sends it
 * for a key while no sequence is pending, then the key.
 */
function press(element: Element, key: string, modifiers: KeyboardEventInit = {}): void {
  element.dispatchEvent(new Event(KEY_EVENT, { bubbles: true }));
  element.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers }),
  );
}

function at(file: string, side: 'old' | 'new', line: number): Place {
  return { file, side, line };
}

/** A thread under the line at `place`, open unless it says. */
function thread(id: string, place: Place, opened = true, version = 1): ThreadView {
  return { id, at: place, open: opened, version };
}

/** A thread on file `file`, under its header. */
function onFile(id: string, file: string): ThreadView {
  return { id, at: { file }, open: true, version: 1 };
}

/** A thread as `plain` draws it: what it shows. */
function shownAs(shown: ThreadView): string {
  return `${shown.id}: ${shown.open ? 'open' : 'collapsed'}, version ${shown.version}`;
}

/**
 * A caller's threads, drawn as one line of plain text each, which say what they show, with what it
 * was asked to do in turn.
 */
function plain() {
  const asked: string[] = [];
  const render: RenderThread = (host, shown) => {
    asked.push(`draw ${shown.id}`);
    host.textContent = shownAs(shown);
    return {
      update(next) {
        asked.push(`update ${next.id}`);
        host.textContent = shownAs(next);
      },
      destroy() {
        asked.push(`destroy ${shown.id}`);
      },
    };
  };
  return { render, asked };
}

/** The cursor on a file's line, as the view reports it and `reveal` takes it. */
function onLine(file: string, side: 'old' | 'new', line: number, column?: number): Spot {
  return {
    kind: 'line',
    at: column === undefined ? at(file, side, line) : { ...at(file, side, line), column },
  };
}

/** The cursor on a file's header. */
function onHeader(file: string, side: 'old' | 'new'): Spot {
  return { kind: 'header', file, side };
}

/** The collapsed runs drawn in file `a` on the new side. */
function collapsed(): number {
  return parent!.querySelectorAll('.cm-content[aria-label="After"] [data-row^="c:0:"]').length;
}

/** A file's `Problem` as the app draws it, here only its title. */
const problemTitle: RenderProblem = (host, problem) => {
  host.textContent = problem.title;
  return {
    update: (now) => void (host.textContent = now.title),
    destroy() {},
  };
};

/**
 * What the row under each file's header says, in the left column, which draws its words: its
 * words, or its Problem's title.
 */
function notes(): string[] {
  return [...parent!.querySelectorAll('.cm-content[aria-label="Before"] .lo-filerow')].map(
    (row) => row.textContent ?? '',
  );
}

/** Each list of keys, titled by the keys it holds. */
function titled(lists: string[][]): (readonly [string, string[]])[] {
  return lists.map((keys) => [keys.join(''), keys] as const);
}

/** The labels on moved code drawn in the editor labelled `label`. */
function labels(label: string): (string | null)[] {
  return [...parent!.querySelectorAll(`.cm-content[aria-label="${label}"] .lo-movedlabel`)].map(
    (each) => each.textContent,
  );
}

/** Lines 7 to 24 of `lines` as placeholders, as GitHub's diff leaves them out. */
function placeholders(lines: string[]): string[] {
  return lines.map((each, index) => (index >= 6 && index <= 23 ? '' : each));
}

/** Lines 7 to 24 of `lines` left out, not held as placeholders. */
function leftOut(lines: string[]): string[] {
  return [...lines.slice(0, 6), ...lines.slice(24)];
}

/** The last of ten lines as a placeholder. */
function lastBlank(lines: string[]): string[] {
  return lines.map((each, index) => (index === 9 ? '' : each));
}

/** Lines 1 and 9 on of `lines` as placeholders. */
function blank(lines: string[]): string[] {
  return lines.map((each, index) => (index === 0 || index >= 8 ? '' : each));
}

/**
 * What each block of collapsed lines says in the left column, which draws its words. Lines GitHub's
 * diff left out are dimmed.
 */
function runs(editor = 'Before'): string[] {
  return [...parent!.querySelectorAll(`.cm-content[aria-label="${editor}"] .lo-collapsed`)].map(
    (each) =>
      `${each.firstChild?.textContent ?? ''}${each.classList.contains('is-missing') ? ', dimmed' : ''}`,
  );
}

/** What the row of the first fold says: its lines, and the threads inside it. */
function firstFold() {
  const row = parent!.querySelector<HTMLElement>('.cm-content[aria-label="Before"] .lo-collapsed')!;
  return { says: [...row.children].map((each) => each.textContent), tip: row.dataset['tip'] };
}

describe('places', () => {
  test('a file line goes to its document line and back, on each side and inline', () => {
    const shown = open();
    const places = [at('a', 'new', 22), at('a', 'old', 35), at('b', 'new', 7), at('c', 'old', 3)];
    for (const place of places) {
      shown.reveal({ kind: 'line', at: place });
      expect(shown.probe.cursor()?.at).toMatchObject({ kind: 'line', at: place });
      expect(shown.keyState().target).toMatchObject({ kind: 'line', at: place });
    }
    shown.setLayout('inline');
    expect(shown.probe.layout).toBe('inline');
    for (const place of [at('a', 'new', 22), at('a', 'old', 35), at('b', 'new', 7)]) {
      shown.reveal({ kind: 'line', at: place });
      expect(shown.probe.cursor()).toMatchObject({
        at: { kind: 'line', at: place },
        pane: 'inline',
      });
    }
  });

  test("a file's header is a target of its own, on the side the cursor was on", () => {
    const shown = open();
    shown.reveal({ kind: 'file', file: 'b' });
    expect(shown.probe.cursor()?.at).toEqual(onHeader('b', 'new'));
    expect(shown.keyState().target).toEqual(onHeader('b', 'new'));
    shown.reveal(onLine('c', 'old', 2));
    shown.reveal({ kind: 'file', file: 'a' });
    expect(shown.probe.cursor()?.at).toEqual(onHeader('a', 'old'));
    shown.reveal(onHeader('a', 'new'));
    expect(shown.keyState().target).toEqual(onHeader('a', 'new'));
  });

  test("the cursor on a header draws no letter of the path the header's line holds", () => {
    const shown = open();
    const after = parent?.querySelectorAll('.cm-editor')[1];
    shown.reveal({ kind: 'file', file: 'b' });
    expect(after?.classList.contains('lo-onheader')).toBe(true);
    shown.reveal(onLine('a', 'new', 5));
    expect(after?.classList.contains('lo-onheader')).toBe(false);
  });

  test("reveal takes a thread's line, and says whether it could", () => {
    const shown = open();
    shown.setThreads([thread('here', at('b', 'new', 6))], plain().render);
    expect(shown.reveal({ kind: 'thread', thread: 'here' })).toBe(true);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 6));
    expect(shown.reveal({ kind: 'thread', thread: 'gone' })).toBe(false);
    expect(shown.reveal(onLine('z', 'new', 1))).toBe(false);
    expect(shown.reveal({ kind: 'tab', tab: 'pull' })).toBe(false);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 6));
  });

  test('reveal leaves focus where it is, for focus() to move', () => {
    const shown = open();
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    elsewhere.focus();
    shown.reveal(onLine('a', 'old', 12));
    expect(document.activeElement).toBe(elsewhere);
    shown.focus();
    expect(document.activeElement).toBe(vimIn('Before').content);
    // Revealed on the other side, focus follows it there, not to the editor that has it.
    shown.reveal(onLine('a', 'new', 12));
    expect(document.activeElement).toBe(vimIn('Before').content);
    shown.focus();
    expect(document.activeElement).toBe(vimIn('After').content);
    elsewhere.remove();
  });

  test("a column puts the cursor on the line's character", () => {
    const shown = open();
    shown.reveal(onLine('a', 'new', 5, 7));
    expect(shown.probe.cursor()?.at).toEqual(onLine('a', 'new', 5, 7));
  });

  test("lines gives a span's text, either way round", () => {
    const shown = open();
    const added = ['line 20', 'added one', 'added two'];
    expect(shown.lines({ file: 'a', side: 'new', from: 20, to: 22 })).toEqual(added);
    expect(shown.lines({ file: 'a', side: 'new', from: 22, to: 20 })).toEqual(added);
    expect(shown.lines({ file: 'c', side: 'old', from: 7, to: 99 })).toEqual(['c 7', 'c 8']);
    expect(shown.lines({ file: 'b', side: 'old', from: 1, to: 3 })).toEqual([]);
  });

  test("a file the view doesn't have is refused", () => {
    const shown = open();
    expect(() => shown.setDiff('z', diffOf({ old: [], new: ['z'] }))).toThrow('no file z');
  });
});

describe('jumps', () => {
  test('a count goes that many changes, files or threads, and back where it is negative', () => {
    const shown = open();
    shown.setThreads(
      [thread('t1', at('a', 'new', 3)), thread('t2', at('b', 'new', 4))],
      plain().render,
    );
    shown.reveal(onLine('a', 'new', 1));
    shown.jump('change', 2);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 21));
    shown.jump('change', -1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 5));
    // On into the next files, where an added file is one change.
    shown.jump('change', 3);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 1));
    shown.reveal(onLine('a', 'new', 5));
    // As far as there is: a file deleted is one change at its header on the new side.
    shown.jump('change', 9);
    expect(shown.probe.cursor()?.at).toEqual(onHeader('c', 'new'));
    shown.reveal(onLine('a', 'new', 37));
    shown.jump('file', 2);
    expect(shown.probe.cursor()?.at).toEqual(onHeader('c', 'new'));
    shown.jump('file', -1);
    expect(shown.probe.cursor()?.at).toEqual(onHeader('b', 'new'));
    shown.jump('thread', -1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 3));
    shown.jump('thread', 1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 4));
  });

  test('from a file’s header, a change is the next in that file, or the one before it, and the cursor’s in the file it’s in', () => {
    const shown = open();
    shown.reveal(onLine('a', 'new', 21));
    shown.jump('change', 1, 'b');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 1));
    shown.reveal(onLine('a', 'new', 5));
    shown.jump('change', 1, 'a');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 21));
    shown.reveal(onLine('a', 'new', 5));
    shown.jump('change', -1, 'c');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 1));
  });

  test('from the header of a file the cursor is past, as with the same arrow again, a change is the next after the cursor while that’s on screen', () => {
    const shown = open();
    shown.reveal(onLine('b', 'new', 1));
    shown.jump('change', 1, 'a');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 5));
    onScreen(['b 1']);
    onTestFinished(() => void vi.restoreAllMocks());
    shown.reveal(onLine('b', 'new', 1));
    shown.jump('change', 1, 'a');
    expect(shown.probe.cursor()?.at).toMatchObject(onHeader('c', 'new'));
    shown.reveal(onLine('b', 'new', 1));
    shown.jump('change', -1, 'c');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 37));
  });

  test('side by side, a thread under the other column’s line is a stop beside it, and acts there', () => {
    const shown = open();
    shown.setThreads(
      [
        thread('t1', at('a', 'new', 3)),
        thread('old', at('a', 'old', 5)),
        thread('t2', at('b', 'new', 4)),
      ],
      plain().render,
    );
    shown.reveal(onLine('a', 'new', 1));
    const after = vimIn('After');
    after.keys(']', 't');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 3));
    after.keys(']', 't');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 5));
    expect(shown.keyState().target).toMatchObject({ kind: 'line', thread: 'old' });
    shown.jump('thread', 1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 4));
    shown.jump('thread', -1);
    expect(shown.keyState().target).toMatchObject({ kind: 'line', thread: 'old' });
    // From the old column, the new column's threads are stops beside their lines.
    shown.reveal(onLine('a', 'new', 1));
    shown.otherSide();
    shown.jump('thread', 1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'old', 3));
    expect(shown.keyState().target).toMatchObject({ kind: 'line', thread: 't1' });
  });

  test('`]t` goes past the threads the caller has it pass, and says where it is, or that there are no more', () => {
    const passed = new Set(['old']);
    const landed = vi.fn<(thread: string | undefined) => void>();
    const spent = vi.fn<(of: string, forward: boolean, out: number) => void>();
    const shown = open({ ...events(), stopsAt: (id) => !passed.has(id), landed, spent });
    shown.setThreads(
      [
        ranged('old', at('a', 'new', 4), undefined),
        ranged('one', at('a', 'new', 8), undefined),
        ranged('two', at('b', 'new', 4), undefined),
      ],
      plain().render,
    );
    shown.reveal(onLine('a', 'new', 1));
    shown.jump('thread', 1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 8));
    expect(landed).toHaveBeenLastCalledWith('one');
    // One that becomes so while the cursor is on it is where the next is counted from.
    passed.add('one');
    shown.jump('thread', 1);
    expect(landed).toHaveBeenLastCalledWith('two');
    expect(spent).not.toHaveBeenCalled();
    shown.jump('thread', 1);
    expect(spent).toHaveBeenLastCalledWith('thread', true, 0);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 4));
    shown.jump('file', 1);
    expect(landed).toHaveBeenLastCalledWith(undefined);
    shown.reveal(onLine('a', 'new', 1));
    shown.jump('change', -1);
    expect(spent).toHaveBeenLastCalledWith('change', false, 0);
  });

  test('`]t` goes on from the last thread it went to, however the reader moves about to read it: each once, either way', () => {
    const stops: string[] = [];
    const landed = (id: string | undefined): void => void (id !== undefined && stops.push(id));
    const spent = vi.fn<(of: string, forward: boolean, out: number) => void>();
    const strayed = vi.fn<() => void>();
    const shown = open({ ...events(), landed, spent, strayed });
    shown.setThreads(
      [
        thread('one', at('a', 'new', 3)),
        thread('two', at('a', 'new', 4)),
        thread('also two', at('a', 'new', 4)),
        thread('beside', at('a', 'old', 5)),
        thread('three', at('b', 'new', 4)),
      ],
      plain().render,
    );
    shown.reveal(onLine('a', 'new', 1));
    strayed.mockClear();
    const after = vimIn('After');
    // Down to the lines after each, past the next thread's.
    for (let time = 0; time < 6; time++) after.keys(']', 't', 'j', 'j');
    expect(stops).toEqual(['one', 'two', 'also two', 'beside', 'three']);
    expect(spent.mock.calls).toEqual([['thread', true, 0]]);
    stops.length = 0;
    for (let time = 0; time < 5; time++) after.keys('[', 't', 'j', 'j');
    expect(stops).toEqual(['beside', 'also two', 'two', 'one']);
    expect(spent.mock.calls.slice(1)).toEqual([['thread', false, 0]]);
    expect(strayed).not.toHaveBeenCalled();
  });

  test('`%`, `{` and `}` read about the thread `]t` is on, and a search or `G` leaves it, so it goes on from the cursor', () => {
    const strayed = vi.fn<NonNullable<DiffEvents['strayed']>>();
    const lines = ['', '', 'one(', 'x', ')', '', 'between', '', 'two', '', 'three', 'one'];
    const shown = open(
      { ...events(), strayed },
      {
        files: [
          {
            id: 'a',
            path: 'src/a.ts',
            change: 'added',
            lines: { old: [], new: lines },
            header: { additions: 12, deletions: 0 },
          },
        ],
      },
    );
    const stops = [3, 4, 9, 11];
    shown.setThreads(
      stops.map((line) => thread(`on ${line}`, at('a', 'new', line))),
      plain().render,
    );
    shown.reveal(onLine('a', 'new', 1));
    strayed.mockClear();
    const after = vimIn('After');
    /** The line the cursor is on once `keys` are pressed. */
    const lineAfter = (...keys: string[]): number | undefined => {
      after.keys(...keys);
      const spot = shown.probe.cursor()?.at;
      return spot?.kind === 'line' ? spot.at.line : undefined;
    };
    expect(lineAfter(']', 't')).toBe(3);
    expect(lineAfter('%')).toBe(5);
    expect(lineAfter(']', 't')).toBe(4);
    expect(lineAfter('}', '}', '}')).toBe(10);
    expect(lineAfter(']', 't')).toBe(9);
    expect(lineAfter('{', '{', '{')).toBe(2);
    expect(lineAfter(']', 't')).toBe(11);
    expect(strayed).not.toHaveBeenCalled();
    lineAfter('g', 'g');
    expect(lineAfter(']', 't')).toBe(3);
    expect(lineAfter('*')).toBe(12);
    expect(lineAfter('[', 't')).toBe(11);
    expect(lineAfter('n', 'n')).toBe(3);
    expect(lineAfter(']', 't')).toBe(4);
    expect(lineAfter('G')).toBe(12);
    expect(lineAfter('[', 't')).toBe(11);
    // None of them a jump, which would lose its place in the caller's list too.
    expect(new Set(strayed.mock.calls.flat())).toEqual(new Set(['moved']));
  });

  test('on a line that has others, a thread that goes while `]t` is on it leaves none of them out, either way', () => {
    const stops: string[] = [];
    const landed = (id: string | undefined): void => void (id !== undefined && stops.push(id));
    const shown = open({ ...events(), landed });
    const [first, ...line] = [
      thread('first', at('a', 'new', 2)),
      thread('one', at('a', 'new', 4)),
      thread('two', at('a', 'new', 4)),
      thread('three', at('a', 'new', 4)),
    ];
    const without = line.filter(({ id }) => id !== 'two');
    for (const step of [1, -1]) {
      shown.setThreads([first, ...line], plain().render);
      expect(shown.showThread('two')).toBe(true);
      shown.setThreads([first, ...without], plain().render);
      stops.length = 0;
      shown.jump('thread', step);
      shown.jump('thread', step);
      expect(stops.toSorted()).toEqual(['one', 'three']);
    }
  });

  test('inline for the first time, `]t` goes on into the file closed over the thread it was on', () => {
    const shown = open();
    shown.setThreads(
      [thread('one', at('b', 'new', 4)), thread('two', at('b', 'new', 8))],
      plain().render,
    );
    shown.reveal(onLine('a', 'new', 1));
    shown.jump('thread', 1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 4));
    shown.setCollapsed('b', true);
    shown.setLayout('inline');
    shown.jump('thread', 1);
    expect(shown.foldOf('b')).toBe('collapse');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 8));
    // Closed over the last, there's nothing in it to open it for.
    shown.setCollapsed('b', true);
    shown.jump('thread', 1);
    expect(shown.foldOf('b')).toBe('expand');
  });

  test('once the reader clicks in the code, jumps or goes into another file, `]t` goes on from the cursor', () => {
    const strayed = vi.fn<NonNullable<DiffEvents['strayed']>>();
    const spent = vi.fn<(of: string, forward: boolean, out: number) => void>();
    const shown = open({ ...events(), strayed, spent });
    shown.setThreads(
      [
        thread('one', at('a', 'new', 3)),
        thread('two', at('a', 'new', 8)),
        thread('three', at('a', 'new', 21)),
        thread('four', at('b', 'new', 4)),
      ],
      plain().render,
    );
    const after = vimIn('After');
    const editor = EditorView.findFromDOM(after.content)!;
    const goTo = (text: string, userEvent?: string): void =>
      editor.dispatch({
        selection: { anchor: editor.state.doc.toString().indexOf(text) },
        ...(userEvent !== undefined && { userEvent }),
      });
    shown.reveal(onLine('a', 'new', 1));
    after.keys(']', 't');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 3));
    strayed.mockClear();
    goTo('line 9', 'select.pointer');
    expect(strayed.mock.calls).toEqual([['moved']]);
    after.keys(']', 't');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 21));
    shown.jump('change', -1);
    expect(strayed).toHaveBeenLastCalledWith('jump');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 5));
    after.keys(']', 't');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 8));
    strayed.mockClear();
    goTo('b 5');
    expect(strayed.mock.calls).toEqual([['moved']]);
    expect(spent).not.toHaveBeenCalled();
    after.keys(']', 't');
    expect(spent).toHaveBeenLastCalledWith('thread', true, 0);
  });

  test('a view drawn in another’s place has `]t` go on from the thread it went to there, in the cursor’s file', () => {
    const shown = open();
    shown.setThreads(
      [
        thread('one', at('a', 'new', 3)),
        thread('two', at('a', 'new', 8)),
        thread('three', at('b', 'new', 4)),
        thread('four', at('b', 'new', 8)),
      ],
      plain().render,
    );
    shown.reveal(onLine('a', 'new', 9));
    shown.walkFrom('three');
    shown.jump('thread', 1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 4));
    shown.reveal(onLine('a', 'new', 9));
    shown.walkFrom('one');
    shown.jump('thread', 1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 8));
  });

  test('`]t` opens a closed file for the threads in it, and counts those in files that don’t open', () => {
    const entering = vi.fn<(id: string) => void>();
    const spent = vi.fn<(of: string, forward: boolean, out: number) => void>();
    const shown = open({ ...events(), entering, spent });
    shown.setThreads(
      [
        thread('one', at('a', 'new', 3)),
        thread('two', at('b', 'new', 4)),
        thread('three', at('b', 'new', 8)),
        // On a file too large to draw unasked, whose lines the view doesn't have.
        thread('large', at('d', 'new', 40)),
      ],
      plain().render,
    );
    shown.setCollapsed('b', true);
    shown.reveal(onLine('a', 'new', 1));
    shown.jump('thread', 1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 3));
    expect(entering).not.toHaveBeenCalled();
    expect(shown.foldOf('b')).toBe('expand');
    vimIn('After').keys(']', 't');
    expect(shown.foldOf('b')).toBe('collapse');
    expect(entering.mock.calls).toEqual([['b']]);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 4));
    shown.jump('thread', 1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 8));
    expect(spent).not.toHaveBeenCalled();
    shown.jump('thread', 1);
    expect(spent).toHaveBeenLastCalledWith('thread', true, 1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 8));
    // Closed over the last thread in it, it opens only to go back to the one before.
    shown.setCollapsed('b', true);
    shown.jump('thread', 1);
    expect(shown.foldOf('b')).toBe('expand');
    shown.jump('thread', -1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 4));
    expect(shown.foldOf('b')).toBe('collapse');
    // Closed over a cursor no thread brought there, it's behind `[t`, and ahead of `]t` from its first.
    shown.setCollapsed('b', true);
    shown.reveal(onLine('b', 'new', 8));
    shown.jump('thread', -1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 3));
    expect(shown.foldOf('b')).toBe('expand');
    shown.reveal(onLine('b', 'new', 8));
    shown.jump('thread', 1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 4));
    // Asked for by name, as from the threads panel, it opens the same way.
    shown.setCollapsed('b', true);
    expect(shown.showThread('three')).toBe(true);
    expect(shown.foldOf('b')).toBe('collapse');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 8));
    expect(shown.keyState().target).toMatchObject({ thread: 'three' });
  });

  test('inline, `[t` into a file that starts closed says where it came from, though its lines come in above', () => {
    const on = events();
    const [a, b] = files;
    const shown = open(on, { layout: 'inline', files: [{ ...a!, collapsed: true }, b!] });
    shown.setThreads([thread('one', at('a', 'new', 36))], plain().render);
    shown.reveal(onLine('b', 'new', 4));
    vimIn('Changes').keys('[', 't');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 36));
    expect(on.jumped).toHaveBeenLastCalledWith(onLine('b', 'new', 4), onLine('a', 'new', 36));
  });

  test('`]c` says there are files that way it passed over, closed or not drawn', () => {
    const spent = vi.fn<(of: string, forward: boolean, out: number) => void>();
    const shown = open({ ...events(), spent });
    shown.setCollapsed('b', true);
    shown.setCollapsed('c', true);
    shown.reveal(onLine('a', 'new', 37));
    shown.jump('change', 1);
    expect(spent).toHaveBeenLastCalledWith('change', true, 3);
    // Those behind it are open.
    shown.reveal(onLine('a', 'new', 1));
    shown.jump('change', -1);
    expect(spent).toHaveBeenLastCalledWith('change', false, 0);
  });

  test("Vim runs Lo's motions with counts, under the keys it's given", () => {
    const shown = open();
    shown.reveal(onLine('a', 'new', 1));
    const after = vimIn('After');
    after.keys('2', ']', 'c');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 21));
    after.keys(']', 'f');
    expect(shown.probe.cursor()?.at).toEqual(onHeader('b', 'new'));
    shown.setVimKeys([{ kind: 'motion', command: 'diff.nextFile', keys: ']n' }]);
    after.keys(']', 'f');
    expect(shown.probe.cursor()?.at).toEqual(onHeader('b', 'new'));
    after.keys(']', 'n');
    expect(shown.probe.cursor()?.at).toEqual(onHeader('c', 'new'));
    shown.setVimKeys([...motions, { kind: 'map', mode: 'normal', keys: 'Q', to: 'gg' }]);
    after.keys('Q');
    expect(shown.probe.cursor()?.at).toEqual(onHeader('a', 'new'));
  });

  test('a jump goes out with its side and file, never into a list of Vim’s', () => {
    const on = events();
    const shown = open(on);
    shown.reveal(onLine('a', 'new', 2));
    const after = vimIn('After');
    after.keys(']', 'f');
    expect(on.jumped).toHaveBeenLastCalledWith(onLine('a', 'new', 2), onHeader('b', 'new'));
    after.keys('G');
    expect(on.jumped).toHaveBeenLastCalledWith(onHeader('b', 'new'), onHeader('d', 'new'));
    shown.reveal(onLine('a', 'new', 21));
    shown.otherSide();
    expect(on.jumped).toHaveBeenLastCalledWith(onLine('a', 'new', 21), onLine('a', 'old', 20));
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'old', 20));
    shown.jump('change', 1);
    expect(on.jumped).toHaveBeenLastCalledWith(onLine('a', 'old', 20), onLine('a', 'old', 21));
    // Going back is the tab's history's to do: Vim's own `⌃o` has nowhere to go.
    const calls = on.jumped.mock.calls.length;
    vimIn('Before').keys('<C-o>');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'old', 21));
    expect(on.jumped).toHaveBeenCalledTimes(calls);
  });

  test("revealing a place isn't a jump, and drops a count typed before it", () => {
    const on = events();
    const shown = open(on);
    shown.reveal(onLine('a', 'new', 2));
    vimIn('After').keys('2');
    expect(shown.keyState().pending).toBe(true);
    shown.reveal(onLine('b', 'new', 3));
    expect(shown.keyState().pending).toBe(false);
    expect(on.jumped).not.toHaveBeenCalled();
  });
});

/** Line `number` of the file of 200 lines, `l`. */
const longLine = (number: number, side: 'old' | 'new' = 'new') => onLine('l', side, number);

/** What the buttons in `row` read. */
const buttonsOf = (row: HTMLElement) =>
  [...row.querySelectorAll('button')].map((each) => each.textContent);

describe('folds', () => {
  test('open and close take the run at a place, file opens every run, toggle closes the file', () => {
    const shown = open();
    expect(collapsed()).toBe(3);
    shown.fold(onLine('a', 'new', 12), 'open');
    expect(collapsed()).toBe(2);
    shown.fold(onLine('a', 'old', 12), 'close');
    expect(collapsed()).toBe(3);
    expect(shown.canFold(onHeader('a', 'new'), 'file')).toBe(true);
    shown.fold(onLine('a', 'new', 1), 'file');
    expect(collapsed()).toBe(0);
    // Whole, it has no more to open.
    expect(shown.canFold(onLine('a', 'new', 1), 'file')).toBe(false);
    shown.fold(onHeader('a', 'new'), 'toggle');
    expect(notes()).toEqual(['Expand file']);
    shown.fold(onLine('a', 'new', 3), 'toggle');
    expect(notes()).toEqual([]);
  });

  describe('of more lines than show at a time', () => {
    /** 200 lines, 60 and 140 changed: 56 before the first change, 73 between, 57 after. */
    const long = numbered(200, 'l');
    const lines = {
      old: long,
      new: long.map((each, index) => (index === 59 || index === 139 ? `${each}!` : each)),
    };
    const file = { id: 'l', path: 'src/l.ts', change: 'modified', lines } as const;
    const show = (on = events()) =>
      open(on, { files: [{ ...file, header: { additions: 2, deletions: 2 } }] });
    const before = ['56 unchanged lines', '73 unchanged lines', '57 unchanged lines'];

    test('one opens 20 at a time from the end the cursor is nearer, or whole', () => {
      const shown = show();
      expect(runs()).toEqual(before);
      // Lines 64 to 136, from the top, then the foot.
      shown.fold(longLine(64), 'open');
      expect(runs()).toEqual([before[0], '53 unchanged lines', before[2]]);
      expect(shown.probe.cursor()?.at).toMatchObject(longLine(64));
      shown.fold(longLine(136), 'open');
      expect(runs()).toEqual([before[0], '33 unchanged lines', before[2]]);
      expect(shown.probe.cursor()?.at).toMatchObject(longLine(136));
      // Among those it opened, it goes on from there, and closes them all.
      shown.fold(longLine(70), 'open');
      expect(runs()).toEqual([before[0], '13 unchanged lines', before[2]]);
      shown.fold(longLine(70), 'open');
      expect(runs()).toEqual([before[0], before[2]]);
      expect(shown.canFold(longLine(70), 'open')).toBe(false);
      shown.fold(longLine(70), 'close');
      expect(runs()).toEqual(before);
      shown.fold(longLine(100), 'all');
      expect(runs()).toEqual([before[0], before[2]]);
    });

    test('a file’s first lines open up from its first change, and its last down from its last', () => {
      const shown = show();
      shown.fold(longLine(1), 'open');
      shown.fold(longLine(200), 'open');
      expect(runs()).toEqual(['36 unchanged lines', before[1], '37 unchanged lines']);
      shown.reveal(longLine(37));
      expect(shown.canFold(longLine(37), 'close')).toBe(true);
    });

    test('from a change, both sides of it open and close', () => {
      const shown = show();
      expect(shown.canFold(longLine(60), 'close')).toBe(false);
      shown.fold(longLine(60), 'open');
      expect(runs()).toEqual(['36 unchanged lines', '53 unchanged lines', before[2]]);
      shown.fold(longLine(60), 'all');
      expect(runs()).toEqual([before[2]]);
      expect(shown.canFold(longLine(60), 'open')).toBe(true);
      shown.fold(longLine(60), 'close');
      expect(runs()).toEqual(before);
    });

    test('a line hidden by a change nobody asked for shows alone, and one in sight opens nothing', () => {
      const on = events();
      const shown = show(on);
      shown.reveal(longLine(60));
      on.cursor.mockClear();
      shown.uncover(at('l', 'new', 63));
      expect(runs()).toEqual(before);
      shown.uncover(at('l', 'new', 100));
      const apart = [before[0], '36 unchanged lines', '36 unchanged lines', before[2]];
      expect(runs()).toEqual(apart);
      shown.uncover(at('l', 'new', 100));
      expect(runs()).toEqual(apart);
      expect(shown.probe.cursor()?.at).toMatchObject(longLine(60));
      expect(on.cursor).not.toHaveBeenCalled();
    });

    test('its row names what each word shows, and a click takes the one lit or pressed', () => {
      const asked: Ran[] = [];
      const fold = { group: 'View', targets: ['line'], when: { scope: 'diff' } } as const;
      const folds = defineCommands('diff', {
        openRun: { ...fold, label: 'Show more unchanged lines', keys: ['z o'] },
        openAll: { ...fold, label: 'Show all unchanged lines here', keys: ['z O'] },
      });
      const release = holdRegistry(
        new Registry({ system: 'mac', commands: testCommands(asked, [folds]) }),
      );
      show();
      const [first, between] = [
        ...parent!.querySelectorAll<HTMLElement>('.cm-content[aria-label="Before"] .lo-collapsed'),
      ];
      expect(buttonsOf(first!)).toEqual(['Last 20', 'All']);
      expect(buttonsOf(between!)).toEqual(['First 20', 'Last 20', 'All']);
      const [, last, all] = [...between!.querySelectorAll('button')];
      last!.click();
      between!.click();
      all!.click();
      between!.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
      expect(asked).toEqual([
        [viewControls.open, expect.objectContaining(longLine(136, 'old'))],
        [viewControls.open, expect.objectContaining(longLine(64, 'old'))],
        [viewControls.openAll, expect.objectContaining(longLine(64, 'old'))],
        [viewControls.openAll, expect.objectContaining(longLine(64, 'old'))],
      ]);
      release();
    });
  });

  test('a file kept out is asked for, and comes in with its lines, to close as any does', () => {
    const on = events();
    const shown = open(on);
    const lines = { old: numbered(4, 'd'), new: [...numbered(4, 'd'), 'd 5'] };
    // Drawn, at the end of the documents, in the left column, which says what the row does.
    shown.reveal(onHeader('d', 'old'));
    expect(notes()).toEqual(['Show 18,000 lines']);
    shown.fold(onHeader('d', 'new'), 'toggle');
    expect(on.load).toHaveBeenCalledWith('d');
    expect(notes()).toEqual(['Showing…']);
    shown.loadFailed('d');
    expect(notes()).toEqual(['Couldn’t read big.json']);
    shown.fold(onHeader('d', 'new'), 'toggle');
    expect(on.load).toHaveBeenCalledTimes(2);
    expect(notes()).toEqual(['Reading file…']);
    shown.setLines([{ id: 'd', lines }]);
    shown.setDiff('d', diffOf(lines));
    expect(notes()).toEqual([]);
    shown.reveal(onLine('d', 'new', 5));
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('d', 'new', 5));
    expect(shown.lines({ file: 'd', side: 'new', from: 5, to: 5 })).toEqual(['d 5']);
    // Its lines in, it closes and opens as any file does.
    shown.setCollapsed('d', true);
    expect(notes()).toEqual(['Expand file']);
    shown.setCollapsed('d', false);
    expect(notes()).toEqual([]);
  });

  test.each([
    {
      what: 'a draft’s line, by its mark',
      ask: (shown: DiffView) => shown.openDraft(at('d', 'new', 0)),
      opened: 2,
      after: { kind: 'header', file: 'd' },
    },
    {
      what: 'a thread’s, shown once it’s in',
      ask: (shown: DiffView) => shown.showThread('one'),
      opened: 0,
      after: { ...onLine('d', 'new', 5), thread: 'one' },
    },
  ])('a line asked for in a file kept out loads it: $what', async ({ ask, opened, after }) => {
    const lines = { old: numbered(4, 'd'), new: [...numbered(4, 'd'), 'd 5'] };
    const on = events();
    const shown = open(on, { threads: 'beside' });
    shown.setThreads([thread('one', at('d', 'new', 5))], plain().render, {
      popover: slotted().render,
    });
    const opens = vi.fn<() => void>();
    shown.setDrafts([{ at: at('d', 'new', 4), words: 'line 4', open: opens }]);
    shown.reveal(onHeader('d', 'new'));
    expect(ask(shown)).toBe(true);
    // Read again where it couldn't be, too.
    shown.loadFailed('d');
    expect(ask(shown)).toBe(true);
    expect(on.load.mock.calls).toEqual([['d'], ['d']]);
    expect(opens).toHaveBeenCalledTimes(opened);
    // The draft's box waits for its line, rather than open on the header.
    const kept = { text: 'Later', editor: undefined };
    expect(() =>
      shown.compose(at('d', 'new', 4), '', composerEvents(), undefined, { kept }),
    ).toThrow('a file that is shown');
    shown.setLines([{ id: 'd', lines }]);
    shown.setDiff('d', diffOf(lines));
    await Promise.resolve();
    expect(shown.keyState().target).toMatchObject(after);
  });

  test('a jump to a thread in a file kept out that can’t be read stays at its header, though it’s read later', async () => {
    const lines = { old: numbered(4, 'd'), new: [...numbered(4, 'd'), 'd 5'] };
    const shown = open();
    shown.setThreads([thread('one', at('d', 'new', 5))], plain().render);
    shown.showThread('one');
    shown.loadFailed('d');
    shown.fold(onHeader('d', 'new'), 'toggle');
    shown.setLines([{ id: 'd', lines }]);
    shown.setDiff('d', diffOf(lines));
    await Promise.resolve();
    expect(shown.keyState().target).toMatchObject({ kind: 'header', file: 'd' });
  });

  test('a file that couldn’t be read says why, and what was said behind Details', () => {
    const drawn: FileProblem[] = [];
    const on = events();
    const shown = open(on, {
      renderProblem: (host, problem) => {
        drawn.push(problem);
        return { update: (now) => void drawn.push(now), destroy() {} };
      },
    });
    shown.fold(onHeader('d', 'new'), 'toggle');
    shown.loadFailed('d', { reason: 'The local copy isn’t open.', details: 'ENOENT' });
    expect(drawn.at(-1)).toMatchObject({
      title: 'Couldn’t read big.json',
      reason: 'The local copy isn’t open.',
      details: 'ENOENT',
    });
    // Said as the reason, it isn't said again behind Details.
    shown.fold(onHeader('d', 'new'), 'toggle');
    shown.loadFailed('d', {
      reason: 'GitHub’s diff doesn’t show this file.',
      details: 'GitHub’s diff doesn’t show this file.',
    });
    expect(drawn.at(-1)).toMatchObject({
      reason: 'GitHub’s diff doesn’t show this file.',
      details: undefined,
    });
  });
});

describe('targets', () => {
  test("a key's target is the line's only thread, or the one ]t landed on", () => {
    const shown = open();
    shown.setThreads(
      [
        thread('alone', at('a', 'new', 10)),
        thread('first', at('a', 'new', 25)),
        thread('second', at('a', 'new', 25)),
      ],
      plain().render,
    );
    shown.reveal(onLine('a', 'new', 10));
    expect(shown.keyState().target).toMatchObject({ at: at('a', 'new', 10), thread: 'alone' });
    shown.reveal(onLine('a', 'new', 25));
    expect(shown.keyState().target).not.toHaveProperty('thread');
    shown.reveal(onLine('a', 'new', 12));
    vimIn('After').keys(']', 't');
    expect(shown.keyState().target).toMatchObject({ at: at('a', 'new', 25), thread: 'first' });
    vimIn('After').keys('k');
    expect(shown.keyState().target).not.toHaveProperty('thread');
  });

  test('in visual mode, the target is the lines selected', () => {
    const shown = open();
    shown.reveal(onLine('a', 'new', 20));
    const after = vimIn('After');
    // To document line 23, file line 22, by count: jsdom has no layout for `j` to go by.
    after.keys('V', '2', '3', 'G');
    expect(shown.keyState()).toMatchObject({
      mode: 'visual',
      target: { kind: 'line', at: { file: 'a', side: 'new', from: 20, to: 22 } },
    });
    after.keys('<Esc>');
    expect(shown.keyState().mode).toBe('normal');
  });

  test('collapsed lines at an end of those selected are selected whole, as they show', () => {
    const shown = open();
    const after = vimIn('After');
    // From new line 8 down onto the fold of lines 9 to 17, by one of its lines, document line 11.
    shown.reveal(onLine('a', 'new', 8));
    after.keys('V', '1', '1', 'G');
    const down = { kind: 'line', at: { file: 'a', side: 'new', from: 8, to: 17 } };
    expect(shown.keyState().target).toEqual(down);
    // Up onto it from line 18, by its last, and on it alone.
    after.keys('<Esc>');
    shown.reveal(onLine('a', 'new', 18));
    after.keys('V', '1', '8', 'G');
    const up = { kind: 'line', at: { file: 'a', side: 'new', from: 9, to: 18 } };
    expect(shown.keyState().target).toEqual(up);
    after.keys('<Esc>');
    shown.reveal(onLine('a', 'new', 12));
    after.keys('V');
    const alone = { kind: 'line', at: { file: 'a', side: 'new', from: 9, to: 17 } };
    expect(shown.keyState().target).toEqual(alone);
  });

  test.each(['split', 'inline'] as const)(
    'a header selected alone is the header, as with nothing selected, and with a line under it that line, %s',
    (layout) => {
      const shown = open(events(), { layout });
      const code = vimIn(layout === 'split' ? 'After' : 'Changes');
      for (const file of ['b', 'd']) {
        shown.reveal(onHeader(file, 'new'));
        for (const key of ['V', 'v']) {
          code.keys(key);
          expect(shown.keyState()).toMatchObject({ mode: 'visual', target: onHeader(file, 'new') });
          code.keys('<Esc>');
        }
      }
      shown.reveal(onHeader('b', 'new'));
      const down = code.text.slice(0, code.text.indexOf('b 2')).split('\n').length;
      code.keys('V', ...String(down).split(''), 'G');
      const lines = { kind: 'line', at: { file: 'b', side: 'new', from: 1, to: 2 } };
      expect(shown.keyState().target).toEqual(lines);
    },
  );

  test('a right-click on collapsed lines, one of them selected, gives the menu them all', () => {
    const on = events();
    const shown = open(on);
    shown.reveal(onLine('a', 'new', 12));
    const after = vimIn('After');
    after.keys('V');
    // On the first of them, not the one the cursor is on.
    const editor = EditorView.findFromDOM(after.content)!;
    const clicked = editor.state.doc.toString().indexOf('line 9');
    vi.spyOn(editor, 'posAtCoords').mockReturnValue(clicked);
    after.content.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(on.menu.mock.lastCall?.[0]).toMatchObject({
      kind: 'line',
      at: { file: 'a', side: 'new', line: 9 },
      selected: { file: 'a', side: 'new', from: 9, to: 17 },
    });
  });

  test('lines selected across files are the cursor’s line, with each file’s lines across', () => {
    const shown = open();
    shown.reveal(onLine('a', 'new', 40));
    const after = vimIn('After');
    // To document line 45, file b's line 2, past b's header.
    after.keys('V', '4', '5', 'G');
    expect(shown.keyState().target).toMatchObject({
      kind: 'line',
      at: { file: 'b', side: 'new', line: 2 },
      across: [
        { file: 'a', side: 'new', from: 40, to: 41 },
        { file: 'b', side: 'new', from: 1, to: 2 },
      ],
    });
    // Up from a line to the header of its own file: its lines alone.
    after.keys('<Esc>', 'V', '4', '3', 'G');
    expect(shown.keyState().target).toEqual({
      kind: 'line',
      at: { file: 'b', side: 'new', from: 1, to: 2 },
    });
  });

  test('inline, lines selected on one side take the other side’s between them, as they show', () => {
    const shown = open(events(), { layout: 'inline' });
    shown.reveal(onLine('a', 'new', 36));
    const changes = vimIn('Changes');
    const row = changes.text.slice(0, changes.cursor).split('\n').length;
    // Down past the line deleted after new line 36, to new line 37.
    changes.keys('V', ...String(row + 2).split(''), 'G');
    expect(shown.keyState().target).toEqual({
      kind: 'line',
      at: { file: 'a', side: 'new', from: 36, to: 37 },
      across: [
        { file: 'a', side: 'new', from: 36, to: 36 },
        { file: 'a', side: 'old', from: 35, to: 35 },
        { file: 'a', side: 'new', from: 37, to: 37 },
      ],
    });
  });

  test('a count takes that many lines from the cursor’s as they show, as v does', () => {
    const shown = open(events(), { layout: 'inline' });
    shown.reveal(onLine('a', 'old', 35));
    const changes = vimIn('Changes');
    const row = changes.text.slice(0, changes.cursor).split('\n').length;
    changes.keys('3');
    const counted = shown.keyState().target;
    expect(counted).toMatchObject({
      at: { file: 'a', side: 'old', line: 35 },
      across: [
        { file: 'a', side: 'old', from: 35, to: 35 },
        { file: 'a', side: 'new', from: 37, to: 38 },
      ],
    });
    shown.clearPending();
    changes.keys('V', ...String(row + 2).split(''), 'G');
    const across = 'across' in counted ? counted.across : undefined;
    expect(across).toHaveLength(2);
    expect(shown.keyState().target).toMatchObject({ across });
  });

  test('a right-click on a thread is its menu, and on one of its comments, that comment’s', () => {
    const on = events();
    const shown = open(on);
    shown.setThreads([thread('right', at('a', 'new', 10))], oneComment);
    const card = parent!.querySelector('[data-thread-id="right"]')!;
    card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(on.menu).toHaveBeenLastCalledWith(
      { kind: 'thread', thread: 'right', collapsed: false },
      0,
      0,
    );
    // As a comment's own `⋯` asks: the menu whose Edit and Delete act on that comment.
    card
      .querySelector('[data-comment] button')!
      .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(on.menu).toHaveBeenLastCalledWith(
      { kind: 'thread', thread: 'right', collapsed: false, comment: 'c1' },
      0,
      0,
    );
  });
});

/** The CodeMirror editor labelled `label`. */
function editorOf(label: string): EditorView {
  return EditorView.findFromDOM(vimIn(label).content)!;
}

/** What's selected in the editor labelled `label`. */
function selectedIn(label: string): string {
  const { doc, selection } = editorOf(label).state;
  return doc.sliceString(selection.main.from, selection.main.to);
}

/** The keys that go `by` lines down in the editor labelled `label`, or up. */
function lineKeys(label: string, by: number): string[] {
  const { doc, selection } = editorOf(label).state;
  const to = String(doc.lineAt(selection.main.head).number + by);
  return [...(to.match(/\d/g) ?? []), 'G'];
}

/** Selects from `from` up to `to` in the editor labelled `label`, by what's written there. */
function select(label: string, from: string, to: string): void {
  const editor = editorOf(label);
  editor.focus();
  const text = editor.state.doc.toString();
  editor.dispatch({ selection: { anchor: text.indexOf(from), head: text.indexOf(to) } });
}

/**
 * What `⌘C` in the editor labelled `label`, or `⌘X` with `cut`, puts on a clipboard that stands in
 * for the system's.
 */
function copiedFrom(label: string, does: 'copy' | 'cut' = 'copy'): string | undefined {
  const { content } = vimIn(label);
  let copied: string | undefined;
  const clipboardData = {
    clearData: () => void (copied = undefined),
    setData: (_: string, text: string) => void (copied = text),
  };
  const event = new Event(does, { bubbles: true, cancelable: true });
  content.dispatchEvent(Object.assign(event, { clipboardData }));
  expect(event.defaultPrevented).toBe(true);
  return copied;
}

/** What's selected in the newer side of `shown`, how Vim has it, and what `⌘C` takes of it. */
function pickedIn(shown: DiffView) {
  shown.focus();
  const { vim, across } = shown.selected()!;
  return { state: shown.keyState(), vim, across, copied: copiedFrom('After') };
}

/** The page's selection as the browser moves it, from `from` to `to` in `node`'s text. */
function pageSelects(node: Node, from: number, to: number): Selection {
  const selection = document.getSelection()!;
  selection.setBaseAndExtent(node, from, node, to);
  document.dispatchEvent(new Event('selectionchange'));
  return selection;
}

/** Presses the mouse at `offset` in the text of thread `id`'s card, and gives its text. */
function pressCard(id: string, offset: number): Promise<Node> {
  return pressWords(`[data-thread-id="${id}"]`, offset);
}

/**
 * Presses the mouse at `offset` in the text of what `selector` finds first, or twice, which selects
 * up to `to`, and gives its text.
 */
async function pressWords(selector: string, offset: number, to = offset): Promise<Node> {
  let text: Node = parent!.querySelector(selector)!;
  while (text.firstChild) text = text.firstChild;
  // An editor that took focus updates for it 10 ms later.
  await new Promise((resolve) => {
    setTimeout(resolve, 15);
  });
  text.parentElement!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  document.getSelection()!.setBaseAndExtent(text, offset, text, to);
  await new Promise((resolve) => {
    setTimeout(resolve);
  });
  return text;
}

/** Lines 20 to 22 of `a` selected on the new side, which has focus. */
function selecting(on: DiffEvents = events(), init: Partial<DiffInit> = {}): DiffView {
  const shown = open(on, init);
  shown.reveal(onLine('a', 'new', 20));
  shown.focus();
  vimIn('After').keys('V', '2', '3', 'G', '3', 'l');
  expect(selectedIn('After')).toBe('line 20\nadded one\nadded two');
  return shown;
}

describe('one selection at a time', () => {
  test('focus on the other side ends the one before, its cursor where Esc leaves it', () => {
    const shown = selecting();
    const after = editorOf('After');
    expect(after.dom.classList.contains('lo-selects')).toBe(true);
    const scrolled = vi.spyOn(after, 'dispatch');
    vimIn('Before').content.focus();
    expect(selectedIn('After')).toBe('');
    expect(vimIn('After').mode).toBe('normal');
    expect(after.dom.classList.contains('lo-selects')).toBe(false);
    // Off screen by then or not, it's scrolled to nothing.
    for (const [spec] of scrolled.mock.calls) expect(spec).not.toHaveProperty('scrollIntoView');
    expect(shown.keyState().target).toMatchObject({ side: 'old' });
    // Selected again as it was, by the line.
    vimIn('After').content.focus();
    expect(shown.probe.cursor()?.at).toEqual(onLine('a', 'new', 22, 3));
    vimIn('After').keys('g', 'v');
    expect(selectedIn('After')).toBe('line 20\nadded one\nadded two');
  });

  test('a comment box on the lines ends it, and they stay marked while it’s open', async () => {
    const shown = selecting();
    // The diff's own: a box is an editor among its lines.
    const after = editorOf('After');
    const lines = { file: 'a', side: 'new', from: 20, to: 22 } as const;
    const box = shown.compose(lines, '', composerEvents());
    expect(after.state.selection.main.empty).toBe(true);
    // Focus going into a box lights its lines once it's there.
    await Promise.resolve();
    const marked = ['line 20 picked', 'added one picked', 'added two picked'];
    expect(litLines('After')).toEqual(marked);
    vimIn('Before').content.focus();
    await Promise.resolve();
    expect(litLines('After')).toEqual(marked);
    box.close();
    expect(litLines('After')).toEqual([]);
  });

  test('its file closing ends it, unless more of it is in another', () => {
    const shown = selecting();
    const after = editorOf('After');
    const { anchor } = after.state.selection.main;
    shown.setCollapsed('b', true);
    expect(shown.inHand().selected).toBeDefined();
    shown.setCollapsed('a', true);
    expect(shown.inHand().selected).toBeUndefined();
    expect(after.state.selection.main.empty).toBe(true);
    shown.setCollapsed('a', false);
    after.dispatch({ selection: { anchor, head: after.state.doc.length } });
    shown.setCollapsed('a', true);
    expect(shown.inHand().selected).toBeDefined();
  });

  test('selected again, or its popover opened again, is told from the last, though it’s the same', () => {
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads([thread('left', at('a', 'new', 20))], plain().render, {
      popover: slotted().render,
    });
    expect(shown.inHand()).toEqual({});
    const after = editorOf('After');
    const picks = (anchor: number, head: number) => after.dispatch({ selection: { anchor, head } });
    picks(3, 9);
    const { selected } = shown.inHand();
    expect(selected).toBeDefined();
    picks(3, 9);
    expect(shown.inHand().selected).toBe(selected);
    picks(3, 3);
    expect(shown.inHand().selected).toBeUndefined();
    picks(3, 9);
    expect(shown.inHand().selected).not.toBe(selected);
    picks(3, 3);
    shown.pinThread('left');
    const { threads } = shown.inHand();
    expect(threads).toBeDefined();
    // Drawn again, it's the same.
    shown.setThreads(
      [thread('left', at('a', 'new', 20)), thread('late', at('a', 'new', 20))],
      plain().render,
      { popover: slotted().render },
    );
    expect(shown.inHand().threads).toBe(threads);
    shown.closePopover();
    expect(shown.inHand().threads).toBeUndefined();
    shown.pinThread('left');
    expect(shown.inHand().threads).not.toBe(threads);
  });

  test('the first in one diff is told from the first in the next', () => {
    const first = selecting();
    const { selected } = first.inHand();
    first.destroy();
    expect(selected).toBeDefined();
    expect(selecting().inHand().selected).not.toBe(selected);
  });

  test('a comment box beside the lines ends it too', () => {
    const shown = selecting(events(), { threads: 'beside' });
    shown.setThreads([], plain().render, { popover: slotted().render });
    const after = editorOf('After');
    const lines = { file: 'a', side: 'new', from: 20, to: 22 } as const;
    shown.compose(lines, '', composerEvents());
    expect(vimIn('Comment').content.contains(document.activeElement)).toBe(true);
    expect(after.state.selection.main.empty).toBe(true);
  });

  test('the one in a comment box ends as focus goes back to the code, and typing goes on in it', () => {
    const shown = open();
    shown.compose(at('a', 'new', 10), 'one word', composerEvents());
    const box = editorOf('Comment');
    vimIn('Comment').keys('i');
    box.dispatch({ selection: { anchor: 0, head: 3 } });
    expect(vimIn('Comment').mode).toBe('insert');
    vimIn('After').content.focus();
    expect(selectedIn('Comment')).toBe('');
    expect(vimIn('Comment').mode).toBe('insert');
    expect(vimIn('Comment').cursor).toBe(3);
  });

  test('a press in a thread’s card ends it, the page’s caret staying there', async () => {
    const shown = selecting();
    shown.setThreads([thread('right', at('a', 'new', 10))], plain().render);
    const text = await pressCard('right', 7);
    expect(selectedIn('After')).toBe('');
    const { anchorNode, anchorOffset, isCollapsed } = document.getSelection()!;
    expect([anchorNode, anchorOffset, isCollapsed]).toEqual([text, 7, true]);
  });

  test('a word double-clicked there ends it too, and is selected', async () => {
    const shown = selecting();
    shown.setThreads([thread('right', at('a', 'new', 10))], plain().render);
    await pressWords('[data-thread-id="right"]', 7, 11);
    document.dispatchEvent(new Event('selectionchange'));
    expect(selectedIn('After')).toBe('');
    expect(document.getSelection()!.toString()).toBe('open');
  });

  test('so does a press in the threads’ popover, but for one that puts the caret nowhere, as on a button', async () => {
    const shown = selecting(events(), { threads: 'beside' });
    shown.setThreads([ranged('one', at('a', 'new', 8), undefined)], plain().render, {
      popover: popped().render,
    });
    vi.useFakeTimers();
    newBubble().dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    vi.advanceTimersByTime(REST);
    vi.useRealTimers();
    expect(layer().hidden).toBe(false);
    const button = document.createElement('button');
    layer().append(button);
    // The caret where a field in the find bar left it, focus gone on from there.
    button.focus();
    document.getSelection()!.collapse(parent!, 0);
    button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await new Promise((resolve) => {
      setTimeout(resolve);
    });
    expect(selectedIn('After')).not.toBe('');
    await pressWords('.lo-threadpop [data-comment]', 1);
    expect(selectedIn('After')).toBe('');
  });

  test('a press in the code lets go of words selected in a card, a right-click too', async () => {
    const shown = open();
    shown.focus();
    shown.setThreads([thread('right', at('a', 'new', 10))], plain().render);
    pageSelects(await pressCard('right', 7), 7, 11);
    const line = parent!.querySelector('.cm-content[aria-label="After"] .cm-line')!;
    line.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 2 }));
    await new Promise((resolve) => {
      setTimeout(resolve);
    });
    editorOf('After').dispatch({ selection: { anchor: 3 } });
    document.dispatchEvent(new Event('selectionchange'));
    expect(document.getSelection()!.toString()).toBe('');
  });

  test('a key half typed on the lines goes with it', () => {
    const shown = selecting();
    vimIn('After').keys('f');
    expect(shown.keyState().pending).toBe(true);
    vimIn('Before').content.focus();
    vimIn('After').content.focus();
    expect(shown.keyState().pending).toBe(false);
  });

  test('words selected in a card stay selected as the editor updates, until the next key but `⌘C`', async () => {
    const shown = open();
    shown.focus();
    shown.setThreads([thread('right', at('a', 'new', 10))], plain().render);
    const text = await pressCard('right', 7);
    const selection = pageSelects(text, 7, 11);
    expect(selection.toString()).toBe('open');
    // The editor has focus, and takes the page's selection as its own changes.
    const updated = (anchor: number): string => {
      editorOf('After').dispatch({ selection: { anchor } });
      expect(selection.toString()).toBe('');
      document.dispatchEvent(new Event('selectionchange'));
      return selection.toString();
    };
    expect(updated(3)).toBe('open');
    const { content } = vimIn('After');
    press(content, 'Meta', { metaKey: true });
    expect(updated(5)).toBe('open');
    press(content, 'c', { metaKey: true });
    expect(updated(3)).toBe('open');
    // The reader's next key moves it as the code's cursor goes.
    press(content, 'x');
    expect(updated(5)).toBe('');
  });

  test.each([
    ['a problem', 'old', '.lo-fileproblem', 'Couldn’t read big.json'],
    ['a thread', 'new', '[data-thread-id="whole"]', 'whole: open, version 1'],
  ] as const)(
    'the words of %s under a file’s header stay selected, and the editor leaves them alone',
    async (_, side, selector, words) => {
      const shown = open();
      shown.fold(onHeader('d', 'old'), 'toggle');
      shown.loadFailed('d');
      shown.setThreads([onFile('whole', 'a')], plain().render);
      // The side that draws them, down to the last file.
      shown.reveal(onHeader('d', side));
      shown.reveal(onLine('a', side, 5));
      shown.focus();
      const label = side === 'old' ? 'Before' : 'After';
      const text = await pressWords(`.cm-content[aria-label="${label}"] ${selector}`, 0);
      const moved = vi.spyOn(editorOf(label), 'dispatch');
      const selection = pageSelects(text, 0, words.length);
      for (let again = 0; again < 3; again++) {
        document.dispatchEvent(new Event('selectionchange'));
        expect(selection.toString()).toBe(words);
      }
      expect(moved).not.toHaveBeenCalled();
      expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', side, 5));
    },
  );

  test('a drag in a card goes on from its press, wherever its editor put the cursor since', async () => {
    const shown = open();
    shown.setThreads([thread('right', at('a', 'new', 10))], plain().render);
    await pressCard('right', 7);
    // Again, where the caret already is.
    const text = await pressCard('right', 7);
    // Focus comes to the editor with the press, and the browser drags on from where its cursor is.
    shown.focus();
    editorOf('After').dispatch({ selection: { anchor: 3 } });
    document.dispatchEvent(new Event('selectionchange'));
    expect(pageSelects(text, 9, 9).toString()).toBe('op');
    expect(pageSelects(text, 11, 11).toString()).toBe('open');
  });

  test('a field that takes focus, or has its words selected, leaves it, and so does a view out of sight', () => {
    selecting();
    const field = document.createElement('input');
    field.value = 'found';
    parent!.append(field);
    field.focus();
    field.select();
    // The page's own is around the field then.
    pageSelects(parent!, 0, 1);
    expect(selectedIn('After')).not.toBe('');
    // Another tab's code, as this one's goes out of sight.
    const other = document.createElement('div');
    parent!.after(other);
    parent!.setAttribute('inert', '');
    const elsewhere = createDiffView(
      other,
      { files, layout: 'inline', vimKeys: motions, nonce: 'n', renderProblem: problemTitle },
      events(),
    );
    const content = other.querySelector<HTMLElement>('.cm-content[aria-label="Changes"]')!;
    content.tabIndex = 0;
    content.focus();
    expect(selectedIn('After')).not.toBe('');
    elsewhere.destroy();
    other.remove();
  });
});

/** The folds drawn in the editor labelled `label`, once a frame has passed: whether each is marked. */
async function foldsMarked(label: string): Promise<boolean[]> {
  await new Promise((resolve) => requestAnimationFrame(resolve));
  return [...parent!.querySelectorAll(`.cm-content[aria-label="${label}"] > .lo-collapsed`)].map(
    (fold) => fold.classList.contains('is-selected'),
  );
}

describe('a fold in what’s selected', () => {
  test('is marked, wherever it is in it, on that side alone', async () => {
    open();
    // Ending on one of the lines of the first, which hides new lines 9 to 17.
    select('After', 'line 8', '11\nline 12');
    expect(await foldsMarked('After')).toEqual([true, false, false]);
    expect(await foldsMarked('Before')).toEqual([false, false, false]);
    // From one of its lines, over the second to a line of the third.
    select('After', 'line 12', '39');
    expect(await foldsMarked('After')).toEqual([true, true, true]);
    select('After', 'line 18', 'line 19');
    expect(await foldsMarked('After')).toEqual([false, false, false]);
  });

  test('is marked, copied and commented on whole from a blank line in it too, where `V` selects nothing', async () => {
    const lines = { old: aOld.with(11, ''), new: aNew.with(11, '') };
    const shown = open(events(), { files: [{ ...files[0]!, lines }] });
    shown.reveal(onLine('a', 'new', 8));
    shown.focus();
    const after = vimIn('After');
    // The header's line is the document's first.
    after.keys('1', '3', 'G');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 12));
    expect(await foldsMarked('After')).toEqual([false, false, false]);
    after.keys('V');
    expect(editorOf('After').state.selection.main.empty).toBe(true);
    expect(await foldsMarked('After')).toEqual([true, false, false]);
    expect(shown.keyState().target).toMatchObject({ at: { from: 9, to: 17 } });
    expect(copiedFrom('After')).toBe(lines.new.slice(8, 17).join('\n'));
    after.keys('<Esc>');
    expect(await foldsMarked('After')).toEqual([false, false, false]);
    // Out of its fold, it's a line like any other.
    shown.fold(onLine('a', 'new', 12), 'open');
    after.keys('1', '3', 'G', 'V');
    expect(shown.keyState().target).toMatchObject({ at: { from: 12, to: 12 } });
    expect(copiedFrom('After')).toBe('\n');
  });

  test('is marked as it closes over what’s selected, and not once that ends', async () => {
    const shown = open();
    shown.fold(onLine('a', 'new', 12), 'open');
    select('After', 'line 11', 'line 13');
    expect(await foldsMarked('After')).toEqual([false, false]);
    shown.fold(onLine('a', 'new', 12), 'close');
    expect(await foldsMarked('After')).toEqual([true, false, false]);
    expect(copiedFrom('After')).toBe(aNew.slice(8, 17).join('\n'));
    vimIn('Before').content.focus();
    expect(await foldsMarked('After')).toEqual([false, false, false]);
  });
});

describe('copying what’s selected', () => {
  test('takes the code alone, past files’ headers, cut where it starts and ends', () => {
    const shown = open();
    shown.fold(onLine('a', 'new', 40), 'open');
    select('After', 'ne 40', '2\nb 3');
    expect(copiedFrom('After')).toBe('ne 40\nb 1\nb ');
    // The old side's document has only the header of file `b`, which was added.
    select('Before', '40\nsrc', 'c 2');
    expect(copiedFrom('Before')).toBe('40\nc 1\n');
  });

  test('a whole last line goes with its line break, though a header is what’s after it', () => {
    open();
    select('After', 'b 9', 'src/c.ts');
    expect(copiedFrom('After')).toBe('b 9\nb 10\n');
    select('After', 'b 8', 'b 10');
    expect(copiedFrom('After')).toBe('b 8\nb 9\n');
  });

  test('a header it starts or ends in leaves the code whole, and a line’s end up to one is nothing', () => {
    const on = { ...events(), copied: vi.fn<NonNullable<DiffEvents['copied']>>() };
    open(on);
    select('After', '/b.ts', 'b 3');
    expect(copiedFrom('After')).toBe('b 1\nb 2\n');
    select('After', 'b 9', '/c.ts');
    expect(copiedFrom('After')).toBe('b 9\nb 10');
    // It isn't left to the browser, which would take what's drawn.
    select('After', '\nsrc/c', '/c.ts');
    expect(copiedFrom('After')).toBeUndefined();
    expect(on.copied).not.toHaveBeenCalled();
  });

  test('takes as many lines as there are', () => {
    const long = numbered(65_000);
    const lines = { old: [], new: long };
    open(events(), {
      layout: 'inline',
      files: ['y', 'z'].map((id) => ({ ...files[1]!, id, path: `${id}.ts`, lines })),
    });
    vimIn('Changes').content.focus();
    vimIn('Changes').keys('V', 'G');
    // Said by itself: what differs would be all 130,000.
    expect(copiedFrom('Changes') === [...long, ...long].join('\n')).toBe(true);
  });

  test.each([
    ['by characters', ['3', 'l', 'v'], 2, ['2', 'l']],
    ['by lines, upwards', ['V'], -2, []],
    ['as a block', ['<C-v>'], 1, ['2', 'l']],
    ['into a fold, which goes whole', ['V'], 6, []],
  ])('is the same selected again in another view, with Vim keys, %s', (_, first, by, last) => {
    const picked = (shown: DiffView) => {
      const selected = shown.selected();
      shown.focus();
      return {
        selected,
        copied: copiedFrom('After'),
        mode: vimIn('After').mode,
      };
    };
    const shown = open();
    expect(shown.selected()).toBeUndefined();
    shown.reveal(onLine('a', 'new', 20));
    shown.focus();
    vimIn('After').keys(...first, ...lineKeys('After', by), ...last);
    const was = picked(shown);
    expect(was.mode).toBe('visual');
    // Vim goes on from there.
    const further = (from: DiffView) => {
      vimIn('After').keys('1', '2', 'G');
      return picked(from);
    };
    const on = further(shown);
    closeView(shown);
    const next = open();
    expect(next.select(was.selected!)).toBe(true);
    expect(picked(next)).toEqual(was);
    expect(further(next)).toEqual(on);
    vimIn('After').keys('<Esc>');
    expect(next.selected()).toBeUndefined();
  });

  test.each([
    ['a triple click on one', 'line 19', 'line 20'],
    ['a drag up from the start of one', 'line 20', '9\nline 20'],
  ])('is the same whole lines again in another view, after %s and `V`', (_, from, to) => {
    const shown = open();
    select('After', from, to);
    vimIn('After').keys('V');
    const [was, selected] = [pickedIn(shown), shown.selected()!];
    expect(was.copied).toBe('line 19\nline 20');
    closeView(shown);
    const next = open();
    expect(next.select(selected)).toBe(true);
    expect(pickedIn(next)).toEqual(was);
  });

  test('is selected again in another view only in its own column, with no other lines among it', () => {
    const shown = open(events(), { layout: 'inline' });
    shown.reveal(onLine('a', 'new', 4));
    shown.focus();
    vimIn('Changes').keys('V', ...lineKeys('Changes', 3));
    const selected = shown.selected()!;
    expect(copiedFrom('Changes')).toBe('line 4\nline 5\nline 5, changed\nline 6');
    closeView(shown);
    const split = open();
    expect(split.select(selected)).toBe(false);
    closeView(split);
    const next = open(events(), { layout: 'inline' });
    expect(next.select({ ...selected, across: selected.across.slice(1) })).toBe(false);
    expect(next.selected()).toBeUndefined();
    expect(next.select(selected)).toBe(true);
    next.focus();
    expect(copiedFrom('Changes')).toBe('line 4\nline 5\nline 5, changed\nline 6');
  });

  test.each([
    ['from within a line of them', () => select('After', 'ine 9', 'line 19')],
    ['to within one', () => select('After', 'line 8', 'e 17')],
    ['within one', () => select('After', 'ine 12', '2\nline 13')],
    ['some of them, whole', () => vimIn('After').keys('1', '1', 'G', 'V', '1', '4', 'G')],
  ])(
    'is the same selected again where its lines are collapsed, or aren’t any more, %s',
    (_, takes) => {
      for (const folded of [true, false]) {
        const was = open();
        if (!folded) was.fold(onLine('a', 'new', 12), 'open');
        was.focus();
        takes();
        const [copied, selected] = [copiedFrom('After'), was.selected()!];
        closeView(was);
        const next = open();
        if (folded) next.fold(onLine('a', 'new', 12), 'open');
        expect(next.select(selected)).toBe(true);
        next.focus();
        expect(copiedFrom('After')).toBe(copied);
        closeView(next);
      }
    },
  );

  test('is said as one thing until another is, however it’s selected', () => {
    const shown = open();
    shown.reveal(onLine('a', 'new', 8));
    shown.focus();
    // Onto the fold of new lines 9 to 17, by one of its lines.
    vimIn('After').keys('V', '1', '1', 'G');
    const lines = shown.selected()!;
    expect(lines.across).toEqual([{ file: 'a', side: 'new', from: 8, to: 17 }]);
    expect(shown.selected()).toBe(lines);
    vimIn('After').keys('v');
    expect(shown.selected()).toMatchObject({ vim: 'characters', across: lines.across });
    vimIn('After').keys('1', '9', 'G');
    expect(shown.selected()!.across).toEqual([{ file: 'a', side: 'new', from: 8, to: 18 }]);
  });

  test('on a header it’s the file’s path, by the cursor alone or selected', () => {
    const shown = open();
    shown.reveal(onHeader('b', 'new'));
    shown.focus();
    expect(copiedFrom('After')).toBe('src/b.ts');
    vimIn('After').keys('V');
    expect(copiedFrom('After')).toBe('src/b.ts');
  });

  test('takes collapsed lines too, whole at an end of what’s selected', () => {
    const on = { ...events(), copied: vi.fn<NonNullable<DiffEvents['copied']>>() };
    const shown = open(on);
    shown.reveal(onLine('a', 'new', 8));
    shown.focus();
    // Onto the fold of new lines 9 to 17, by one of its lines.
    vimIn('After').keys('V', '1', '1', 'G');
    expect(copiedFrom('After')).toBe(aNew.slice(7, 17).join('\n'));
    // Cut at neither end, though the line it ends in, and the one it starts in, are.
    select('After', 'line 8', '11\nline 12');
    expect(copiedFrom('After')).toBe(aNew.slice(7, 17).join('\n'));
    select('After', '11\nline 12', 'line 19');
    expect(copiedFrom('After')).toBe(`${aNew.slice(8, 18).join('\n')}\n`);
    select('After', 'line 8', 'line 19');
    expect(copiedFrom('After')).toBe(`${aNew.slice(7, 18).join('\n')}\n`);
    expect(on.copied).not.toHaveBeenCalled();
  });

  test.each(['split', 'inline'] as const)(
    'a file that isn’t loaded is said, and not a binary one, or one with nothing on that side, %s',
    (layout) => {
      const on = { ...events(), copied: vi.fn<NonNullable<DiffEvents['copied']>>() };
      const image: DiffFile = { ...files[3]!, id: 'i', path: 'logo.png', skip: 'binary' };
      const shown = open(on, { layout, files: [...files, image] });
      const label = layout === 'split' ? 'After' : 'Changes';
      shown.reveal(onLine('b', 'new', 10));
      shown.focus();
      vimIn(label).keys('V', 'G');
      const deleted = layout === 'split' ? [] : numbered(8, 'c');
      expect(copiedFrom(label)).toBe(['b 10', ...deleted].join('\n'));
      expect(on.copied.mock.lastCall).toEqual([{ lines: 0, files: 1 }, false]);
      expect(shown.keyState().target).toMatchObject({ unloaded: 1 });
      // As a count takes them too.
      vimIn(label).keys('<Esc>');
      shown.reveal(onLine('b', 'new', 10));
      vimIn(label).keys('2', '0');
      expect(shown.keyState().target).toMatchObject({ unloaded: 1 });
    },
  );
});

/** Presses `keys` on a line of a diff, and says what became of it. */
function pressing(keys: string[]) {
  const on = events();
  const shown = open(on);
  shown.reveal(onLine('a', 'new', 10));
  shown.focus();
  const after = vimIn('After');
  const before = { text: after.text, cursor: after.cursor };
  after.keys(...keys);
  return { on, shown, after, before };
}

describe('insert mode', () => {
  const normal = [
    ['i'],
    ['I'],
    ['a'],
    ['A'],
    ['o'],
    ['O'],
    ['3', 'o'],
    ['s'],
    ['S'],
    ['C'],
    ['c', 'c'],
    ['c', 'w'],
    ['R'],
    ['g', 'i'],
    ['g', 'I'],
  ];
  const visual = [
    ['v', 'c'],
    ['v', 's'],
    ['V', 'c'],
    ['V', 'R'],
    ['<C-v>', 'I'],
    ['<C-v>', 'A'],
  ];

  test.each(titled(normal))(
    '%s doesn’t enter insert or replace mode in a diff, nor move',
    (_, keys) => {
      const { on, shown, after, before } = pressing(keys);
      expect(after.mode).toBe('normal');
      expect(shown.keyState().mode).toBe('normal');
      expect(after.text).toBe(before.text);
      expect(after.cursor).toBe(before.cursor);
      expect(on.mode).not.toHaveBeenCalledWith('insert');
    },
  );

  test.each(titled(visual))(
    '%s doesn’t enter insert or replace mode from visual mode',
    (_, keys) => {
      const { on, shown, after, before } = pressing(keys);
      expect(after.mode).not.toBe('insert');
      expect(shown.keyState().mode).not.toBe('insert');
      expect(after.text).toBe(before.text);
      expect(on.mode).not.toHaveBeenCalledWith('insert');
    },
  );

  test.each(
    titled([['x'], ['d', 'd'], ['y', 'y', 'p'], ['J'], ['r', 'X'], ['>', '>'], ['~'], ['<C-a>']]),
  )('%s changes no text in a diff', (_, keys) => {
    open();
    view!.reveal(onLine('a', 'new', 10));
    const after = vimIn('After');
    const { text } = after;
    after.keys(...keys);
    expect(after.text).toBe(text);
  });
});

describe('comment boxes', () => {
  test('a box opens with its draft, in insert mode, as a scope of its own', () => {
    const shown = open();
    const on = composerEvents();
    const box = shown.compose(at('a', 'new', 10), 'A draft', on);
    expect(box.text).toBe('A draft');
    const comment = vimIn('Comment');
    expect(comment.mode).toBe('insert');
    box.insert('!');
    expect(box.text).toBe('A draft!');
    expect(on.change).toHaveBeenLastCalledWith('A draft!');
    box.insert(' More.');
    expect(box.text).toBe('A draft! More.');
    const scope = findScope(comment.content);
    expect(scope.name).toBe('box');
    expect(isKeySource(scope.source) && scope.source.keyState()).toMatchObject({
      mode: 'insert',
      target: { kind: 'line', at: at('a', 'new', 10) },
    });
    expect(findScope(vimIn('After').content).name).toBe('diff');
  });

  test('focus() puts the cursor at the end of the text, in insert mode, from either mode', () => {
    const shown = open();
    const box = shown.compose(at('a', 'new', 10), 'First\nSecond', composerEvents());
    const comment = vimIn('Comment');
    box.replace(0, box.text.length, 'One\nTwo\nThree');
    box.focus();
    expect(comment.mode).toBe('insert');
    expect(comment.cursor).toBe(box.text.length);
    press(comment.content, 'Escape');
    comment.keys('g', 'g');
    box.focus();
    expect(comment.mode).toBe('insert');
    expect(comment.cursor).toBe(box.text.length);
  });

  test('a box under a thread, or the last line of a span, acts on them', () => {
    const shown = open();
    shown.setThreads([thread('here', at('a', 'new', 10))], plain().render);
    shown.compose({ thread: 'here' }, '', composerEvents());
    const scope = findScope(vimIn('Comment').content);
    expect(isKeySource(scope.source) && scope.source.keyState().target).toEqual({
      kind: 'line',
      at: at('a', 'new', 10),
      thread: 'here',
    });
    const span = { file: 'a', side: 'old', from: 2, to: 4 } as const;
    const second = shown.compose(span, 'On three lines', composerEvents());
    expect(second.text).toBe('On three lines');
    expect(parent!.querySelectorAll('.lo-diffcomposer')).toHaveLength(2);
  });

  test('⌘⏎ sends as the filled button does, ⌥⏎ the other way, and Esc Esc closes, keeping the draft', () => {
    const shown = open();
    const on = composerEvents();
    shown.compose(at('a', 'new', 10), 'Hello', on);
    const { content } = vimIn('Comment');
    // jsdom isn't a Mac, so `⌘` is Ctrl.
    press(content, 'Enter', { ctrlKey: true });
    expect(on.submit).toHaveBeenLastCalledWith('main');
    press(content, 'Enter', { altKey: true });
    expect(on.submit).toHaveBeenLastCalledWith('other');
    press(content, 'Escape');
    expect(vimIn('Comment').mode).toBe('normal');
    press(content, 'Escape');
    expect(on.close).toHaveBeenCalledWith(true);
    expect(parent!.querySelector('.lo-diffcomposer')).toBeNull();
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 10));
  });

  test('⌘⏎ held down, or doubled, sends once, and sends again once another key was pressed', () => {
    const on = composerEvents();
    open().compose(at('a', 'new', 10), 'Hello', on);
    const { content } = vimIn('Comment');
    press(content, 'Enter', { ctrlKey: true });
    press(content, 'Enter', { ctrlKey: true, repeat: true });
    press(content, 'Enter', { ctrlKey: true });
    expect(on.submit).toHaveBeenCalledOnce();
    press(content, 'a');
    press(content, 'Enter', { ctrlKey: true });
    expect(on.submit).toHaveBeenCalledTimes(2);
  });

  test('an empty box closes with nothing to keep, and close() closes it quietly', () => {
    const shown = open();
    const on = composerEvents();
    shown.compose(at('a', 'new', 10), '', on);
    const { content } = vimIn('Comment');
    press(content, 'Escape');
    press(content, 'Escape');
    expect(on.close).toHaveBeenCalledWith(false);
    const quiet = composerEvents();
    shown.compose(at('a', 'new', 12), 'x', quiet).close();
    expect(quiet.close).not.toHaveBeenCalled();
    expect(parent!.querySelector('.lo-diffcomposer')).toBeNull();
  });

  test("a box keeps its own jumps, which aren't the diff's", () => {
    const on = events();
    const shown = open(on);
    shown.compose(at('a', 'new', 10), 'one\ntwo\nthree\nfour', composerEvents());
    const comment = vimIn('Comment');
    comment.keys('<Esc>', 'g', 'g', '3', 'G');
    const line = () => comment.text.slice(0, comment.cursor).split('\n').length;
    expect(line()).toBe(3);
    comment.keys('<C-o>');
    expect(line()).toBe(1);
    comment.keys('<C-o>');
    expect(line()).toBe(4);
    comment.keys('<C-i>');
    expect(line()).toBe(1);
    expect(on.jumped).not.toHaveBeenCalled();
  });

  test('a box opened where one is open is the same box', () => {
    const shown = open();
    const first = shown.compose(at('a', 'new', 10), 'First', composerEvents());
    const again = shown.compose(at('a', 'new', 10), 'Second', composerEvents());
    expect(again).toBe(first);
    expect(again.text).toBe('First');
  });

  test("a box goes only under a line that's shown", () => {
    const shown = open();
    const shownLine = 'A comment box goes under a line of a file that is shown.';
    expect(() => shown.compose(at('a', 'new', 0), '', composerEvents())).toThrow(shownLine);
    expect(() => shown.compose(at('d', 'new', 1), '', composerEvents())).toThrow(shownLine);
  });

  test("a frame draws in the box's parts, and is taken down with the box", () => {
    const shown = open();
    const destroy = vi.fn<() => void>();
    const frame = vi.fn<BoxFrame>((parts) => {
      parts.head.textContent = 'Writing';
      parts.foot.textContent = 'Add to the review';
      return { destroy };
    });
    const box = shown.compose(at('a', 'new', 10), '', composerEvents(), frame);
    expect(frame).toHaveBeenCalledWith(expect.anything(), box);
    const drawn = parent!.querySelector('.lo-diffcomposer')!;
    expect([...drawn.children].map((part) => part.className)).toEqual([
      'lo-diffcomposer__head',
      'lo-diffcomposer__note',
      'lo-diffcomposer__body',
      'lo-diffcomposer__uploads',
      'lo-diffcomposer__foot',
    ]);
    expect(drawn.querySelector('.lo-diffcomposer__head')!.textContent).toBe('Writing');
    box.close();
    expect(destroy).toHaveBeenCalledOnce();
  });

  test('⌘⇧V shows the preview in the editor’s place, out of insert mode, where the box’s keys still work', () => {
    const shown = open();
    const on = boxEvents();
    const box = shown.compose(at('a', 'new', 10), 'Hello', on);
    const comment = vimIn('Comment');
    press(comment.content, 'v', { ctrlKey: true, shiftKey: true });
    expect(on.preview).toHaveBeenLastCalledWith(true);
    expect(box.previewing).toBe(true);
    expect(comment.mode).toBe('normal');
    const preview = parent!.querySelector<HTMLElement>('.lo-diffcomposer__preview')!;
    expect(preview.hidden).toBe(false);
    expect(parent!.querySelector<HTMLElement>('.lo-diffcomposer .cm-editor')!.hidden).toBe(true);
    expect(document.activeElement).toBe(preview);
    press(preview, 'Enter', { ctrlKey: true });
    expect(on.submit).toHaveBeenLastCalledWith('main');
    press(preview, 'v', { ctrlKey: true, shiftKey: true });
    expect(on.preview).toHaveBeenLastCalledWith(false);
    expect(preview.hidden).toBe(true);
    box.preview(true);
    press(preview, 'Escape');
    expect(on.close).toHaveBeenCalledWith(true);
    expect(parent!.querySelector('.lo-diffcomposer')).toBeNull();
  });

  test('⌘⇧A asks for files, and files dropped or pasted go to the caller, not into the text', () => {
    const shown = open();
    const on = boxEvents();
    const box = shown.compose(at('a', 'new', 10), 'Hello', on);
    const { content } = vimIn('Comment');
    press(content, 'a', { ctrlKey: true, shiftKey: true });
    expect(on.attach).toHaveBeenCalledOnce();
    const file = new File(['png'], 'shot.png', { type: 'image/png' });
    const dropzone = parent!.querySelector<HTMLElement>('.lo-diffcomposer__dropzone')!;
    content.dispatchEvent(carrying('dragenter', file));
    expect(on.dragging).toHaveBeenLastCalledWith(1);
    expect(dropzone.hidden).toBe(false);
    content.dispatchEvent(carrying('drop', file));
    expect(on.files).toHaveBeenLastCalledWith([file]);
    expect(on.dragging).toHaveBeenLastCalledWith(0);
    expect(dropzone.hidden).toBe(true);
    const paste = new Event('paste', { bubbles: true, cancelable: true });
    content.dispatchEvent(Object.assign(paste, { clipboardData: { files: [file] } }));
    expect(on.files).toHaveBeenCalledTimes(2);
    expect(box.text).toBe('Hello');
  });

  test.each(['insert', 'normal', 'visual'] as const)(
    'a Vim mapping in %s mode, as the keymap file’s vim lines make, can’t take the box’s keys',
    (mode) => {
      const shown = open();
      const on = boxEvents();
      shown.compose(at('a', 'new', 10), 'Hello', on);
      const comment = vimIn('Comment');
      // Mapped away, as `vim <mode> <C-CR> <Esc>` and the like would, in this mode and the others.
      const keys = ['<C-CR>', '<A-CR>', '<C-S-v>', '<C-S-a>', '<C-S-V>', '<C-S-A>'];
      shown.setVimKeys(
        (['insert', 'normal', 'visual'] as const).flatMap((each) =>
          keys.map((lhs) => ({ kind: 'map' as const, mode: each, keys: lhs, to: '<Esc>' })),
        ),
      );
      comment.keys('<Esc>');
      if (mode === 'insert') comment.keys('i');
      if (mode === 'visual') comment.keys('v');
      expect(comment.mode).toBe(mode);
      const { content } = comment;
      press(content, 'Enter', { ctrlKey: true });
      expect(on.submit).toHaveBeenLastCalledWith('main');
      press(content, 'Enter', { altKey: true });
      expect(on.submit).toHaveBeenLastCalledWith('other');
      press(content, 'v', { ctrlKey: true, shiftKey: true });
      expect(on.preview).toHaveBeenLastCalledWith(true);
      press(content, 'a', { ctrlKey: true, shiftKey: true });
      expect(on.attach).toHaveBeenCalledOnce();
    },
  );

  test('insert types at the cursor as it shows, and the preview gives back the mode it took', () => {
    const box = open().compose(at('a', 'new', 10), 'Hello', composerEvents());
    const comment = vimIn('Comment');
    // In normal mode the cursor is on the `o`: the text goes after it.
    comment.keys('<Esc>');
    box.insert('!');
    expect(box.text).toBe('Hello!');
    expect(comment.mode).toBe('normal');
    // Insert mode at the start, through the preview and back.
    comment.keys('0', 'i');
    box.preview(true);
    expect(comment.mode).toBe('normal');
    box.preview(false);
    expect(comment.mode).toBe('insert');
    box.insert('> ');
    expect(box.text).toBe('> Hello!');
    comment.keys('<Esc>');
    box.preview(true);
    box.preview(false);
    expect(comment.mode).toBe('normal');
  });

  test('insert and replace change the draft where they say, inside it', () => {
    const box = open().compose(at('a', 'new', 10), 'Hello world', composerEvents());
    box.replace(6, 11, 'there');
    expect(box.text).toBe('Hello there');
    box.replace(99, -1, 'Gone');
    expect(box.text).toBe('Gone');
  });

  test('a box opened as it was, as the view is drawn anew, keeps its mode, caret and undo history, where it is', () => {
    const box = open().compose(at('a', 'new', 10), '', composerEvents());
    box.insert('one\ntwo\nthree');
    vimIn('Comment').keys('<Esc>', 'g', 'g');
    const again = drawnAnew(box, { focus: true });
    const comment = vimIn('Comment');
    expect(comment.mode).toBe('normal');
    expect(comment.cursor).toBe(0);
    expect(parent!.contains(document.activeElement)).toBe(true);
    // Vim's keys, not text typed.
    comment.keys('d', 'd');
    expect(again.text).toBe('two\nthree');
    comment.keys('u');
    expect(again.text).toBe('one\ntwo\nthree');
    comment.keys('u');
    expect(again.text).toBe('');
  });

  test('a box opened as it was comes back in visual line or insert mode, or previewing, as it was', () => {
    const box = open().compose(at('a', 'new', 10), 'one\ntwo\nthree', composerEvents());
    vimIn('Comment').keys('<Esc>', '2', 'G', 'V');
    const lines = drawnAnew(box, { focus: true });
    expect(vimIn('Comment').mode).toBe('visual');
    // The whole line, as `V` selected it.
    vimIn('Comment').keys('d');
    expect(lines.text).toBe('one\nthree');
    // Insert mode after the `t` of `three`, where `d` left the cursor.
    vimIn('Comment').keys('0', 'l', 'i');
    const inserting = drawnAnew(lines, { focus: false });
    const comment = vimIn('Comment');
    expect([comment.mode, comment.cursor]).toEqual(['insert', 5]);
    inserting.preview(true);
    const previewing = drawnAnew(inserting, { focus: false });
    expect(previewing.previewing).toBe(true);
    expect(parent!.querySelector<HTMLElement>('.lo-diffcomposer__preview')!.hidden).toBe(false);
    // Back in insert mode where it was.
    previewing.preview(false);
    expect([vimIn('Comment').mode, vimIn('Comment').cursor]).toEqual(['insert', 5]);
  });

  test('a box opened as it was goes under its file’s header where the file is drawn closed, not while its lines are coming', () => {
    const shown = open();
    shown.setCollapsed('a', true);
    const kept = { text: 'Kept', editor: undefined };
    const shownLine = 'A comment box goes under a line of a file that is shown.';
    expect(() => shown.compose(at('a', 'new', 10), 'Kept', composerEvents())).toThrow(shownLine);
    const box = shown.compose(at('a', 'new', 10), 'Kept', composerEvents(), undefined, {
      kept,
      focus: false,
    });
    expect(box.text).toBe('Kept');
    const scope = findScope(vimIn('Comment').content);
    expect(isKeySource(scope.source) && scope.source.keyState().target).toEqual({
      kind: 'header',
      file: 'a',
      side: 'new',
    });
    // Drawn anew, with no file's diff in yet: it waits for the line.
    shown.destroy();
    parent!.remove();
    parent = document.createElement('div');
    document.body.append(parent);
    view = createDiffView(
      parent,
      { files, layout: 'split', vimKeys: motions, nonce: 'n' },
      events(),
    );
    expect(() =>
      view!.compose(at('a', 'new', 10), 'Kept', composerEvents(), undefined, { kept }),
    ).toThrow(shownLine);
  });

  test('a box outside any view tells the caller of Esc Esc, and goes on close()', () => {
    parent = document.createElement('div');
    document.body.append(parent);
    const on = composerEvents();
    const destroy = vi.fn<() => void>();
    const box = createComposer(parent, { draft: 'Kept', nonce: 'n', label: 'Reply' }, on, () => ({
      destroy,
    }));
    box.focus();
    const reply = vimIn('Reply');
    expect(reply.mode).toBe('insert');
    press(reply.content, 'Escape');
    press(reply.content, 'Escape');
    expect(on.close).toHaveBeenCalledWith(true);
    expect(parent.querySelector('.lo-diffcomposer')).not.toBeNull();
    box.close();
    expect(parent.querySelector('.lo-diffcomposer')).toBeNull();
    expect(destroy).toHaveBeenCalledOnce();
  });

  test('a box that takes focus is brought into view, by the least that shows all of it', async () => {
    // A pane 400 tall that scrolls, with the box 500 down it, 160 tall: 260 of it out of view.
    parent = document.createElement('div');
    parent.style.overflowY = 'auto';
    document.body.append(parent);
    Object.defineProperties(parent, {
      scrollHeight: { value: 2000 },
      clientHeight: { value: 400 },
    });
    const box = createComposer(parent, { draft: '', nonce: 'n', label: 'Reply' }, composerEvents());
    const frame = parent.querySelector('.lo-diffcomposer')!;
    vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 500, 800, 160));
    box.focus();
    await Promise.resolve();
    expect(parent.scrollTop).toBe(260);
    box.close();
  });
});

/**
 * The view drawn anew, as the window draws a diff again, with `box` open in it again on line 10 of
 * `a`'s newer side as it was, with `options`.
 */
function drawnAnew(box: Composer, options: ComposeOptions): Composer {
  const kept = box.keep();
  view?.destroy();
  parent?.remove();
  return open().compose(at('a', 'new', 10), kept.text, composerEvents(), undefined, {
    ...options,
    kept,
  });
}

/** A box's events, with those a frame hears. */
function boxEvents() {
  return {
    ...composerEvents(),
    preview: vi.fn<NonNullable<ComposerEvents['preview']>>(),
    attach: vi.fn<NonNullable<ComposerEvents['attach']>>(),
    files: vi.fn<NonNullable<ComposerEvents['files']>>(),
    dragging: vi.fn<NonNullable<ComposerEvents['dragging']>>(),
  };
}

/** A drag event of `type` carrying `file`, as jsdom has none. */
function carrying(type: string, file: File): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const dataTransfer = { types: ['Files'], items: [{ kind: 'file' }], files: [file] };
  return Object.assign(event, { dataTransfer });
}

/** Compose options naming a box `name`. */
function named(name: string) {
  return { name };
}

describe('threads', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    for (const undo of restore.splice(0)) undo();
  });

  test('the caller draws each thread once, under its line, and again as what it shows changes', () => {
    const shown = open();
    const { render, asked } = plain();
    shown.setThreads([thread('one', at('a', 'new', 4)), thread('two', at('a', 'old', 3))], render);
    expect(asked.toSorted()).toEqual(['draw one', 'draw two']);
    expect(said('one')).toBe('one: open, version 1');
    shown.setThreads([thread('one', at('a', 'new', 4)), thread('two', at('a', 'old', 3))], render);
    expect(asked).toHaveLength(2);
    shown.setThreads([thread('one', at('a', 'new', 4), true, 2)], render);
    expect(asked.slice(2).toSorted()).toEqual(['destroy two', 'update one']);
    expect(said('one')).toBe('one: open, version 2');
    expect(drawnThreads()).toEqual(['one']);
  });

  test('openThread opens, collapses or toggles one, and the caller’s say stands once it changes', () => {
    const shown = open();
    const { render, asked } = plain();
    const here = at('a', 'new', 4);
    shown.setThreads([thread('one', here)], render);
    expect(shown.openThread('one', 'toggle')).toBe(true);
    expect(said('one')).toBe('one: collapsed, version 1');
    expect(shown.openThread('one', false)).toBe(true);
    expect(shown.openThread('none', true)).toBe(false);
    shown.setThreads([thread('one', here, true, 2)], render);
    expect(said('one')).toBe('one: collapsed, version 2');
    shown.setThreads([thread('one', here, false, 2)], render);
    shown.setThreads([thread('one', here, true, 2)], render);
    expect(said('one')).toBe('one: open, version 2');
    expect(asked).toEqual(['draw one', 'update one', 'update one', 'update one']);
  });

  test.each([
    ['beside', { says: ['9 unchanged lines', '1'], tip: 'Show thread' }],
    ['between', { says: ['9 unchanged lines', 'New thread'], tip: 'Show new thread' }],
  ] as const)(
    'a thread that comes inside a fold on screen leaves it closed, its row saying so, until it’s opened there: %s lines',
    (mode, says) => {
      const shown = open();
      shown.setThreadsMode(mode);
      const { render } = plain();
      shown.setThreads([], render, { now: true });
      onScreen(['line 12']);
      const [first, ...rest] = runs();
      const inside = thread('inside', at('a', 'new', 12));
      shown.setThreads([inside], render);
      expect([runs(), firstFold(), drawnThreads()]).toEqual([[first, ...rest], says, []]);
      // It goes, and the row says what it did.
      shown.setThreads([], render);
      expect(firstFold()).toEqual({ says: [first], tip: undefined });
      shown.setThreads([inside], render);
      shown.fold({ kind: 'line', at: at('a', 'new', 10) }, 'open');
      expect(runs()).toEqual(['3 unchanged lines', '5 unchanged lines', ...rest]);
      expect(firstFold()).toEqual({ says: ['3 unchanged lines'], tip: undefined });
      expect(drawnThreads()).toEqual(mode === 'between' ? ['inside'] : []);
      // From then on its line shows whatever's closed, as any other thread's.
      shown.fold({ kind: 'line', at: at('a', 'new', 10) }, 'close');
      expect(runs()).toEqual(['3 unchanged lines', '5 unchanged lines', ...rest]);
    },
  );

  test.each(['beside', 'between'] as const)(
    'going to a thread that came inside a fold opens it there: %s lines',
    (mode) => {
      const { render } = plain();
      for (const go of [
        (shown: DiffView) => shown.showThread('inside'),
        (shown: DiffView) => shown.jump('thread', 1),
      ]) {
        const shown = open();
        shown.setThreadsMode(mode);
        shown.setThreads([], render, { now: true });
        onScreen(['line 12']);
        shown.setThreads([thread('inside', at('a', 'new', 12))], render);
        const rest = runs().slice(1);
        go(shown);
        expect(runs()).toEqual(['3 unchanged lines', '5 unchanged lines', ...rest]);
        expect(shown.probe.cursor()?.at).toMatchObject({ at: at('a', 'new', 12) });
        shown.destroy();
        parent!.remove();
        vi.restoreAllMocks();
      }
    },
  );

  test('a fold off screen opens for the threads that come inside it, as those there from the start do', () => {
    const { render } = plain();
    const shown = open();
    shown.setThreadsMode('beside');
    const rest = runs().slice(1);
    const inside = thread('inside', at('a', 'new', 12));
    shown.setThreads([inside], render, { now: true });
    expect(runs()).toEqual(['3 unchanged lines', '5 unchanged lines', ...rest]);
    shown.setThreads([], render);
    onScreen([]);
    shown.setThreads([inside], render);
    expect(runs()).toEqual(['3 unchanged lines', '5 unchanged lines', ...rest]);
  });

  test('a line on screen waits for threads that come or go there until it’s off screen', () => {
    let told = 0;
    const shown = open({
      ...events(),
      arrived: () => {
        told += 1;
      },
    });
    const screen = onScreen(['line 4']);
    const { render, asked } = plain();
    const below = thread('below', at('a', 'new', 22));
    shown.setThreads([thread('here', at('a', 'new', 4)), below], render);
    expect(drawnThreads()).toEqual(['below']);
    // Its line says a new thread has come, until it does.
    const marked = () =>
      [...scroller().querySelectorAll('.lo-arrived')].map(
        (each) => each.closest('.cm-line')?.textContent?.replace('New thread', '') ?? '',
      );
    expect(marked()).toEqual(['line 4']);
    // A button, named for what pressing it does: it lets the thread in.
    const marker = scroller().querySelector<HTMLElement>('.lo-arrived');
    expect(marker?.tagName).toBe('BUTTON');
    expect(marker?.getAttribute('type')).toBe('button');
    expect(marker?.getAttribute('aria-label')).toBe('Show new thread');
    expect(marker?.dataset['tip']).toBe('Show new thread');
    expect(marker?.dataset['command']).toBeUndefined();
    vi.useFakeTimers();
    try {
      marker!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      vi.advanceTimersByTime(TIP_DELAY);
      expect(document.querySelector('.lo-tip')?.textContent).toBe('Show new thread');
      marker!.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    } finally {
      vi.useRealTimers();
    }
    // And the caller is told, for a screen reader, which isn't reading where the mark is.
    expect(told).toBe(1);
    // With focus on it as it goes, focus goes to its line, not to the page.
    marker!.focus();
    expect(document.activeElement).toBe(marker);
    screen.lines.clear();
    scroller().dispatchEvent(new Event('scroll'));
    expect(drawnThreads()).toEqual(['here', 'below']);
    expect(marked()).toEqual([]);
    const editor = parent!.querySelector<HTMLElement>('.cm-editor[data-side="new"]')!;
    expect(editor.contains(document.activeElement)).toBe(true);
    const { state } = EditorView.findFromDOM(editor)!;
    expect(state.doc.lineAt(state.selection.main.head).text).toBe('line 4');
    // What a thread there says changes at once.
    screen.lines.add('line 4');
    shown.setThreads([thread('here', at('a', 'new', 4), true, 2), below], render);
    expect(asked.at(-1)).toBe('update here');
    shown.setThreads([below], render);
    expect(drawnThreads()).toEqual(['here', 'below']);
    // A thread going is no new thread.
    expect(marked()).toEqual([]);
    expect(told).toBe(1);
    screen.lines.clear();
    scroller().dispatchEvent(new Event('scroll'));
    expect(drawnThreads()).toEqual(['below']);
    expect(asked.at(-1)).toBe('destroy here');
  });

  test('with now, a line on screen takes its threads at once, as in a view not yet seen', () => {
    const shown = open();
    onScreen(['line 4']);
    shown.setThreads([thread('here', at('a', 'new', 4))], plain().render, { now: true });
    expect(drawnThreads()).toEqual(['here']);
  });

  test('a line takes its threads at once while the view is hidden, as behind another view', () => {
    const shown = open();
    onScreen(['line 4']);
    Object.assign(scroller(), { checkVisibility: () => false });
    shown.setThreads([thread('here', at('a', 'new', 4))], plain().render);
    expect(drawnThreads()).toEqual(['here']);
  });

  test('a thread on screen that changes size of its own is held as it was until it’s off screen', () => {
    const sizes = observers();
    const shown = open();
    shown.setThreads([thread('grows', at('a', 'new', 4))], plain().render);
    const screen = onScreen([], ['grows']);
    const card = parent!.querySelector<HTMLElement>('[data-thread-id="grows"]')!;
    const content = card.querySelector('.lo-diffthread__host')!;
    sizes.resize(content, 40);
    sizes.resize(content, 90);
    expect(card.style.height).toBe('40px');
    expect(card.classList).toContain('is-held');
    screen.threads.clear();
    scroller().dispatchEvent(new Event('scroll'));
    expect(card.style.height).toBe('90px');
    expect(card.classList).not.toContain('is-held');
  });

  test('one the reader acts on, or that wraps again, takes its new size next frame', async () => {
    const sizes = observers();
    const shown = open();
    shown.setThreads([thread('grows', at('a', 'new', 4))], plain().render);
    onScreen([], ['grows']);
    const card = parent!.querySelector<HTMLElement>('[data-thread-id="grows"]')!;
    const content = card.querySelector('.lo-diffthread__host')!;
    sizes.resize(content, 90);
    shown.openThread('grows', false);
    sizes.resize(content, 36);
    // Cut off as it was until then.
    expect(card.style.height).toBe('90px');
    await nextFrame();
    expect(card.style.height).toBe('36px');
    expect(card.classList).not.toContain('is-held');
    sizes.resize(content, 50);
    await nextFrame();
    expect(card.classList).toContain('is-held');
    // A click in one held lets it go.
    content.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(card.style.height).toBe('50px');
    expect(card.classList).not.toContain('is-held');
    sizes.resize(content, 70);
    await nextFrame();
    expect(card.style.height).toBe('70px');
    // Its text wrapped again, as the window changed width.
    sizes.resize(content, 120, 300);
    await nextFrame();
    expect(card.style.height).toBe('120px');
  });

  test('what comes under a comment box’s line once it’s closed, as its comment is sent, comes at once', () => {
    const shown = open();
    const { render } = plain();
    const first = shown.compose(at('a', 'new', 4), 'Mine', composerEvents());
    // New line 22 says `added two`.
    onScreen(['line 4', 'line 6', 'added two']);
    first.close();
    shown.setThreads([thread('mine', at('a', 'new', 4))], render);
    expect(drawnThreads()).toEqual(['mine']);
    // On another line, with one there already.
    shown.compose(at('a', 'new', 22), 'Another', composerEvents()).close();
    const mine = thread('mine', at('a', 'new', 4));
    shown.setThreads([mine, thread('sent', at('a', 'new', 22))], render);
    expect(drawnThreads()).toEqual(['mine', 'sent']);
    // Once it's come, the line is anyone's again.
    const sent = thread('sent', at('a', 'new', 22));
    shown.setThreads([mine, sent, thread('late', at('a', 'new', 22))], render);
    expect(drawnThreads()).toEqual(['mine', 'sent']);
    // Esc Esc sends nothing: a thread coming there after, with no input, waits as any does.
    shown.compose(at('a', 'new', 6), 'Not sent', composerEvents());
    const { content } = vimIn('Comment');
    press(content, 'Escape');
    press(content, 'Escape');
    shown.setThreads([mine, sent, thread('theirs', at('a', 'new', 6))], render);
    expect(drawnThreads()).toEqual(['mine', 'sent']);
    // Nor does a box dismissed, as a draft discarded is, and its caller hears nothing of it.
    const on = composerEvents();
    shown.compose(at('a', 'new', 4), 'Discarded', on).dismiss();
    expect(parent!.querySelector('.lo-diffcomposer')).toBeNull();
    expect(on.close).not.toHaveBeenCalled();
    shown.setThreads([mine, sent, thread('later', at('a', 'new', 4))], render);
    expect(drawnThreads()).toEqual(['mine', 'sent']);
  });

  test('a reply sent from a box on a thread on screen grows it in full, at once', async () => {
    const sizes = observers();
    const shown = open();
    const { render } = plain();
    shown.setThreads([thread('one', at('a', 'new', 4))], render);
    onScreen(['line 4'], ['one']);
    const card = parent!.querySelector<HTMLElement>('[data-thread-id="one"]')!;
    const content = card.querySelector('.lo-diffthread__host')!;
    sizes.resize(content, 40);
    const box = shown.compose({ thread: 'one' }, 'A reply', composerEvents());
    box.close();
    shown.setThreads([thread('one', at('a', 'new', 4), true, 2)], render);
    sizes.resize(content, 90);
    await nextFrame();
    expect(card.style.height).toBe('90px');
    expect(card.classList).not.toContain('is-held');
    // What the caller changes there of its own accord, after, is held.
    shown.setThreads([thread('one', at('a', 'new', 4), true, 3)], render);
    sizes.resize(content, 120);
    await nextFrame();
    expect(card.classList).toContain('is-held');
  });

  test('boxes named apart are boxes of their own: one in a thread goes right after it', () => {
    const shown = open();
    const both = [thread('one', at('a', 'new', 4)), thread('two', at('a', 'new', 4))];
    shown.setThreads(both, plain().render);
    const line = shown.compose(
      at('a', 'new', 4),
      'On the line',
      composerEvents(),
      undefined,
      named('line'),
    );
    const reply = shown.compose(
      { thread: 'one' },
      'A reply',
      composerEvents(),
      undefined,
      named('reply'),
    );
    const edit = shown.compose(
      { thread: 'one' },
      'An edit',
      composerEvents(),
      undefined,
      named('edit'),
    );
    // The same name is the same box.
    expect(shown.compose({ thread: 'one' }, '', composerEvents(), undefined, named('reply'))).toBe(
      reply,
    );
    const block = parent!.querySelector('.lo-diffthread')!;
    const order = [...block.children].map((each) =>
      each instanceof HTMLElement && each.dataset.threadId !== undefined
        ? each.dataset.threadId
        : (each.querySelector('.cm-content')?.textContent ?? ''),
    );
    expect(order).toEqual(['one', 'A reply', 'An edit', 'two', 'On the line']);
    for (const box of [reply, edit, line]) box.dismiss();
    expect(parent!.querySelector('.lo-diffcomposer')).toBeNull();
  });

  test('what comes under a thread the reader wrote to comes at once, until it comes or the claim goes', async () => {
    const sizes = observers();
    const shown = open();
    const { render } = plain();
    shown.setThreads([thread('one', at('a', 'new', 4))], render);
    onScreen(['line 4'], ['one']);
    const card = parent!.querySelector<HTMLElement>('[data-thread-id="one"]')!;
    const content = card.querySelector('.lo-diffthread__host')!;
    sizes.resize(content, 90);
    // Resolved, as the reader asked: it collapses at once, its line kept.
    shown.claimThread('one');
    const resolved = thread('one', at('a', 'new', 4), false, 2);
    shown.setThreads([resolved], render);
    sizes.resize(content, 36);
    await nextFrame();
    expect(card.style.height).toBe('36px');
    expect(card.classList).not.toContain('is-held');
    // Once it's come, what comes next waits, as any change does.
    shown.setThreads([resolved, thread('late', at('a', 'new', 4))], render);
    expect(drawnThreads()).toEqual(['one']);
    // A claim let go, as when the write changed nothing, leaves the line as it was.
    shown.setThreads([resolved], render);
    const letGo = shown.claimThread('one');
    letGo();
    shown.setThreads([thread('one', at('a', 'new', 4), false, 3)], render);
    sizes.resize(content, 50);
    await nextFrame();
    expect(card.classList).toContain('is-held');
    // A thread the view doesn't have claims nothing.
    expect(() => shown.claimThread('none')()).not.toThrow();
  });

  test('a thread claimed where it was, as a deleted one GitHub kept, comes back at once, and no other', () => {
    const shown = open();
    const { render } = plain();
    const one = thread('one', at('a', 'new', 22));
    shown.setThreads([one], render);
    onScreen(['line 4', 'line 6', 'added two'], ['one']);
    const back = thread('back', at('a', 'new', 4));
    shown.claimThread('back', back.at);
    shown.setThreads([one, back, thread('late', at('a', 'new', 6))], render);
    expect(new Set(drawnThreads())).toEqual(new Set(['back', 'one']));
  });

  test("a file's threads go under its header, in the newer column, whether or not its lines show", () => {
    const shown = open();
    const { render, asked } = plain();
    shown.setThreads([onFile('on a', 'a'), thread('line', at('a', 'new', 4))], render);
    expect(asked.toSorted()).toEqual(['draw line', 'draw on a']);
    const header = () =>
      parent!
        .querySelector('[data-thread-id="on a"]')
        ?.closest('.lo-fileblock')
        ?.querySelector('.lo-diffhead')
        ?.getAttribute('data-row');
    expect(header()).toBe('h:0');
    // The header's block in the newer column holds it; the older column's draws the header alone.
    const [before, after] = parent!.querySelectorAll('.cm-editor');
    expect(after!.querySelector('[data-thread-id="on a"]')).not.toBeNull();
    expect(before!.querySelector('[data-thread-id="on a"]')).toBeNull();
    // Closed into one block, the file keeps it under its header.
    shown.setCollapsed('a', true);
    expect(drawnThreads()).toEqual(['on a']);
    expect(header()).toBe('h:0');
    expect(shown.reveal({ kind: 'thread', thread: 'on a' })).toBe(true);
    expect(shown.probe.cursor()?.at).toEqual(onHeader('a', 'new'));
  });

  test("a file's header on screen waits for threads that come or go there, as a line does", () => {
    const shown = open();
    const screen = onScreen(['src/a.ts']);
    const { render } = plain();
    const below = thread('below', at('a', 'new', 22));
    shown.setThreads([onFile('here', 'a'), below], render);
    expect(drawnThreads()).toEqual(['below']);
    screen.lines.clear();
    scroller().dispatchEvent(new Event('scroll'));
    expect(drawnThreads()).toEqual(['here', 'below']);
    screen.lines.add('src/a.ts');
    shown.setThreads([below], render);
    expect(drawnThreads()).toEqual(['here', 'below']);
  });

  test('a box on a file goes under its header, after its threads, and acts on the header', () => {
    const shown = open();
    shown.setThreads([onFile('first', 'a')], plain().render);
    const on = composerEvents();
    shown.compose({ file: 'a' }, 'On the file', on);
    const block = parent!.querySelector('.lo-fileblock')!;
    expect(block.querySelectorAll('[data-thread-id], .lo-diffcomposer')).toHaveLength(2);
    expect(block.lastElementChild!.lastElementChild!.className).toContain('lo-diffcomposer');
    const scope = findScope(vimIn('Comment').content);
    expect(isKeySource(scope.source) && scope.source.keyState().target).toEqual(
      onHeader('a', 'new'),
    );
    // A box on a thread on the file is the same box; the file closed, it stays.
    expect(shown.compose({ thread: 'first' }, 'x', composerEvents()).text).toBe('On the file');
    shown.setCollapsed('a', true);
    expect(parent!.querySelectorAll('.lo-fileblock .lo-diffcomposer')).toHaveLength(1);
    // What the reader sent comes at once, the header on screen.
    onScreen(['src/a.ts']);
    shown.compose({ file: 'a' }, '', on).close();
    shown.setThreads([onFile('first', 'a'), onFile('sent', 'a')], plain().render);
    expect(drawnThreads()).toEqual(['first', 'sent']);
  });

  test('a key in a box its caller named acts on its line with the box named', () => {
    const shown = open();
    shown.compose(at('a', 'new', 10), '', composerEvents(), undefined, { name: 'mine' });
    const scope = findScope(vimIn('Comment').content);
    expect(isKeySource(scope.source) && scope.source.keyState().target).toEqual({
      kind: 'line',
      at: at('a', 'new', 10),
      box: 'mine',
    });
  });

  test('a box opened unfocused leaves focus where it was', () => {
    const shown = open();
    shown.reveal(onLine('a', 'new', 10));
    shown.focus();
    const before = document.activeElement;
    const box = shown.compose(at('a', 'new', 4), 'Restored', composerEvents(), undefined, {
      focus: false,
    });
    expect(box.text).toBe('Restored');
    expect(document.activeElement).toBe(before);
    expect(parent!.querySelector('.lo-diffcomposer')).not.toBeNull();
  });

  test('a box opened or grown with no input keeps what’s on screen, and one typed in its line', () => {
    const shown = open();
    shown.reveal(onLine('a', 'new', 10));
    shown.focus();
    const line = vi.spyOn(Aligner.prototype, 'anchorAt');
    const top = vi.spyOn(Aligner.prototype, 'anchorTop');
    // A draft restored opens for the reader: nothing they did asked for it.
    const restored = shown.compose(at('a', 'new', 4), 'Restored', composerEvents(), undefined, {
      focus: false,
    });
    expect(line).not.toHaveBeenCalled();
    expect(top).toHaveBeenCalled();
    // Each change to the box's text makes it a little taller.
    let height = 40;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      return this.classList.contains('lo-diffcomposer')
        ? new DOMRect(0, 0, 400, (height += 20))
        : new DOMRect();
    });
    top.mockClear();
    restored.replace(0, 0, 'Filled in ');
    expect(line).not.toHaveBeenCalled();
    expect(top).toHaveBeenCalled();
    // Typed in, it keeps its line, as one the reader opens does.
    restored.focus();
    restored.insert(' and typed');
    expect(line).toHaveBeenCalled();
    line.mockClear();
    shown.compose(at('a', 'new', 6), '', composerEvents());
    expect(line).toHaveBeenCalled();
  });

  test('a box its caller closes, as its answer came, keeps what’s on screen, and focus where it was', () => {
    const shown = open();
    shown.reveal(onLine('a', 'new', 10));
    shown.focus();
    const answered = shown.compose(at('a', 'new', 4), 'Sent', composerEvents());
    shown.compose(at('a', 'new', 6), 'Typing', composerEvents());
    const typing = document.activeElement;
    expect(typing?.closest('.lo-diffcomposer')?.textContent).toContain('Typing');
    const line = vi.spyOn(Aligner.prototype, 'anchorAt');
    const top = vi.spyOn(Aligner.prototype, 'anchorTop');
    answered.close();
    expect(line).not.toHaveBeenCalled();
    expect(top).toHaveBeenCalled();
    expect(document.activeElement).toBe(typing);
    // What was sent comes under its line, with no input either.
    line.mockClear();
    shown.setThreads([thread('sent', at('a', 'new', 4))], plain().render);
    expect(drawnThreads()).toEqual(['sent']);
    expect(line).not.toHaveBeenCalled();
    // With focus in it, focus goes to its line.
    const last = shown.compose(at('a', 'new', 8), 'Last', composerEvents());
    last.close();
    expect(document.activeElement?.closest('.lo-diffcomposer')).toBeNull();
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 8));
    // Also when what was sent came first, drawing the box again: its focus was on its way back.
    const sent = shown.compose(at('a', 'new', 10), 'Sent', composerEvents());
    shown.setThreads(
      [thread('sent', at('a', 'new', 4)), thread('mine', at('a', 'new', 10))],
      plain().render,
    );
    sent.close();
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 10));
    expect(document.activeElement).toBe(vimIn('After').content);
  });

  test('a box sent and closed on screen stays drawn, its comment on it, until the comment’s thread takes its place in one frame', async () => {
    const sizes = observers();
    const shown = open();
    const { render } = plain();
    const box = shown.compose(at('a', 'new', 4), 'Sent', composerEvents());
    shown.focus();
    onScreen(['line 4'], ['sent']);
    // The box, and what takes its place, are on screen too.
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
      return boxOrThread(this) ? oneRect(new DOMRect(0, 100, 400, 80)) : noRects();
    });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      if (this.classList.contains('lo-diffview')) return new DOMRect(0, 0, 800, 600);
      return boxOrThread(this) ? new DOMRect(0, 100, 400, 80) : new DOMRect();
    });
    box.freeze(true);
    const drawn = parent!.querySelector<HTMLElement>('.lo-diffcomposer')!;
    box.close();
    expect(parent!.querySelector('.lo-diffcomposer')).toBe(drawn);
    // Its thread comes under its line at once, taking no room until it's measured and a frame on.
    shown.setThreads([thread('sent', at('a', 'new', 4))], render);
    expect(drawnThreads()).toEqual(['sent']);
    const card = parent!.querySelector<HTMLElement>('[data-thread-id="sent"]')!;
    sizes.resize(card.querySelector('.lo-diffthread__host')!, 60);
    expect(card.style.height).toBe('0px');
    expect(parent!.querySelector('.lo-diffcomposer')).toBe(drawn);
    await nextFrame();
    expect(card.style.height).toBe('60px');
    expect(card.classList).not.toContain('is-held');
    expect(parent!.querySelector('.lo-diffcomposer')).toBeNull();
  });

  test('a box sent and closed on screen whose thread hasn’t come goes at the reader’s next input', async () => {
    const shown = open();
    const box = shown.compose(at('a', 'new', 4), 'Sent', composerEvents());
    shown.focus();
    onScreen(['line 4']);
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
      return boxOrThread(this) ? oneRect(new DOMRect(0, 100, 400, 80)) : noRects();
    });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      if (this.classList.contains('lo-diffview')) return new DOMRect(0, 0, 800, 600);
      return boxOrThread(this) ? new DOMRect(0, 100, 400, 80) : new DOMRect();
    });
    box.freeze(true);
    box.close();
    expect(parent!.querySelector('.lo-diffcomposer')).not.toBeNull();
    press(scroller(), 'j');
    await new Promise((resolve) => setTimeout(resolve));
    expect(parent!.querySelector('.lo-diffcomposer')).toBeNull();
  });

  test('a box closed once what it sent is drawn goes by itself, two frames on', async () => {
    const shown = open();
    const box = shown.compose(at('a', 'new', 4), 'Sent', composerEvents());
    shown.focus();
    onScreen(['line 4']);
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
      return boxOrThread(this) ? oneRect(new DOMRect(0, 100, 400, 80)) : noRects();
    });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      if (this.classList.contains('lo-diffview')) return new DOMRect(0, 0, 800, 600);
      return boxOrThread(this) ? new DOMRect(0, 100, 400, 80) : new DOMRect();
    });
    box.freeze(true);
    box.close(true);
    // A card that's still to be measured has a frame to take the box's place in.
    expect(parent!.querySelector('.lo-diffcomposer')).not.toBeNull();
    await nextFrame();
    await nextFrame();
    expect(parent!.querySelector('.lo-diffcomposer')).toBeNull();
  });

  test('frozen, as its text is taken to be sent, the box draws as it was, takes no key, and focus is on its line', () => {
    const shown = open();
    const box = shown.compose(at('a', 'new', 4), 'Sent as it is', composerEvents());
    const comment = vimIn('Comment');
    const drawn = parent!.querySelector<HTMLElement>('.lo-diffcomposer')!;
    // Its caller says it isn't sent yet each time it hears of the box, as when focus goes.
    drawn.addEventListener('focusout', () => box.freeze(false));
    box.focus();
    expect(comment.mode).toBe('insert');
    box.freeze(true);
    expect(comment.mode).toBe('normal');
    expect(drawn.contains(document.activeElement)).toBe(false);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 4));
    comment.keys('d', 'd');
    box.replace(0, 4, '');
    expect(box.text).toBe('Sent as it is');
    // It couldn't go after all: it's written in again.
    box.freeze(false);
    comment.keys('0', 'x');
    expect(box.text).toBe('ent as it is');
  });

  test(']t lands on each thread drawn, of a line or a file, and keys act on the one it landed on', () => {
    const shown = open();
    const landed: string[] = [];
    const render: RenderThread = (host, first) => {
      if (first.focused === true) landed.push(first.id);
      return {
        update(next) {
          if (next.focused === true) landed.push(next.id);
        },
        destroy() {},
      };
    };
    shown.setThreads(
      [
        thread('one', at('a', 'new', 4)),
        thread('two', at('a', 'new', 4)),
        onFile('on b', 'b'),
        onFile('also on b', 'b'),
      ],
      render,
    );
    expect(shown.threadsDrawn(at('a', 'new', 4))).toEqual(['one', 'two']);
    expect(shown.threadsDrawn({ file: 'b' })).toEqual(['on b', 'also on b']);
    shown.reveal(onLine('a', 'new', 1));
    shown.jump('thread', 1);
    expect(shown.keyState().target).toMatchObject({ kind: 'line', thread: 'one' });
    // The next on the same line: the cursor stays.
    shown.jump('thread', 1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 4));
    expect(shown.keyState().target).toMatchObject({ kind: 'line', thread: 'two' });
    shown.jump('thread', 1);
    expect(shown.keyState().target).toEqual({
      kind: 'header',
      file: 'b',
      side: 'new',
      thread: 'on b',
    });
    shown.jump('thread', 1);
    expect(shown.keyState().target).toMatchObject({ kind: 'header', thread: 'also on b' });
    shown.jump('thread', -2);
    expect(shown.keyState().target).toMatchObject({ kind: 'line', thread: 'two' });
    // Its card says the keyboard is on it.
    expect(landed).toEqual(['one', 'two', 'on b', 'also on b', 'two']);
  });

  test('a thread given another id is the thread it was: its card, and what ]t landed on and goes on from', () => {
    const shown = open();
    const { render, asked } = plain();
    const [mine, ours] = [thread('mine', at('a', 'new', 4)), onFile('ours', 'a')];
    shown.setThreads([thread('one', at('a', 'new', 4)), mine, ours], render);
    shown.reveal(onLine('a', 'new', 1));
    shown.jump('thread', 2);
    expect(shown.keyState().target).toMatchObject({ kind: 'line', thread: 'mine' });
    const cards = [...parent!.querySelectorAll('[data-thread-id]')];
    asked.length = 0;
    shown.setThreads(
      [
        thread('one', at('a', 'new', 4)),
        { ...mine, id: 'theirs', was: 'mine' },
        { ...ours, id: 'yours', was: 'ours' },
      ],
      render,
    );
    expect(drawnThreads()).toEqual(['yours', 'one', 'theirs']);
    expect([...parent!.querySelectorAll('[data-thread-id]')]).toEqual(cards);
    expect(asked.toSorted()).toEqual(['update theirs', 'update yours']);
    expect(shown.keyState().target).toMatchObject({ kind: 'line', thread: 'theirs' });
    expect(shown.threadsDrawn({ file: 'a' })).toEqual(['yours']);
    shown.jump('thread', -1);
    expect(shown.keyState().target).toMatchObject({ kind: 'line', thread: 'one' });
  });

  test('a thread on screen given another id has it at once, and nothing waits to come', () => {
    const shown = open();
    const { render } = plain();
    const mine = thread('mine', at('a', 'new', 4));
    shown.setThreads([mine], render);
    onScreen(['line 4'], ['mine']);
    shown.setThreads([{ ...mine, id: 'theirs', was: 'mine' }], render);
    expect(drawnThreads()).toEqual(['theirs']);
  });

  test('a file’s own thread shown by name is landed on, and `]t` goes on from it', () => {
    const landed = vi.fn<(id: string | undefined) => void>();
    const shown = open({ ...events(), landed });
    shown.setThreads([onFile('on b', 'b'), thread('two', at('b', 'new', 4))], plain().render);
    expect(shown.showThread('on b')).toBe(true);
    expect(landed).toHaveBeenLastCalledWith('on b');
    expect(shown.keyState().target).toMatchObject({ kind: 'header', thread: 'on b' });
    vimIn('After').keys('6', 'j', ']', 't');
    expect(landed).toHaveBeenLastCalledWith('two');
  });

  test('the only thread under the cursor’s line shows the keyboard is on it, while the code has focus', async () => {
    const shown = open();
    const keyed: [string, boolean][] = [];
    const render: RenderThread = () => ({
      update(next) {
        keyed.push([next.id, next.focused === true]);
      },
      destroy() {},
    });
    shown.setThreads([thread('one', at('a', 'new', 4))], render);
    shown.focus();
    shown.reveal(onLine('a', 'new', 4));
    expect(keyed).toEqual([['one', true]]);
    // On another line, or with focus elsewhere, no key acts on it.
    shown.reveal(onLine('a', 'new', 5));
    expect(keyed.at(-1)).toEqual(['one', false]);
    shown.reveal(onLine('a', 'new', 4));
    expect(keyed.at(-1)).toEqual(['one', true]);
    const other = document.body.appendChild(document.createElement('button'));
    other.focus();
    await Promise.resolve();
    expect(keyed.at(-1)).toEqual(['one', false]);
    other.remove();
  });

  test('a thread ]t landed on that’s no longer drawn there is no key’s to act on', () => {
    const shown = open();
    shown.setThreads(
      [thread('one', at('a', 'new', 4)), thread('two', at('a', 'new', 4))],
      plain().render,
    );
    shown.reveal(onLine('a', 'new', 1));
    shown.jump('thread', 2);
    expect(shown.keyState().target).toMatchObject({ kind: 'line', thread: 'two' });
    // It went, as when it was deleted: the line's only thread is what keys act on.
    shown.setThreads([thread('one', at('a', 'new', 4))], plain().render);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 4));
    expect(shown.keyState().target).toMatchObject({ kind: 'line', thread: 'one' });
    // Back beside another, it's not the one landed on until ]t lands on it again.
    shown.setThreads(
      [thread('one', at('a', 'new', 4)), thread('three', at('a', 'new', 4))],
      plain().render,
    );
    expect(shown.keyState().target).not.toHaveProperty('thread');
  });

  test('a thread waiting to come under a line on screen isn’t drawn there for a key to act on', () => {
    const shown = open();
    const screen = onScreen(['line 4']);
    shown.setThreads([thread('here', at('a', 'new', 4))], plain().render);
    expect(shown.threadsDrawn(at('a', 'new', 4))).toEqual([]);
    screen.lines.clear();
    scroller().dispatchEvent(new Event('scroll'));
    expect(shown.threadsDrawn(at('a', 'new', 4))).toEqual(['here']);
  });

  test("]t stops at a file's threads, on its header", () => {
    const shown = open();
    shown.setThreads([onFile('on b', 'b'), thread('line', at('b', 'new', 6))], plain().render);
    shown.reveal(onLine('a', 'new', 10));
    shown.jump('thread', 1);
    expect(shown.probe.cursor()?.at).toEqual(onHeader('b', 'new'));
    shown.jump('thread', 1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 6));
  });

  test('what waits or is held on screen changes on the reader’s next input, though a scroll could take it off', async () => {
    const sizes = observers();
    const shown = open();
    const { render } = plain();
    shown.setThreads([thread('one', at('a', 'new', 4))], render);
    onScreen(['line 4'], ['one']);
    Object.defineProperty(scroller(), 'scrollHeight', { configurable: true, value: 2000 });
    const card = parent!.querySelector<HTMLElement>('[data-thread-id="one"]')!;
    const content = card.querySelector('.lo-diffthread__host')!;
    sizes.resize(content, 40);
    sizes.resize(content, 90);
    expect(card.classList).toContain('is-held');
    // Threads that come after the reader has seen the line, as GitHub's answer comes late.
    shown.setThreads([thread('one', at('a', 'new', 4)), thread('two', at('a', 'new', 4))], render);
    expect(drawnThreads()).toEqual(['one']);
    press(scroller(), 'j');
    await new Promise((resolve) => setTimeout(resolve));
    expect(card.style.height).toBe('90px');
    expect(card.classList).not.toContain('is-held');
    expect(drawnThreads()).toEqual(['one', 'two']);
  });

  test('a key the registry takes is the reader’s next input too, as the listener tells the view of it', async () => {
    const shown = open();
    onScreen(['line 4']);
    shown.setThreads([thread('here', at('a', 'new', 4))], plain().render);
    expect(drawnThreads()).toEqual([]);
    // As `listen` sends it before the registry runs the key, which goes no further.
    vimIn('After').content.dispatchEvent(new Event(KEY_EVENT, { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve));
    expect(drawnThreads()).toEqual(['here']);
  });

  test.each([
    ['side by side', 'split', 'After'],
    ['inline', 'inline', 'Changes'],
  ] as const)(
    ']t counts the threads waiting on screen, which come as it’s pressed, %s',
    (_, layout, label) => {
      const shown = open(events(), { layout });
      shown.reveal(onLine('a', 'new', 1));
      onScreen(['line 1', 'line 4']);
      shown.setThreads(
        [thread('here', at('a', 'new', 4)), thread('further', at('a', 'new', 24))],
        plain().render,
      );
      expect(drawnThreads()).toEqual(['further']);
      vimIn(label).keys(']', 't');
      expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 4));
      expect(shown.keyState().target).toMatchObject({ kind: 'line', thread: 'here' });
      expect(drawnThreads()).toEqual(['here', 'further']);
    },
  );

  test('a reply that comes once its box closed on screen takes the box’s place as its thread grows', async () => {
    const sizes = observers();
    const shown = open();
    const { render } = plain();
    shown.setThreads([thread('one', at('a', 'new', 4))], render);
    onScreen(['line 4'], ['one']);
    // The box and the thread are on screen, each 80 px tall as first drawn.
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
      return boxOrThread(this) ? oneRect(new DOMRect(0, 100, 400, 80)) : noRects();
    });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      if (this.classList.contains('lo-diffview')) return new DOMRect(0, 0, 800, 600);
      return boxOrThread(this) ? new DOMRect(0, 100, 400, 80) : new DOMRect();
    });
    const card = parent!.querySelector<HTMLElement>('[data-thread-id="one"]')!;
    const content = card.querySelector('.lo-diffthread__host')!;
    sizes.resize(content, 40);
    const box = shown.compose({ thread: 'one' }, 'A reply', composerEvents());
    shown.focus();
    box.freeze(true);
    // Closed as the reply came in the thread's rows: the box stays, the reply on it.
    shown.setThreads([thread('one', at('a', 'new', 4), true, 2)], render);
    box.close();
    const drawn = parent!.querySelector<HTMLElement>('.lo-diffcomposer')!;
    // The thread grows a frame after it's measured, and the box goes in the same step.
    sizes.resize(content, 90);
    expect(card.style.height).toBe('40px');
    expect(parent!.querySelector('.lo-diffcomposer')).toBe(drawn);
    await nextFrame();
    expect(card.style.height).toBe('90px');
    expect(card.classList).not.toContain('is-held');
    expect(parent!.querySelector('.lo-diffcomposer')).toBeNull();
  });
});

/** Waits for the page's next frame. */
function nextFrame(): Promise<number> {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

/** What's undone after each test of threads. */
const restore: (() => void)[] = [];

/** The text the caller drew in thread `id`. */
function said(id: string): string | null {
  return parent!.querySelector(`[data-thread-id="${id}"]`)?.textContent ?? null;
}

/** The threads drawn, in the page's order. */
function drawnThreads(): (string | undefined)[] {
  return [...parent!.querySelectorAll<HTMLElement>('[data-thread-id]')].map(
    (each) => each.dataset.threadId,
  );
}

/**
 * jsdom lays nothing out: from now on the view's box is a screen, and on it are the lines that say
 * one of `lines`, `top` down it, and the threads whose ids are among `threads`. The rest are far
 * below it.
 */
function onScreen(lines: string[], threads: string[] = [], top = 100) {
  const screen = { lines: new Set(lines), threads: new Set(threads) };
  Object.defineProperty(scroller(), 'clientHeight', { configurable: true, value: 600 });
  const lineBlockAt: unknown = Reflect.get(EditorView.prototype, 'lineBlockAt');
  vi.spyOn(EditorView.prototype, 'lineBlockAt').mockImplementation(function (
    this: EditorView,
    pos: number,
  ) {
    const block: unknown =
      typeof lineBlockAt === 'function' ? Reflect.apply(lineBlockAt, this, [pos]) : undefined;
    if (!(block instanceof BlockInfo)) throw new Error('The editor has no line there.');
    const drawn = screen.lines.has(this.state.doc.lineAt(pos).text) ? top : 5000;
    const moved: unknown = Object.create(block, { top: { value: drawn }, height: { value: 20 } });
    if (!(moved instanceof BlockInfo)) throw new Error('The line could not be moved.');
    return moved;
  });
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
    return threadOf(this) === undefined ? noRects() : oneRect(new DOMRect(0, 0, 400, 40));
  });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.classList.contains('lo-diffview')) return new DOMRect(0, 0, 800, 600);
    const id = threadOf(this);
    if (id === undefined) return new DOMRect();
    return new DOMRect(0, screen.threads.has(id) ? top : 5000, 400, 40);
  });
  return screen;
}

/** Whether `element` is in a comment box, the room one left, or a thread. */
function boxOrThread(element: Element): boolean {
  return element.closest('.lo-diffcomposer, [data-thread-id]') !== null;
}

/** The thread `element` is in, if it's in one. */
function threadOf(element: Element): string | undefined {
  return element.closest<HTMLElement>('.lo-diffthread__thread')?.dataset.threadId;
}

/** A resize observer the tests make, and what it watches. */
interface Watch {
  callback: ResizeObserverCallback;
  watched: Set<Element>;
  observer: ResizeObserver;
}

/** Resize observers made from now on, which the test calls as the page would. */
function observers() {
  const made: Watch[] = [];
  const before = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    readonly #watch: Watch;
    constructor(callback: ResizeObserverCallback) {
      this.#watch = { callback, watched: new Set(), observer: this };
      made.push(this.#watch);
    }
    observe(element: Element): void {
      this.#watch.watched.add(element);
    }
    unobserve(element: Element): void {
      this.#watch.watched.delete(element);
    }
    disconnect(): void {
      this.#watch.watched.clear();
    }
  };
  restore.push(() => {
    globalThis.ResizeObserver = before;
  });
  return {
    /** Tells the observers watching `element` that it's `height` tall and `width` wide now. */
    resize(element: Element, height: number, width = 400): void {
      const size = { blockSize: height, inlineSize: width };
      const entry: ResizeObserverEntry = {
        target: element,
        borderBoxSize: [size],
        contentBoxSize: [size],
        devicePixelContentBoxSize: [size],
        contentRect: new DOMRect(0, 0, width, height),
      };
      for (const { callback, watched, observer } of made) {
        if (watched.has(element)) callback([entry], observer);
      }
    },
  };
}

/** Tells the view its box is `width` wide now, in a window `across` wide, or as wide as it was. */
function setWidth(
  sizes: ReturnType<typeof observers>,
  width: number,
  across = window.innerWidth,
): void {
  const was = window.innerWidth;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: across });
  onTestFinished(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: was });
  });
  Object.defineProperty(scroller(), 'offsetWidth', { configurable: true, value: width });
  sizes.resize(scroller(), 600, width);
}

/** A pointer event of `type` on an edge, at `x`. */
function pointer(type: string, x: number): PointerEvent {
  return new PointerEvent(type, { button: 0, clientX: x, pointerId: 1 });
}

describe('keys', () => {
  test("keyState says Vim's mode and whether it's in the middle of a command", () => {
    const shown = open();
    shown.reveal(onLine('a', 'new', 10));
    const after = vimIn('After');
    expect(shown.keyState()).toMatchObject({ mode: 'normal', pending: false });
    after.keys('2');
    expect(shown.keyState().pending).toBe(true);
    shown.clearPending();
    expect(shown.keyState().pending).toBe(false);
    after.keys('d');
    expect(shown.keyState().pending).toBe(true);
    shown.clearPending();
    after.keys('l');
    // The `d` went: `l` moved alone, where `dl` would have been refused.
    expect(shown.probe.cursor()?.at).toEqual(onLine('a', 'new', 10, 1));
    after.keys('v');
    expect(shown.keyState()).toMatchObject({ mode: 'visual', pending: false });
    shown.clearPending();
    expect(shown.keyState().mode).toBe('visual');
  });

  test('keyState says the count Vim holds when that’s all it holds', () => {
    const shown = open();
    shown.reveal(onLine('a', 'new', 10));
    const after = vimIn('After');
    expect(shown.keyState().count).toBeUndefined();
    after.keys('1', '2');
    expect(shown.keyState()).toMatchObject({ pending: true, count: 12 });
    after.keys('y');
    expect(shown.keyState()).toMatchObject({ pending: true, count: undefined });
    shown.clearPending();
    expect(shown.keyState().count).toBeUndefined();
  });

  test('the status bar hears Vim’s mode while the view has focus, and nothing after', async () => {
    const shown = open();
    shown.reveal(onLine('a', 'new', 10));
    shown.focus();
    const after = vimIn('After');
    after.content.focus();
    await Promise.resolve();
    expect(focusedMode()).toBe('NORMAL');
    after.keys('V');
    await Promise.resolve();
    expect(focusedMode()).toBe('V-LINE');
    after.keys('v');
    await Promise.resolve();
    expect(focusedMode()).toBe('VISUAL');
    after.keys('<Esc>');
    await Promise.resolve();
    expect(focusedMode()).toBe('NORMAL');
    after.content.blur();
    await vi.waitFor(() => {
      expect(focusedMode()).toBeUndefined();
    });
  });

  test('passKeys hands keys to Vim, as if typed', () => {
    const shown = open();
    shown.reveal(onLine('a', 'new', 10));
    shown.focus();
    shown.passKeys(['y', 'w']);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 10));
    shown.passKeys(['g', 'g']);
    expect(shown.probe.cursor()?.at).toEqual(onHeader('a', 'new'));
  });

  test('passKeys hands Vim nothing while focus is elsewhere in the view, where typed keys never reach it', () => {
    const shown = open();
    shown.reveal(onLine('a', 'new', 10));
    const outside = parent!.querySelector<HTMLElement>('.cm-scroller')!;
    outside.tabIndex = -1;
    outside.focus();
    shown.passKeys([']']);
    expect(shown.keyState().pending).toBe(false);
    shown.passKeys(['g', 'g']);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 10));
  });

  test('cursor and mode events follow the focused editor', () => {
    const on = events();
    const shown = open(on);
    shown.reveal(onLine('a', 'old', 7));
    shown.focus();
    expect(on.cursor).toHaveBeenLastCalledWith(onLine('a', 'old', 7, 0));
    vimIn('Before').keys('v');
    expect(on.mode).toHaveBeenLastCalledWith('visual');
    vimIn('Before').keys('<Esc>');
    expect(on.mode).toHaveBeenLastCalledWith('normal');
  });
});

describe('the file on screen', () => {
  test('is said once the editor has measured, and again only when it changes', async () => {
    const on = events();
    open(on);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(on.file.mock.calls).toEqual([['a']]);
  });
});

describe('headers and notes', () => {
  test("a header shows what it's given", () => {
    const shown = open();
    shown.reveal({ kind: 'file', file: 'b' });
    shown.setHeader('b', {
      additions: 10,
      deletions: 0,
      viewed: 'viewed',
      threads: { total: 3, unresolved: 2 },
      tags: ['new'],
    });
    const header = parent!.querySelector('.cm-content[aria-label="After"] [data-row="h:1"]')!;
    expect(header.classList.contains('is-viewed')).toBe(true);
    expect(header.textContent).toContain('new3');
    const count = header.querySelector('.lo-count');
    // A mark: its name is its tooltip, Lo's, and what a screen reader reads.
    expect(count?.getAttribute('data-tip')).toBe('2 / 3 threads unresolved');
    expect(count?.getAttribute('aria-label')).toBe('2 / 3 threads unresolved');
    expect(count?.hasAttribute('title')).toBe(false);
    expect(count?.classList.contains('is-open')).toBe(true);
    shown.setHeader('b', { additions: 10, deletions: 0, threads: { total: 1, unresolved: 0 } });
    const resolved = parent!.querySelector(
      '.cm-content[aria-label="After"] [data-row="h:1"] .lo-count',
    );
    expect(resolved?.getAttribute('aria-label')).toBe('1 resolved thread');
    expect(resolved?.classList.contains('is-open')).toBe(false);
  });

  test('a header draws its viewed mark as a ball', () => {
    const shown = open();
    shown.reveal({ kind: 'file', file: 'b' });
    expect(ballOf('h:1')).toBeNull();
    shown.setHeader('b', { additions: 1, deletions: 0, viewed: 'unviewed' });
    expect(ballOf('h:1')?.className).toBe('lo-diffhead__ball');
    expect(headerOf('h:1').classList.contains('is-viewed')).toBe(false);
    shown.setHeader('b', { additions: 1, deletions: 0, viewed: 'stale' });
    expect(ballOf('h:1')?.className).toBe('lo-diffhead__ball is-stale');
  });

  test('the viewed ball is a checkbox named "Viewed", and a file changed since says so', () => {
    const shown = open();
    shown.reveal({ kind: 'file', file: 'b' });
    shown.setHeader('b', { additions: 1, deletions: 0, viewed: 'unviewed' });
    expect(ballOf('h:1')?.getAttribute('role')).toBe('checkbox');
    expect(ballOf('h:1')?.getAttribute('aria-label')).toBe('Viewed');
    expect(ballOf('h:1')?.getAttribute('aria-checked')).toBe('false');
    expect(headerOf('h:1').querySelector('.lo-diffhead__changed')).toBeNull();
    shown.setHeader('b', { additions: 1, deletions: 0, viewed: 'viewed' });
    expect(ballOf('h:1')?.getAttribute('aria-checked')).toBe('true');
    // Changed since it was viewed, it isn't viewed: unchecked, with words beside it that say why.
    shown.setHeader('b', { additions: 1, deletions: 0, viewed: 'stale' });
    expect(ballOf('h:1')?.getAttribute('aria-checked')).toBe('false');
    expect(ballOf('h:1')?.hasAttribute('aria-description')).toBe(false);
    expect(headerOf('h:1').querySelector('.lo-diffhead__changed')?.textContent).toBe(
      'Changed since viewed',
    );
  });

  test('a click on the ball runs "Mark viewed" on its file, and its tip is the command’s', () => {
    const ran: Ran[] = [];
    let offline = false;
    const commands = testCommands(ran).map((command) =>
      command.id === 'diff.markViewed' && command.handler
        ? { ...command, handler: { ...command.handler, enabled: () => !offline || 'Offline' } }
        : command,
    );
    const release = holdRegistry(new Registry({ system: 'mac', commands }));
    vi.useFakeTimers();
    try {
      const shown = open();
      shown.reveal({ kind: 'file', file: 'b' });
      shown.setHeader('b', { additions: 1, deletions: 0, viewed: 'unviewed' });
      const tipOn = (): string | undefined => {
        ballOf('h:1')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        vi.advanceTimersByTime(TIP_DELAY);
        const words = document.querySelector('.lo-tip')?.textContent;
        ballOf('h:1')!.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
        return words ?? undefined;
      };
      expect(tipOn()).toBe('Mark viewede');
      expect(document.querySelector('.lo-tip')).toBeNull();
      ballOf('h:1')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(ran).toEqual([['diff.markViewed', expect.objectContaining({ kind: 'file' })]]);
      // Viewed, a click unmarks it, and the tip says so.
      shown.setHeader('b', { additions: 1, deletions: 0, viewed: 'viewed' });
      expect(tipOn()).toBe('Unmark viewede');
      // Where the command can't run, the ball is dimmed and its tip is the reason.
      offline = true;
      expect(tipOn()).toBe('Offline');
      expect(ballOf('h:1')?.getAttribute('aria-disabled')).toBe('true');
    } finally {
      vi.useRealTimers();
      release();
    }
  });

  test('a header reads once across both sides: the right column draws all of it', () => {
    const on = events();
    const shown = open(on);
    // The first file's, which both columns draw.
    shown.setHeader('a', {
      additions: 5001,
      deletions: 0,
      change: 'modified',
      tags: ['generated', 'lockfile'],
      viewed: 'unviewed',
    });
    expect(leftHeader().childElementCount).toBe(0);
    const right = headerOf('h:0');
    expect(right.querySelector('.lo-path')?.textContent).toBe('src/a.ts');
    expect(right.querySelector('.lo-stat')?.textContent).toBe('+5,001−0');
    expect(right.querySelector('.lo-diffhead__tags')?.textContent).toBe('generated · lockfile');
    expect(right.querySelector('.lo-diffhead__letter')?.getAttribute('aria-label')).toBe(
      'Modified',
    );
    const more = right.querySelector('.lo-diffhead__more')!;
    expect(more.getAttribute('aria-label')).toBe('More actions for a.ts');
    // The `⋯` opens the header's menu, as a right-click on the header does, as its opener, which
    // the menu says is expanded while it's open, so the `⋯` stays in sight.
    let opener: Element | undefined;
    on.menu.mockImplementationOnce(() => {
      opener = menuOpener();
    });
    more.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(on.menu).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'header', file: 'a' }),
      expect.any(Number),
      expect.any(Number),
    );
    expect(opener).toBe(more);
    expect(menuOpener()).toBeUndefined();
    // A file with no text changes draws no counts.
    shown.setHeader('a', { additions: 0, deletions: 0, counted: false, tags: ['binary'] });
    expect(headerOf('h:0').querySelector('.lo-stat')).toBeNull();
  });

  test('the pointer on either half of a header is on the whole band, which shows its `⋯`', () => {
    open();
    expect(halves()).toHaveLength(0);
    // Over the left column's gutter: the right column's half, with the `⋯`, takes it too.
    leftHeader().dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(halves()).toHaveLength(2);
    expect(headerOf('h:0').classList.contains('is-hover')).toBe(true);
    // Off the header, neither.
    document
      .querySelector('.cm-content[aria-label="After"] .cm-line')!
      .dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(halves()).toHaveLength(0);
  });

  test('the cursor on a header marks its band in both columns, focus there or not, and on a line in neither', async () => {
    const shown = open();
    shown.reveal(onHeader('a', 'new'));
    shown.focus();
    expect(headersThat('is-keyed')).toEqual(['h:0', 'h:0']);
    // Focus going elsewhere, as to the tree, leaves the mark where the keys go back to, and it
    // follows the cursor there.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    await Promise.resolve();
    expect(headersThat('is-keyed')).toEqual(['h:0', 'h:0']);
    shown.reveal(onHeader('b', 'new'));
    expect(new Set(headersThat('is-keyed'))).toEqual(new Set(['h:1']));
    shown.focus();
    shown.reveal(onLine('a', 'new', 3));
    expect(headersThat('is-keyed')).toEqual([]);
  });

  test('a header is ringed once a key brings the cursor to it, and until focus leaves the code', async () => {
    const shown = open();
    shown.reveal(onHeader('a', 'new'));
    shown.focus();
    await Promise.resolve();
    // Where the diff opens, or goes for a press in the tree, it's marked and no more.
    expect(headersThat('is-ringed')).toEqual([]);
    const content = document.activeElement!;
    content.dispatchEvent(new Event(KEY_EVENT, { bubbles: true }));
    expect(headersThat('is-ringed')).toEqual([]);
    shown.reveal(onHeader('b', 'new'));
    expect(new Set(headersThat('is-ringed'))).toEqual(new Set(['h:1']));
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    await Promise.resolve();
    expect(headersThat('is-ringed')).toEqual([]);
    expect(new Set(headersThat('is-keyed'))).toEqual(new Set(['h:1']));
    // Back in the code, by a click on another header.
    shown.focus();
    await Promise.resolve();
    content.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    shown.reveal(onHeader('a', 'new'));
    expect(headersThat('is-keyed')).toEqual(['h:0', 'h:0']);
    expect(headersThat('is-ringed')).toEqual([]);
  });

  test('a file closed over the cursor shows it on its header, ringed for a key and not for a click, until it’s open again', async () => {
    const shown = open();
    shown.reveal(onLine('a', 'new', 3));
    shown.focus();
    await Promise.resolve();
    const content = document.activeElement!;
    for (const [event, ringed] of [
      [KEY_EVENT, ['h:0', 'h:0']],
      ['pointerdown', []],
    ] as const) {
      content.dispatchEvent(new Event(event, { bubbles: true }));
      shown.fold(onLine('a', 'new', 3), 'toggle');
      expect(headersThat('is-keyed')).toEqual(['h:0', 'h:0']);
      expect(headersThat('is-ringed')).toEqual(ringed);
      shown.fold(onHeader('a', 'new'), 'toggle');
      expect(headersThat('is-keyed')).toEqual([]);
      expect(headersThat('is-ringed')).toEqual([]);
      expect(shown.probe.cursor()?.at).toEqual(onLine('a', 'new', 3, 0));
    }
    // Another file's closing leaves the cursor where it shows.
    shown.setCollapsed('b', true);
    expect(headersThat('is-keyed')).toEqual([]);
  });

  test('a note on the comparison sits above the sides', () => {
    open(events(), { note: { text: 'r3 → r5, since you last looked', tone: 'info' } });
    const note = parent!.querySelector('.lo-diffview > .lo-diffnote--info');
    expect(note?.textContent).toBe('r3 → r5, since you last looked');
  });
});

/** The header of the row `row` in the new side's editor. */
function headerOf(row: string): Element {
  return document.querySelector(`.cm-content[aria-label="After"] [data-row="${row}"]`)!;
}

/** The viewed ball in that header, if it draws one. */
function ballOf(row: string): Element | null {
  return headerOf(row).querySelector('.lo-diffhead__ball');
}

/** Types `words` at Vim's prompt `key`, `:` or `/`, in the editor labelled `label`, and `Enter`. */
function atPrompt(label: string, key: ':' | '/', words: string): void {
  const vim = vimIn(label);
  vim.keys(key);
  const prompt = vim.content.parentElement!.parentElement!.querySelector('input');
  if (!prompt) throw new Error('Vim opened no prompt.');
  prompt.value = words;
  prompt.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }),
  );
}

/** Runs `command` from Vim's `:` prompt in the editor labelled `label`, as `Enter` there does. */
function ex(label: string, command: string): void {
  atPrompt(label, ':', command);
}

describe('Ex commands', () => {
  test.each([
    's/line/x/',
    '%s/line/x/g',
    'j',
    '5,9j',
    'put',
    'normal x',
    'normal .',
    '3,8normal .',
    "'<,'>d",
    'g/line/d',
    'sort',
  ])(':%s keeps the cursor where it was, and the text', (command) => {
    const shown = open();
    shown.reveal(onLine('a', 'new', 10));
    shown.focus();
    const after = vimIn('After');
    after.keys('x');
    const before = { text: after.text, cursor: after.cursor };
    ex('After', command);
    expect(after.text).toBe(before.text);
    expect(after.cursor).toBe(before.cursor);
    expect(after.mode).toBe('normal');
  });

  test(':startinsert leaves the diff in normal mode', () => {
    const on = events();
    const shown = open(on);
    shown.reveal(onLine('a', 'new', 10));
    shown.focus();
    ex('After', 'startinsert');
    expect(vimIn('After').mode).toBe('normal');
    expect(on.mode).not.toHaveBeenCalledWith('insert');
  });

  test('a line number still moves the cursor there', () => {
    const shown = open();
    shown.reveal(onLine('a', 'new', 10));
    shown.focus();
    // Document line 31 is file line 30.
    ex('After', '31');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 30));
  });

  test.each([
    ['s/a/b/', true],
    [' :%s#a#b#g', true],
    ['.,$d', true],
    ["'<,'>norm .", true],
    ['/needle/,+3j', true],
    ['5', false],
    ['$', false],
    ['/needle/', false],
    ['set nu', false],
    ['noh', false],
    ['y', false],
    ['st', false],
    ['re', false],
  ] as const)('%s is an edit: %s', (command, edits) => {
    expect(editsText(command)).toBe(edits);
  });
});

describe("Lo's motions", () => {
  test('a motion no code view runs is refused, not left a dead key', () => {
    const shown = open();
    const unknown: VimKey = { kind: 'motion', command: 'tree.nextFolder', keys: ']d' };
    expect(() => shown.setVimKeys([...motions, unknown])).toThrow(
      'No code view runs tree.nextFolder as a motion: diffMotions doesn’t list it.',
    );
    // The keys in place before stay.
    shown.reveal(onLine('a', 'new', 1));
    vimIn('After').keys(']', 'c');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 5));
  });
});

describe('moved code', () => {
  test('is named by file ids, and code moved to or from a file the view lacks is left out', () => {
    const shown = open();
    const words = { old: [], new: [] };
    shown.setMoves([
      { from: { file: 'c', first: 1, last: 3 }, to: { file: 'b', first: 3, last: 5 }, words },
      { from: { file: 'gone', first: 1, last: 2 }, to: { file: 'b', first: 7, last: 8 }, words },
    ]);
    // Drawn: the files after `a`, at the end of the documents.
    shown.reveal(onHeader('c', 'old'));
    expect(labels('Before')).toEqual(['Moved tosrc/b.ts:3']);
    shown.reveal(onHeader('b', 'new'));
    expect(labels('After')).toEqual(['Moved fromsrc/c.ts:1']);
    shown.setMoves([]);
    expect(labels('After')).toEqual([]);
  });

  test('draws again only the files whose moves changed', () => {
    const shown = open();
    const words = { old: [], new: [] };
    const cToB = {
      from: { file: 'c', first: 1, last: 3 },
      to: { file: 'b', first: 3, last: 5 },
      words,
    };
    shown.setMoves([cToB]);
    const dispatched = vi.spyOn(EditorView.prototype, 'update');
    try {
      // The same moves again: nothing to draw.
      shown.setMoves([cToB]);
      expect(dispatched).not.toHaveBeenCalled();
      // One more, within `a`: only `a` is drawn again, on each side.
      shown.setMoves([
        cToB,
        { from: { file: 'a', first: 1, last: 1 }, to: { file: 'a', first: 5, last: 5 }, words },
      ]);
      expect(dispatched).toHaveBeenCalledTimes(2);
    } finally {
      dispatched.mockRestore();
    }
  });

  test('a label is a button to its other end, which takes no focus from the code', () => {
    const on = { ...events(), moved: vi.fn<NonNullable<DiffEvents['moved']>>() };
    const shown = open(on);
    const words = { old: [], new: [] };
    shown.setMoves([
      { from: { file: 'c', first: 1, last: 3 }, to: { file: 'b', first: 3, last: 5 }, words },
    ]);
    shown.reveal(onHeader('c', 'old'));
    const to = parent!.querySelector<HTMLElement>('[aria-label="Before"] .lo-movedlabel button');
    expect(to?.textContent).toBe('src/b.ts:3');
    // Named as the label reads.
    expect(to?.getAttribute('aria-label')).toBe('Moved to src/b.ts:3');
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    to!.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    to!.click();
    expect(on.moved).toHaveBeenCalledWith(at('b', 'new', 3));
    shown.reveal(onHeader('b', 'new'));
    parent!.querySelector<HTMLElement>('[aria-label="After"] .lo-movedlabel button')!.click();
    expect(on.moved).toHaveBeenLastCalledWith(at('c', 'old', 1));
  });

  test('otherEnd is where a moved line went or came from, line for line', () => {
    const shown = open();
    const words = { old: [], new: [] };
    shown.setMoves([
      { from: { file: 'c', first: 1, last: 3 }, to: { file: 'b', first: 3, last: 4 }, words },
    ]);
    expect(shown.otherEnd(at('c', 'old', 2))).toEqual(at('b', 'new', 4));
    // As far as the other end goes.
    expect(shown.otherEnd(at('c', 'old', 3))).toEqual(at('b', 'new', 4));
    expect(shown.otherEnd(at('b', 'new', 3))).toEqual(at('c', 'old', 1));
    expect(shown.otherEnd(at('c', 'old', 4))).toBeUndefined();
    expect(shown.otherEnd(at('b', 'old', 3))).toBeUndefined();
    expect(shown.otherEnd(at('gone', 'old', 1))).toBeUndefined();
  });

  test('otherEnd is the first line at an end whose file has no lines yet, and pairs them once it has', () => {
    const shown = open();
    const words = { old: [], new: [] };
    // `d` is kept out, as a large file is until `za`.
    shown.setMoves([
      { from: { file: 'c', first: 1, last: 3 }, to: { file: 'd', first: 4, last: 6 }, words },
    ]);
    expect(shown.otherEnd(at('c', 'old', 2))).toEqual(at('d', 'new', 4));
    expect(shown.otherEnd(at('d', 'new', 5))).toEqual(at('c', 'old', 1));
    const lines = { old: numbered(4, 'd'), new: numbered(8, 'd') };
    shown.setLines([{ id: 'd', lines }]);
    shown.setDiff('d', diffOf(lines));
    expect(shown.otherEnd(at('c', 'old', 2))).toEqual(at('d', 'new', 5));
    expect(shown.otherEnd(at('d', 'new', 5))).toEqual(at('c', 'old', 2));
  });

  test('otherEnd pairs the lines that aren’t blank, as moves are found, and comes back both ways', () => {
    const block = [
      'export function wrap(text: string): string[] {',
      '  const lines: string[] = [];',
      '',
      '  for (const word of text.split(" ")) {',
      '    lines.push(word);',
      '  }',
      '',
      '  return lines;',
      '}',
    ];
    // Moved from a to b, losing its first blank line, one line edited on the way.
    const moved = [...block.slice(0, 2), ...block.slice(3)].map((line) =>
      line === '    lines.push(word);' ? '    lines.push(word.trim());' : line,
    );
    const header = { additions: 1, deletions: 1 };
    const both: DiffFile[] = [
      {
        id: 'a',
        path: 'src/a.ts',
        change: 'modified',
        lines: { old: ['import x;', '', ...block], new: ['import x;'] },
        header,
      },
      {
        id: 'b',
        path: 'src/b.ts',
        change: 'modified',
        lines: { old: ['// b'], new: ['// b', ...moved] },
        header,
      },
    ];
    const found = diffPullRequest(
      both.map((file) => ({
        path: file.path,
        old: textOf(file.lines!.old),
        new: textOf(file.lines!.new),
      })),
    );
    const id = (file: number): string => both[file]!.id;
    expect(found.moves.map((move) => [move.from, move.to, move.edits.length])).toEqual([
      [
        expect.objectContaining({ file: 0, first: 3, last: 11 }),
        expect.objectContaining({ file: 1, first: 2, last: 9 }),
        1,
      ],
    ]);
    const shown = open(events(), { files: both });
    shown.setMoves(
      found.moves.map((move) => ({
        from: { file: id(move.from.file), first: move.from.first, last: move.from.last },
        to: { file: id(move.to.file), first: move.to.first, last: move.to.last },
        words: move.words,
      })),
    );
    // `for` to `for`, the edited line to the edited line, `return` to `return`.
    expect(shown.otherEnd(at('a', 'old', 6))).toEqual(at('b', 'new', 4));
    expect(shown.otherEnd(at('b', 'new', 4))).toEqual(at('a', 'old', 6));
    expect(shown.otherEnd(at('a', 'old', 7))).toEqual(at('b', 'new', 5));
    expect(shown.otherEnd(at('a', 'old', 10))).toEqual(at('b', 'new', 8));
    // A blank line goes with the next line that isn't.
    expect(shown.otherEnd(at('a', 'old', 5))).toEqual(at('b', 'new', 4));
    expect(shown.otherEnd(at('b', 'new', 7))).toEqual(at('a', 'old', 10));
    // Every line that isn't blank comes back to itself.
    for (const line of [3, 4, 6, 7, 8, 10, 11]) {
      const there = shown.otherEnd(at('a', 'old', line))!;
      expect(shown.otherEnd(there)).toEqual(at('a', 'old', line));
    }
  });
});

describe('loading', () => {
  test('a diff that comes before its lines leaves the file loading, and za asks once', () => {
    const on = events();
    const shown = open(on);
    const lines = { old: numbered(4, 'd'), new: [...numbered(4, 'd'), 'd 5'] };
    shown.reveal(onHeader('d', 'old'));
    shown.fold({ kind: 'file', file: 'd' }, 'toggle');
    shown.setDiff('d', diffOf(lines));
    expect(notes()).toEqual(['Showing…']);
    shown.fold({ kind: 'file', file: 'd' }, 'toggle');
    expect(on.load).toHaveBeenCalledTimes(1);
    shown.setLines([{ id: 'd', lines }]);
    expect(notes()).toEqual([]);
    expect(shown.lines({ file: 'd', side: 'new', from: 5, to: 5 })).toEqual(['d 5']);
  });
});

/** How many updates each editor of the page takes from here on, in the editors' order. */
function countUpdates(): () => (number | undefined)[] {
  const editors = [...document.querySelectorAll<HTMLElement>('.cm-editor')].flatMap(
    (dom) => EditorView.findFromDOM(dom) ?? [],
  );
  const updates = new Map<EditorView, number>();
  for (const editor of editors) {
    const counted = EditorView.updateListener.of((update) => {
      if (update.transactions.length > 0) {
        updates.set(update.view, (updates.get(update.view) ?? 0) + 1);
      }
    });
    editor.dispatch({ effects: StateEffect.appendConfig.of(counted) });
  }
  updates.clear();
  return () => editors.map((editor) => updates.get(editor));
}

/** `file` before its lines come. */
function onItsWay({ id, path, change, header }: DiffFile): DiffFile {
  return { id, path, change, header, coming: true };
}

/** `file`'s lines as they come, with their diff. */
function brought({ id, lines = { old: [], new: [] } }: DiffFile) {
  return { id, lines, diff: diffOf(lines) };
}

/** The reader presses a key in the diff, as the key listener sends it before the key's command. */
function pressed(): void {
  parent!.querySelector('.lo-diffview')!.dispatchEvent(new Event(KEY_EVENT));
}

/** A key that jumps `count` stops of `to`, pressed in the code. */
function pressJump(shown: DiffView, to: JumpTo, count: number): void {
  pressed();
  shown.jump(to, count);
}

/** Closes the view a test opened, for it to open another. */
function closeView(shown: DiffView): void {
  shown.destroy();
  view = undefined;
  parent?.remove();
}

/** What Vim says at the foot of the code, if anything. */
function vimSays(): string | null | undefined {
  return parent!.querySelector('.cm-vim-message')?.textContent;
}

describe('files on their way', () => {
  const [a, b, c] = [files[0]!, files[1]!, files[2]!];

  /** The new lines of `a` each jump stops at: the first, the second and the last. */
  const stops = [
    ['change', [5, 21, 37]],
    ['thread', [3, 22, 30]],
    ['note', [4, 8, 24]],
  ] as const;

  /** `a` on its way between two others, with the threads and the notes it stops at. */
  function onTheWay(on: DiffEvents = events()): DiffView {
    const shown = open(on, { files: [b, onItsWay(a), c] });
    shown.setThreads(
      stops[1][1].map((line) => thread(`on ${line}`, at('a', 'new', line))),
      plain().render,
    );
    shown.setMarks(stops[2][1].map((line) => overview('new', line - 1, line, `to ${line}`)));
    return shown;
  }

  test('show their headers, and then their lines, but one that starts closed', () => {
    const shown = open(events(), { files: [onItsWay(a), b, { ...onItsWay(c), collapsed: true }] });
    expect(notes()).toEqual(['Reading file…', 'Expand file']);
    shown.setLines([brought(a), brought(c)]);
    expect(notes()).toEqual(['Expand file']);
    shown.setCollapsed('c', false);
    expect(notes()).toEqual([]);
  });

  test.each([
    ['split', [1, 1]],
    ['inline', [1, 1, 1]],
  ] as const)('come in together, in one update of each editor, %s', (layout, once) => {
    const shown = open(events(), { files: [onItsWay(a), b, onItsWay(c)], layout });
    shown.reveal(onLine('b', 'new', 6));
    const updates = countUpdates();
    shown.setLines([brought(a), brought(c)]);
    expect(updates()).toEqual(once);
    // The one between them has only moved.
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 6));
    for (const place of [onLine('a', 'new', 22), onLine('a', 'old', 35), onLine('c', 'old', 3)]) {
      shown.reveal(place);
      expect(shown.probe.cursor()?.at).toMatchObject(place);
    }
  });

  test('a jump into one goes on to its line once it’s in, unless the reader moves on first', async () => {
    const jumps: ((shown: DiffView) => void)[] = [
      (shown) => shown.reveal(onLine('a', 'new', 22)),
      (shown) => shown.showThread('one'),
    ];
    for (const jump of jumps) {
      // By a key in the diff, or in another view beside it, as the threads panel.
      for (const movedOn of [undefined, '.lo-diffview', 'body']) {
        const shown = open(events(), { files: [onItsWay(a), b] });
        shown.setThreads([thread('one', at('a', 'new', 22))], plain().render);
        jump(shown);
        expect(shown.probe.cursor()?.at).toEqual(onHeader('a', 'new'));
        if (movedOn !== undefined) {
          document.querySelector(movedOn)!.dispatchEvent(new Event(KEY_EVENT));
        }
        shown.setLines([brought(a)]);
        await Promise.resolve();
        expect(shown.probe.cursor()?.at).toMatchObject(
          movedOn === undefined ? onLine('a', 'new', 22) : onHeader('a', 'new'),
        );
        closeView(shown);
      }
    }
  });

  test.each(stops)(
    'the next %s goes as far as its header, however far it was to go, and from there waits for its lines, each press one more',
    async (to, [first, second]) => {
      for (const [presses, line] of [
        [[1], first],
        [[1, 1], second],
        [[2], second],
      ] as const) {
        const on = events();
        const shown = onTheWay(on);
        shown.reveal(onLine('b', 'new', 10));
        pressJump(shown, to, 3);
        for (const count of presses) pressJump(shown, to, count);
        expect(shown.probe.cursor()?.at).toEqual(onHeader('a', 'new'));
        shown.setLines([brought(a)]);
        await Promise.resolve();
        expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', line));
        expect(on.jumped).toHaveBeenLastCalledWith(onHeader('a', 'new'), onLine('a', 'new', line));
        closeView(shown);
      }
    },
  );

  test.each(stops)(
    'the %s before, from below it, is its last, whether its lines come before the second press or after',
    async (to, [, , last]) => {
      for (const early of [false, true]) {
        const shown = onTheWay();
        shown.reveal(onHeader('c', 'new'));
        pressJump(shown, to, -1);
        expect(shown.probe.cursor()?.at).toEqual(onHeader('a', 'new'));
        if (!early) pressJump(shown, to, -1);
        shown.setLines([brought(a)]);
        await Promise.resolve();
        expect(shown.probe.cursor()?.at).toMatchObject(
          early ? onHeader('a', 'new') : onLine('a', 'new', last),
        );
        if (early) pressJump(shown, to, -1);
        expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', last));
        closeView(shown);
      }
    },
  );

  test('`]t` says when it stops short at a header, and when the reader leaves it', () => {
    for (const comes of [false, true]) {
      const strayed = vi.fn<NonNullable<DiffEvents['strayed']>>();
      const shown = onTheWay({ ...events(), strayed });
      shown.reveal(onLine('b', 'new', 10));
      strayed.mockClear();
      pressJump(shown, 'thread', 1);
      expect(shown.probe.cursor()?.at).toEqual(onHeader('a', 'new'));
      // Waiting there for its lines is no more of a move.
      if (!comes) pressJump(shown, 'thread', 1);
      expect(strayed.mock.calls).toEqual([['short']]);
      if (comes) shown.setLines([brought(a)]);
      vimIn('After').keys('j');
      expect(strayed.mock.calls).toEqual([['short'], ['moved']]);
      closeView(shown);
    }
  });

  test('from the arrows in its header, with the cursor in another file, the change waits there too', async () => {
    for (const [by, line] of [
      [1, 5],
      [2, 21],
    ] as const) {
      const shown = onTheWay();
      shown.reveal(onLine('b', 'new', 10));
      pressed();
      shown.jump('change', by, 'a');
      expect(shown.probe.cursor()?.at).toEqual(onHeader('a', 'new'));
      shown.setLines([brought(a)]);
      await Promise.resolve();
      expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', line));
      closeView(shown);
    }
  });

  test('back from its header, come to another way, goes on up', () => {
    const shown = onTheWay();
    shown.reveal(onHeader('a', 'new'));
    pressJump(shown, 'change', -1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 1));
  });

  test('a jump that waits is dropped by anything else the reader does, here or beside it, and starts again', async () => {
    for (const where of ['.lo-diffview', 'body']) {
      const shown = onTheWay();
      shown.reveal(onHeader('a', 'new'));
      pressJump(shown, 'change', 1);
      document.querySelector(where)!.dispatchEvent(new WheelEvent('wheel', { deltaY: 3 }));
      shown.setLines([brought(a)]);
      await Promise.resolve();
      expect(shown.probe.cursor()?.at).toEqual(onHeader('a', 'new'));
      pressJump(shown, 'change', 1);
      expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 5));
      closeView(shown);
    }
  });

  test.each([
    ['a key', KEY_EVENT],
    ['a click', 'pointerdown'],
    ['VoiceOver', 'mousedown'],
  ])('a popover opened by %s while a jump waits stays open, with focus', async (_by, input) => {
    const jumps: ((shown: DiffView) => void)[] = [
      (shown) => shown.reveal(onLine('a', 'new', 22)),
      (shown) => shown.showThread('one'),
      (shown) => {
        shown.reveal(onHeader('a', 'new'));
        pressJump(shown, 'thread', 1);
      },
    ];
    for (const jump of jumps) {
      const shown = open(events(), { files: [onItsWay(a), b], threads: 'beside' });
      const threads = [thread('one', at('a', 'new', 22)), thread('two', at('b', 'new', 4))];
      shown.setThreads(threads, plain().render, { popover: popped().render });
      jump(shown);
      expect(shown.probe.cursor()?.at).toEqual(onHeader('a', 'new'));
      document.body.dispatchEvent(new Event(input, { bubbles: true }));
      shown.pinThread('two', true);
      shown.setLines([brought(a)]);
      await Promise.resolve();
      expect(shown.pinned()).toEqual(['two']);
      expect(focusedOn()).toMatchObject({ kind: 'thread', thread: 'two' });
      expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 4));
      closeView(shown);
    }
  });

  test('a jump that waits goes past a file with none of its stops, but stays at one that couldn’t be read', async () => {
    const ends: readonly [(shown: DiffView) => void, Spot][] = [
      // Changed in whitespace alone, which isn't shown.
      [
        (shown) => shown.setLines([brought({ ...a, lines: { old: aOld, new: aOld } })]),
        onHeader('c', 'new'),
      ],
      [(shown) => shown.setSkip('a', 'large'), onHeader('c', 'new')],
      [(shown) => shown.loadFailed('a'), onHeader('a', 'new')],
    ];
    for (const [end, spot] of ends) {
      const shown = open(events(), { files: [b, onItsWay(a), c] });
      shown.reveal(onHeader('a', 'new'));
      pressJump(shown, 'change', 1);
      end(shown);
      await Promise.resolve();
      expect(shown.probe.cursor()?.at).toEqual(spot);
      closeView(shown);
    }
  });

  test('the next thread is its own first, at its header, and then waits for those on its lines', async () => {
    const shown = open(events(), { files: [b, onItsWay(a)] });
    shown.setThreads([onFile('own', 'a'), thread('one', at('a', 'new', 3))], plain().render);
    shown.reveal(onLine('b', 'new', 10));
    for (let count = 0; count < 2; count++) {
      pressJump(shown, 'thread', 1);
      expect(shown.keyState().target).toMatchObject({ ...onHeader('a', 'new'), thread: 'own' });
    }
    shown.setLines([brought(a)]);
    await Promise.resolve();
    expect(shown.keyState().target).toMatchObject({ ...onLine('a', 'new', 3), thread: 'one' });
  });

  test('Vim’s motions wait too, but with lines selected they only go as far as its header', async () => {
    const shown = onTheWay();
    shown.reveal(onHeader('a', 'new'));
    vimIn('After').keys(']', 'c');
    expect(shown.probe.cursor()?.at).toEqual(onHeader('a', 'new'));
    shown.setLines([brought(a)]);
    await Promise.resolve();
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 5));
    closeView(shown);
    const other = onTheWay();
    other.reveal(onHeader('a', 'new'));
    const after = vimIn('After');
    after.keys('V', ']', 'c');
    other.setLines([brought(a)]);
    await Promise.resolve();
    expect(after.mode).toBe('visual');
    expect(other.probe.cursor()?.at).toEqual(onHeader('a', 'new'));
  });

  test('as one comes in above lines selected with `V`, Vim goes on from where they are now', () => {
    const shown = open(events(), { files: [onItsWay(a), b] });
    shown.reveal(onLine('b', 'new', 3));
    shown.focus();
    const after = vimIn('After');
    after.keys('V');
    shown.setLines([brought(a)]);
    // To `b`'s line 5, by its document line: under `a`'s header and lines, and its own header.
    after.keys(...String(aNew.length + 2 + 5).split(''), 'G');
    expect(focusedMode()).toBe('V-LINE');
    expect(shown.keyState().target).toMatchObject({
      kind: 'line',
      at: { file: 'b', side: 'new', from: 3, to: 5 },
    });
  });

  test('Vim’s search waits for them, saying how many are still to come, and goes to its first match', async () => {
    const shown = open(events(), { files: [b, onItsWay(a), onItsWay(c)] });
    shown.reveal(onLine('b', 'new', 3));
    atPrompt('After', '/', 'added two');
    expect(vimSays()).toBe('2 files still to come');
    shown.setLines([brought(c)]);
    await Promise.resolve();
    expect(vimSays()).toBe('1 file still to come');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 3));
    shown.setLines([brought(a)]);
    await Promise.resolve();
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 22));
    expect(vimSays()).toBeUndefined();
  });

  test('Vim’s search says there’s no match once they’re all in, and waits no more once the reader goes on', async () => {
    const shown = open(events(), { files: [b, onItsWay(a)] });
    atPrompt('After', '/', 'nowhere');
    expect(vimSays()).toBe('1 file still to come');
    shown.setLines([brought(a)]);
    await Promise.resolve();
    expect(vimSays()).toMatch(/^No match found/);
    closeView(shown);
    const other = open(events(), { files: [b, onItsWay(a)] });
    other.reveal(onLine('b', 'new', 3));
    atPrompt('After', '/', 'added two');
    pressed();
    expect(vimSays()).toBeUndefined();
    other.setLines([brought(a)]);
    await Promise.resolve();
    expect(other.probe.cursor()?.at).toMatchObject(onLine('b', 'new', 3));
  });

  test('a draft’s mark comes with its line', () => {
    const shown = open(events(), { files: [onItsWay(a), b], threads: 'beside' });
    shown.setThreads([], plain().render, { popover: slotted().render });
    shown.setDrafts([{ at: at('a', 'new', 7), words: 'line 7', open: () => undefined }]);
    expect(lane('After')).toEqual([]);
    shown.setLines([brought(a)]);
    expect(lane('After')).toEqual(['muted Draft · line 7']);
  });

  test('close and open as others do, and say why none of their lines come', () => {
    const on = events();
    const shown = open(on, { files: [onItsWay(a), onItsWay(b)] });
    expect(shown.foldOf('a')).toBe('collapse');
    shown.fold(onHeader('a', 'new'), 'toggle');
    expect(notes()).toEqual(['Expand file', 'Reading file…']);
    shown.setSkip('a', 'large');
    shown.loadFailed('b');
    expect(notes()).toEqual(['Show 5 lines', 'Couldn’t read b.ts']);
    shown.fold(onHeader('a', 'new'), 'toggle');
    expect(on.load).toHaveBeenCalledWith('a');
  });
});

describe('gaps', () => {
  /**
   * `e`: GitHub's diff of a 30-line file whose lines 3 and 28 changed, which left out lines 7 to
   * 24 on both sides, outside its three lines of context.
   */
  const eOld = numbered(30, 'e');
  const eNew = eOld.map((each, index) => (index === 2 || index === 27 ? `${each}!` : each));
  const gapped: DiffFile = {
    id: 'e',
    path: 'src/e.ts',
    change: 'modified',
    lines: { old: placeholders(eOld), new: placeholders(eNew) },
    gaps: [
      { side: 'old', from: 7, to: 24 },
      { side: 'new', from: 7, to: 24 },
    ],
    header: { additions: 2, deletions: 2 },
  };

  function gappedView(): DiffView {
    const shown = open(events(), { files: [gapped] });
    shown.setDiff('e', diffOf(gapped.lines!));
    focusable();
    return shown;
  }

  test("lines GitHub's diff left out stay collapsed, and say so", () => {
    const shown = gappedView();
    expect(runs()).toEqual(['18 unchanged lines, dimmed']);
    shown.fold(onLine('e', 'new', 12), 'open');
    shown.fold(onLine('e', 'new', 1), 'file');
    expect(runs()).toHaveLength(1);
  });

  test('a thread that comes among them on screen leaves them collapsed as the whole file comes', () => {
    onTestFinished(() => void vi.restoreAllMocks());
    const { render } = plain();
    const shown = gappedView();
    shown.setThreadsMode('beside');
    shown.setThreads([], render, { now: true });
    onScreen(['']);
    shown.setThreads([thread('inside', at('e', 'new', 12))], render);
    expect(runs()).toEqual(['18 unchanged lines, dimmed']);
    const lines = { old: eOld, new: eNew };
    shown.setLines([{ id: 'e', lines }]);
    shown.setDiff('e', diffOf(lines));
    expect(runs()).toEqual(['18 unchanged lines']);
    shown.fold(onLine('e', 'new', 9), 'open');
    expect(runs()).toEqual(['5 unchanged lines', '12 unchanged lines']);
  });

  test('a copy has no blank rows for them, and says how many it’s without', () => {
    const on = { ...events(), copied: vi.fn<NonNullable<DiffEvents['copied']>>() };
    const shown = open(on, { files: [gapped] });
    const kept = [...eNew.slice(4, 6), ...eNew.slice(24, 25)];
    select('After', 'e 5', 'e 26');
    expect(copiedFrom('After')).toBe(`${kept.join('\n')}\n`);
    expect(on.copied.mock.lastCall).toEqual([{ lines: 18, files: 0 }, false]);
    const span = { file: 'e', side: 'new', from: 5, to: 25 } as const;
    expect(shown.loaded([span])).toEqual({ lines: kept, without: 18 });
    // Those alone, by the cursor or selected: nothing's copied, over what was before.
    shown.reveal(onLine('e', 'new', 12));
    for (const keys of [[], ['V']]) {
      on.copied.mockClear();
      vimIn('After').keys(...keys);
      for (const does of ['copy', 'cut'] as const) {
        on.copied.mockClear();
        expect(copiedFrom('After', does)).toBeUndefined();
        expect(on.copied.mock.lastCall).toEqual([{ lines: 18, files: 0 }, true]);
      }
    }
  });

  test('once their lines come, though the file stays as it is, they open as the file is given them, and copy', () => {
    const shown = gappedView();
    const fold = onLine('e', 'new', 12);
    expect(shown.canFold(fold, 'open')).toBe(false);
    shown.setWaiting('e', { old: eOld, new: eNew }, diffOf({ old: eOld, new: eNew }));
    expect(shown.canFold(fold, 'open')).toBe(true);
    // With more lines after the last hunk, so the file wouldn't draw in the rows it has.
    const more = numbered(30, 'x');
    const whole = { old: [...eOld, ...more], new: [...eNew, ...more] };
    const drawn = parent!.textContent;
    shown.setWaiting('e', whole, diffOf(whole));
    for (const label of ['Before', 'After']) {
      expect(runs(label)).toHaveLength(1);
      const row = parent!.querySelector<HTMLElement>(
        `.cm-content[aria-label="${label}"] .lo-collapsed`,
      );
      expect(row?.classList.contains('is-missing')).toBe(false);
      expect(row?.dataset['command']).toBe(viewControls.open);
      expect(row?.dataset['tip']).toBeUndefined();
    }
    // Every row stays, with what it says.
    expect(parent!.textContent).toBe(drawn);
    shown.setLayout('inline');
    expect(runs('Changes')).toEqual(['18 unchanged lines']);
    shown.setLayout('split');
    expect(shown.canFold(fold, 'open')).toBe(true);
    expect(shown.canFold(fold, 'close')).toBe(false);
    // The lines a copy takes, though none of them shows.
    expect(shown.loaded([{ file: 'e', side: 'old', from: 6, to: 8 }])).toEqual({
      lines: eOld.slice(5, 8),
      without: 0,
    });
    select('After', 'e 5', 'e 26');
    expect(copiedFrom('After')).toBe(`${eNew.slice(4, 25).join('\n')}\n`);
    shown.reveal(fold);
    expect(copiedFrom('After')).toBe(eNew.slice(6, 24).join('\n'));
    // Nothing opens over the placeholders themselves.
    shown.fold(fold, 'open');
    expect(runs()).toEqual(['18 unchanged lines']);
    shown.setLines([{ id: 'e', lines: whole, diff: diffOf(whole) }]);
    shown.fold(fold, 'open');
    expect(runs()).toEqual(['29 unchanged lines']);
  });

  test('lines past the last hunk open once they come, though no fold says they’re there', () => {
    const lines = { old: eOld.slice(0, 6), new: eNew.slice(0, 6) };
    const whole = { old: eOld, new: eNew };
    const shown = open(events(), {
      files: [{ id: 'e', path: 'src/e.ts', change: 'modified', lines, header: gapped.header }],
    });
    shown.setDiff('e', diffOf(lines));
    const last = onLine('e', 'new', 6);
    const folds = () => (['open', 'close', 'file'] as const).map((how) => shown.canFold(last, how));
    expect(folds()).toEqual([false, false, false]);
    shown.setWaiting('e', whole, diffOf(whole));
    expect(runs()).toEqual([]);
    expect(folds()).toEqual([true, false, true]);
    shown.setLines([{ id: 'e', lines: whole, diff: diffOf(whole) }]);
    shown.fold(last, 'open');
    expect(runs()).toEqual([]);
    expect(folds()).toEqual([false, true, false]);
    // What waited is gone once the file has other lines.
    shown.setLines([{ id: 'e', lines, diff: diffOf(lines) }]);
    expect(folds()).toEqual([false, false, false]);
  });

  test('a gap of one line, or one next to a change, collapses on both sides', () => {
    // Lines 4 and 8 changed, with the context around them reaching lines 1 and 9 to 11.
    const fOld = numbered(12, 'f');
    const fNew = fOld.map((each, index) => (index === 3 || index === 7 ? `${each}!` : each));
    const lines = { old: blank(fOld), new: blank(fNew) };
    const shown = open(events(), {
      files: [
        {
          id: 'f',
          path: 'src/f.ts',
          change: 'modified',
          lines,
          gaps: (['old', 'new'] as const).flatMap((side) => [
            { side, from: 1, to: 1 },
            { side, from: 9, to: 12 },
          ]),
          header: { additions: 2, deletions: 2 },
        },
      ],
    });
    shown.setDiff('f', diffOf(lines));
    for (const label of ['Before', 'After']) {
      const content = parent!.querySelector(`.cm-content[aria-label="${label}"]`)!;
      // Said once, in the left column, and dimmed: nothing can show them yet.
      const blocks = [...content.querySelectorAll('.lo-collapsed')].map((each) => [
        each.textContent,
        each.classList.contains('is-missing'),
      ]);
      expect(blocks).toEqual(
        label === 'Before'
          ? [
              ['1 unchanged line', true],
              ['4 unchanged lines', true],
            ]
          : [
              ['', true],
              ['', true],
            ],
      );
      // No placeholder is drawn as a line.
      const drawn = [...content.querySelectorAll('.cm-line')].map((each) => each.textContent);
      expect(drawn).not.toContain('');
    }
  });

  test('real unchanged lines beside a gap collapse and open as usual', () => {
    // Line 3 changed: lines 7 to 10 are outside the hunk, and only line 10 is a placeholder.
    const gOld = numbered(10, 'g');
    const gNew = gOld.map((each, index) => (index === 2 ? `${each}!` : each));
    const lines = { old: lastBlank(gOld), new: lastBlank(gNew) };
    const shown = open(events(), {
      files: [
        {
          id: 'g',
          path: 'src/g.ts',
          change: 'modified',
          lines,
          gaps: [
            { side: 'old', from: 10, to: 10 },
            { side: 'new', from: 10, to: 10 },
          ],
          header: { additions: 1, deletions: 1 },
        },
      ],
    });
    shown.setDiff('g', diffOf(lines));
    expect(runs()).toEqual(['3 unchanged lines', '1 unchanged line, dimmed']);
    shown.fold(onLine('g', 'new', 8), 'open');
    expect(runs()).toEqual(['1 unchanged line, dimmed']);
    expect(shown.lines({ file: 'g', side: 'new', from: 7, to: 9 })).toEqual(['g 7', 'g 8', 'g 9']);
  });

  test('the whole file comes at the same place, with its diff, and the cursor stays', () => {
    const on = events();
    const shown = open(on, { files: [gapped] });
    shown.setDiff('e', diffOf(gapped.lines!));
    focusable();
    shown.reveal(onLine('e', 'new', 26, 2));
    shown.focus();
    const content = vimIn('After').content;
    const lineOf = (text: string) =>
      [...content.querySelectorAll('.cm-line')].find((each) => each.textContent === text);
    const drawn = lineOf('e 26');
    on.cursor.mockClear();
    shown.setLines([
      { id: 'e', lines: { old: eOld, new: eNew }, diff: diffOf({ old: eOld, new: eNew }) },
    ]);
    expect(shown.probe.cursor()?.at).toEqual(onLine('e', 'new', 26, 2));
    expect(on.cursor).not.toHaveBeenCalled();
    expect(notes()).toEqual([]);
    expect(runs()).toEqual(['18 unchanged lines']);
    // The line under the cursor wasn't drawn again: what's on screen didn't move.
    expect(lineOf('e 26')).toBe(drawn);
    shown.setLayout('inline');
    expect(shown.probe.cursor()?.at).toEqual(onLine('e', 'new', 26, 2));
  });

  test('the whole file comes in one update of each editor, with its decorations', () => {
    const shown = gappedView();
    const updates = countUpdates();
    shown.setLines([
      { id: 'e', lines: { old: eOld, new: eNew }, diff: diffOf({ old: eOld, new: eNew }) },
    ]);
    // The old side's and the new side's.
    expect(updates()).toEqual([1, 1]);
    expect(runs()).toEqual(['18 unchanged lines']);
  });

  test('inline, the whole file comes in one update of each editor too', () => {
    const shown = gappedView();
    shown.setLayout('inline');
    const updates = countUpdates();
    shown.setLines([
      { id: 'e', lines: { old: eOld, new: eNew }, diff: diffOf({ old: eOld, new: eNew }) },
    ]);
    // The two sides', hidden, and the inline one's.
    expect(updates()).toEqual([1, 1, 1]);
    expect(runs('Changes')).toEqual(['18 unchanged lines']);
  });

  test('inline, a file that starts closed has only its header to land on until it opens', () => {
    const shown = open(events(), {
      files: [files[1]!, { ...gapped, collapsed: true }],
      layout: 'inline',
    });
    const changes = vimIn('Changes');
    changes.keys('G');
    expect(shown.probe.cursor()?.at).toEqual(onHeader('e', 'new'));
    // Nor once the whole file has taken the place of GitHub's diff of it.
    shown.setLines([
      { id: 'e', lines: { old: eOld, new: eNew }, diff: diffOf({ old: eOld, new: eNew }) },
    ]);
    changes.keys('g', 'g', 'G');
    expect(shown.probe.cursor()?.at).toEqual(onHeader('e', 'new'));
    shown.setCollapsed('e', false);
    changes.keys('G');
    expect(shown.probe.cursor()?.at).toEqual(onLine('e', 'new', eNew.length, 0));
  });

  test("the whole file after a diff that stopped short of it adds the rest, the cursor's line kept", () => {
    // GitHub's diff of `e` with only line 3 changed: it stops after its context, at line 6.
    const tOld = numbered(30, 'e');
    const tNew = tOld.map((each, index) => (index === 2 ? `${each}!` : each));
    const short = { old: tOld.slice(0, 6), new: tNew.slice(0, 6) };
    const on = events();
    const shown = open(on, {
      files: [
        { id: 'e', path: 'src/e.ts', change: 'modified', lines: short, header: gapped.header },
      ],
    });
    shown.setDiff('e', diffOf(short));
    focusable();
    shown.reveal(onLine('e', 'new', 5, 2));
    shown.focus();
    const content = vimIn('After').content;
    const lineOf = (text: string) =>
      [...content.querySelectorAll('.cm-line')].find((each) => each.textContent === text);
    const drawn = lineOf('e 5');
    on.cursor.mockClear();
    shown.setLines([
      { id: 'e', lines: { old: tOld, new: tNew }, diff: diffOf({ old: tOld, new: tNew }) },
    ]);
    expect(shown.probe.cursor()?.at).toEqual(onLine('e', 'new', 5, 2));
    expect(on.cursor).not.toHaveBeenCalled();
    expect(runs()).toEqual(['24 unchanged lines']);
    // The line under the cursor wasn't drawn again: the rest came after it, and nothing moved.
    expect(lineOf('e 5')).toBe(drawn);
    // Without its diff, the short one doesn't fit the whole file, which waits for its own.
    shown.setLines([{ id: 'e', lines: short, diff: diffOf(short) }]);
    shown.setLines([{ id: 'e', lines: { old: tOld, new: tNew } }]);
    expect(notes()).toEqual(['Comparing…']);
  });

  test('lines that were left out, not held as placeholders, swap whole, the cursor on its text', () => {
    // GitHub's diff of `e` with lines 7 to 24 left out altogether: its line 8 is the file's 26.
    const short = { old: leftOut(eOld), new: leftOut(eNew) };
    for (const layout of ['split', 'inline'] as const) {
      view?.destroy();
      parent?.remove();
      const shown = open(events(), {
        files: [
          { id: 'e', path: 'src/e.ts', change: 'modified', lines: short, header: gapped.header },
        ],
        layout,
      });
      shown.setDiff('e', diffOf(short));
      focusable();
      shown.reveal(onLine('e', 'new', 8, 2));
      shown.focus();
      shown.setLines([
        { id: 'e', lines: { old: eOld, new: eNew }, diff: diffOf({ old: eOld, new: eNew }) },
      ]);
      expect(shown.probe.cursor()?.at).toEqual(onLine('e', 'new', 26, 2));
    }
  });

  test('says whether the whole file would draw in the rows GitHub’s diff of it has', () => {
    const shown = gappedView();
    // The gap filled, collapsed as it was: the same rows.
    expect(shown.keepsShape('e', { old: eOld, new: eNew }, diffOf({ old: eOld, new: eNew }))).toBe(
      true,
    );
    // More lines after the last hunk: a collapsed run below it that wasn't there.
    const longer = { old: [...eOld, ...numbered(10, 'x')], new: [...eNew, ...numbered(10, 'x')] };
    expect(shown.keepsShape('e', longer, diffOf(longer))).toBe(false);
  });

  test('lines more or fewer that one side alone has aren’t the rows it drew', () => {
    const old = ['a', 'b'];
    const lines = { old, new: ['a', 'x', 'y', 'b'] };
    const { header } = gapped;
    const shown = open(events(), {
      files: [{ id: 'e', path: 'src/e.ts', change: 'modified', lines, header }],
    });
    shown.setDiff('e', diffOf(lines));
    expect(shown.keepsShape('e', lines, diffOf(lines))).toBe(true);
    for (const now of [
      ['a', 'x', 'y', 'z', 'b'],
      ['a', 'x', 'b'],
    ]) {
      expect(shown.keepsShape('e', { old, new: now }, diffOf({ old, new: now }))).toBe(false);
    }
  });

  test('a shown file keeps its diff only while its lines outside the gaps stay', () => {
    const shown = gappedView();
    // The gaps filled, and nothing else changed: the diff still fits.
    shown.setLines([{ id: 'e', lines: { old: eOld, new: eNew } }]);
    expect(notes()).toEqual([]);
    expect(runs()).toEqual(['18 unchanged lines']);
    // As many lines, but line 3 back as it was and line 5 changed: the diff waits for its new one.
    const other = eOld.map((each, index) => (index === 4 || index === 27 ? `${each}!` : each));
    shown.setLines([{ id: 'e', lines: { old: eOld, new: other } }]);
    expect(notes()).toEqual(['Comparing…']);
    shown.setDiff('e', diffOf({ old: eOld, new: other }));
    expect(notes()).toEqual([]);
  });

  test('zR before the whole file comes opens it as it comes, and a run closed since stays closed', () => {
    const shown = gappedView();
    const whole = { old: eOld, new: eNew };
    shown.fold(onLine('e', 'new', 1), 'file');
    expect(runs()).toEqual(['18 unchanged lines, dimmed']);
    // Opened whole, the file wouldn't draw in the rows it has.
    expect(shown.keepsShape('e', whole, diffOf(whole))).toBe(false);
    shown.setLines([{ id: 'e', lines: whole, diff: diffOf(whole) }]);
    expect(runs()).toEqual([]);
    // Closed again, the run stays closed as a new diff comes, as when whitespace is hidden.
    shown.fold(onLine('e', 'new', 12), 'close');
    expect(runs()).toEqual(['18 unchanged lines']);
    shown.setDiff('e', diffOf(whole));
    expect(runs()).toEqual(['18 unchanged lines']);
    expect(shown.keepsShape('e', whole, diffOf(whole))).toBe(true);
  });

  test('zR before the diff comes opens the file once it does', () => {
    const shown = gappedView();
    // As many lines, but line 3 back as it was and line 5 changed: the diff waits for its new one.
    const other = { old: eOld, new: eOld.map((each, index) => (index === 4 ? `${each}!` : each)) };
    shown.setLines([{ id: 'e', lines: other }]);
    expect(notes()).toEqual(['Comparing…']);
    expect(shown.canFold(onHeader('e', 'new'), 'file')).toBe(true);
    shown.fold(onHeader('e', 'new'), 'file');
    shown.setDiff('e', diffOf(other));
    expect(runs()).toEqual([]);
  });

  test('the whole file fills them, and they open', () => {
    const shown = gappedView();
    shown.setLines([{ id: 'e', lines: { old: eOld, new: eNew } }]);
    shown.setDiff('e', diffOf({ old: eOld, new: eNew }));
    expect(runs()).toEqual(['18 unchanged lines']);
    expect(shown.lines({ file: 'e', side: 'new', from: 12, to: 12 })).toEqual(['e 12']);
    shown.fold(onLine('e', 'new', 12), 'open');
    expect(runs()).toEqual([]);
  });
});

describe('input methods', () => {
  test('a composition in a diff never reaches CodeMirror, and is ended', () => {
    const shown = open();
    shown.reveal(onLine('a', 'new', 3));
    shown.focus();
    const { content } = vimIn('After');
    const blurred = vi.fn<() => void>();
    content.addEventListener('blur', blurred);
    const reached = vi.fn<() => void>();
    content.addEventListener('compositionstart', reached);
    content.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: 'に' }));
    expect(reached).not.toHaveBeenCalled();
    expect(blurred).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(content);
  });
});

describe('the inline layout', () => {
  test('drawn from the start, it takes no focus, and the reader changing to it does', () => {
    const focused = vi.spyOn(HTMLElement.prototype, 'focus');
    const shown = open(events(), { layout: 'inline' });
    expect(shown.probe.layout).toBe('inline');
    expect(focused).not.toHaveBeenCalled();
    shown.setLayout('split');
    shown.setLayout('inline');
    expect(focused).toHaveBeenCalled();
    focused.mockRestore();
  });

  test('gi from a header comes back on the side it left', () => {
    const shown = open();
    shown.reveal(onHeader('b', 'new'));
    shown.focus();
    shown.setLayout('inline');
    expect(shown.probe.cursor()?.at).toEqual(onHeader('b', 'new'));
    shown.setLayout('split');
    expect(shown.probe.cursor()).toMatchObject({ at: onHeader('b', 'new'), pane: 'new' });
  });

  test('an editor out of sight draws no lines, nor those that come meanwhile, until it’s shown again', () => {
    const [first, second] = [files[0]!, files[1]!];
    const shown = open(events(), { files: [onItsWay(first), second] });
    const editors = ['Before', 'After', 'Changes'];
    /** Which editors draw any lines. */
    const drawing = () =>
      editors.filter((label) =>
        parent!.querySelector(`.cm-content[aria-label="${label}"] .cm-line`),
      );
    shown.setLayout('inline');
    shown.setLines([brought(first)]);
    expect(drawing()).toEqual(['Changes']);
    shown.setLayout('split');
    expect(drawing()).toEqual(['Before', 'After']);
    expect(drawnText('After')).toContain(first.lines!.new[1]);
  });

  test('takes the place of two sides, or gives it back, as the diff comes to have another width, for a panel beside it too', () => {
    const sizes = observers();
    const roomed = vi.fn<NonNullable<DiffEvents['roomed']>>();
    const shown = open({ ...events(), roomed }, { tight: 'inline' });
    for (const [width, layout] of [
      [980, 'split'],
      [899, 'inline'],
      [440, 'inline'],
      [640, 'inline'],
      [900, 'split'],
    ] as const) {
      setWidth(sizes, width);
      expect(shown.probe.layout).toBe(layout);
    }
    expect(roomed.mock.calls.flat()).toEqual(['tight', 'none', 'tight', 'full']);
  });

  test('takes the place of two sides at once as the window narrows, and gives it back once the window keeps its width', () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const sizes = observers();
    const shown = open(events(), { tight: 'inline' });
    setWidth(sizes, 980, 1280);
    vi.advanceTimersByTime(1000);
    const drawn = [899, 901, 899, 940, 950].map((width) => {
      setWidth(sizes, width, width + 300);
      vi.advanceTimersByTime(100);
      return shown.probe.layout;
    });
    expect(drawn).toEqual(Array.from({ length: 5 }, () => 'inline'));
    vi.advanceTimersByTime(100);
    expect(shown.probe.layout).toBe('split');
    // Out of sight as the window widens, it comes back as it fits.
    setWidth(sizes, 600, 900);
    setWidth(sizes, 0, 900);
    setWidth(sizes, 0, 1280);
    Object.defineProperty(scroller(), 'offsetWidth', { configurable: true, value: 980 });
    shown.seen();
    expect(shown.probe.layout).toBe('split');
  });

  test.each([
    [900, 'inline', 910, 'split'],
    [900, 'inline', 890, 'inline'],
    [480, 'split', 490, 'split'],
    [480, 'split', 470, 'inline'],
  ] as const)(
    'comes once while an edge is dragged back and forth over %i px, %s where two sides are tight, and let go at %i px, is %s',
    (least, tight, last, layout) => {
      const sizes = observers();
      const shown = open(events(), { tight });
      setWidth(sizes, 1000);
      const edge = parent!.appendChild(document.createElement('div'));
      // jsdom has no pointer capture.
      Object.assign(edge, { setPointerCapture() {}, hasPointerCapture: () => false });
      dragEdge(edge, pointer('pointerdown', 1000), {
        from: 1000,
        range: () => ({ min: 340, max: 1200 }),
        grows: 'end',
        onDrag: (width) => setWidth(sizes, width),
        onEnd() {},
        onCancel() {},
      });
      const drawn = [least + 1, least - 1, least, least - 2, least + 1, least + 80, last].map(
        (x) => {
          edge.dispatchEvent(pointer('pointermove', x));
          return shown.probe.layout;
        },
      );
      expect(drawn).toEqual(['split', ...Array.from({ length: 6 }, () => 'inline')]);
      edge.dispatchEvent(pointer('pointerup', last));
      expect(shown.probe.layout).toBe(layout);
    },
  );
});

/** A thread under the line at `place`, from line `from` of `side`, marked as `mark` says. */
function ranged(
  id: string,
  place: Place,
  from: { side: 'old' | 'new'; line: number } | undefined,
  mark: Partial<ThreadMark> = {},
): ThreadView {
  const lines = from ? `lines ${from.line}–${place.line}` : `line ${place.line}`;
  return {
    ...thread(id, place),
    mark: { resolved: false, from, words: { lines, line: `line ${place.line}` }, ...mark },
  };
}

/** The cells of the threads' lane of the editor labelled `label`, top to bottom. */
function laneCells(label: string): NodeListOf<Element> {
  const content = parent!.querySelector(`.cm-content[aria-label="${label}"]`);
  return content!.closest('.cm-editor')!.querySelectorAll('.lo-threadlane .lo-lanemark');
}

/**
 * What the threads' lane of the editor labelled `label` draws beside each line or block it marks,
 * top to bottom: each stem's piece by its slot, from where to where and in which colour, the tick,
 * and the bubble's colour and name.
 */
function lane(label: string): string[] {
  const editor = parent!.querySelector(`.cm-content[aria-label="${label}"]`)?.closest('.cm-editor');
  return drawnLane(editor, 'threads');
}

describe('threads’ lane', () => {
  test('a bubble beside a thread’s last line, and a stem up to a tick on its first, move no line', () => {
    const shown = open();
    shown.setThreads([thread('one', at('a', 'new', 8))], plain().render);
    const before = { old: drawnText('Before'), new: drawnText('After') };
    shown.setThreads([ranged('one', at('a', 'new', 8), { side: 'new', line: 4 })], plain().render);
    expect(lane('After')).toEqual([
      's0 mid-edge amber, tick s0 amber',
      's0 edge-edge amber',
      's0 edge-edge amber',
      's0 edge-edge amber',
      's0 edge-mark amber, amber Unresolved thread · lines 4–8',
    ]);
    expect(lane('Before')).toEqual([]);
    expect({ old: drawnText('Before'), new: drawnText('After') }).toEqual(before);
  });

  test('a thread on one line has its bubble alone, and says what it is as it changes, tinting', async () => {
    const shown = open();
    shown.setThreads([ranged('one', at('a', 'new', 8), undefined)], plain().render);
    expect(lane('After')).toEqual(['amber Unresolved thread · line 8']);
    shown.setThreads(
      [ranged('one', at('a', 'new', 8), undefined, { resolved: true })],
      plain().render,
    );
    // Drawn in the colour it had, then its own, which it tints to.
    expect(lane('After')).toEqual(['amber Resolved thread · line 8']);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(lane('After')).toEqual(['grey Resolved thread · line 8']);
    expect(parent!.querySelector('.lo-threadlane .lo-bubble svg')?.innerHTML).toBe(
      iconElement('message-square-check', 14).innerHTML,
    );
    shown.setThreads([], plain().render);
    expect(lane('After')).toEqual([]);
  });

  test('a stem crosses collapsed lines, and a range whose first line is among them starts there', () => {
    const shown = open();
    // New lines 9 to 17 are collapsed.
    shown.setThreads([ranged('one', at('a', 'new', 20), { side: 'new', line: 8 })], plain().render);
    expect(lane('After')).toEqual([
      's0 mid-edge amber, tick s0 amber',
      's0 edge-edge amber',
      's0 edge-edge amber',
      's0 edge-edge amber',
      's0 edge-mark amber, amber Unresolved thread · lines 8–20',
    ]);
    shown.setThreads(
      [ranged('one', at('a', 'new', 20), { side: 'new', line: 12 })],
      plain().render,
    );
    expect(lane('After')).toEqual([
      's0 mid-edge amber, tick s0 amber',
      's0 edge-edge amber',
      's0 edge-edge amber',
      's0 edge-mark amber, amber Unresolved thread · lines 12–20',
    ]);
  });

  test('ranges that overlap nest, each stem in a slot and a colour of its own', () => {
    const shown = open();
    shown.setThreads(
      [
        ranged('long', at('a', 'new', 9), { side: 'new', line: 2 }, { resolved: true }),
        ranged('short', at('a', 'new', 5), { side: 'new', line: 4 }),
      ],
      plain().render,
    );
    expect(lane('After')).toEqual([
      's0 mid-edge grey, tick s0 grey',
      's0 edge-edge grey',
      's0 edge-edge grey, s1 mid-edge amber, tick s1 amber',
      // The outer stem skips the inner's bubble's row, and goes on under it.
      's0 under-edge grey, s1 edge-mark amber, amber Unresolved thread · lines 4–5',
      // Past the thread drawn under line 5, then lines 6 to 8.
      's0 edge-edge grey',
      's0 edge-edge grey',
      's0 edge-edge grey',
      's0 edge-edge grey',
      's0 edge-mark grey, grey Resolved thread · lines 2–9',
    ]);
  });

  test('three ranges over one another take the three slots, the earliest start outermost', () => {
    const shown = open();
    // As A on 2 to 7, B on 3 to 9 and C on 4 to 5, their ticks on their own first lines.
    shown.setThreads(
      [
        ranged('a', at('a', 'new', 7), { side: 'new', line: 2 }),
        ranged('b', at('a', 'new', 9), { side: 'new', line: 3 }),
        ranged('c', at('a', 'new', 5), { side: 'new', line: 4 }),
      ],
      plain().render,
    );
    expect(lane('After')).toEqual([
      's0 mid-edge amber, tick s0 amber',
      's0 edge-edge amber, s1 mid-edge amber, tick s1 amber',
      's0 edge-edge amber, s1 edge-edge amber, s2 mid-edge amber, tick s2 amber',
      's0 under-edge amber, s1 under-edge amber, s2 edge-mark amber, amber Unresolved thread · lines 4–5',
      // Past the thread drawn under line 5.
      's0 edge-edge amber, s1 edge-edge amber',
      's0 edge-edge amber, s1 edge-edge amber',
      's0 edge-mark amber, s1 under-edge amber, amber Unresolved thread · lines 2–7',
      // Past the thread drawn under line 7, then line 8.
      's1 edge-edge amber',
      's1 edge-edge amber',
      's1 edge-mark amber, amber Unresolved thread · lines 3–9',
    ]);
  });

  test('a fourth range over the same lines shares the last slot', () => {
    const shown = open();
    shown.setThreads(
      [
        ranged('a', at('a', 'new', 6), { side: 'new', line: 2 }),
        ranged('b', at('a', 'new', 7), { side: 'new', line: 3 }),
        ranged('c', at('a', 'new', 8), { side: 'new', line: 4 }),
        ranged('d', at('a', 'new', 9), { side: 'new', line: 4 }, { resolved: true }),
      ],
      plain().render,
    );
    // D, the longer from line 4, takes slot 2 first; C shares it, drawn over it.
    expect(lane('After')[2]).toBe(
      's0 edge-edge amber, s1 edge-edge amber, s2 mid-edge grey, s2 mid-edge amber, tick s2 grey',
    );
  });

  test('several threads on a line share a bubble', () => {
    const shown = open();
    shown.setThreads(
      [
        ranged('one', at('a', 'new', 6), undefined, { resolved: true }),
        ranged('two', at('a', 'new', 6), undefined),
      ],
      plain().render,
    );
    expect(lane('After')).toEqual(['amber 2 threads · line 6 · 1 unresolved']);
  });

  test('ranges that end on one line share its bubble, each with a stem of its own', () => {
    const shown = open();
    shown.setThreads(
      [
        ranged('one', at('a', 'new', 6), { side: 'new', line: 3 }, { resolved: true }),
        ranged('two', at('a', 'new', 6), { side: 'new', line: 4 }),
      ],
      plain().render,
    );
    expect(lane('After')).toEqual([
      's0 mid-edge grey, tick s0 grey',
      's0 edge-edge grey, s1 mid-edge amber, tick s1 amber',
      's0 edge-edge grey, s1 edge-edge amber',
      's0 edge-mark grey, s1 edge-mark amber, amber 2 threads · line 6 · 1 unresolved',
    ]);
  });

  test('the pointer on a stem lights its range alone, the nearest stem across the lane', () => {
    const shown = open();
    shown.setThreads(
      [
        ranged('outer', at('a', 'new', 7), { side: 'new', line: 3 }),
        ranged('inner', at('a', 'new', 8), { side: 'new', line: 4 }),
      ],
      plain().render,
    );
    // New line 5's cell: the stems' middles 3 and 7 px from the lane's edge, here at 0.
    const editor = parent!.querySelector('.cm-content[aria-label="After"]')!.closest('.cm-editor')!;
    // Drawn again as its stems' colours change: found again each time.
    const point = (clientX: number) =>
      editor
        .querySelectorAll('.lo-threadlane .lo-lanemark')[2]!
        .firstElementChild!.dispatchEvent(
          new MouseEvent('pointermove', { bubbles: true, clientX }),
        );
    point(4);
    expect(litLines('After')).toEqual(['line 3', 'line 4', 'line 5, changed', 'line 6', 'line 7']);
    expect(lane('After')[2]).toBe('s0 edge-edge amber lit, s1 edge-edge amber');
    point(6);
    expect(litLines('After')).toEqual(['line 4', 'line 5, changed', 'line 6', 'line 7', 'line 8']);
    expect(lane('After')[2]).toBe('s0 edge-edge amber, s1 edge-edge amber lit');
    parent!
      .querySelector('.lo-diffview')!
      .dispatchEvent(new MouseEvent('pointerleave', { bubbles: false }));
    expect(litLines('After')).toEqual([]);
    expect(lane('After')[2]).toBe('s0 edge-edge amber, s1 edge-edge amber');
    // A stem coming under a still pointer, as the view scrolls, lights its range too.
    editor
      .querySelectorAll('.lo-threadlane .lo-lanemark')[2]!
      .firstElementChild!.dispatchEvent(
        new MouseEvent('pointerover', { bubbles: true, clientX: 4 }),
      );
    expect(litLines('After')).toEqual(['line 3', 'line 4', 'line 5, changed', 'line 6', 'line 7']);
  });

  test('a range is lit where a key landed on it, while the cursor stays on its lines', () => {
    const shown = open();
    shown.setThreads([ranged('one', at('a', 'new', 8), { side: 'new', line: 6 })], plain().render);
    shown.reveal(onLine('a', 'new', 2));
    shown.focus();
    expect(litLines('After')).toEqual([]);
    vimIn('After').keys(']', 't');
    expect(litLines('After')).toEqual(['line 6', 'line 7', 'line 8']);
    expect(lane('After')[0]).toBe('s0 mid-edge amber lit, tick s0 amber lit');
    // To document lines 8 and 6, lines 7 and 5, by count: jsdom has no layout for `k` to go by.
    vimIn('After').keys('8', 'G');
    expect(litLines('After')).toEqual(['line 6', 'line 7', 'line 8']);
    vimIn('After').keys('6', 'G');
    expect(litLines('After')).toEqual([]);
    expect(lane('After')[0]).toBe('s0 mid-edge amber, tick s0 amber');
  });

  test('a key that lands on the other column’s thread lights it while the cursor is on its rows', () => {
    const shown = open();
    shown.setThreads([ranged('one', at('a', 'old', 8), { side: 'old', line: 6 })], plain().render);
    shown.reveal(onLine('a', 'new', 2));
    shown.focus();
    vimIn('After').keys(']', 't');
    expect(litLines('Before')).toEqual(['line 6', 'line 7', 'line 8']);
    vimIn('After').keys('8', 'G');
    expect(litLines('Before')).toEqual(['line 6', 'line 7', 'line 8']);
    vimIn('After').keys('4', 'G');
    expect(litLines('Before')).toEqual([]);
  });

  test('a range from removed lines to added ones draws in each side’s lane, its bubble on the end’s', () => {
    const shown = open();
    shown.setThreads(
      [
        ranged('old', at('a', 'old', 2), undefined),
        ranged('across', at('a', 'new', 6), { side: 'old', line: 4 }),
      ],
      plain().render,
    );
    expect(lane('Before')).toEqual([
      'amber Unresolved thread · line 2',
      's0 mid-edge amber, tick s0 amber',
      's0 edge-edge amber',
      's0 edge-edge amber',
    ]);
    expect(lane('After')).toEqual([
      's0 edge-edge amber',
      's0 edge-edge amber',
      's0 edge-mark amber, amber Unresolved thread · lines 4–6',
    ]);
  });

  test('inline, the stem runs past the old side’s lines', () => {
    const shown = open();
    shown.setLayout('inline');
    shown.setThreads([ranged('one', at('a', 'new', 8), { side: 'new', line: 4 })], plain().render);
    // New 4, then old 5 deleted and new 5 added, then new 6 to 8.
    expect(lane('Changes')).toEqual([
      's0 mid-edge amber, tick s0 amber',
      's0 edge-edge amber',
      's0 edge-edge amber',
      's0 edge-edge amber',
      's0 edge-edge amber',
      's0 edge-mark amber, amber Unresolved thread · lines 4–8',
    ]);
  });

  test('a file’s threads have their bubble in its header’s row, in the left column’s lane', () => {
    const shown = open();
    shown.setThreads(
      [
        {
          ...onFile('mine', 'a'),
          mark: { resolved: false, words: { lines: 'file', line: 'file' } },
        },
      ],
      plain().render,
    );
    const left = leftHeader().querySelector('.lo-diffhead__bubble');
    expect(left?.getAttribute('aria-label')).toBe('Unresolved thread · file');
    expect(headerOf('h:0').querySelector('.lo-diffhead__bubble')).toBeNull();
    shown.setThreads(
      [
        {
          ...onFile('mine', 'a'),
          mark: { resolved: true, words: { lines: 'file', line: 'file' } },
        },
      ],
      plain().render,
    );
    expect(leftHeader().querySelector('.lo-diffhead__bubble')?.getAttribute('aria-label')).toBe(
      'Resolved thread · file',
    );
    // Collapsed, it says so, and a press on it leaves the cursor where it is.
    expect(leftHeader().querySelector('.lo-diffhead__bubble')?.getAttribute('aria-expanded')).toBe(
      'true',
    );
    shown.openThread('mine', false);
    const bubble = leftHeader().querySelector<HTMLElement>('.lo-diffhead__bubble')!;
    expect(bubble.getAttribute('aria-expanded')).toBe('false');
    expect(bubble.dataset.tip).toBe('Expand thread');
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
    bubble.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    shown.setLayout('inline');
    expect(
      parent!.querySelector('.cm-content[aria-label="Changes"] .lo-diffhead__bubble'),
    ).not.toBeNull();
  });

  test('inline, threads on an unchanged line’s two numbers share its bubble', () => {
    const shown = open();
    shown.setLayout('inline');
    shown.setThreads(
      [ranged('old', at('a', 'old', 7), undefined), ranged('new', at('a', 'new', 7), undefined)],
      plain().render,
    );
    expect(lane('Changes')).toEqual(['amber 2 threads · line 7 · 2 unresolved']);
  });

  test('a screen reader reaches the bubbles, and no other gutter', () => {
    const shown = open();
    shown.setThreads([ranged('one', at('a', 'new', 8), undefined)], plain().render);
    const editor = parent!.querySelector('.cm-content[aria-label="After"]')!.closest('.cm-editor')!;
    const gutters = editor.querySelector('.cm-gutters')!;
    expect(gutters.hasAttribute('aria-hidden')).toBe(false);
    expect(
      [...gutters.children].map(
        (each) => `${gutterName(each)} ${each.getAttribute('aria-hidden')}`,
      ),
    ).toEqual(['numbers true', 'threads null', 'overview true']);
    // Nothing between it and the page hides it.
    const bubble = editor.querySelector('.lo-bubble')!;
    expect(bubble.closest('[aria-hidden="true"]')).toBeNull();
    expect(bubble.getAttribute('role')).toBe('button');
  });

  test('a click on a bubble opens or collapses its thread, as its tip says', () => {
    const ran: Ran[] = [];
    const toggle = defineCommands('diff', {
      toggleThread: {
        label: 'Collapse thread',
        group: 'Comments',
        keys: ['z a'],
        targets: ['thread'],
        when: { scope: 'diff' },
      },
    });
    const release = holdRegistry(
      new Registry({ system: 'mac', commands: testCommands(ran, [toggle]) }),
    );
    vi.useFakeTimers();
    try {
      const shown = open();
      shown.setThreads([ranged('one', at('a', 'new', 8), undefined)], plain().render);
      const bubble = (): HTMLElement =>
        parent!.querySelector<HTMLElement>('.lo-threadlane .lo-bubble')!;
      const tipOn = (): string | undefined => {
        bubble().dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        vi.advanceTimersByTime(TIP_DELAY);
        const words = document.querySelector('.lo-tip')?.textContent;
        bubble().dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
        return words ?? undefined;
      };
      expect(tipOn()).toBe('Collapse threadza');
      bubble().dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(ran).toEqual([
        ['diff.toggleThread', { kind: 'thread', thread: 'one', collapsed: false }],
      ]);
      shown.openThread('one', false);
      expect(bubble().getAttribute('aria-expanded')).toBe('false');
      expect(tipOn()).toBe('Expand threadza');
      bubble().dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(ran.at(-1)).toEqual([
        'diff.toggleThread',
        { kind: 'thread', thread: 'one', collapsed: true },
      ]);
    } finally {
      vi.useRealTimers();
      release();
    }
  });

  test('a bubble in a file’s header names no key, as a key there is the file’s', () => {
    const toggle = defineCommands('diff', {
      toggleThread: {
        label: 'Collapse thread',
        group: 'Comments',
        keys: ['z a'],
        targets: ['thread'],
        when: { scope: 'diff', on: 'card' },
      },
    });
    const opens = defineCommands('comments', {
      openDraft: {
        label: 'Open draft',
        group: 'Comments',
        keys: ['enter'],
        targets: ['draft'],
        when: { scope: 'diff', on: 'draft' },
      },
    });
    const release = holdRegistry(
      new Registry({ system: 'mac', commands: testCommands([], [toggle, opens]) }),
    );
    vi.useFakeTimers();
    try {
      const shown = open();
      const tipOn = (): string | undefined => {
        const over = parent!.querySelector('.lo-diffhead__bubble')!;
        over.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        vi.advanceTimersByTime(TIP_DELAY);
        const words = document.querySelector('.lo-tip')?.textContent;
        over.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
        return words ?? undefined;
      };
      shown.setThreads([onFile('mine', 'a')], plain().render);
      expect(tipOn()).toBe('Collapse thread');
      shown.setThreads([], plain().render);
      shown.setDrafts([{ at: at('a', 'new', 6), words: 'line 6', open: () => undefined }]);
      shown.setCollapsed('a', true);
      expect(tipOn()).toBe('Open draft');
    } finally {
      vi.useRealTimers();
      release();
    }
  });
});

/**
 * A caller's popover, beside lines: one paragraph per thread, each a comment the ring can go to,
 * with what it was asked to draw in turn, its threads and whether it was pinned.
 */
function popped() {
  const drawn: string[] = [];
  const render: RenderPopover = (host, popover) => {
    const draw = (shown: PopoverView): void => {
      host.innerHTML = shown.threads
        .map(
          ({ id }) =>
            `<div data-thread-id="${id}"><p data-comment="${id}.1" tabindex="-1">${id}</p></div>`,
        )
        .join('');
      drawn.push(
        `${shown.threads.map(({ id }) => id).join(' ')} ${shown.pinned ? 'pinned' : 'preview'}`,
      );
    };
    draw(popover);
    return { update: draw, destroy: () => host.replaceChildren() };
  };
  return { render, drawn };
}

/** What a key acts on where focus is, in a popover rather than the code. */
function focusedOn() {
  const { source } = findScope(document.activeElement);
  return source && !isKeySource(source) ? source.target() : undefined;
}

/** The threads' popover's layer, beside lines. */
function layer(): HTMLElement {
  return parent!.querySelector<HTMLElement>('.lo-threadpop')!;
}

/** What the mark of a draft on a file says, in its header. */
function fileDraft(): string | null | undefined {
  return parent!.querySelector('.lo-diffhead__bubble[data-draft]')?.getAttribute('aria-label');
}

/** The bubble in the threads' lane of the new side. */
function newBubble(): HTMLElement {
  const content = parent!.querySelector('.cm-content[aria-label="After"]')!;
  return content.closest('.cm-editor')!.querySelector<HTMLElement>('.lo-threadlane .lo-bubble')!;
}

/** What `shown` has open, as the caller hands it to another view. */
function inNext(
  shown: DiffView,
  layout: DiffLayout = 'split',
  threads: ThreadsMode = 'between',
  as = (file: DiffFile): DiffFile => file,
) {
  const { files: has, ...left } = shown.left();
  closeView(shown);
  const next = open(events(), {
    layout,
    threads,
    files: files.map((file) => {
      const was = has.get(file.id);
      return was ? { ...as(file), collapsed: was.closed, opened: was.opened } : as(file);
    }),
  });
  return { next, left };
}

describe('what the reader has in hand', () => {
  test('a peek and an overview note are while their file is open, each told from the one before', () => {
    const shown = open();
    const at4 = at('a', 'new', 4);
    shown.setMarks([overview('new', 4, 6)]);
    const opens = {
      peek: () => void shown.peek(at4, definition()),
      note: () => void shown.openNote(at('a', 'new', 6)),
    };
    const closes = { peek: () => void shown.peek(at4, undefined), note: () => shown.closeNote() };
    for (const what of ['peek', 'note'] as const) {
      expect(shown.inHand()).toEqual({});
      opens[what]();
      const { [what]: first } = shown.inHand();
      expect(shown.inHand()).toEqual({ [what]: expect.any(Number) });
      shown.setCollapsed('a', true);
      expect(shown.inHand()).toEqual({});
      shown.setCollapsed('a', false);
      expect(shown.inHand()).toEqual({ [what]: first });
      closes[what]();
      opens[what]();
      expect(shown.inHand()[what]).toBeGreaterThan(first!);
      closes[what]();
    }
  });

  test('an overview note is in a popover too, and any of them is gone back to', () => {
    const shown = open(events(), { threads: 'beside' });
    shown.setMarks([overview('new', 4, 6)]);
    shown.setThreads([thread('one', at('a', 'new', 8))], plain().render, {
      popover: popped().render,
    });
    // As the note over a diff that waits for them does, which a press gives focus.
    const link = parent!.appendChild(document.createElement('button'));
    link.setAttribute(LEAVES_OPEN, '');
    const goesBack = (what: keyof InHand) => {
      link.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      link.focus();
      shown.backTo(what);
    };
    shown.openNote(at('a', 'new', 6));
    const { note } = shown.inHand();
    expect(note).toBeDefined();
    goesBack('note');
    expect(layer().contains(document.activeElement)).toBe(true);
    expect(shown.inHand()).toEqual({ note });
    shown.pinThread('one');
    const { threads } = shown.inHand();
    goesBack('threads');
    expect(layer().contains(document.activeElement)).toBe(true);
    expect(shown.inHand()).toEqual({ threads });
    shown.closePopover();
    shown.peek(at('a', 'new', 4), definition());
    shown.reveal(onLine('a', 'new', 20));
    goesBack('peek');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 4));
    expect(document.activeElement).toBe(parent!.querySelector('.lo-diffpeek'));
  });

  test('words selected in a card are while any of them can be seen', async () => {
    const shown = open();
    shown.setThreads([thread('right', at('a', 'new', 10))], plain().render);
    const text = await pressCard('right', 0);
    pageSelects(text, 0, 5);
    document.dispatchEvent(new Event('selectionchange'));
    const { words } = shown.inHand();
    expect(words).toBeDefined();
    document.dispatchEvent(new Event('selectionchange'));
    expect(shown.inHand()).toEqual({ words });
    // Laid out as a browser would, the words scroll out over the top.
    const pane = vi.spyOn(parent!.querySelector('.lo-diffview')!, 'getBoundingClientRect');
    pane.mockReturnValue(new DOMRect(0, 0, 400, 400));
    let top = 100;
    const area = vi.spyOn(Range.prototype, 'getBoundingClientRect');
    area.mockImplementation(() => new DOMRect(10, top, 80, 20));
    Object.assign(document, { elementFromPoint: () => text.parentElement });
    onTestFinished(() => {
      pane.mockRestore();
      area.mockRestore();
      Reflect.deleteProperty(document, 'elementFromPoint');
    });
    expect(shown.inHand()).toEqual({ words });
    top = -30;
    expect(shown.inHand()).toEqual({});
    top = 100;
    // Selected again, they're others.
    document.getSelection()!.removeAllRanges();
    document.dispatchEvent(new Event('selectionchange'));
    expect(shown.inHand()).toEqual({});
    pageSelects(text, 0, 5);
    document.dispatchEvent(new Event('selectionchange'));
    expect(shown.inHand().words).toBeGreaterThan(words!);
  });
});

describe('what the reader has open, in another view', () => {
  test('is its files, and what they opened of the unchanged lines, whichever layout it’s in', () => {
    const shown = open();
    shown.fold(onLine('a', 'new', 12), 'open');
    const were = runs();
    const { next } = inNext(shown, 'inline');
    next.setLayout('split');
    expect(runs()).toEqual(were);
    // Whole, it's whole however much the file comes to collapse.
    next.fold(onLine('a', 'new', 1), 'file');
    const { next: whole } = inNext(next);
    expect(collapsed()).toBe(0);
    whole.fold(onLine('a', 'new', 12), 'close');
    expect(collapsed()).toBe(1);
    whole.fold(onHeader('a', 'new'), 'toggle');
    const { next: closed } = inNext(whole);
    expect(notes()).toEqual(['Expand file']);
    closed.fold(onHeader('a', 'new'), 'toggle');
    expect(notes()).toEqual([]);
    // So it is with lines still on their way.
    closed.fold(onHeader('a', 'new'), 'toggle');
    const { next: late } = inNext(closed, 'split', 'between', onItsWay);
    expect([...late.left().files].slice(0, 2)).toMatchObject([
      ['a', { closed: true }],
      ['b', { closed: false }],
    ]);
  });

  test('is the threads they opened and closed, and no others', () => {
    const { render, asked } = plain();
    const threads = [
      thread('open', at('a', 'new', 4)),
      thread('closed', at('a', 'new', 5), false),
      thread('same', at('a', 'new', 6)),
    ];
    const shown = open();
    shown.setThreads(threads, render);
    shown.openThread('open', false);
    shown.openThread('closed', true);
    const { next, left } = inNext(shown);
    expect([...left.threads]).toEqual([
      ['open', false],
      ['closed', true],
    ]);
    next.setThreads(threads, render);
    asked.length = 0;
    next.goOn(left);
    expect(asked).toEqual(['update open', 'update closed']);
  });

  test('is the thread’s popover they pinned, focus on the comment it was on, with nothing moving', () => {
    const threads = [
      ranged('one', at('a', 'new', 8), undefined),
      ranged('two', at('a', 'new', 8), undefined),
    ];
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads(threads, plain().render, { popover: popped().render });
    expect(shown.left().pinned).toBeUndefined();
    shown.pinThread('one');
    expect(shown.left().pinned).toEqual({ thread: 'one', focus: undefined, scrolled: 0 });
    layer().querySelector<HTMLElement>('[data-comment="two.1"]')!.focus();
    const { next, left } = inNext(shown, 'split', 'beside');
    next.setThreads(threads, plain().render, { popover: popped().render });
    const top = next.viewport();
    next.goOn(left);
    expect(next.pinned()).toEqual(['one', 'two']);
    expect(document.activeElement?.getAttribute('data-comment')).toBe('two.1');
    expect(next.viewport()).toEqual(top);
  });
});

/** What `selector` finds in the threads' popover. */
const inPop = (selector: string) => layer().querySelector<HTMLElement>(selector)!;

test.each([
  ['with focus', false],
  ['focus left where it has gone meanwhile', true],
])(
  'a thread’s popover goes on where it was scrolled to once its comments come, %s',
  async (_, leaves) => {
    const threads = [ranged('one', at('a', 'new', 8), undefined)];
    const hosts: HTMLElement[] = [];
    const popover: RenderPopover = (host) => {
      hosts.push(host);
      return { update: () => undefined, destroy: () => host.replaceChildren() };
    };
    /** Draws its comments, as the caller does a moment after. */
    const draws = () => {
      hosts.at(-1)!.innerHTML =
        '<div data-thread-pop><p data-comment="1" tabindex="-1">Why?</p><p data-comment="2" tabindex="-1">So.</p></div>';
    };
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads(threads, plain().render, { popover });
    shown.pinThread('one');
    draws();
    inPop('[data-thread-pop]').scrollTop = 40;
    inPop('[data-comment="2"]').focus();
    const { next, left } = inNext(shown, 'split', 'beside');
    next.setThreads(threads, plain().render, { popover });
    next.goOn(left);
    if (leaves) vimIn('After').content.focus();
    const { activeElement } = document;
    draws();
    await Promise.resolve();
    expect(document.activeElement).toBe(leaves ? activeElement : inPop('[data-comment="2"]'));
    expect(inPop('[data-thread-pop]').scrollTop).toBe(leaves ? 0 : 40);
  },
);

describe('threads beside lines', () => {
  test('the editors draw their files from the first with nothing failing', () => {
    const failed = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // Each file's diff known as it opens, so the editors mark its lines as they're made: their
      // first drawing reads the lanes' marks, which fails unless what works them out is made first.
      const known = files.map((file) =>
        file.lines ? { ...file, diff: diffOf(file.lines) } : file,
      );
      open(events(), { threads: 'beside', files: known });
      expect(failed).not.toHaveBeenCalled();
    } finally {
      failed.mockRestore();
    }
  });

  test('its popover’s layer is made only as a thread first shows, first in the scroll', () => {
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads([ranged('one', at('a', 'new', 8), undefined)], plain().render, {
      popover: popped().render,
    });
    expect(parent!.querySelector('.lo-threadpop')).toBeNull();
    shown.pinThread('one');
    expect(parent!.querySelector('.lo-diffview')!.firstElementChild).toBe(layer());
  });

  test('a thread takes no room under its line: its mark alone is drawn, which runs no tip', () => {
    const shown = open(events(), { threads: 'beside' });
    const { render, asked } = plain();
    shown.setThreads([], render);
    const before = { old: drawnText('Before'), new: drawnText('After') };
    shown.setThreads([ranged('one', at('a', 'new', 8), { side: 'new', line: 4 })], render, {
      popover: popped().render,
    });
    expect(asked).toEqual([]);
    expect({ old: drawnText('Before'), new: drawnText('After') }).toEqual(before);
    expect(lane('After')).toEqual([
      's0 mid-edge amber, tick s0 amber',
      's0 edge-edge amber',
      's0 edge-edge amber',
      's0 edge-edge amber',
      's0 edge-mark amber, amber Unresolved thread · lines 4–8',
    ]);
    expect(newBubble().dataset.beside).toBe('');
    expect(newBubble().dataset.tip).toBeUndefined();
  });

  test('a pinned thread’s lines stay lit as the file’s lines change under them', () => {
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads([ranged('one', at('a', 'new', 8), { side: 'new', line: 6 })], plain().render, {
      popover: popped().render,
    });
    expect(shown.pinThread('one')).toBe(true);
    expect(litLines('After')).toEqual(['line 6', 'line 7', 'line 8']);
    // A line comes before them: new lines 6 to 8 are what were 5 to 7.
    const lines = { old: aOld, new: [...aNew.slice(0, 1), 'line 1b', ...aNew.slice(1)] };
    shown.setLines([{ id: 'a', lines, diff: diffOf(lines) }]);
    expect(shown.pinned()).toEqual(['one']);
    expect(litLines('After')).toEqual(['line 5, changed', 'line 6', 'line 7']);
  });

  test('a click on its mark pins its popover, the cursor on its line, and again closes it', () => {
    const shown = open(events(), { threads: 'beside' });
    const { render, drawn } = popped();
    shown.setThreads([ranged('one', at('a', 'new', 8), { side: 'new', line: 6 })], plain().render, {
      popover: render,
    });
    newBubble().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(layer().hidden).toBe(false);
    expect(drawn.at(-1)).toBe('one pinned');
    expect(shown.pinned()).toEqual(['one']);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 8));
    // Focus is in it, with no comment ringed: the click draws no ring.
    expect(layer().contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.closest('[data-comment]')).toBeNull();
    // Its lines take the selected ground, numbers, lanes and code, and its stem its lit colour.
    const content = parent!.querySelector('.cm-content[aria-label="After"]')!;
    const editor = content.closest('.cm-editor')!;
    expect(editor.querySelectorAll('.cm-lineNumbers .cm-gutterElement.is-lit')).toHaveLength(3);
    expect(editor.querySelectorAll('.lo-threadlane .cm-gutterElement.is-lit')).toHaveLength(3);
    expect(litLines('After')).toEqual(['line 6', 'line 7', 'line 8']);
    expect(newBubble().getAttribute('aria-expanded')).toBe('true');
    expect(lane('After')).toEqual([
      's0 mid-edge amber lit, tick s0 amber lit',
      's0 edge-edge amber lit',
      's0 edge-mark amber lit, amber lit Unresolved thread · lines 6–8',
    ]);
    newBubble().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(shown.pinned()).toEqual([]);
    expect(layer().hidden).toBe(true);
    expect(editor.querySelectorAll('.is-lit, .lo-lit')).toHaveLength(0);
    expect(newBubble().getAttribute('aria-expanded')).toBe('false');
  });

  test('given another id, a pinned thread stays pinned, its lines lit and its mark where it was', () => {
    const shown = open(events(), { threads: 'beside' });
    const { render, drawn } = popped();
    const mine = ranged('mine', at('a', 'new', 8), { side: 'new', line: 6 });
    shown.setThreads([mine], plain().render, { popover: render });
    shown.pinThread('mine');
    const marks = lane('After');
    shown.setThreads([{ ...mine, id: 'theirs', was: 'mine' }], plain().render);
    expect(shown.pinned()).toEqual(['theirs']);
    expect(drawn.at(-1)).toBe('theirs pinned');
    expect(layer().hidden).toBe(false);
    expect(litLines('After')).toEqual(['line 6', 'line 7', 'line 8']);
    expect(lane('After')).toEqual(marks);
    expect(shown.pinThread('mine')).toBe(false);
  });

  test('the folds and empty space between a lit range’s lines take its ground, beside them too', () => {
    const shown = open(events(), { threads: 'beside' });
    // New lines 8 to 38 of `a`: over its first two folds, not its last.
    // (Empty space is drawn as its lines are measured, which they aren't here.)
    shown.setThreads(
      [ranged('one', at('a', 'new', 38), { side: 'new', line: 8 })],
      plain().render,
      {
        popover: popped().render,
      },
    );
    const content = parent!.querySelector('.cm-content[aria-label="After"]')!;
    const editor = content.closest('.cm-editor')!;
    const filled = () =>
      [...content.querySelectorAll(':scope > :is(.lo-collapsed, .lo-spacer)')].map(
        (each) =>
          `${each.classList.contains('lo-spacer') ? 'space' : 'fold'}${each.classList.contains('is-lit') ? ' lit' : ''}`,
      );
    expect(filled()).toEqual(['fold', 'fold', 'fold']);
    expect(shown.pinThread('one')).toBe(true);
    expect(filled()).toEqual(['fold lit', 'fold lit', 'fold']);
    // Beside each, the numbers and the lane: 14 lines and the two folds.
    expect(editor.querySelectorAll('.cm-lineNumbers .cm-gutterElement.is-lit')).toHaveLength(16);
    expect(editor.querySelectorAll('.lo-threadlane .cm-gutterElement.is-lit')).toHaveLength(16);
    // Nothing on the other side is lit.
    const before = parent!
      .querySelector('.cm-content[aria-label="Before"]')!
      .closest('.cm-editor')!;
    expect(before.querySelectorAll('.is-lit, .lo-lit')).toHaveLength(0);
    expect(shown.closePopover()).toBe(true);
    expect(filled()).toEqual(['fold', 'fold', 'fold']);
    expect(editor.querySelectorAll('.is-lit, .lo-lit')).toHaveLength(0);
  });

  test('the pointer at rest on a mark previews it, pinned by nothing, focus staying put', () => {
    vi.useFakeTimers();
    try {
      const shown = open(events(), { threads: 'beside' });
      const { render, drawn } = popped();
      shown.setThreads([ranged('one', at('a', 'new', 8), undefined)], plain().render, {
        popover: render,
      });
      newBubble().dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
      vi.advanceTimersByTime(REST - 100);
      expect(layer().hidden).toBe(true);
      vi.advanceTimersByTime(100);
      expect(layer().hidden).toBe(false);
      expect(drawn.at(-1)).toBe('one preview');
      expect(drawn).not.toContain('one pinned');
      expect(shown.pinned()).toEqual([]);
      expect(layer().contains(document.activeElement)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  test('Esc, or the cursor leaving its lines, closes it, focus going back to its line', () => {
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads([ranged('one', at('a', 'new', 8), undefined)], plain().render, {
      popover: popped().render,
    });
    expect(shown.pinThread('one', true)).toBe(true);
    expect(layer().contains(document.activeElement)).toBe(true);
    expect(shown.closePopover()).toBe(true);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('After');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 8));
    shown.pinThread('one');
    expect(shown.pinned()).toEqual(['one']);
    shown.reveal(onLine('a', 'new', 2));
    expect(shown.pinned()).toEqual([]);
  });

  test('`]t` lands on the next thread’s line and pins its popover once the editor has scrolled', async () => {
    const shown = open(events(), { threads: 'beside' });
    const { render, drawn } = popped();
    shown.setThreads(
      [ranged('one', at('a', 'new', 8), undefined), ranged('two', at('a', 'new', 21), undefined)],
      plain().render,
      { popover: render },
    );
    shown.reveal(onLine('a', 'new', 1));
    shown.focus();
    shown.jump('thread', 1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 8));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(drawn.at(-1)).toBe('one pinned');
    shown.jump('thread', 1);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(shown.pinned()).toEqual(['two']);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 21));
  });

  test('a key in its popover is on its line or its header too, and focus goes with the cursor to the code', () => {
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads(
      [ranged('one', at('a', 'new', 8), undefined), onFile('two', 'b')],
      plain().render,
      { popover: popped().render },
    );
    shown.pinThread('one', true);
    expect(focusedOn()).toMatchObject({
      kind: 'thread',
      thread: 'one',
      comment: 'one.1',
      on: { kind: 'line', at: at('a', 'new', 8) },
    });
    shown.jump('file', 1);
    expect(shown.pinned()).toEqual([]);
    expect(document.activeElement?.closest('.cm-content')).not.toBeNull();
    expect(shown.keyState().target).toMatchObject({ kind: 'header', file: 'b' });
    shown.pinThread('two', true);
    expect(focusedOn()).toMatchObject({ thread: 'two', on: { kind: 'header', file: 'b' } });
  });

  test.each([
    ['the next file', 'b'],
    ['its own header, the last file’s', 'a'],
  ])('its file closed and the cursor taken to %s, focus goes along', async (_name, to) => {
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads([thread('one', at('a', 'new', 8))], plain().render, {
      popover: popped().render,
    });
    shown.jump('thread', 1);
    shown.pinThread('one', true);
    expect(focusedOn()).toMatchObject({ kind: 'thread', thread: 'one' });
    document.activeElement!.dispatchEvent(new Event(KEY_EVENT, { bubbles: true }));
    // Whose the keys are is asked again before the key's command runs.
    await Promise.resolve();
    shown.setCollapsed('a', true);
    shown.reveal(onHeader(to, 'new'));
    expect(shown.pinned()).toEqual([]);
    expect(document.activeElement?.closest('.cm-content')).not.toBeNull();
    expect(shown.keyState().target).toMatchObject({ kind: 'header', file: to });
    expect(new Set(headersThat('is-ringed'))).toEqual(new Set([to === 'a' ? 'h:0' : 'h:1']));
  });

  test('switching to between lines draws its threads under their lines, and back takes them away', () => {
    const shown = open(events(), { threads: 'beside' });
    const { render, asked } = plain();
    shown.setThreads([thread('one', at('a', 'new', 4))], render);
    expect(asked).toEqual([]);
    shown.setThreadsMode('between');
    expect(asked).toEqual(['draw one']);
    expect(drawnThreads()).toEqual(['one']);
    shown.setThreadsMode('beside');
    expect(asked).toEqual(['draw one', 'destroy one']);
    expect(drawnThreads()).toEqual([]);
    expect(newBubble().dataset.beside).toBe('');
  });

  test('a key on the cursor’s line acts on its first thread, unresolved first, or the shortest range over it', () => {
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads(
      [
        ranged('done', at('a', 'new', 8), undefined, { resolved: true }),
        ranged('open', at('a', 'new', 8), undefined),
        ranged('long', at('a', 'new', 14), { side: 'new', line: 2 }),
        ranged('short', at('a', 'new', 12), { side: 'new', line: 6 }),
      ],
      plain().render,
    );
    shown.reveal(onLine('a', 'new', 8));
    expect(shown.keyState().target).toMatchObject({ kind: 'line', thread: 'open' });
    shown.reveal(onLine('a', 'new', 7));
    expect(shown.keyState().target).toMatchObject({ kind: 'line', thread: 'short' });
    shown.reveal(onLine('a', 'new', 3));
    expect(shown.keyState().target).toMatchObject({ kind: 'line', thread: 'long' });
  });

  test('side by side, the cursor going to the other side’s row of its lines keeps it pinned', () => {
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads([ranged('one', at('a', 'new', 8), undefined)], plain().render, {
      popover: popped().render,
    });
    shown.reveal(onLine('a', 'new', 8));
    shown.focus();
    shown.pinThread('one');
    // Old line 8 is in new line 8's row.
    shown.otherSide();
    expect(shown.probe.cursor()).toMatchObject({ pane: 'old', at: onLine('a', 'old', 8) });
    expect(shown.pinned()).toEqual(['one']);
    shown.reveal(onLine('a', 'old', 2));
    expect(shown.pinned()).toEqual([]);
  });

  test('a file’s own thread’s popover is its header’s, in the left column', () => {
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads([onFile('one', 'a')], plain().render, { popover: popped().render });
    shown.reveal(onLine('a', 'new', 8));
    expect(shown.pinThread('one')).toBe(true);
    expect(shown.pinned()).toEqual(['one']);
    // The cursor goes to the header its bubble is in.
    expect(shown.probe.cursor()).toMatchObject({ pane: 'old', at: { kind: 'header', file: 'a' } });
  });

  test('inline, its marks are in the one editor’s lane, whose lines it opens on', () => {
    const shown = open(events(), { threads: 'beside', layout: 'inline' });
    shown.setThreads([ranged('one', at('a', 'new', 8), { side: 'new', line: 6 })], plain().render, {
      popover: popped().render,
    });
    expect(lane('Changes').at(-1)).toBe('s0 edge-mark amber, amber Unresolved thread · lines 6–8');
    const content = parent!.querySelector('.cm-content[aria-label="Changes"]')!;
    const editor = content.closest('.cm-editor')!;
    editor
      .querySelector('.lo-threadlane .lo-bubble')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(shown.pinned()).toEqual(['one']);
    expect(litLines('Changes')).toEqual(['line 6', 'line 7', 'line 8']);
  });

  test.each<DiffLayout>(['split', 'inline'])(
    '%s, a file that shows a note in its lines’ place opens no popover on them, but on its header',
    (layout) => {
      const shown = open(events(), { threads: 'beside', layout });
      shown.setThreads([thread('line', at('d', 'new', 3)), onFile('file', 'd')], plain().render, {
        popover: popped().render,
      });
      expect(shown.pinThread('line')).toBe(false);
      expect(shown.pinned()).toEqual([]);
      expect(shown.pinThread('file')).toBe(true);
      expect(shown.pinned()).toEqual(['file']);
    },
  );
});

/**
 * A caller's popover that draws a comment box's slots, as `ThreadPopover` and its cards do: each
 * thread's comment, or an edit's slot in its place, then a reply's slot, and a new comment's after
 * the threads. What it was asked to draw in turn: its name, and whether it was pinned. It draws
 * again only what changed, as React does, so a box in a slot stays in it.
 */
function slotted() {
  const drawn: string[] = [];
  const render: RenderPopover = (host, popover) => {
    let last = '';
    const draw = ({ threads, pinned, label, box }: PopoverView): void => {
      const html = [
        ...threads.map(({ id }) => {
          const comment =
            box?.thread === id && box.edits === `${id}.1`
              ? `<div data-edit-slot="${id}.1"></div>`
              : `<p data-comment="${id}.1" tabindex="-1">${id}</p>`;
          const reply =
            box?.thread === id && box.edits === undefined
              ? `<div data-reply-slot="${id}"></div>`
              : '';
          return `<div data-thread-id="${id}">${comment}${reply}</div>`;
        }),
        box !== undefined && box.thread === undefined ? '<div data-new-slot=""></div>' : '',
      ].join('');
      if (html !== last) host.innerHTML = html;
      last = html;
      drawn.push(`${label} ${pinned ? 'pinned' : 'preview'}`);
    };
    draw(popover);
    return { update: draw, destroy: () => host.replaceChildren() };
  };
  return { render, drawn };
}

/** The slot of the popover's comment box that holds it, by its attribute, if it's in one. */
function boxSlot(): string | undefined {
  const box = layer().querySelector('.lo-diffcomposer');
  const slot = box?.parentElement;
  if (!slot) return undefined;
  for (const name of ['data-new-slot', 'data-reply-slot', 'data-edit-slot']) {
    if (slot.hasAttribute(name)) return `${name}=${slot.getAttribute(name)}`;
  }
  return slot.className;
}

describe('writing beside lines', () => {
  test('a new comment’s box opens alone in a popover under its line, and no line moves', () => {
    const shown = open(events(), { threads: 'beside' });
    const { render, drawn } = slotted();
    shown.setThreads([], plain().render, { popover: render });
    const before = { old: drawnText('Before'), new: drawnText('After') };
    const on = composerEvents();
    shown.compose(at('a', 'new', 7), 'A draft', on);
    expect(layer().hidden).toBe(false);
    expect(boxSlot()).toBe('data-new-slot=');
    expect(shown.popoverPinned()).toBe(true);
    expect(shown.pinned()).toEqual([]);
    expect(drawn.at(-1)).toMatch(/pinned$/);
    // Its line takes the picked ground, which moves nothing.
    expect(litLines('After')).toEqual(['line 7 picked']);
    expect({ old: drawnUnlit('Before'), new: drawnUnlit('After') }).toEqual(before);
    expect(parent!.querySelectorAll('.lo-diffcomposer')).toHaveLength(1);
    expect(vimIn('Comment').content.contains(document.activeElement)).toBe(true);
    // Told of it, its line has the draft's bubble, which names the popover.
    shown.setDrafts([
      { at: at('a', 'new', 7), words: 'line 7', shown: true, open: () => undefined },
    ]);
    // Its box is open on it, so it's lit.
    expect(lane('After')).toEqual(['muted lit Draft · line 7']);
    expect(drawn.at(-1)).toBe('Draft · line 7 pinned');
    // Told the same again, as each time its draft is saved while it's typed: nothing's drawn again.
    const times = drawn.length;
    shown.setDrafts([
      { at: at('a', 'new', 7), words: 'line 7', shown: true, open: () => undefined },
    ]);
    expect(drawn).toHaveLength(times);
    expect(lane('After')).toEqual(['muted lit Draft · line 7']);
  });

  test.each<[DiffLayout, 'large' | 'binary']>([
    ['split', 'large'],
    ['inline', 'large'],
    ['inline', 'binary'],
  ])(
    '%s, a file that draws none of its lines, as a %s one, has a box on its header',
    (layout, skip) => {
      const shown = open(events(), {
        threads: 'beside',
        layout,
        files: files.map((file) => (file.id === 'd' ? { ...file, skip } : file)),
      });
      shown.setThreads([thread('one', at('d', 'new', 40))], plain().render, {
        popover: slotted().render,
      });
      shown.compose({ file: 'd' }, 'On the file', composerEvents()).leave();
      expect(shown.popoverPinned()).toBe(false);
      // One that goes on from elsewhere, for a line of it or a thread there, goes on its header too.
      for (const place of [at('d', 'new', 40), { thread: 'one' }]) {
        const kept = { text: 'Going on', editor: undefined };
        const box = shown.compose(place, kept.text, composerEvents(), undefined, { kept });
        expect(shown.popoverPinned()).toBe(true);
        expect(boxSlot()).toBe('data-new-slot=');
        expect(vimIn('Comment').content.contains(document.activeElement)).toBe(true);
        box.leave();
      }
    },
  );

  test('with room for two sides gone and back, or the layout changed, the box stays open in its popover, focus in it', async () => {
    const sizes = observers();
    const shown = open(events(), { threads: 'beside', tight: 'inline' });
    shown.setThreads([], plain().render, { popover: slotted().render });
    const on = composerEvents();
    shown.compose(at('a', 'new', 7), 'Half a thought', on);
    for (const [change, layout] of [
      [() => setWidth(sizes, 800), 'inline'],
      [() => setWidth(sizes, 1000), 'split'],
      [() => shown.setLayout('inline', { tight: 'inline' }), 'inline'],
      [() => shown.setLayout('split', { tight: 'inline' }), 'split'],
    ] as const) {
      change();
      // A popover with no lines to be by goes just after.
      await Promise.resolve();
      expect(shown.probe.layout).toBe(layout);
      expect(shown.popoverPinned()).toBe(true);
      expect(boxSlot()).toBe('data-new-slot=');
      expect(vimIn('Comment').text).toBe('Half a thought');
      expect(vimIn('Comment').content.contains(document.activeElement)).toBe(true);
      expect(litLines(layout === 'inline' ? 'Changes' : 'After')).toEqual(['line 7 picked']);
    }
    expect(on.close).not.toHaveBeenCalled();
  });

  test('Esc closes the box, keeping its draft, and the popover it opened, focus back on its line', () => {
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads([], plain().render, { popover: slotted().render });
    const on = composerEvents();
    shown.compose(at('a', 'new', 7), 'A draft', on);
    const { content } = vimIn('Comment');
    press(content, 'Escape');
    expect(layer().hidden).toBe(false);
    press(content, 'Escape');
    expect(on.close).toHaveBeenCalledWith(true);
    expect(layer().hidden).toBe(true);
    expect(shown.popoverPinned()).toBe(false);
    expect(parent!.querySelector('.lo-diffcomposer')).toBeNull();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('After');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 7));
  });

  test('with a box open, a press in the code leaves the popover be, and closing it closes the box first', () => {
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads([], plain().render, { popover: slotted().render });
    const on = composerEvents();
    shown.compose(at('a', 'new', 7), 'A draft', on);
    vimIn('After').content.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(layer().hidden).toBe(false);
    expect(on.close).not.toHaveBeenCalled();
    expect(shown.closePopover()).toBe(true);
    expect(on.close).toHaveBeenCalledWith(true);
    expect(layer().hidden).toBe(true);
    expect(parent!.querySelector('.lo-diffcomposer')).toBeNull();
  });

  test('its comment on its way and its line left, the cursor stays as threads come, and the popover goes once it’s in', () => {
    const shown = open(events(), { threads: 'beside' });
    const { render } = slotted();
    shown.setThreads([ranged('one', at('a', 'new', 8), undefined)], plain().render, {
      popover: render,
    });
    const composer = shown.compose(at('a', 'new', 8), 'A comment', composerEvents());
    composer.freeze(true);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('After');
    shown.reveal(onLine('a', 'new', 3));
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 3));
    // A thread changes while the comment is on its way: the popover's drawn again, and stays.
    shown.setThreads(
      [ranged('one', at('a', 'new', 8), undefined, { resolved: true })],
      plain().render,
      { popover: render },
    );
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 3));
    expect(layer().hidden).toBe(false);
    composer.close(true);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 3));
    expect(layer().hidden).toBe(true);
  });

  test('a reply’s box takes its Reply row’s place, and an edit’s is the comment, one box at a time', () => {
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads([ranged('one', at('a', 'new', 8), undefined)], plain().render, {
      popover: slotted().render,
    });
    const before = { old: drawnText('Before'), new: drawnText('After') };
    const reply = composerEvents();
    shown.compose({ thread: 'one' }, 'A reply', reply);
    expect(boxSlot()).toBe('data-reply-slot=one');
    expect(shown.pinned()).toEqual(['one']);
    const edit = composerEvents();
    shown.compose({ thread: 'one' }, 'Edited', edit, undefined, { name: 'edit', edits: 'one.1' });
    // The reply's closed first, keeping its draft.
    expect(reply.close).toHaveBeenCalledWith(true);
    expect(boxSlot()).toBe('data-edit-slot=one.1');
    expect(layer().querySelector('[data-comment="one.1"]')).toBeNull();
    expect(parent!.querySelectorAll('.lo-diffcomposer')).toHaveLength(1);
    // Its thread's pinned, so lit, which moves nothing.
    expect(litLines('After')).toEqual(['line 8']);
    expect({ old: drawnUnlit('Before'), new: drawnUnlit('After') }).toEqual(before);
    // A reply's or an edit's popover stays as its box closes, showing its thread.
    press(vimIn('Comment').content, 'Escape');
    press(vimIn('Comment').content, 'Escape');
    expect(edit.close).toHaveBeenCalledWith(true);
    expect(layer().hidden).toBe(false);
    expect(shown.pinned()).toEqual(['one']);
    expect(layer().querySelector('[data-comment="one.1"]')).not.toBeNull();
  });

  test('a new comment on a line with a thread goes after it, and a draft there puts the dot on it', () => {
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads([ranged('one', at('a', 'new', 8), undefined)], plain().render, {
      popover: slotted().render,
    });
    shown.compose(at('a', 'new', 8), '', composerEvents());
    expect(boxSlot()).toBe('data-new-slot=');
    expect(layer().querySelector('[data-thread-id="one"]')).not.toBeNull();
    // Open, its box puts no dot on the thread.
    shown.setDrafts([{ at: at('a', 'new', 8), words: 'line 8', shown: true, open: () => {} }]);
    expect(lane('After')).toEqual(['amber Unresolved thread · line 8']);
    shown.closePopover();
    shown.setDrafts([{ at: { thread: 'one' }, words: '', open: () => undefined }]);
    expect(lane('After')).toEqual(['amber Unresolved thread · line 8 · draft']);
    expect(newBubble().querySelector('svg')?.innerHTML).toBe(
      iconElement('message-square-dot', 14).innerHTML,
    );
  });

  test('a reply’s draft told before its thread comes puts the dot on the thread’s mark once it does', () => {
    const shown = open(events(), { threads: 'beside' });
    const { render } = slotted();
    shown.setThreads([], plain().render, { popover: render });
    shown.setDrafts([{ at: { thread: 'one' }, words: '', open: () => undefined }]);
    expect(lane('After')).toEqual([]);
    shown.setThreads([ranged('one', at('a', 'new', 8), undefined)], plain().render, {
      popover: render,
    });
    expect(lane('After')).toEqual(['amber Unresolved thread · line 8 · draft']);
  });

  test('a draft’s mark on lines with no thread is dashed and muted, its range bracketed, and a click or ⏎ opens it', () => {
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads([], plain().render, { popover: slotted().render });
    const before = { old: drawnText('Before'), new: drawnText('After') };
    const opened: string[] = [];
    shown.setDrafts([
      {
        at: { file: 'a', side: 'new', from: 4, to: 6 },
        words: 'lines 4–6',
        open: () => opened.push('draft'),
      },
    ]);
    expect(lane('After')).toEqual([
      's0 mid-edge muted, tick s0 muted',
      's0 edge-edge muted',
      's0 edge-mark muted, muted Draft · lines 4–6',
    ]);
    expect(newBubble().querySelector('svg')?.innerHTML).toBe(
      iconElement('message-square-dashed', 14).innerHTML,
    );
    expect(newBubble().dataset.command).toBe(viewControls.draft);
    expect({ old: drawnText('Before'), new: drawnText('After') }).toEqual(before);
    // Its last line is a draft's for keys, which `⏎` opens there; the others aren't.
    shown.reveal(onLine('a', 'new', 6));
    expect(shown.keyState().target).toMatchObject({ at: at('a', 'new', 6), draft: true });
    shown.reveal(onLine('a', 'new', 5));
    expect(shown.keyState().target).not.toHaveProperty('draft');
    expect(shown.openDraft(at('a', 'new', 6))).toBe(true);
    expect(shown.openDraft(at('a', 'new', 5))).toBe(false);
    expect(opened).toEqual(['draft']);
    // Between lines too.
    shown.setThreadsMode('between');
    expect(lane('After')).toEqual([
      's0 mid-edge muted, tick s0 muted',
      's0 edge-edge muted',
      's0 edge-mark muted, muted Draft · lines 4–6',
    ]);
    expect(newBubble().dataset.command).toBe(viewControls.draft);
    shown.reveal(onLine('a', 'new', 6));
    expect(shown.keyState().target).toMatchObject({ at: at('a', 'new', 6), draft: true });
    expect(shown.openDraft(at('a', 'new', 6))).toBe(true);
    expect(opened).toEqual(['draft', 'draft']);
  });

  test('between lines, a draft closed in a thread, or on a file, is on the thread’s mark, or the file’s header', () => {
    const shown = open(events(), { threads: 'between' });
    shown.setThreads([ranged('one', at('a', 'new', 8), undefined)], plain().render, {});
    const drafts = [
      { at: { thread: 'one' }, words: '', open: () => undefined },
      { at: { file: 'a' }, words: 'file', open: () => undefined },
    ];
    shown.setDrafts(drafts);
    expect(lane('After')).toEqual(['amber Unresolved thread · line 8 · draft']);
    expect(fileDraft()).toBe('Draft · file');
    // Its box open under the header is its sign.
    shown.setDrafts([{ ...drafts[1]!, shown: true }]);
    expect(fileDraft()).toBeUndefined();
    expect(lane('After')).toEqual(['amber Unresolved thread · line 8']);
  });

  test('between lines, a draft closed on a thread’s line, or in the thread, opens by ⏎ there and a click on the thread’s mark', () => {
    const shown = open(events(), { threads: 'between' });
    shown.setThreads([ranged('one', at('a', 'new', 8), undefined)], plain().render, {});
    shown.reveal(onLine('a', 'new', 8));
    const card = { thread: 'one', card: true };
    expect(shown.keyState().target).toMatchObject(card);
    expect(shown.keyState().target).not.toHaveProperty('draft');
    expect(newBubble().dataset.command).toBe(viewControls.thread);
    for (const where of [at('a', 'new', 8), { thread: 'one' }]) {
      const opens = vi.fn<() => void>();
      const draft = { at: where, words: '', open: opens };
      shown.setDrafts([draft]);
      expect(shown.keyState().target).toMatchObject({ ...card, draft: true });
      expect(newBubble().dataset.command).toBe(viewControls.draft);
      expect(shown.openDraft(at('a', 'new', 8))).toBe(true);
      expect(opens).toHaveBeenCalledOnce();
      // Its box open, neither does.
      shown.setDrafts([{ ...draft, shown: true }]);
      expect(shown.keyState().target).not.toHaveProperty('draft');
      expect(newBubble().dataset.command).not.toBe(viewControls.draft);
    }
    // Beside lines the thread's popover has the draft, and opens for both.
    shown.setThreadsMode('beside');
    shown.setDrafts([{ at: { thread: 'one' }, words: '', open: () => undefined }]);
    expect(shown.keyState().target).toMatchObject({ thread: 'one' });
    expect(shown.keyState().target).not.toHaveProperty('draft');
    expect(newBubble().dataset.command).toBe(viewControls.popover);
  });

  test('a file closed says in its header which drafts are on its lines, and opens for the first of them', () => {
    for (const threads of ['between', 'beside'] as const) {
      const asked: Ran[] = [];
      const draftOpens = defineCommands('comments', {
        openDraft: {
          label: 'Open draft',
          group: 'Comments',
          keys: ['enter'],
          targets: ['draft'],
          when: { scope: 'diff', on: 'draft' },
        },
      });
      const registry = new Registry({ system: 'mac', commands: testCommands(asked, [draftOpens]) });
      const release = holdRegistry(registry);
      const shown = open(events(), { threads });
      shown.setThreads([ranged('one', at('a', 'new', 8), undefined)], plain().render, {
        popover: slotted().render,
      });
      const closed: string[] = [];
      const opens = (name: string) => () => {
        closed.push(`${name}, ${fileDraft() === undefined ? 'open' : 'closed'}`);
      };
      const reply = { at: { thread: 'one' }, words: '', open: opens('reply') };
      const line = { at: at('a', 'new', 6), words: 'line 6', open: opens('line') };
      shown.setDrafts([reply]);
      expect(fileDraft()).toBeUndefined();
      shown.reveal(onLine('a', 'new', 6));
      shown.setCollapsed('a', true);
      expect(fileDraft()).toBe('Draft · line 8');
      shown.setDrafts([reply, line]);
      expect(fileDraft()).toBe('2 drafts');
      // A key there is on the header, though the file closed around the cursor, on the first one's
      // line. `⏎` is the file's: a click on the mark is what opens the draft.
      const { target } = shown.keyState();
      expect(target).toMatchObject({ kind: 'header', file: 'a', draft: true });
      expect(isOn(target, 'draft')).toBe(false);
      parent!.querySelector<HTMLElement>('.lo-diffhead__bubble')!.click();
      expect(asked).toEqual([
        [viewControls.draft, { kind: 'draft', at: { file: 'a', side: 'old', line: 0 } }],
      ]);
      expect(shown.openDraft(at('a', 'new', 0))).toBe(true);
      expect(closed).toEqual(['line, open']);
      expect(fileDraft()).toBeUndefined();
      expect(shown.openDraft(at('a', 'new', 0))).toBe(false);
      release();
      shown.destroy();
    }
  });

  test('a draft’s line shows among collapsed ones, and still does once the draft is gone', () => {
    const shown = open();
    const before = runs();
    shown.setDrafts([{ at: at('a', 'new', 12), words: 'line 12', open: () => undefined }]);
    const after = runs();
    expect(after).toHaveLength(before.length + 1);
    expect(lane('After')).toEqual(['muted Draft · line 12']);
    shown.setDrafts([]);
    expect(runs()).toEqual(after);
  });

  test('in a cell with a draft’s stem or bubble beside a thread’s stem, the pointer means the thread', () => {
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads([ranged('one', at('a', 'new', 8), { side: 'new', line: 4 })], plain().render, {
      popover: slotted().render,
    });
    shown.setDrafts([
      { at: { file: 'a', side: 'new', from: 5, to: 6 }, words: 'lines 5–6', open: () => {} },
    ]);
    expect(lane('After').slice(1, 3)).toEqual([
      's0 edge-edge amber, s1 mid-edge muted, tick s1 muted',
      's0 under-edge amber, s1 edge-mark muted, muted Draft · lines 5–6',
    ]);
    // The pointer on it lights the thread, as it previews the thread.
    laneCells('After')[1]!
      .querySelector('.lo-stem--muted')!
      .dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 7 }));
    expect(litLines('After')).toEqual(['line 4', 'line 5, changed', 'line 6', 'line 7', 'line 8']);
    // On new line 5, nearer the draft's stem than the thread's.
    laneCells('After')[1]!
      .querySelector('.lo-stem--muted')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 7 }));
    expect(shown.pinned()).toEqual(['one']);
    shown.closePopover();
    // On new line 6, in the draft's bubble's cell but off the bubble.
    laneCells('After')[2]!.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    );
    expect(shown.pinned()).toEqual(['one']);
  });

  test('a sent box stays as its comment until the thread it made comes in its place', () => {
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads([], plain().render, { popover: slotted().render });
    const box = shown.compose(at('a', 'new', 7), 'Sent', composerEvents());
    box.freeze(true);
    box.close();
    // Focus goes to its line; the popover stays pinned with what was sent in it.
    expect(document.activeElement?.getAttribute('aria-label')).toBe('After');
    expect(layer().hidden).toBe(false);
    expect(layer().querySelector('.lo-diffcomposer')).not.toBeNull();
    shown.setThreads([ranged('made', at('a', 'new', 7), undefined)], plain().render, {
      popover: slotted().render,
    });
    expect(layer().querySelector('.lo-diffcomposer')).toBeNull();
    expect(layer().querySelector('[data-thread-id="made"]')).not.toBeNull();
    expect(shown.pinned()).toEqual(['made']);
  });

  test.each([
    ['key', KEY_EVENT],
    ['press', 'pointerdown'],
    ['wheel', 'wheel'],
  ])(
    'a sent box’s comment goes on the next %s outside the popover, not in it, and stops listening',
    (_, type) => {
      const shown = open(events(), { threads: 'beside' });
      shown.setThreads([], plain().render, { popover: slotted().render });
      const box = shown.compose(at('a', 'new', 7), 'Sent', composerEvents());
      const added = vi.spyOn(document, 'addEventListener');
      const removed = vi.spyOn(document, 'removeEventListener');
      try {
        box.freeze(true);
        box.close();
        const listening = added.mock.calls.filter(([, , capture]) => capture === true);
        expect(listening.map(([each]) => each)).toEqual([KEY_EVENT, 'pointerdown', 'wheel']);
        layer().dispatchEvent(new Event(type, { bubbles: true }));
        expect(layer().querySelector('.lo-diffcomposer')).not.toBeNull();
        vimIn('After').content.dispatchEvent(new Event(type, { bubbles: true }));
        expect(layer().querySelector('.lo-diffcomposer')).toBeNull();
        for (const [each, listener] of listening) {
          expect(removed).toHaveBeenCalledWith(each, listener, true);
        }
      } finally {
        added.mockRestore();
        removed.mockRestore();
      }
    },
  );

  test('taken down, it takes its popover’s layer, a pin waiting on a scroll and a sent box’s listeners with it', async () => {
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads([ranged('one', at('a', 'new', 8), undefined)], plain().render, {
      popover: slotted().render,
    });
    const box = shown.compose(at('a', 'new', 7), 'Sent', composerEvents());
    const added = vi.spyOn(document, 'addEventListener');
    const removed = vi.spyOn(document, 'removeEventListener');
    const pinned = vi.spyOn(ThreadPop.prototype, 'pin');
    try {
      box.freeze(true);
      box.close();
      const listening = added.mock.calls.filter(([, , capture]) => capture === true);
      expect(listening).toHaveLength(3);
      // Asked to pin once the editor has scrolled, in a frame to come.
      expect(shown.showThread('one')).toBe(true);
      pinned.mockClear();
      shown.destroy();
      view = undefined;
      expect(parent!.querySelector('.lo-threadpop')).toBeNull();
      for (const [each, listener] of listening) {
        expect(removed).toHaveBeenCalledWith(each, listener, true);
      }
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(pinned).not.toHaveBeenCalled();
    } finally {
      added.mockRestore();
      removed.mockRestore();
      pinned.mockRestore();
    }
  });

  test('a box open as threads go between lines closes, keeping its draft', () => {
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads([], plain().render, { popover: slotted().render });
    const on = composerEvents();
    shown.compose(at('a', 'new', 7), 'A draft', on);
    shown.setThreadsMode('between');
    expect(on.close).toHaveBeenCalledWith(true);
    expect(parent!.querySelector('.lo-diffcomposer')).toBeNull();
    expect(layer().hidden).toBe(true);
  });

  test('what the popover holds closed, built ahead or fading, goes as threads go between lines', () => {
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads([ranged('one', at('a', 'new', 8), undefined)], plain().render, {
      popover: popped().render,
    });
    // The pointer came to its mark: the popover's built, unseen.
    newBubble().dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    expect(layer().hidden).toBe(true);
    expect(layer().querySelector('[data-thread-id="one"]')).not.toBeNull();
    shown.setThreadsMode('between');
    expect(layer().querySelector('[data-thread-id]')).toBeNull();
  });

  test('a popover open as threads go between lines goes at once, with no empty shell fading', () => {
    const shown = open(events(), { threads: 'beside' });
    shown.setThreads([ranged('one', at('a', 'new', 8), undefined)], plain().render, {
      popover: popped().render,
    });
    newBubble().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(layer().hidden).toBe(false);
    // Its fade would run, and the popover wait for it to end before it hides.
    Object.assign(layer(), { getAnimations: () => [] });
    shown.setThreadsMode('between');
    expect(layer().hidden).toBe(true);
    expect(layer().dataset.endingStyle).toBeUndefined();
    expect(layer().querySelector('[data-thread-id]')).toBeNull();
  });
});

/** An overview mark on file `a`'s lines `from` to `to` of `side`, from block `block`. */
function overview(
  side: 'old' | 'new',
  from: number,
  to: number,
  block = 'one',
  text = 'A query over the plan’s ceiling is refused before it touches the bucket.',
): OverviewMark {
  return {
    kind: 'overview',
    at: { file: 'a', side, from, to },
    block,
    note: { label: 'Where to look', text },
  };
}

/** An overview mark on file `b`'s new lines `from` to `to`. */
function overviewOnB(from: number, to: number): OverviewMark {
  return { ...overview('new', from, to), at: { file: 'b', side: 'new', from, to } };
}

/** The markers' gutter of the editor labelled `label`, if it has one. */
function markerColumn(label: string): Element | null {
  const content = parent!.querySelector(`.cm-content[aria-label="${label}"]`);
  return content?.closest('.cm-editor')?.querySelector('.cm-gutter.lo-ovcolumn') ?? null;
}

/** What the overview's lane of the editor labelled `label` draws beside each row, top to bottom. */
function markers(label: string): string[] {
  const editor = parent!.querySelector(`.cm-content[aria-label="${label}"]`)?.closest('.cm-editor');
  return drawnLane(editor, 'notes');
}

/** The gutters of the editor labelled `label`, from the sheet's edge to its code, by name. */
function gutterOrder(label: string): string[] {
  const content = parent!.querySelector(`.cm-content[aria-label="${label}"]`);
  const gutters = content?.closest('.cm-editor')?.querySelectorAll('.cm-gutter') ?? [];
  return [...gutters].map(gutterName);
}

/** What a gutter is: line numbers, the threads' lane or the overview's. */
function gutterName(gutter: Element): string {
  if (gutter.classList.contains('cm-lineNumbers')) return 'numbers';
  if (gutter.classList.contains('lo-threadlane')) return 'threads';
  if (gutter.classList.contains('lo-ovcolumn')) return 'overview';
  return gutter.className;
}

/** What the editor labelled `label` draws in its text. */
function drawnText(label: string): string {
  return parent!.querySelector(`.cm-content[aria-label="${label}"]`)!.innerHTML;
}

/** What `drawnText` gives, with no line on a lit or picked ground: a ground moves no line. */
function drawnUnlit(label: string): string {
  return drawnText(label).replaceAll(/ lo-(?:lit|picked) move-tint/g, '');
}

/**
 * The code lines of the editor labelled `label` on a lit range's ground, by their text, `picked`
 * where it's the ground of a comment box's lines.
 */
function litLines(label: string): string[] {
  const lines = parent!.querySelectorAll(
    `.cm-content[aria-label="${label}"] .cm-line:is(.lo-lit, .lo-picked)`,
  );
  return [...lines].map(
    (line) => `${line.textContent}${line.classList.contains('lo-picked') ? ' picked' : ''}`,
  );
}

/** The notes' cards drawn in the editor labelled `label`: each one's head and words. */
function noted(label: string): string[] {
  const shown = parent!.querySelectorAll(
    `.cm-content[aria-label="${label}"] .lo-diffthread__note .test-note`,
  );
  return [...shown].map(
    (note) =>
      `${note.querySelector('.test-note__head')?.textContent}: ${note.querySelector('[data-note-text]')?.textContent}`,
  );
}

describe('overview marks', () => {
  test('their lane is there before any mark, last before the new lines, and the old side has none', () => {
    const shown = open();
    expect(markerColumn('Before')).toBeNull();
    expect(markerColumn('After')).not.toBeNull();
    expect(markers('After')).toEqual([]);
    expect(gutterOrder('Before')).toEqual(['numbers', 'threads']);
    expect(gutterOrder('After')).toEqual(['numbers', 'threads', 'overview']);
    shown.setLayout('inline');
    expect(markerColumn('Changes')).not.toBeNull();
    expect(gutterOrder('Changes')).toEqual(['numbers', 'numbers', 'threads', 'overview']);
  });

  test('marks draw a ball on their last new line and a stem up to their first, and nothing else changes', () => {
    const shown = open();
    const before = { old: drawnText('Before'), new: drawnText('After') };
    // An overview marks new lines only: one on the old side isn't drawn.
    shown.setMarks([overview('new', 4, 6), overview('old', 3, 2, 'two')]);
    expect(markers('After')).toEqual([
      's0 mid-edge powder, tick s0 powder',
      's0 edge-edge powder',
      's0 edge-mark powder, ball',
    ]);
    expect({ old: drawnText('Before'), new: drawnText('After') }).toEqual(before);
    shown.setMarks([]);
    expect(markers('After')).toEqual([]);
    expect({ old: drawnText('Before'), new: drawnText('After') }).toEqual(before);
  });

  test("kinds the diff doesn't draw, and files it doesn't have, are left out", () => {
    const shown = open();
    shown.setMarks([
      { kind: 'lines', at: { file: 'a', side: 'new', from: 4, to: 6 } },
      { ...overview('new', 4, 6), at: { file: 'z', side: 'new', from: 4, to: 6 } },
    ]);
    expect(markers('After')).toEqual([]);
  });

  test('ranges that overlap nest, each with its ball, and those that end on one line share it', () => {
    const shown = open();
    shown.setMarks([overview('new', 2, 4), overview('new', 3, 6, 'two')]);
    expect(markers('After')).toEqual([
      's0 mid-edge powder, tick s0 powder',
      's0 edge-edge powder, s1 mid-edge powder, tick s1 powder',
      's0 edge-mark powder, s1 under-edge powder, ball',
      's1 edge-edge powder',
      's1 edge-mark powder, ball',
    ]);
    shown.setMarks([
      overview('new', 2, 6),
      overview('new', 3, 6, 'two'),
      overview('new', 3, 4, 'three'),
    ]);
    expect(markers('After')).toEqual([
      's0 mid-edge powder, tick s0 powder',
      's0 edge-edge powder, s1 mid-edge powder, s2 mid-edge powder, tick s1 powder',
      's0 under-edge powder, s1 under-edge powder, s2 edge-mark powder, ball',
      's0 edge-edge powder, s1 edge-edge powder',
      's0 edge-mark powder, s1 edge-mark powder, ball',
    ]);
  });

  test('lines collapsed into a block carry the stem, and the ball where a range ends', () => {
    const shown = open();
    // New lines 9 to 17 are collapsed.
    shown.setMarks([overview('new', 12, 14)]);
    expect(markers('After')).toEqual(['ball']);
    shown.setMarks([overview('new', 7, 12)]);
    expect(markers('After')).toEqual([
      's0 mid-edge powder, tick s0 powder',
      's0 edge-edge powder',
      's0 edge-mark powder, ball',
    ]);
  });

  test('inline, the stem runs past the old side’s lines', () => {
    const shown = open();
    shown.setLayout('inline');
    shown.setMarks([overview('new', 4, 6), overview('old', 2, 3, 'two')]);
    // New 4, then old 5 deleted and new 5 added, and new 6.
    expect(markers('Changes')).toEqual([
      's0 mid-edge powder, tick s0 powder',
      's0 edge-edge powder',
      's0 edge-edge powder',
      's0 edge-mark powder, ball',
    ]);
  });

  test('a mark past the file’s last line draws to that line, or nothing where it starts past it', () => {
    // File b, added, has 10 lines.
    const shown = open(events(), { files: [files[1]!] });
    shown.setLayout('inline');
    shown.setMarks([overviewOnB(8, 10)]);
    const drawn = markers('Changes');
    expect(drawn).toEqual([
      's0 mid-edge powder, tick s0 powder',
      's0 edge-edge powder',
      's0 edge-mark powder, ball',
    ]);
    shown.setMarks([overviewOnB(8, 20)]);
    expect(markers('Changes')).toEqual(drawn);
    shown.setMarks([overviewOnB(12, 20)]);
    expect(markers('Changes')).toEqual([]);
  });

  test('a note opens under the range’s last line, and the ball says it’s open', () => {
    const shown = open();
    shown.setMarks([overview('new', 4, 6)]);
    expect(shown.openNote(at('a', 'new', 8))).toBe(false);
    expect(shown.openNote(at('a', 'old', 5))).toBe(false);
    expect(noted('After')).toEqual([]);
    expect(shown.openNote(at('a', 'new', 5))).toBe(true);
    expect(noted('After')).toEqual([
      'Overview · Where to look: A query over the plan’s ceiling is refused before it touches the bucket.',
    ]);
    expect(markers('After')).toEqual([
      's0 mid-edge powder, tick s0 powder',
      's0 edge-edge powder',
      's0 edge-mark powder, ball open',
    ]);
    // Under line 6: the note's block follows line 6, before line 7.
    const note = parent!.querySelector('.cm-content[aria-label="After"] .lo-diffthread__note')!;
    const block = note.closest('.cm-content > *')!;
    expect(block.previousElementSibling?.textContent).toBe('line 6');
    expect(block.nextElementSibling?.textContent).toBe('line 7');
    // Opening it again changes nothing.
    expect(shown.openNote(at('a', 'new', 4))).toBe(true);
    expect(noted('After')).toHaveLength(1);
    expect(shown.closeNote()).toBe(true);
    expect(noted('After')).toEqual([]);
    expect(markers('After')).toEqual([
      's0 mid-edge powder, tick s0 powder',
      's0 edge-edge powder',
      's0 edge-mark powder, ball',
    ]);
    expect(shown.closeNote()).toBe(false);
  });

  test('a note’s text is the caller’s to draw, in place of its plain text, until it closes', () => {
    const shown = open();
    const takenDown = vi.fn<() => void>();
    const draw = vi.fn<(into: HTMLElement) => () => void>((into) => {
      const words = document.createElement('p');
      const stress = document.createElement('em');
      stress.textContent = 'refused';
      words.append('A query is ', stress);
      into.append(words);
      return takenDown;
    });
    const mark = overview('new', 4, 6, 'one', 'A query is refused');
    if (mark.kind === 'overview') mark.note.draw = draw;
    shown.setMarks([mark]);
    shown.openNote(at('a', 'new', 4));
    expect(draw).toHaveBeenCalledTimes(1);
    const text = parent!.querySelector(
      '.cm-content[aria-label="After"] .lo-diffthread__note [data-note-text]',
    )!;
    expect(text.innerHTML).toBe('<p>A query is <em>refused</em></p>');
    expect(takenDown).not.toHaveBeenCalled();
    shown.closeNote();
    expect(takenDown).toHaveBeenCalledTimes(1);
  });

  test('Esc in the diff closes the note opened last, once Vim is waiting on nothing', () => {
    const shown = open();
    shown.setMarks([overview('new', 2, 3), overview('new', 5, 6, 'two', 'The second.')]);
    shown.openNote(at('a', 'new', 2));
    shown.openNote(at('a', 'new', 5));
    shown.reveal(onLine('a', 'new', 8));
    shown.focus();
    const after = vimIn('After');
    after.keys('v');
    press(after.content, 'Escape');
    expect(after.mode).toBe('normal');
    expect(noted('After')).toHaveLength(2);
    press(after.content, 'Escape');
    expect(noted('After')).toEqual([expect.stringContaining('A query')]);
    press(after.content, 'Escape', { shiftKey: true });
    expect(noted('After')).toHaveLength(1);
    press(after.content, 'Escape');
    expect(noted('After')).toEqual([]);
  });

  test('Esc in a comment box is the box’s, and leaves the note open', () => {
    const shown = open();
    shown.setMarks([overview('new', 4, 6)]);
    shown.openNote(at('a', 'new', 4));
    shown.compose(at('a', 'new', 6), '', composerEvents());
    const { content: box } = vimIn('Comment');
    press(box, 'Escape');
    expect(vimIn('Comment').mode).toBe('normal');
    expect(noted('After')).toHaveLength(1);
    // The note and the box are under the same line, in one block.
    expect(
      parent!.querySelector(
        '.cm-content[aria-label="After"] .lo-diffthread .lo-diffthread__note + .lo-diffcomposer',
      ),
    ).not.toBeNull();
  });

  test('a note keeps its line shown, among collapsed lines, once it closes too', () => {
    const shown = open();
    shown.setMarks([overview('new', 12, 13)]);
    const before = runs();
    shown.openNote(at('a', 'new', 12));
    expect(noted('After')).toHaveLength(1);
    const opened = runs();
    expect(opened).not.toEqual(before);
    shown.closeNote();
    expect(noted('After')).toEqual([]);
    expect(runs()).toEqual(opened);
  });

  test('“Show in overview” names the block of the open note on the line, when the caller hears it', () => {
    const on = { ...events(), explained: vi.fn<NonNullable<DiffEvents['explained']>>() };
    const shown = open(on);
    shown.setMarks([overview('new', 4, 6, 'block-7'), overview('new', 8, 9, 'two')]);
    expect(shown.noteOpenAt(at('a', 'new', 5))).toBe(false);
    expect(shown.showInOverview(at('a', 'new', 5))).toBe(false);
    shown.openNote(at('a', 'new', 4));
    expect(shown.noteOpenAt(at('a', 'new', 5))).toBe(true);
    expect(shown.noteOpenAt(at('a', 'new', 8))).toBe(false);
    expect(shown.showInOverview(at('a', 'new', 5))).toBe(true);
    // With the line the note is under, where the reader was.
    expect(on.explained).toHaveBeenCalledWith('block-7', at('a', 'new', 6));
    shown.destroy();
    parent!.remove();
    const quiet = open();
    quiet.setMarks([overview('new', 4, 6)]);
    quiet.openNote(at('a', 'new', 4));
    expect(quiet.showInOverview(at('a', 'new', 4))).toBe(false);
  });

  test('a note that wouldn’t be drawn isn’t opened, and Esc passes over one that isn’t now', () => {
    const shown = open();
    shown.setMarks([
      // A file kept out, a range that starts past the file's end, and an old-side line.
      { ...overview('new', 1, 3), at: { file: 'd', side: 'new', from: 1, to: 3 } },
      overview('new', 60, 65),
      overview('old', 4, 6),
      overview('new', 4, 6, 'two'),
    ]);
    expect(shown.hasNote(at('d', 'new', 2))).toBe(false);
    expect(shown.openNote(at('d', 'new', 2))).toBe(false);
    expect(shown.hasNote(at('a', 'new', 62))).toBe(false);
    expect(shown.openNote(at('a', 'new', 62))).toBe(false);
    expect(shown.hasNote(at('a', 'old', 5))).toBe(false);
    expect(shown.openNote(at('a', 'old', 5))).toBe(false);
    expect(shown.closeNote()).toBe(false);
    expect(shown.openNote(at('a', 'new', 5))).toBe(true);
    expect(noted('After')).toHaveLength(1);
    // Closed into one block, the file draws no note, and Esc leaves it be.
    shown.setCollapsed('a', true);
    expect(noted('After')).toEqual([]);
    expect(shown.closeNote()).toBe(false);
    shown.setCollapsed('a', false);
    expect(noted('After')).toHaveLength(1);
    expect(shown.closeNote()).toBe(true);
    expect(noted('After')).toEqual([]);
  });

  test('a note on lines GitHub’s diff left out isn’t opened', () => {
    const shown = open(events(), {
      files: [
        {
          id: 'a',
          path: 'src/a.ts',
          change: 'modified',
          lines: {
            old: aOld.map((line, index) => (index >= 9 && index < 16 ? '' : line)),
            new: aNew.map((line, index) => (index >= 9 && index < 16 ? '' : line)),
          },
          gaps: [
            { side: 'old', from: 10, to: 16 },
            { side: 'new', from: 10, to: 16 },
          ],
          header: { additions: 3, deletions: 2 },
        },
      ],
    });
    shown.setMarks([overview('new', 8, 12), overview('new', 3, 4, 'two')]);
    expect(shown.hasNote(at('a', 'new', 9))).toBe(false);
    expect(shown.openNote(at('a', 'new', 9))).toBe(false);
    expect(shown.openNote(at('a', 'new', 3))).toBe(true);
  });

  test('a note follows its block’s mark to its new lines', () => {
    const shown = open();
    shown.setMarks([overview('new', 4, 6)]);
    shown.openNote(at('a', 'new', 4));
    shown.setMarks([overview('new', 5, 7)]);
    const note = parent!.querySelector('.cm-content[aria-label="After"] .lo-diffthread__note')!;
    expect(note.closest('.cm-content > *')!.previousElementSibling?.textContent).toBe('line 7');
    expect(markers('After')).toEqual([
      's0 mid-edge powder, tick s0 powder',
      's0 edge-edge powder',
      's0 edge-mark powder, ball open',
    ]);
  });

  test('a note stays open while its mark does, and says what the mark says now', () => {
    const shown = open();
    shown.setMarks([overview('new', 4, 6), overview('new', 8, 9, 'two')]);
    shown.openNote(at('a', 'new', 4));
    shown.setMarks([overview('new', 4, 6, 'one', 'Said again.'), overview('new', 8, 9, 'two')]);
    expect(noted('After')).toEqual(['Overview · Where to look: Said again.']);
    shown.setMarks([overview('new', 8, 9, 'two')]);
    expect(noted('After')).toEqual([]);
    expect(shown.closeNote()).toBe(false);
  });
});

/** A list of one rect, as an element on screen has. */
function oneRect(rect: DOMRect): DOMRectList {
  return Object.assign([rect], { item: (index: number) => (index === 0 ? rect : null) });
}

/** jsdom lays nothing out: from now on, the view's box is a screen, and every note is on it. */
function notesOnScreen(): void {
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
    return this.classList.contains('lo-diffthread__note')
      ? oneRect(new DOMRect(0, 100, 400, 80))
      : noRects();
  });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.classList.contains('lo-diffview') ? new DOMRect(0, 0, 800, 600) : new DOMRect();
  });
}

/** The diff view's box, which scrolls. */
function scroller(): HTMLElement {
  return parent!.querySelector<HTMLElement>('.lo-diffview')!;
}

/** A note open on new lines 4 to 6, on screen, whose mark then says something else. */
function held(on: DiffEvents = events()): DiffView {
  const shown = open(on);
  shown.setMarks([overview('new', 4, 6)]);
  shown.openNote(at('a', 'new', 4));
  notesOnScreen();
  shown.setMarks([overview('new', 4, 6, 'one', 'Said again.')]);
  expect(noted('After')).toEqual([expect.stringContaining('A query')]);
  return shown;
}

describe('notes held on screen', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  test('one in a file closed and opened again says what its mark says now', () => {
    const shown = held();
    // As the local copy's say closes it, and as `za` does.
    shown.setCollapsed('a', true);
    shown.setCollapsed('a', false);
    expect(noted('After')).toEqual(['Overview · Where to look: Said again.']);
    shown.setMarks([]);
    expect(noted('After')).toHaveLength(1);
    shown.fold({ kind: 'file', file: 'a' }, 'toggle');
    shown.fold({ kind: 'file', file: 'a' }, 'toggle');
    expect(noted('After')).toEqual([]);
    expect(shown.closeNote()).toBe(false);
  });

  test('in a diff too short to scroll, one changes after the reader’s next input', async () => {
    vi.useFakeTimers();
    held();
    // Where the scroll would let it go, the input doesn't.
    Object.defineProperty(scroller(), 'scrollHeight', { configurable: true, value: 2000 });
    Object.defineProperty(scroller(), 'clientHeight', { configurable: true, value: 600 });
    press(scroller(), 'j');
    await vi.runAllTimersAsync();
    expect(noted('After')).toEqual([expect.stringContaining('A query')]);
    Object.defineProperty(scroller(), 'scrollHeight', { configurable: true, value: 600 });
    press(scroller(), 'j');
    // Not before the input is handled.
    expect(noted('After')).toEqual([expect.stringContaining('A query')]);
    await vi.runAllTimersAsync();
    expect(noted('After')).toEqual(['Overview · Where to look: Said again.']);
  });

  test('one changes at once while the view is hidden, as behind another view', () => {
    const shown = open();
    shown.setMarks([overview('new', 4, 6)]);
    shown.openNote(at('a', 'new', 4));
    notesOnScreen();
    Object.assign(scroller(), { checkVisibility: () => false });
    shown.setMarks([overview('new', 4, 6, 'one', 'Said again.')]);
    expect(noted('After')).toEqual(['Overview · Where to look: Said again.']);
  });

  test('“Show in overview” shows the block its mark is from now, and a mark gone closes it', () => {
    const on = { ...events(), explained: vi.fn<NonNullable<DiffEvents['explained']>>() };
    const shown = held(on);
    shown.setMarks([overview('new', 5, 7, 'one', 'Moved on.')]);
    expect(shown.showInOverview(at('a', 'new', 5))).toBe(true);
    expect(on.explained).toHaveBeenCalledWith('one', at('a', 'new', 7));
    expect(noted('After')).toEqual(['Overview · Where to look: Moved on.']);
    shown.setMarks([overview('new', 8, 9, 'two')]);
    expect(noted('After')).toEqual([expect.stringContaining('Moved on.')]);
    expect(shown.showInOverview(at('a', 'new', 6))).toBe(false);
    expect(on.explained).toHaveBeenCalledTimes(1);
    expect(noted('After')).toEqual([]);
    expect(markers('After').some((each) => each.startsWith('open'))).toBe(false);
  });
});

/** `mark`, with the words a screen reader hears of its lines, as the caller gives them. */
function worded(mark: OverviewMark, words: string): OverviewMark {
  return { ...mark, words };
}

/**
 * The first ball in the overview's lane of the new side. jsdom lays nothing out, so a press can't
 * say which line it's on: the app's own tests press balls.
 */
function ball(): HTMLElement {
  const content = parent!.querySelector('.cm-content[aria-label="After"]')!;
  return content.closest('.cm-editor')!.querySelector<HTMLElement>('.lo-ovcolumn .lo-ov-marker')!;
}

/** The heads of the notes in the threads' popover, beside lines. */
function poppedNotes(): string[] {
  const heads = layer().querySelectorAll('.test-note__head');
  return [...heads].map((head) => head.textContent ?? '');
}

/** What the search for `text` in `shown` says it found, once it has gone to the first. */
function foundFor(shown: DiffView, text: string) {
  shown.finder.find(text);
  return shown.finder.found;
}

/** What a search says of the files above, whose fourth is too large to be drawn unasked. */
function counts(count: number, on: number, more = 0): Found {
  return { count, at: on, more, looking: false, missed: [{ what: 'large', count: 1 }] };
}

/** The matches drawn on the side labelled `label`, the one the reader is at in brackets. */
function matched(label: string): string[] {
  return [...parent!.querySelectorAll(`.cm-content[aria-label="${label}"] .lo-match`)].map(
    (each) =>
      each.classList.contains('is-current')
        ? `[${each.textContent ?? ''}]`
        : (each.textContent ?? ''),
  );
}

describe('finding text', () => {
  test('both sides are searched, an unchanged line once, and collapsed lines are counted apart', () => {
    const shown = open();
    expect(foundFor(shown, 'LINE 5')).toEqual(counts(2, 1));
    // The change's old line first, then the new one.
    expect(shown.keyState().target).toMatchObject({ kind: 'line', at: at('a', 'old', 5) });
    expect([matched('Before'), matched('After')]).toEqual([['[line 5]'], ['line 5']]);
    shown.finder.step(1);
    expect(shown.finder.found?.at).toBe(2);
    expect(shown.keyState().target).toMatchObject({ kind: 'line', at: at('a', 'new', 5) });
    expect([matched('Before'), matched('After')]).toEqual([['line 5'], ['[line 5]']]);
    // Lines 1, 18 and 19 show, and 10 to 17 are collapsed. It goes on from where the step went.
    expect(foundFor(shown, 'line 1')).toEqual(counts(3, 2, 8));
  });

  test('with no match, the cursor is back where it was, in the pane it was in', () => {
    const shown = open();
    shown.reveal(onLine('a', 'new', 3));
    foundFor(shown, 'line 5');
    expect(shown.keyState().target).toMatchObject({ kind: 'line', at: at('a', 'old', 5) });
    expect(foundFor(shown, 'line 5x')).toEqual(counts(0, 0));
    expect(shown.keyState().target).toMatchObject({ kind: 'line', at: at('a', 'new', 3) });
    expect(foundFor(shown, 'line 5')).toEqual(counts(2, 1));
  });

  test('collapsed lines with a match in them show, with a few around each', () => {
    const shown = open();
    foundFor(shown, 'line 13');
    expect(shown.finder.found).toEqual(counts(0, 0, 1));
    shown.finder.showMore();
    expect(shown.finder.found).toEqual(counts(1, 1));
    expect(shown.keyState().target).toMatchObject({ kind: 'line', at: { line: 13 } });
  });

  test('it finds the same in either layout, the reader staying on their match', async () => {
    const shown = open();
    foundFor(shown, 'line 5');
    shown.finder.step(1);
    shown.setLayout('inline');
    await vi.waitFor(() => expect(matched('Changes')).toEqual(['line 5', '[line 5]']));
    expect(shown.finder.found).toEqual(counts(2, 2));
  });

  test('a closed file’s matches count as collapsed, and showing them opens it', async () => {
    const shown = open(events(), { layout: 'inline' });
    expect(foundFor(shown, 'b 7')).toEqual(counts(1, 1));
    shown.setCollapsed('b', true);
    await vi.waitFor(() => expect(shown.finder.found).toEqual(counts(0, 0, 1)));
    shown.finder.showMore();
    expect(shown.finder.found).toEqual(counts(1, 1));
    expect(shown.keyState().target).toMatchObject({ kind: 'line', at: at('b', 'new', 7) });
    expect(matched('Changes')).toEqual(['[b 7]']);
  });

  test('it says what it couldn’t look in, and goes to a match as the file it’s in comes', async () => {
    const gaps = (['old', 'new'] as const).map((side) => ({ side, from: 12, to: 14 }));
    const logo: DiffFile = { ...files[3]!, id: 'e', path: 'logo.png', skip: 'binary' };
    const shown = open(events(), { files: [{ ...files[0]!, gaps }, files[1]!, files[3]!, logo] });
    const lines = { old: [], new: numbered(12, 'b') };
    // Its diff is of fewer lines, so it waits for the new one.
    shown.setLines([{ id: 'b', lines }]);
    expect(foundFor(shown, 'b 12')).toEqual({
      ...counts(0, 0),
      missed: [
        { what: 'reading', count: 1 },
        { what: 'large', count: 1 },
        { what: 'unchanged', count: 1 },
      ],
    });
    shown.setDiff('b', diffOf(lines));
    await vi.waitFor(() => expect(shown.finder.found).toMatchObject({ count: 1, at: 1 }));
    expect(shown.keyState().target).toMatchObject({ kind: 'line', at: at('b', 'new', 12) });
  });

  test('files on their way are searched together as they come, and the first match in them is gone to', async () => {
    const [a, b, c] = [files[0]!, files[1]!, files[2]!];
    const shown = open(events(), { files: [b, onItsWay(a), { ...onItsWay(c), collapsed: true }] });
    // One that starts closed is still to come, too.
    expect(foundFor(shown, 'added two')).toEqual({
      ...counts(0, 0),
      missed: [{ what: 'reading', count: 2 }],
    });
    const again = vi.spyOn(Finder.prototype, 'changed');
    onTestFinished(() => again.mockRestore());
    shown.setLines([brought(a), brought(c)]);
    await Promise.resolve();
    expect(again).toHaveBeenCalledOnce();
    expect(shown.finder.found).toEqual({ ...counts(1, 1), missed: [] });
    expect(shown.keyState().target).toMatchObject({ kind: 'line', at: at('a', 'new', 22) });
  });

  test('with only some of its files listed, it says more are to come until they all are', async () => {
    const shown = open();
    shown.setPartial(true);
    const [large] = counts(0, 0).missed;
    expect(foundFor(shown, 'nowhere')).toEqual({
      ...counts(0, 0),
      missed: [{ what: 'leftOut', count: 1 }, large],
    });
    shown.setPartial(false);
    await Promise.resolve();
    expect(shown.finder.found).toEqual(counts(0, 0));
  });

  test('one that comes above the reader’s match leaves them on it, its number going up', async () => {
    const above = { ...files[1]!, id: 'd', lines: { old: [], new: numbered(10) } };
    const shown = open(events(), { files: [onItsWay(above), files[0]!] });
    shown.reveal(onLine('a', 'new', 1));
    foundFor(shown, 'line 5');
    shown.finder.step(1);
    expect(shown.finder.found).toMatchObject({ count: 2, at: 2 });
    shown.setLines([brought(above)]);
    await Promise.resolve();
    expect(shown.finder.found).toMatchObject({ count: 3, at: 3 });
    expect(shown.keyState().target).toMatchObject({ kind: 'line', at: at('a', 'new', 5) });
  });

  test('it ends with nothing marked, and the reader where it took them', () => {
    const shown = open();
    foundFor(shown, 'line 5');
    shown.finder.end();
    expect(matched('Before')).toEqual([]);
    expect(shown.finder.found).toBeUndefined();
    expect(shown.keyState().target).toMatchObject({ kind: 'line', at: at('a', 'old', 5) });
  });
});

describe('a popover scrolled out of sight with focus in it', () => {
  /** Where the popover and what's in it is down the page: the view shows 600 px of it. */
  let top = 0;

  beforeEach(() => {
    top = 100;
    const rect = function (this: Element): DOMRect {
      if (this.classList.contains('lo-diffview')) return new DOMRect(0, 0, 800, 600);
      return this.closest('.lo-threadpop') ? new DOMRect(0, top, 400, 80) : new DOMRect();
    };
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(rect);
    const elementFromPoint = (_: number, y: number): Element | null =>
      y >= top && y < top + 80 ? layer().querySelector('[data-thread-id], [data-note-key]') : null;
    Object.assign(document, { elementFromPoint });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(document, 'elementFromPoint');
  });

  test.each(['thread', 'note'] as const)(
    'is brought back for a %s, and its line with it',
    (kind) => {
      const shown = open(events(), { threads: 'beside' });
      shown.setThreads([ranged('one', at('a', 'new', 8), undefined)], plain().render, {
        popover: popped().render,
      });
      shown.setMarks([overview('new', 4, 6)]);
      if (kind === 'thread') shown.pinThread('one', true);
      else shown.openNote(at('a', 'new', 6));
      expect(focusedOn()).toMatchObject({ kind });
      expect(focusedOn()).not.toHaveProperty('away');
      top = 900;
      const target = focusedOn()!;
      // What a key on its line does first, and one on what it shows.
      const back = hiddenOf(target, 'line')!;
      expect([hiddenOf(target, 'file'), hiddenOf(target, kind)]).toEqual([back, back]);
      vi.spyOn(ThreadPop.prototype, 'move').mockImplementation(() => {
        top = 300;
      });
      expect(back()).toBe(true);
      expect(focusedOn()).not.toHaveProperty('away');
    },
  );
});

describe('overview notes beside lines', () => {
  test('the notes that end on a line open together in the popover, and nothing moves', () => {
    const shown = open(events(), { threads: 'beside' });
    const before = drawnText('After');
    shown.setMarks([
      worded(overview('new', 4, 6), 'lines 4–6'),
      worded(overview('new', 5, 6, 'two', 'The second.'), 'lines 5–6'),
    ]);
    // Heard by its notes, with no tooltip, as a bubble beside lines has none.
    expect(ball().getAttribute('aria-label')).toBe('2 overview notes, lines 4–6');
    expect(ball().dataset.tip).toBeUndefined();
    expect(shown.openNote(at('a', 'new', 6))).toBe(true);
    expect(layer().hidden).toBe(false);
    expect(poppedNotes()).toEqual([
      'Overview · Where to look · lines 4–6',
      'Overview · Where to look · lines 5–6',
    ]);
    expect(layer().querySelector<HTMLElement>('[data-label]')?.dataset.label).toBe(
      '2 overview notes, lines 4–6',
    );
    // Pinned, its first note's range is lit, and nothing is drawn under a line.
    expect(layer().querySelector('[data-focused]')).not.toBeNull();
    expect(litLines('After')).toEqual(['line 4', 'line 5, changed', 'line 6']);
    expect(drawnUnlit('After')).toBe(before);
    expect(noted('After')).toEqual([]);
    expect(markers('After').at(-1)).toContain('ball open');
    expect(ball().getAttribute('aria-expanded')).toBe('true');
    expect(shown.noteOpenAt(at('a', 'new', 5))).toBe(true);
    expect(shown.hasOpenNote()).toBe(false);
    // Its Close is the first note's.
    expect(layer().querySelectorAll('.test-note__close')).toHaveLength(1);
    layer().querySelector<HTMLElement>('.test-note__close')!.click();
    expect(shown.noteOpenAt(at('a', 'new', 5))).toBe(false);
    expect(markers('After').at(-1)).not.toContain('open');
  });

  test('⏎ pins the notes that end on the line, else the shortest over it, focus going in', () => {
    const on = { ...events(), explained: vi.fn<NonNullable<DiffEvents['explained']>>() };
    const shown = open(on, { threads: 'beside' });
    shown.setMarks([overview('new', 2, 8), overview('new', 4, 6, 'two', 'The second.')]);
    expect(shown.openNote(at('a', 'new', 5))).toBe(true);
    expect(poppedNotes()).toEqual(['Overview · Where to look · lines 4–6']);
    expect(layer().contains(document.activeElement)).toBe(true);
    // "Show in overview" acts on the note it shows, from its lines.
    expect(shown.showInOverview(at('a', 'new', 5))).toBe(true);
    expect(on.explained).toHaveBeenLastCalledWith('two', at('a', 'new', 6));
    expect(shown.showInOverview(at('a', 'new', 3))).toBe(false);
    expect(shown.openNote(at('a', 'new', 8))).toBe(true);
    expect(poppedNotes()).toEqual(['Overview · Where to look · lines 2–8']);
    expect(shown.showInOverview(at('a', 'new', 3))).toBe(true);
    expect(on.explained).toHaveBeenLastCalledWith('one', at('a', 'new', 8));
    layer().querySelector<HTMLElement>('.test-note__close')!.click();
    expect(shown.noteOpenAt(at('a', 'new', 8))).toBe(false);
  });

  test('a thread’s popover takes the pin from a note’s, and a note’s from a thread’s', () => {
    const shown = open(events(), { threads: 'beside' });
    const { render, drawn } = popped();
    shown.setThreads([ranged('one', at('a', 'new', 8), undefined)], plain().render, {
      popover: render,
    });
    shown.setMarks([overview('new', 4, 6)]);
    shown.openNote(at('a', 'new', 6));
    expect(poppedNotes()).toHaveLength(1);
    expect(shown.pinThread('one')).toBe(true);
    expect(drawn.at(-1)).toBe('one pinned');
    expect(poppedNotes()).toEqual([]);
    expect(shown.noteOpenAt(at('a', 'new', 6))).toBe(false);
    shown.openNote(at('a', 'new', 6));
    expect(shown.pinned()).toEqual([]);
    expect(poppedNotes()).toHaveLength(1);
  });

  test('`] o` lands on each ball in turn and pins its popover once the editor has scrolled', async () => {
    const shown = open(events(), { threads: 'beside' });
    expect(shown.hasNotes()).toBe(false);
    shown.setMarks([overview('new', 2, 3), overview('new', 5, 6, 'two', 'The second.')]);
    expect(shown.hasNotes()).toBe(true);
    shown.reveal(onLine('a', 'new', 1));
    shown.focus();
    shown.jump('note', 1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 3));
    await nextFrame();
    await nextFrame();
    expect(poppedNotes()).toEqual(['Overview · Where to look · lines 2–3']);
    shown.jump('note', 1);
    await nextFrame();
    await nextFrame();
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 6));
    expect(poppedNotes()).toEqual(['Overview · Where to look · lines 5–6']);
    // None after the last.
    shown.jump('note', 1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 6));
  });
});

describe('overview notes between lines', () => {
  test('with Vim keys on, `] o` and `[ o` go to the next ball and the one before, opening its notes', () => {
    const shown = open(events(), {
      vimKeys: [
        { kind: 'motion', command: 'diff.nextNote', keys: ']o' },
        { kind: 'motion', command: 'diff.previousNote', keys: '[o' },
      ],
    });
    shown.setMarks([overview('new', 2, 3), overview('new', 5, 6, 'two', 'The second.')]);
    shown.reveal(onLine('a', 'new', 1));
    const after = vimIn('After');
    after.keys(']', 'o');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 3));
    expect(noted('After')).toEqual([expect.stringContaining('A query')]);
    after.keys(']', 'o');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 6));
    after.keys('[', 'o');
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 3));
  });

  test('`] o` and `[ o` open each ball’s notes under their line, the range lit', () => {
    const shown = open();
    shown.setMarks([overview('new', 2, 3), overview('new', 5, 6, 'two', 'The second.')]);
    shown.reveal(onLine('a', 'new', 1));
    shown.focus();
    shown.jump('note', 1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 3));
    expect(noted('After')).toEqual([expect.stringContaining('A query')]);
    expect(litLines('After')).toEqual(['line 2', 'line 3']);
    shown.jump('note', 1);
    expect(noted('After')).toHaveLength(2);
    expect(litLines('After')).toEqual(['line 5, changed', 'line 6']);
    shown.jump('note', -1);
    expect(shown.probe.cursor()?.at).toMatchObject(onLine('a', 'new', 3));
    // The keyboard is on the note on the cursor's lines: its card says so.
    const card = parent!.querySelector<HTMLElement>('.lo-diffthread__note[data-note]')!;
    expect(card.hasAttribute('data-focused')).toBe(true);
  });

  test('a ball’s tooltip says what a press does, and each card’s collapse closes its note', () => {
    const shown = open();
    shown.setMarks([
      worded(overview('new', 4, 6), 'lines 4–6'),
      worded(overview('new', 5, 6, 'two', 'The second.'), 'lines 5–6'),
    ]);
    expect(ball().dataset.tip).toBe('Show 2 overview notes');
    shown.openNote(at('a', 'new', 6));
    expect(noted('After')).toHaveLength(2);
    expect(ball().dataset.tip).toBe('Close 2 overview notes');
    expect(ball().getAttribute('aria-expanded')).toBe('true');
    // After the line's threads, each a card of its own, named by its own lines.
    const cards = parent!.querySelectorAll<HTMLElement>('.lo-diffthread__note');
    expect([...cards].map((card) => card.dataset.label)).toEqual([
      'Overview note, lines 4–6',
      'Overview note, lines 5–6',
    ]);
    cards[0]!.querySelector<HTMLElement>('.test-note__close')!.click();
    expect(noted('After')).toEqual([expect.stringContaining('The second.')]);
  });

  test('a note running past its file’s last line opens under that line, where its ball is', () => {
    const shown = open();
    const last = aNew.length;
    shown.setMarks([overview('new', last - 1, last + 5)]);
    expect(shown.openNote(at('a', 'new', last))).toBe(true);
    const note = parent!.querySelector('.cm-content[aria-label="After"] .lo-diffthread__note')!;
    expect(note.closest('.cm-content > *')!.previousElementSibling?.textContent).toBe(aNew.at(-1));
  });

  test('cards under a line stand in the overview’s order, whichever opened first, as `g o` takes them', () => {
    const on = { ...events(), explained: vi.fn<NonNullable<DiffEvents['explained']>>() };
    const shown = open(on);
    shown.setMarks([overview('new', 4, 6), overview('new', 5, 6, 'two', 'The second.')]);
    // On line 5, the shortest over it; on line 6, both that end there.
    shown.openNote(at('a', 'new', 5));
    expect(noted('After')).toEqual([expect.stringContaining('The second.')]);
    shown.openNote(at('a', 'new', 6));
    expect(noted('After')).toEqual([
      expect.stringContaining('A query'),
      expect.stringContaining('The second.'),
    ]);
    expect(shown.showInOverview(at('a', 'new', 6))).toBe(true);
    expect(on.explained).toHaveBeenLastCalledWith('one', at('a', 'new', 6));
  });

  test('a card alone under its line goes with it from one layout to the other, leaving no block', () => {
    const shown = open();
    shown.setMarks([overview('new', 4, 6)]);
    shown.openNote(at('a', 'new', 6));
    const card = parent!.querySelector('.lo-diffthread__note')!;
    shown.setLayout('inline');
    expect(noted('Changes')).toHaveLength(1);
    expect(noted('After')).toEqual([]);
    shown.setLayout('split');
    expect(noted('After')).toHaveLength(1);
    expect(noted('Changes')).toEqual([]);
    // The same card, what the caller drew in it kept, and no block left empty on screen where it
    // was: one in the layout that's hidden is drawn again as that layout shows.
    expect(parent!.querySelector('.lo-diffthread__note')).toBe(card);
    const blocks = [...parent!.querySelectorAll('.lo-diffthread')];
    const shownEmpty = blocks.filter((block) => !block.closest('[hidden]') && !block.firstChild);
    expect(shownEmpty).toEqual([]);
  });

  test('threads going beside lines close the notes open under their lines', () => {
    const shown = open();
    shown.setMarks([overview('new', 4, 6)]);
    shown.openNote(at('a', 'new', 6));
    expect(noted('After')).toHaveLength(1);
    shown.setThreadsMode('beside');
    expect(noted('After')).toEqual([]);
    expect(parent!.querySelector('.lo-diffthread__note')).toBeNull();
    expect(shown.hasOpenNote()).toBe(false);
  });
});

describe('swapping', () => {
  test('fills each run of placeholders with one change, and leaves the lines that stay', () => {
    const before = ['a', '', '', '', 'e', '', 'g'];
    const after = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const host = document.body.appendChild(document.createElement('div'));
    let changed = 0;
    const editor = new EditorView({
      doc: ['header', ...before].join('\n'),
      parent: host,
      extensions: EditorView.updateListener.of((update) =>
        update.changes.iterChangedRanges(() => (changed += 1)),
      ),
    });

    editor.dispatch(swapping(editor.state, 1, before, after, true));

    expect(editor.state.doc.toString()).toBe(['header', ...after].join('\n'));
    // Lines 2 to 4, line 6, and the line added at the end.
    expect(changed).toBe(3);
    editor.destroy();
    host.remove();
  });
});

/** A peek at a definition, its code three lines of another file. */
function definition(label = 'Definitions of line'): PeekView {
  return {
    label,
    answers: [{ path: 'src/e.ts', line: 2, source: 'syntax' }],
    shown: 0,
    code: { first: 1, lines: ['e 1', 'e 2', 'e 3'] },
  };
}

/** Where the peek is drawn, if it is: the label of its editor, and the line it's under. */
function peeked(): (string | null)[] | undefined {
  const peek = parent!.querySelector('.lo-diffpeek');
  if (!peek) return undefined;
  const editor = peek.closest('.cm-content');
  const block = peek.closest('.cm-content > *');
  return [
    editor?.getAttribute('aria-label') ?? null,
    block?.previousElementSibling?.textContent ?? null,
  ];
}

describe('peeks', () => {
  test('one opens under its line, on its side or inline, one at a time, and closes', () => {
    const shown = open();
    expect(shown.peek(at('a', 'new', 4), undefined)).toBe(false);
    expect(shown.peek(at('a', 'new', 4), definition())).toBe(true);
    expect(peeked()).toEqual(['After', 'line 4']);
    expect(shown.peek(at('a', 'old', 5), definition())).toBe(true);
    expect(peeked()).toEqual(['Before', 'line 5']);
    expect(parent!.querySelectorAll('.lo-diffpeek')).toHaveLength(1);
    // There's none open where it was.
    expect(shown.peek(at('a', 'new', 4), undefined)).toBe(false);
    shown.setLayout('inline');
    expect(peeked()).toEqual(['Changes', 'line 5']);
    expect(shown.peek(at('a', 'old', 5), undefined)).toBe(true);
    expect(parent!.querySelector('.lo-diffpeek')).toBeNull();
  });

  test('shown again at its line, it’s the same peek, its frame told what it shows now', () => {
    const shown = open();
    const asked: string[] = [];
    const frame: PeekFrame = (parts, peek) => {
      asked.push(`draw ${peek.label}`);
      parts.head.textContent = peek.label;
      return {
        update(next) {
          asked.push(`update ${next.label}`);
          parts.head.textContent = next.label;
        },
        destroy() {
          asked.push('destroy');
        },
      };
    };
    shown.peek(at('a', 'new', 4), definition(), frame);
    const peek = parent!.querySelector('.lo-diffpeek');
    shown.peek(at('a', 'new', 4), definition('References of line'), frame);
    expect(parent!.querySelector('.lo-diffpeek')).toBe(peek);
    expect(peek?.querySelector('.lo-diffpeek__head')?.textContent).toBe('References of line');
    shown.peek(at('a', 'new', 4), undefined);
    expect(asked).toEqual(['draw Definitions of line', 'update References of line', 'destroy']);
  });

  test('none opens under a line that isn’t drawn', () => {
    const shown = open();
    // A file kept out, a side a file hasn't, lines past its end, and a file the view hasn't.
    expect(shown.peek(at('d', 'new', 1), definition())).toBe(false);
    expect(shown.peek(at('b', 'old', 1), definition())).toBe(false);
    expect(shown.peek(at('a', 'new', 42), definition())).toBe(false);
    expect(shown.peek(at('gone', 'new', 1), definition())).toBe(false);
    expect(parent!.querySelector('.lo-diffpeek')).toBeNull();
  });

  test('with focus in it, the layout changing leaves focus there, and the cursor on its line', async () => {
    const on = events();
    const shown = open(on);
    shown.reveal(onLine('a', 'new', 4, 2));
    shown.focus();
    shown.peek(at('a', 'new', 8), definition());
    for (const layout of ['inline', 'split'] as const) {
      shown.setLayout(layout);
      await Promise.resolve();
      expect(document.activeElement).toBe(parent!.querySelector('.lo-diffpeek'));
      expect(shown.probe.cursor()?.at).toEqual(onLine('a', 'new', 4, 2));
    }
    expect(on.jumped).not.toHaveBeenCalled();
  });

  test('none opens among collapsed lines; one opened in a run keeps its line once the run closes', () => {
    const shown = open();
    const before = runs();
    expect(shown.peek(at('a', 'new', 12), definition())).toBe(false);
    expect(runs()).toEqual(before);
    shown.fold(onLine('a', 'new', 12), 'open');
    expect(shown.peek(at('a', 'new', 12), definition())).toBe(true);
    expect(peeked()).toEqual(['After', 'line 12']);
    shown.peek(at('a', 'new', 12), undefined);
    shown.fold(onLine('a', 'new', 11), 'close');
    expect(runs()).not.toEqual(before);
    expect(shown.peek(at('a', 'new', 12), definition())).toBe(true);
  });

  test('focus goes into it from the code, and back to the cursor as it was, as it closes', () => {
    const shown = open();
    shown.reveal(onLine('a', 'new', 4, 3));
    shown.focus();
    const here = { ...at('a', 'new', 4), column: 3 };
    shown.peek(here, definition());
    const peek = parent!.querySelector<HTMLElement>('.lo-diffpeek')!;
    expect(document.activeElement).toBe(peek);
    expect(findScope(peek).name).toBe('peek');
    shown.peek(here, undefined);
    expect(document.activeElement).toBe(vimIn('After').content);
    expect(shown.probe.cursor()?.at).toEqual(onLine('a', 'new', 4, 3));
    // Focus elsewhere stays there.
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    shown.peek(here, definition());
    expect(document.activeElement).toBe(field);
    shown.peek(here, undefined);
    expect(document.activeElement).toBe(field);
    field.remove();
  });

  test('it’s first in its line’s block, over a thread, a note and a box, and moves with the layout', async () => {
    const shown = open();
    const here = at('a', 'new', 4);
    shown.setThreads([thread('one', here)], plain().render);
    shown.setMarks([overview('new', 3, 4)]);
    shown.openNote(here);
    shown.compose(here, '', composerEvents(), undefined, { focus: false });
    shown.reveal(onLine('a', 'new', 4));
    shown.focus();
    shown.peek(here, definition());
    const peek = parent!.querySelector<HTMLElement>('.lo-diffpeek')!;
    const block = (): Element | null => peek.closest('.lo-diffthread');
    expect(block()?.firstElementChild).toBe(peek);
    for (const other of ['[data-thread-id="one"]', '.lo-diffthread__note', '.lo-diffcomposer']) {
      expect(block()?.querySelector(other)).not.toBeNull();
    }
    shown.setLayout('inline');
    await Promise.resolve();
    expect(peeked()).toEqual(['Changes', 'line 4']);
    expect(block()?.firstElementChild).toBe(peek);
    expect(document.activeElement).toBe(peek);
    shown.setLayout('split');
    await Promise.resolve();
    expect(peeked()).toEqual(['After', 'line 4']);
    expect(document.activeElement).toBe(peek);
  });
});

/** The lines of the editor labelled `label` drawn with hints in them, as they read. */
function hinted(label: string): string[] {
  return [...parent!.querySelectorAll(`.cm-content[aria-label="${label}"] .cm-line`)]
    .filter((line) => line.querySelector('.lo-inlay'))
    .map((line) => line.textContent ?? '');
}

describe('hints', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const hints: Mark[] = [
    { kind: 'hint', at: { file: 'a', side: 'new', line: 4, column: 4 }, label: ': number' },
    {
      kind: 'hint',
      at: { file: 'a', side: 'old', line: 5 },
      label: 'end',
      padding: { after: true },
    },
    { kind: 'hint', at: { file: 'gone', side: 'new', line: 1 }, label: 'nowhere' },
  ];

  test('each is drawn in its line, at its column or at its end, on its side or inline', () => {
    const shown = open();
    shown.setMarks(hints);
    expect(hinted('After')).toEqual(['line: number 4']);
    expect(hinted('Before')).toEqual(['line 5end']);
    expect(parent!.querySelector('.lo-inlay--after')?.textContent).toBe('end');
    shown.setLayout('inline');
    expect(hinted('Changes')).toEqual(['line: number 4', 'line 5end']);
  });

  test('while the view is shown, they change with the reader’s next input', async () => {
    vi.useFakeTimers();
    const shown = open();
    Object.defineProperty(scroller(), 'clientHeight', { configurable: true, value: 600 });
    shown.setMarks(hints);
    expect(hinted('After')).toEqual([]);
    press(scroller(), 'j');
    // Not before the input is handled.
    expect(hinted('After')).toEqual([]);
    await vi.runOnlyPendingTimersAsync();
    expect(hinted('After')).toEqual(['line: number 4']);
    // Others, as the view changes layout, which moves it all.
    shown.setMarks([]);
    expect(hinted('After')).toHaveLength(1);
    shown.setLayout('inline');
    expect(hinted('Changes')).toEqual([]);
  });

  test('while the view is hidden, as behind another, they change at once', () => {
    const shown = open();
    Object.defineProperty(scroller(), 'clientHeight', { configurable: true, value: 600 });
    Object.assign(scroller(), { checkVisibility: () => false });
    shown.setMarks(hints);
    expect(hinted('After')).toEqual(['line: number 4']);
  });
});

/**
 * The diff view's box, `top` pixels down the page, which a test moves as a banner over it comes or
 * goes, and the window's animation frames, which run when the test says.
 */
function boxed(top: number) {
  const box = { top };
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.classList.contains('lo-diffview')
      ? new DOMRect(0, box.top, 800, 600)
      : new DOMRect();
  });
  let waiting: FrameRequestCallback[] = [];
  vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
    waiting.push(callback);
    return waiting.length;
  });
  return {
    box,
    /** Runs the next frame's animation callbacks. */
    frame() {
      const now = waiting;
      waiting = [];
      for (const callback of now) callback(performance.now());
    },
    /** The view's box. */
    dom: () => parent!.querySelector<HTMLElement>('.lo-diffview')!,
  };
}

/** Has the editors' text laid out from the top of `page`'s box, less the scroll. */
function laidOut(page: ReturnType<typeof boxed>): void {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.classList.contains('lo-diffview')) return new DOMRect(0, page.box.top, 800, 600);
    if (this.classList.contains('cm-content')) {
      return new DOMRect(0, page.box.top - page.dom().scrollTop, 400, 4000);
    }
    return new DOMRect();
  });
}

describe('its place on the page', () => {
  afterEach(() => {
    for (const undo of restore.splice(0)) undo();
    vi.restoreAllMocks();
  });

  test('starts where it’s first seen: a banner that goes before that frame leaves no room above the first file', () => {
    const watch = observers();
    const page = boxed(30);
    open();
    // The banner goes before the frame the view is first seen in, which tells of the box's new size
    // only after its animation callbacks.
    page.box.top = 0;
    page.frame();
    watch.resize(page.dom(), 600, 800);
    expect(page.dom().scrollTop).toBe(0);
    // From there, once the box has been still, a banner coming leaves the diff where it was seen,
    // by the scroll.
    page.frame();
    page.frame();
    page.box.top = 30;
    watch.resize(page.dom(), 570, 800);
    expect(page.dom().scrollTop).toBe(30);
  });

  test('at its top, takes the room a banner leaves, with no band above the first file', () => {
    const watch = observers();
    const page = boxed(30);
    open();
    page.frame();
    page.frame();
    page.frame();
    // Scrolled a little, the scroll takes what it can of the banner going, and the box the rest.
    page.dom().scrollTop = 10;
    page.dom().dispatchEvent(new Event('scroll'));
    page.box.top = 0;
    watch.resize(page.dom(), 600, 800);
    expect(page.dom().scrollTop).toBe(0);
    // Coming back, it leaves the diff where it was, by the scroll.
    page.box.top = 30;
    watch.resize(page.dom(), 570, 800);
    expect(page.dom().scrollTop).toBe(30);
  });

  test('moves down with a banner coming, rather than put the cursor’s row out of its top', () => {
    const watch = observers();
    const page = boxed(0);
    laidOut(page);
    open();
    page.frame();
    page.frame();
    page.frame();
    // At its top, the cursor on the first file's header: the scroll stays at the top, and the
    // content goes down with the box.
    page.box.top = 34;
    watch.resize(page.dom(), 566, 800);
    expect(page.dom().scrollTop).toBe(0);
    // Read further down, with the cursor's row above the screen, the rows stay still, by the scroll.
    page.box.top = 0;
    watch.resize(page.dom(), 600, 800);
    page.dom().scrollTop = 200;
    page.dom().dispatchEvent(new Event('scroll'));
    page.box.top = 34;
    watch.resize(page.dom(), 566, 800);
    expect(page.dom().scrollTop).toBe(234);
  });

  test('gone down with a banner, stays where it is on the page as the reader goes on and it leaves', () => {
    const watch = observers();
    const page = boxed(0);
    laidOut(page);
    open();
    page.frame();
    page.frame();
    page.frame();
    page.box.top = 34;
    watch.resize(page.dom(), 566, 800);
    expect(page.dom().scrollTop).toBe(0);
    page.dom().scrollTop = 200;
    page.dom().dispatchEvent(new Event('scroll'));
    // The banner's first frame of going takes no more than that.
    page.box.top = 33;
    watch.resize(page.dom(), 567, 800);
    expect(page.dom().scrollTop).toBe(199);
    page.box.top = 0;
    watch.resize(page.dom(), 600, 800);
    expect(page.dom().scrollTop).toBe(166);
  });

  test('first seen under a banner still opening, follows its box until it’s still, with no scroll', () => {
    const watch = observers();
    const page = boxed(26);
    open();
    // The view's first frame is one of the banner's move, which goes on for two more.
    page.frame();
    for (const top of [28, 30]) {
      page.box.top = top;
      page.frame();
      watch.resize(page.dom(), 600 - top, 800);
      expect(page.dom().scrollTop).toBe(0);
      expect(page.dom().scrollTop).toBe(0);
    }
    // Still for two frames, its place is kept from there.
    page.frame();
    page.frame();
    page.box.top = 60;
    watch.resize(page.dom(), 540, 800);
    expect(page.dom().scrollTop).toBe(30);
  });

  test('the reader’s input ends that: what they act on stays where it is as the box moves on', () => {
    const watch = observers();
    const page = boxed(26);
    open();
    page.frame();
    page.dom().dispatchEvent(new Event('wheel'));
    page.box.top = 30;
    watch.resize(page.dom(), 570, 800);
    expect(page.dom().scrollTop).toBe(4);
  });

  test('drawn hidden, starts where it’s first shown: a banner that goes meanwhile leaves no room above the first file', () => {
    const watch = observers();
    const page = boxed(30);
    const shown = open(events(), { hidden: true });
    page.frame();
    // Behind another view, the banner goes.
    page.box.top = 0;
    watch.resize(page.dom(), 600, 800);
    page.frame();
    expect(page.dom().scrollTop).toBe(0);
    // Shown, in a frame that then tells of a banner that went in it.
    page.box.top = 30;
    shown.seen();
    page.box.top = 0;
    page.frame();
    watch.resize(page.dom(), 600, 800);
    expect(page.dom().scrollTop).toBe(0);
    page.frame();
    page.frame();
    page.box.top = 30;
    watch.resize(page.dom(), 570, 800);
    expect(page.dom().scrollTop).toBe(30);
  });
});

/** The first file's header, as the left column draws it. */
function leftHeader(): Element {
  return document.querySelector('.cm-content[aria-label="Before"] [data-row="h:0"]')!;
}

/** The halves of the first file's header the pointer is on, one in each column. */
function halves(): NodeListOf<Element> {
  return document.querySelectorAll('[data-row="h:0"].lo-diffhead.is-hover');
}

/** The headers each column draws with class `name`, by their rows' keys. */
function headersThat(name: string): (string | undefined)[] {
  return [...document.querySelectorAll<HTMLElement>(`.lo-diffhead.${name}`)].map(
    ({ dataset }) => dataset['row'],
  );
}

/** A thread's card with one comment, `c1`, and its `⋯`. */
function oneComment(host: HTMLElement): ReturnType<RenderThread> {
  host.innerHTML = '<div data-comment="c1"><button>⋯</button></div>';
  return { update() {}, destroy() {} };
}
