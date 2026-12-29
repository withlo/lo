// @vitest-environment jsdom
import { EditorView } from '@codemirror/view';
import { getCM, Vim } from '@replit/codemirror-vim';
import tokenNames from '@lo/design/syntax.json' with { type: 'json' };
import {
  afterEach,
  beforeAll,
  describe,
  expect,
  type Mock,
  onTestFinished,
  test,
  vi,
} from 'vitest';

import { findScope, isKeySource, KEY_EVENT } from '../commands/index.ts';
import type {
  FileEvents,
  FileInit,
  FileView,
  LineChange,
  Mark,
  PeekView,
  Place,
  Spot,
  VimKey,
} from './api.ts';
import { createFileView } from './file.ts';
import { setVim } from './keys.ts';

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
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', { value: () => new DOMRect() });
  }
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
});

const lines = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`);

const motions: VimKey[] = [
  { kind: 'motion', command: 'diff.nextChange', keys: ']c' },
  { kind: 'motion', command: 'diff.nextFile', keys: ']f' },
];

let view: FileView | undefined;
let parent: HTMLElement | undefined;

afterEach(() => {
  view?.destroy();
  parent?.remove();
  view = undefined;
});

type Spied<T> = { [K in keyof T]: T[K] extends (...args: never[]) => unknown ? Mock<T[K]> : never };

function events(): Spied<FileEvents> {
  return {
    cursor: vi.fn<FileEvents['cursor']>(),
    mode: vi.fn<FileEvents['mode']>(),
    jumped: vi.fn<FileEvents['jumped']>(),
    menu: vi.fn<FileEvents['menu']>(),
  };
}

/** A whole-file view of `src/a.ts`, as file `a`. */
function open(on: FileEvents = events(), init: Partial<FileInit> = {}): FileView {
  parent = document.createElement('div');
  parent.className = 'lo-app';
  document.body.append(parent);
  view = createFileView(
    parent,
    { id: 'a', path: 'src/a.ts', lines, vimKeys: motions, nonce: 'n', ...init },
    on,
  );
  // jsdom focuses only what it knows can take focus.
  for (const content of parent.querySelectorAll<HTMLElement>('.cm-content')) content.tabIndex = 0;
  return view;
}

/** Vim in the view's editor. */
function vim() {
  const content = parent!.querySelector<HTMLElement>('.cm-content');
  if (!content) throw new Error('The view has no editor.');
  // The editor itself, as only this folder's tests may reach it.
  const editor: unknown = Reflect.get(Reflect.get(Reflect.get(content, 'cmTile'), 'root'), 'view');
  const cm = editor instanceof EditorView ? getCM(editor) : null;
  if (!cm) throw new Error('The editor has no Vim.');
  return {
    content,
    keys(...keys: string[]): void {
      for (const key of keys) Vim.handleKey(cm, key, 'user');
    },
    get mode(): string {
      const state = cm.state.vim!;
      return state.insertMode ? 'insert' : state.visualMode ? 'visual' : 'normal';
    },
    get text(): string {
      return cm.getValue();
    },
    get cursor(): number {
      return cm.indexFromPos(cm.getCursor());
    },
  };
}

function at(line: number, side: 'old' | 'new' = 'new', file = 'a'): Place {
  return { file, side, line };
}

/** The cursor on a line of the file, as the view reports it and `reveal` takes it. */
function onLine(line: number, column?: number, side: 'old' | 'new' = 'new'): Spot {
  return {
    kind: 'line',
    at: column === undefined ? at(line, side) : { ...at(line, side), column },
  };
}

/** Where the cursor is, as a key there sees it. */
function cursorAt(shown: FileView) {
  return shown.keyState().target;
}

/** The thread a caller has on line 4. */
const threadAt = (line: number) => (line === 4 ? 't1' : undefined);

test('a key on a line its caller has a thread on acts on that thread too', () => {
  const shown = open({ ...events(), threadAt });
  shown.reveal(onLine(4));
  expect(cursorAt(shown)).toMatchObject({ kind: 'line', at: at(4), thread: 't1' });
  shown.reveal(onLine(5));
  expect(cursorAt(shown)).not.toHaveProperty('thread');
});

/** Each scroll asked of `element`, which jsdom, laying nothing out, never scrolls. */
function scrolled(element: HTMLElement): number[] {
  const sets: number[] = [];
  Object.defineProperty(element, 'scrollTop', {
    configurable: true,
    get: () => 0,
    set: (to: number) => {
      sets.push(to);
    },
  });
  return sets;
}

describe('places', () => {
  test('reveal takes a line, a column on it, or the last line of a span', () => {
    const shown = open();
    expect(shown.reveal(onLine(12))).toBe(true);
    expect(cursorAt(shown)).toEqual({ kind: 'line', at: { ...at(12), column: 0 } });
    shown.reveal(onLine(12, 3));
    expect(cursorAt(shown)).toEqual({ kind: 'line', at: { ...at(12), column: 3 } });
    shown.reveal({ kind: 'line', at: { file: 'a', side: 'new', from: 20, to: 15 } });
    expect(cursorAt(shown)).toMatchObject({ at: at(20) });
    // Past either end, it stops at the file's end.
    shown.reveal(onLine(99));
    expect(cursorAt(shown)).toMatchObject({ at: at(40) });
  });

  test('its header and its file are its first line', () => {
    const shown = open();
    shown.reveal(onLine(30));
    expect(shown.reveal({ kind: 'header', file: 'a', side: 'new' })).toBe(true);
    expect(cursorAt(shown)).toMatchObject({ at: at(1) });
    shown.reveal(onLine(30));
    expect(shown.reveal({ kind: 'file', file: 'a' })).toBe(true);
    expect(cursorAt(shown)).toMatchObject({ at: at(1) });
  });

  test('a place on another file or side, or a target of another kind, is refused', () => {
    const shown = open();
    shown.reveal(onLine(5));
    for (const target of [
      onLine(7, undefined, 'old'),
      { kind: 'line', at: at(7, 'new', 'b') },
      { kind: 'header', file: 'a', side: 'old' },
      { kind: 'file', file: 'b' },
      { kind: 'thread', thread: 't' },
      { kind: 'tab', tab: 'one' },
      { kind: 'none' },
    ] as const) {
      expect(shown.reveal(target)).toBe(false);
    }
    expect(cursorAt(shown)).toMatchObject({ at: at(5) });
  });

  test("the base's version puts its places on the old side", () => {
    const on = events();
    const shown = open(on, { side: 'old' });
    expect(shown.reveal(onLine(8))).toBe(false);
    expect(shown.reveal(onLine(8, undefined, 'old'))).toBe(true);
    shown.focus();
    expect(on.cursor).toHaveBeenLastCalledWith(onLine(8, 0, 'old'));
    expect(cursorAt(shown)).toEqual({ kind: 'line', at: { ...at(8, 'old'), column: 0 } });
  });

  test('a file with no lines has its cursor on its header', () => {
    const on = events();
    const shown = open(on, { lines: [] });
    expect(shown.reveal({ kind: 'file', file: 'a' })).toBe(true);
    expect(shown.reveal(onLine(3))).toBe(true);
    shown.focus();
    expect(on.cursor).toHaveBeenLastCalledWith({ kind: 'header', file: 'a', side: 'new' });
    expect(cursorAt(shown)).toEqual({ kind: 'header', file: 'a', side: 'new' });
    vim().keys('V');
    expect(cursorAt(shown)).toEqual({ kind: 'header', file: 'a', side: 'new' });
    // Its one empty line has no number.
    const numbers = [...parent!.querySelectorAll('.cm-lineNumbers .cm-gutterElement')].map(
      (each) => each.textContent,
    );
    expect(numbers.filter(Boolean)).toEqual([]);
  });

  test('showLine scrolls its own box alone to the line, leaving the cursor, and is no jump', async () => {
    const on = events();
    const shown = open(on);
    shown.reveal(onLine(3));
    const own = scrolled(parent!.querySelector<HTMLElement>('.lo-fileview')!);
    const around = scrolled(parent!);
    const page = scrolled(document.documentElement);
    // The editor scrolls to a line only once it has a height.
    Object.defineProperty(parent!.querySelector('.cm-scroller'), 'clientHeight', { value: 280 });
    shown.showLine(30);
    await vi.waitFor(() => expect(own.length).toBe(1));
    expect([around, page]).toEqual([[], []]);
    expect(cursorAt(shown)).toMatchObject({ at: at(3) });
    expect(on.jumped).not.toHaveBeenCalled();
    // A place revealed after it moves the cursor.
    shown.reveal(onLine(1));
    expect(cursorAt(shown)).toMatchObject({ at: at(1) });
  });

  test('reveal leaves focus where it is, for focus() to move', () => {
    const shown = open();
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    shown.reveal(onLine(9));
    expect(document.activeElement).toBe(outside);
    shown.focus();
    expect(document.activeElement).toBe(vim().content);
    outside.remove();
  });
});

describe('jumps', () => {
  test('a jump goes out with its side and file, never into a list of Vim’s', () => {
    const on = events();
    const shown = open(on, { side: 'old' });
    shown.reveal(onLine(10, undefined, 'old'));
    shown.focus();
    const keys = vim();
    keys.keys('G');
    expect(on.jumped).toHaveBeenLastCalledWith(
      onLine(10, undefined, 'old'),
      onLine(40, undefined, 'old'),
    );
    keys.keys('5', 'G');
    expect(on.jumped).toHaveBeenLastCalledWith(
      onLine(40, undefined, 'old'),
      onLine(5, undefined, 'old'),
    );
    // Vim keeps no list of them: its own ⌃o has nowhere to go back to.
    const calls = on.jumped.mock.calls.length;
    const { cursor } = keys;
    keys.keys('<C-o>');
    expect(keys.cursor).toBe(cursor);
    expect(on.jumped).toHaveBeenCalledTimes(calls);
  });

  test("revealing a place isn't a jump, and drops a count typed before it", () => {
    const on = events();
    const shown = open(on);
    shown.reveal(onLine(3));
    vim().keys('2');
    expect(shown.keyState().pending).toBe(true);
    shown.reveal(onLine(30));
    expect(shown.keyState().pending).toBe(false);
    expect(on.jumped).not.toHaveBeenCalled();
  });

  test("Lo's motions, which stop at changes and files, stay put in a whole file", () => {
    const on = events();
    const shown = open(on);
    shown.reveal(onLine(3));
    vim().keys(']', 'c');
    vim().keys(']', 'f');
    expect(cursorAt(shown)).toMatchObject({ at: at(3) });
    expect(on.jumped).not.toHaveBeenCalled();
  });
});

/** Presses `keys` on line 10, and says what became of it. */
function pressing(keys: string[]) {
  const on = events();
  const shown = open(on);
  shown.reveal(onLine(10));
  shown.focus();
  const keyed = vim();
  const before = { text: keyed.text, cursor: keyed.cursor };
  keyed.keys(...keys);
  return { on, shown, keyed, before };
}

/** Each list of keys, titled by the keys it holds. */
function titled(lists: string[][]): (readonly [string, string[]])[] {
  return lists.map((keys) => [keys.join(''), keys] as const);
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
    '%s doesn’t enter insert or replace mode in a whole file, nor move',
    (_, keys) => {
      const { on, shown, keyed, before } = pressing(keys);
      expect(keyed.mode).toBe('normal');
      expect(shown.keyState().mode).toBe('normal');
      expect(keyed.text).toBe(before.text);
      expect(keyed.cursor).toBe(before.cursor);
      expect(on.mode).not.toHaveBeenCalledWith('insert');
    },
  );

  test.each(titled(visual))(
    '%s doesn’t enter insert or replace mode from visual mode',
    (_, keys) => {
      const { on, shown, keyed, before } = pressing(keys);
      expect(keyed.mode).not.toBe('insert');
      expect(shown.keyState().mode).not.toBe('insert');
      expect(keyed.text).toBe(before.text);
      expect(on.mode).not.toHaveBeenCalledWith('insert');
    },
  );

  test.each(
    titled([['x'], ['d', 'd'], ['y', 'y', 'p'], ['J'], ['r', 'X'], ['>', '>'], ['~'], ['<C-a>']]),
  )('%s changes no text in a whole file', (_, keys) => {
    const { keyed, before } = pressing(keys);
    expect(keyed.text).toBe(before.text);
  });

  test(':startinsert leaves it in normal mode', () => {
    const { on, keyed } = pressing([':']);
    const prompt = parent!.querySelector('input');
    if (!prompt) throw new Error('Vim opened no prompt.');
    prompt.value = 'startinsert';
    prompt.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }),
    );
    expect(keyed.mode).toBe('normal');
    expect(on.mode).not.toHaveBeenCalledWith('insert');
  });
});

describe('keys', () => {
  test('it answers for the file scope, as long as it lasts', () => {
    const shown = open();
    const scope = findScope(vim().content);
    expect(scope.name).toBe('file');
    expect(isKeySource(scope.source) && scope.source).toBe(shown);
    shown.destroy();
    view = undefined;
    expect(parent!.querySelector('.lo-fileview')).toBeNull();
    expect(scope.element && findScope(scope.element).source).toBeUndefined();
  });

  test("keyState says Vim's mode and whether it's in the middle of a command", () => {
    const shown = open();
    shown.reveal(onLine(10));
    expect(shown.keyState()).toMatchObject({ mode: 'normal', pending: false });
    vim().keys('2');
    expect(shown.keyState().pending).toBe(true);
    shown.clearPending();
    expect(shown.keyState().pending).toBe(false);
    vim().keys('d');
    expect(shown.keyState().pending).toBe(true);
    shown.clearPending();
    vim().keys('l');
    // The `d` went: `l` moved alone, where `dl` would have been refused.
    expect(cursorAt(shown)).toEqual({ kind: 'line', at: { ...at(10), column: 1 } });
  });

  test.each([
    ['normal', ['[', ']', 'd', 'g', 'y', 'z']],
    ['visual', ['[', ']', 'g', 'z']],
  ] as const)('its Vim waits after the keys that start a command, in %s mode', (mode, waiting) => {
    const shown = open();
    const waits = ['[', ']', 'd', 'g', 'y', 'z'].filter((key) => {
      shown.reveal(onLine(10));
      if (mode === 'visual') vim().keys('v');
      expect(shown.keyState()).toMatchObject({ mode, pending: false });
      vim().keys(key);
      const { pending } = shown.keyState();
      shown.clearPending();
      vim().keys('<Esc>');
      return pending;
    });
    expect(waits).toEqual(waiting);
  });

  test('in visual mode, the target is the lines selected', () => {
    const shown = open();
    shown.reveal(onLine(20));
    // To line 23 by count: jsdom has no layout for `j` to go by.
    vim().keys('V', '2', '3', 'G');
    expect(shown.keyState()).toMatchObject({
      mode: 'visual',
      target: { kind: 'line', at: { file: 'a', side: 'new', from: 20, to: 23 } },
    });
    vim().keys('<Esc>');
    expect(shown.keyState().mode).toBe('normal');
  });

  test('passKeys hands keys to Vim, as if typed', () => {
    const shown = open();
    shown.reveal(onLine(10));
    shown.focus();
    shown.passKeys(['y', 'w']);
    expect(cursorAt(shown)).toMatchObject({ at: at(10) });
    shown.passKeys(['G']);
    expect(cursorAt(shown)).toMatchObject({ at: at(40) });
  });

  test('cursor and mode events follow the editor', () => {
    const on = events();
    const shown = open(on);
    shown.reveal(onLine(7));
    shown.focus();
    expect(on.cursor).toHaveBeenLastCalledWith(onLine(7, 0));
    vim().keys('w');
    expect(on.cursor).toHaveBeenLastCalledWith(onLine(7, 5));
    vim().keys('v');
    expect(on.mode).toHaveBeenLastCalledWith('visual');
    vim().keys('<Esc>');
    expect(on.mode).toHaveBeenLastCalledWith('normal');
  });
});

/** The numbers of the lines drawn with the class `name`. */
function drawn(name: string): number[] {
  return [...parent!.querySelectorAll(`.cm-line`)]
    .map((line, index) => (line.classList.contains(name) ? index + 1 : 0))
    .filter(Boolean);
}

describe('what it draws', () => {
  test('a line landed on takes the Land tint, kept as the line is drawn again, until it fades', () => {
    const shown = open(events(), {
      marks: [{ kind: 'lines', at: { file: 'a', side: 'new', from: 2, to: 2 } }],
    });
    shown.land(onLine(3));
    expect(drawn('move-land')).toEqual([3]);
    // The line drawn again, its marks changing, keeps it.
    shown.setMarks([{ kind: 'lines', at: { file: 'a', side: 'new', from: 3, to: 3 } }]);
    expect(drawn('move-land')).toEqual([3]);
    // Another line takes it from the first.
    shown.land(onLine(5));
    expect(drawn('move-land')).toEqual([5]);
    // Faded, it goes.
    const line = parent!.querySelector('.move-land')!;
    line.dispatchEvent(new Event('animationend', { bubbles: true }));
    expect(drawn('move-land')).toEqual([]);
  });

  test('marks pick out their lines, on its file and side only', () => {
    const shown = open(events(), {
      marks: [{ kind: 'lines', at: { file: 'a', side: 'new', from: 4, to: 2 } }],
    });
    expect(drawn('lo-line-marked')).toEqual([2, 3, 4]);
    shown.setMarks([
      { kind: 'lines', at: { file: 'a', side: 'new', from: 7, to: 7 } },
      { kind: 'lines', at: { file: 'a', side: 'old', from: 9, to: 9 } },
      { kind: 'lines', at: { file: 'b', side: 'new', from: 11, to: 11 } },
    ]);
    expect(drawn('lo-line-marked')).toEqual([7]);
  });

  test("an overview's markers are the diff's, and left out", () => {
    const shown = open();
    shown.setMarks([
      {
        kind: 'overview',
        at: { file: 'a', side: 'new', from: 3, to: 5 },
        block: 'one',
        note: { label: 'Where to look', text: 'Why it changed.' },
      },
      { kind: 'lines', at: { file: 'a', side: 'new', from: 9, to: 9 } },
    ]);
    expect(drawn('lo-line-marked')).toEqual([9]);
    expect(parent!.querySelector('.lo-ov-marker, .lo-diffthread__note')).toBeNull();
  });

  test('tokens highlight its text, given at first or later', () => {
    const keyword = tokenNames.indexOf('keyword');
    // `line` on lines 1 and 2: each line is 6 characters and a line break, or 7 from line 10 on.
    const triples = Uint32Array.of(0, 4, keyword, 7, 11, keyword);
    const shown = open();
    expect(parent!.querySelectorAll('.lo-syn-keyword')).toHaveLength(0);
    shown.setTokens(triples);
    expect(
      [...parent!.querySelectorAll('.lo-syn-keyword')].map((each) => each.textContent),
    ).toEqual(['line', 'line']);
    shown.destroy();
    parent!.remove();
    open(events(), { tokens: triples });
    expect(parent!.querySelectorAll('.lo-syn-keyword')).toHaveLength(2);
  });

  test("a right-click on the code is its line's menu, at the column clicked, or its header's in a file of no lines", () => {
    const click = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    const on = events();
    // jsdom has no layout, so every point is on the first line.
    const shown = open(on);
    parent!.querySelector('.cm-line')!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(on.menu).toHaveBeenLastCalledWith({ kind: 'line', at: { ...at(1), column: 0 } }, 0, 0);
    shown.destroy();
    parent!.remove();
    open(on, { lines: [] });
    parent!.querySelector('.cm-line')!.dispatchEvent(new MouseEvent('contextmenu', click));
    expect(on.menu).toHaveBeenLastCalledWith({ kind: 'header', file: 'a', side: 'new' }, 0, 0);
  });
});

/** A peek at a definition, its code three lines of another file. */
function definition(): PeekView {
  return {
    label: 'Definitions of line',
    answers: [{ path: 'src/b.ts', line: 2, source: 'syntax' }],
    shown: 0,
    code: { first: 1, lines: ['b 1', 'b 2', 'b 3'] },
  };
}

/** The text of the line the peek is drawn under, if one is. */
function peekedUnder(): string | undefined {
  const block = parent!.querySelector('.lo-diffpeek')?.closest('.cm-content > *');
  return block?.previousElementSibling?.textContent ?? undefined;
}

/** A hint at the end of line `line`. */
function hint(line: number, label: string): Mark {
  return { kind: 'hint', at: { file: 'a', side: 'new', line }, label };
}

/** `lines` with line 5 out, two lines in before line 12, and line 30 rewritten, and what does it. */
const pushed = lines.flatMap((line, index) => {
  if (index === 4) return [];
  if (index === 11) return ['one more', 'and another', line];
  return index === 29 ? ['line 30, rewritten'] : [line];
});
const changes: LineChange[] = [
  { old: { start: 5, end: 6 }, new: { start: 5, end: 5 } },
  { old: { start: 12, end: 12 }, new: { start: 11, end: 13 } },
  { old: { start: 30, end: 31 }, new: { start: 31, end: 32 } },
];

describe('a push', () => {
  test('its lines go in in place: the cursor stays on its line, or in the place of one that’s gone, in the middle of a command too', () => {
    for (const [line, column, now] of [
      [3, 2, { line: 3, column: 2 }],
      [5, 4, { line: 5, column: 4 }],
      [12, 0, { line: 13, column: 0 }],
      [30, 6, { line: 31, column: 6 }],
      [40, 1, { line: 41, column: 1 }],
    ] as const) {
      const on = events();
      const shown = open(on);
      shown.focus();
      shown.reveal(onLine(line, column));
      const editor = vim();
      editor.keys('2');
      shown.setFile({
        lines: pushed,
        changes,
        marks: [{ kind: 'lines', at: { ...at(1), from: 12, to: 12 } }],
      });
      expect(vim().text).toBe(pushed.join('\n'));
      expect(cursorAt(shown)).toEqual({ kind: 'line', at: { ...at(1), ...now } });
      expect(on.cursor).toHaveBeenLastCalledWith({ kind: 'line', at: { ...at(1), ...now } });
      // The same editor, with focus, and what was typed of a command.
      expect(document.activeElement).toBe(editor.content);
      expect(shown.keyState()).toMatchObject({ pending: true, count: 2 });
      const marked = [...parent!.querySelectorAll('.lo-line-marked')];
      expect(marked.map((each) => each.textContent)).toEqual(['and another']);
      expect(on.jumped).not.toHaveBeenCalled();
      shown.destroy();
    }
  });

  test('what’s selected goes on on its lines, and ends where one of them changes, or another comes among them', () => {
    const shown = open();
    shown.focus();
    const editor = vim();
    expect(shown.keepsSelected(changes)).toBe(true);
    shown.reveal(onLine(13));
    editor.keys('V', '1', '4', 'G');
    expect(shown.keepsSelected(changes)).toBe(true);
    shown.setFile({ lines: pushed, changes, marks: [] });
    expect(shown.keyState()).toMatchObject({
      mode: 'visual',
      target: { kind: 'line', at: { file: 'a', side: 'new', from: 14, to: 15 } },
    });
    editor.keys('1', '6', 'G');
    expect(shown.keyState().target).toMatchObject({ at: { from: 14, to: 16 } });
    for (const [from, to, stays] of [
      [4, 5, false],
      [6, 11, true],
      [11, 12, false],
      [30, 31, false],
      [31, 33, true],
    ] as const) {
      const again = open();
      again.reveal(onLine(from));
      vim().keys('V', ...String(to).split(''), 'G');
      expect(again.keepsSelected(changes), `${from} to ${to}`).toBe(stays);
      expect(again.selectedLines()).toBe(to - from + 1);
      // The caller may have it change even so.
      again.setFile({ lines: pushed, changes, marks: [] });
      expect(again.keyState().mode).toBe(stays ? 'visual' : 'normal');
      again.destroy();
    }
  });

  test('a line selected with nothing on it goes on too, and ends where it changes', () => {
    const [empty, more, words] = [
      ['a', '', 'b'],
      ['new', 'a', '', 'b'],
      ['a', 'c', 'b'],
    ];
    const shown = open(events(), { lines: empty });
    shown.focus();
    shown.reveal(onLine(2));
    vim().keys('V');
    const added = [{ old: { start: 1, end: 1 }, new: { start: 1, end: 2 } }];
    const changed = [{ old: { start: 2, end: 3 }, new: { start: 2, end: 3 } }];
    expect(shown.keepsSelected(changed)).toBe(false);
    // Nor where the file has no lines to show any more.
    expect(shown.keepsSelected(undefined)).toBe(false);
    expect(shown.keepsSelected(added)).toBe(true);
    shown.setFile({ lines: more, changes: added, marks: [] });
    expect(shown.keyState()).toMatchObject({ mode: 'visual', target: { at: { from: 3, to: 3 } } });
    shown.setFile({
      lines: empty,
      changes: [{ old: added[0]!.new, new: added[0]!.old }],
      marks: [],
    });
    shown.setFile({ lines: words, changes: changed, marks: [] });
    expect(shown.keyState().mode).toBe('normal');
    expect(shown.keepsSelected(undefined)).toBe(true);
  });

  test('what’s in hand is the same after it, and as it’s selected again', () => {
    const shown = open();
    shown.focus();
    shown.reveal(onLine(13));
    vim().keys('V');
    const { selected } = shown.inHand();
    expect(selected).toBeDefined();
    vim().keys('0');
    shown.setFile({ lines: pushed, changes, marks: [] });
    expect(shown.inHand().selected).toBe(selected);
    vim().keys('j');
    expect(shown.inHand().selected).toBeGreaterThan(selected!);
  });

  test('its colors, hints and what’s found in it are the push’s at once', () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const keyword = tokenNames.indexOf('keyword');
    const shown = open(events(), { marks: [hint(1, 'was')] });
    // Given later, one waits for the reader's next input.
    Object.defineProperty(parent!.querySelector('.lo-fileview'), 'clientHeight', { value: 600 });
    shown.setMarks([hint(1, 'late')]);
    shown.finder.find('another');
    expect(shown.finder.found?.count).toBe(0);
    shown.setFile({
      lines: pushed,
      changes,
      tokens: Uint32Array.of(0, 4, keyword),
      marks: [hint(2, 'now')],
    });
    const colored = [...parent!.querySelectorAll('.lo-syn-keyword')];
    expect(colored.map((each) => each.textContent)).toEqual(['line']);
    expect(hinted()).toEqual(['line 2now']);
    vim().content.dispatchEvent(new Event(KEY_EVENT, { bubbles: true }));
    vi.runAllTimers();
    expect(hinted()).toEqual(['line 2now']);
    expect(shown.finder.found?.count).toBe(1);
  });

  test('a search goes on from where it was, and back to where it began, by their lines, or to the last left', () => {
    const shown = open();
    shown.reveal(onLine(13, 2));
    shown.finder.find('line 3');
    expect(cursorAt(shown)).toMatchObject({ at: at(30) });
    shown.setFile({ lines: pushed, changes, marks: [] });
    shown.finder.find('line 35');
    expect(cursorAt(shown)).toMatchObject({ at: at(36) });
    shown.finder.find('');
    expect(cursorAt(shown)).toEqual({ kind: 'line', at: { ...at(14), column: 2 } });

    shown.finder.find('line 35');
    const cut = [{ old: { start: 9, end: pushed.length + 1 }, new: { start: 9, end: 9 } }];
    shown.setFile({ lines: pushed.slice(0, 8), changes: cut, marks: [] });
    expect(shown.finder.found?.count).toBe(0);
    shown.finder.find('');
    expect(cursorAt(shown)).toMatchObject({ at: at(8) });
  });

  test('a search begun after it goes back to its line, and to the end of that where a later one cut it short', () => {
    const shown = open();
    shown.setFile({ lines: pushed, changes, marks: [] });
    shown.reveal(onLine(14, 2));
    shown.finder.find('line 35');
    shown.finder.find('');
    expect(cursorAt(shown)).toEqual({ kind: 'line', at: { ...at(14), column: 2 } });

    const last = pushed.length;
    shown.reveal(onLine(last, 5));
    shown.finder.find('line 35');
    const run = { start: last, end: last + 1 };
    shown.setFile({
      lines: pushed.with(last - 1, 'li'),
      changes: [{ old: run, new: run }],
      marks: [],
    });
    shown.finder.find('');
    expect(cursorAt(shown)).toEqual({ kind: 'line', at: { ...at(last), column: 2 } });
  });

  test('what’s selected up to the very top of the file goes on as lines come above it', () => {
    const shown = open();
    shown.focus();
    shown.reveal(onLine(2, 3));
    vim().keys('v', 'g', 'g');
    const added = [{ old: { start: 1, end: 1 }, new: { start: 1, end: 3 } }];
    expect(shown.keepsSelected(added)).toBe(true);
    shown.setFile({ lines: ['one more', 'two more', ...lines], changes: added, marks: [] });
    expect(shown.keyState()).toMatchObject({ mode: 'visual', target: { at: { from: 3, to: 4 } } });
  });

  test('a peek open closes, and focus in it goes to the code', () => {
    const shown = open();
    shown.focus();
    const frame = { update: vi.fn<() => void>(), destroy: vi.fn<() => void>() };
    shown.peek(at(8), definition(), () => frame);
    const { peek } = shown.inHand();
    expect(peek).toBeDefined();
    shown.setFile({ lines: pushed, changes, marks: [] });
    expect(shown.inHand().peek).toBeUndefined();
    expect(frame.destroy).toHaveBeenCalledOnce();
    expect(parent!.querySelector('.lo-diffpeek')).toBeNull();
    expect(document.activeElement).toBe(vim().content);
    // Opened again, it's another.
    shown.peek(at(8), definition());
    expect(shown.inHand().peek).toBeGreaterThan(peek!);
  });

  test('a file goes to no lines and back', () => {
    const shown = open();
    const all = { old: { start: 1, end: 41 }, new: { start: 1, end: 1 } };
    shown.setFile({ lines: [], changes: [all], marks: [] });
    expect(vim().text).toBe('');
    expect(cursorAt(shown)).toEqual({ kind: 'header', file: 'a', side: 'new' });
    shown.setFile({ lines, changes: [{ old: all.new, new: all.old }], marks: [] });
    expect(vim().text).toBe(lines.join('\n'));
    expect(cursorAt(shown)).toEqual({ kind: 'line', at: { ...at(1), column: 0 } });
  });
});

describe('peeks', () => {
  test('gone back to, it has focus, with the cursor on its line', () => {
    const shown = open();
    shown.peek(at(8), definition());
    shown.reveal(onLine(30));
    shown.focus();
    shown.backTo('peek');
    expect(cursorAt(shown)).toMatchObject({ at: at(8) });
    expect(parent!.querySelector('.lo-diffpeek')!.contains(document.activeElement)).toBe(true);
  });

  test('a peek opens under its line, and closes, saying whether there was one', () => {
    const shown = open();
    expect(shown.peek(at(3), undefined)).toBe(false);
    expect(shown.peek(at(3), definition())).toBe(true);
    expect(peekedUnder()).toBe('line 3');
    // Shown again, it's the same peek, with what it shows now.
    const peek = parent!.querySelector('.lo-diffpeek');
    expect(shown.peek(at(3), { ...definition(), label: 'References of line' })).toBe(true);
    expect(parent!.querySelector('.lo-diffpeek')).toBe(peek);
    expect(peek?.getAttribute('aria-label')).toBe('References of line');
    // One elsewhere takes its place.
    expect(shown.peek(at(7), definition())).toBe(true);
    expect(parent!.querySelectorAll('.lo-diffpeek')).toHaveLength(1);
    expect(peekedUnder()).toBe('line 7');
    expect(shown.peek(at(3), undefined)).toBe(false);
    expect(shown.peek(at(7), undefined)).toBe(true);
    expect(parent!.querySelector('.lo-diffpeek')).toBeNull();
  });

  test('closing a peek takes the block it was drawn in, leaving no empty band under its line', () => {
    const shown = open();
    shown.peek(at(3), definition());
    expect(parent!.querySelectorAll('.lo-filepeek')).toHaveLength(1);
    shown.peek(at(3), undefined);
    expect(parent!.querySelector('.lo-filepeek')).toBeNull();
    // Line 4 is right under line 3, with no empty block between them.
    const third = [...parent!.querySelectorAll('.cm-line')].find(
      (each) => each.textContent === 'line 3',
    );
    expect(third?.nextElementSibling?.textContent).toBe('line 4');
    // One taken by another peek, and that closed in turn, leaves nothing behind either.
    shown.peek(at(3), definition());
    shown.peek(at(7), definition());
    expect(parent!.querySelectorAll('.lo-filepeek')).toHaveLength(1);
    shown.peek(at(7), undefined);
    expect(parent!.querySelector('.lo-filepeek')).toBeNull();
  });

  test('there’s none under a line of another file or side, or past its end', () => {
    const shown = open();
    expect(shown.peek(at(3, 'old'), definition())).toBe(false);
    expect(shown.peek(at(3, 'new', 'b'), definition())).toBe(false);
    expect(shown.peek(at(41), definition())).toBe(false);
    expect(parent!.querySelector('.lo-diffpeek')).toBeNull();
  });

  test('focus goes into the peek from the code, and back to the cursor as it was, as it closes', () => {
    const shown = open();
    shown.reveal(onLine(5, 3));
    shown.focus();
    const here = { ...at(5), column: 3 };
    shown.peek(here, definition());
    const peek = parent!.querySelector<HTMLElement>('.lo-diffpeek')!;
    expect(document.activeElement).toBe(peek);
    expect(findScope(peek).name).toBe('peek');
    shown.peek(here, undefined);
    expect(document.activeElement).toBe(vim().content);
    expect(cursorAt(shown)).toEqual({ kind: 'line', at: here });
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
});

/** The lines drawn with hints in them, as they read. */
function hinted(): string[] {
  return [...parent!.querySelectorAll('.cm-line')]
    .filter((line) => line.querySelector('.lo-inlay'))
    .map((line) => line.textContent ?? '');
}

describe('hints', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const hints: Mark[] = [
    { kind: 'hint', at: { file: 'a', side: 'new', line: 2, column: 4 }, label: ': number' },
    {
      kind: 'hint',
      at: { file: 'a', side: 'new', line: 3 },
      label: 'end',
      padding: { before: true },
    },
    { kind: 'hint', at: { file: 'a', side: 'old', line: 4 }, label: 'other side' },
  ];

  test('hints given as the view is made are drawn with it, in their lines', () => {
    open(events(), { marks: hints });
    expect(hinted()).toEqual(['line: number 2', 'line 3end']);
    expect(parent!.querySelector('.lo-inlay--before')?.textContent).toBe('end');
  });

  test('hints given later wait for the reader’s next input, unless the view isn’t shown', () => {
    vi.useFakeTimers();
    const shown = open();
    shown.setMarks(hints);
    // jsdom lays nothing out, so the view shows nothing.
    expect(hinted()).toEqual(['line: number 2', 'line 3end']);
    Object.defineProperty(parent!.querySelector('.lo-fileview'), 'clientHeight', {
      configurable: true,
      value: 600,
    });
    shown.setMarks([]);
    expect(hinted()).toHaveLength(2);
    vim().content.dispatchEvent(new Event(KEY_EVENT, { bubbles: true }));
    vi.runAllTimers();
    expect(hinted()).toEqual([]);
  });
});
