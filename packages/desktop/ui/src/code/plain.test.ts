// @vitest-environment jsdom
// Code views and comment boxes with Vim keys off, as Lo starts: their editors have no Vim, a code
// view is in normal mode to Lo's keys, or in visual mode over the lines a selection covers, and a
// comment box is typed in from the moment it has focus. Switching Vim keys reaches open editors.

import { EditorView } from '@codemirror/view';
import { diffText } from '@lo/diff';
import { getCM } from '@replit/codemirror-vim';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import { isKeySource } from '../commands/index.ts';
import type { ComposerEvents, DiffEvents, DiffFile, DiffView } from './api.ts';
import { createComposer } from './composer.ts';
import { focusedMode, setVim, vimOn } from './mode.ts';
import { createDiffView } from './view.ts';

const noRects = (): DOMRectList => Object.assign([], { item: () => null });

/** jsdom has no fonts, no resize observer and no layout: the view needs only that they exist. */
beforeAll(() => {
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

const lines = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`);
const file: DiffFile = {
  id: 'a',
  path: 'src/a.ts',
  change: 'added',
  lines: { old: [], new: lines },
  header: { additions: 12, deletions: 0 },
};

let view: DiffView | undefined;
let parent: HTMLElement | undefined;
/** What the view drawn last says its jumps with. */
let jumped = vi.fn<DiffEvents['jumped']>();
/** What the view drawn last asks of the find bar with. */
let finding = vi.fn<NonNullable<DiffEvents['find']>>();

afterEach(() => {
  view?.destroy();
  parent?.remove();
  view = undefined;
  setVim(false);
});

function events(): DiffEvents {
  return {
    cursor: vi.fn<DiffEvents['cursor']>(),
    mode: vi.fn<DiffEvents['mode']>(),
    file: vi.fn<DiffEvents['file']>(),
    jumped: vi.fn<DiffEvents['jumped']>(),
    load: vi.fn<DiffEvents['load']>(),
    menu: vi.fn<DiffEvents['menu']>(),
  };
}

function composerEvents() {
  return {
    change: vi.fn<ComposerEvents['change']>(),
    submit: vi.fn<ComposerEvents['submit']>(),
    close: vi.fn<ComposerEvents['close']>(),
    mode: vi.fn<NonNullable<ComposerEvents['mode']>>(),
  };
}

function textOf(all: readonly string[]): string {
  return `${all.join('\n')}\n`;
}

/** A diff view of the file above, or of `of`, drawn, with its newer side's editor. */
function open(of = file): { shown: DiffView; editor: EditorView; content: HTMLElement } {
  parent = document.createElement('div');
  parent.className = 'lo-app';
  document.body.append(parent);
  jumped = vi.fn<DiffEvents['jumped']>();
  finding = vi.fn<NonNullable<DiffEvents['find']>>();
  view = createDiffView(
    parent,
    { files: [of], layout: 'split', vimKeys: [], nonce: 'n' },
    { ...events(), jumped, find: finding },
  );
  const { old, new: now } = of.lines!;
  view.setDiff('a', diffText(old.length > 0 ? textOf(old) : undefined, textOf(now)));
  return { shown: view, ...editorOf('After') };
}

/** The editor labelled `label`, as only this folder's tests may reach it. */
function editorOf(label: string): { editor: EditorView; content: HTMLElement } {
  const content = parent!.querySelector<HTMLElement>(`.cm-content[aria-label="${label}"]`);
  if (!content) throw new Error(`No editor is labelled ${label}.`);
  content.tabIndex = 0;
  const editor: unknown = Reflect.get(Reflect.get(Reflect.get(content, 'cmTile'), 'root'), 'view');
  if (!(editor instanceof EditorView)) throw new Error(`${label} has no editor.`);
  return { editor, content };
}

function press(element: Element, key: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  element.dispatchEvent(event);
  return event;
}

/** What `⌘C` in `content` puts on a clipboard that stands in for the system's. */
function copied(content: HTMLElement): string | undefined {
  let text: string | undefined;
  const clipboardData = {
    clearData: () => void (text = undefined),
    setData: (_: string, set: string) => void (text = set),
  };
  const event = new Event('copy', { bubbles: true, cancelable: true });
  content.dispatchEvent(Object.assign(event, { clipboardData }));
  return text;
}

/** What the registry is told of the keys in `shown`. */
function keyState(shown: DiffView) {
  if (!isKeySource(shown)) throw new Error('A diff view says how its keys stand.');
  return shown.keyState();
}

describe('a code view with Vim keys off', () => {
  test('has no Vim, and is in normal mode to Lo’s keys, with nothing pending', () => {
    const { shown, editor, content } = open();
    expect(vimOn()).toBe(false);
    expect(getCM(editor)).toBeNull();
    content.focus();
    expect(keyState(shown)).toMatchObject({ mode: 'normal', pending: false, plain: true });
    // No mode is said for the status bar to show.
    expect(focusedMode()).toBeUndefined();
  });

  test('a selection over lines is what Lo’s keys act on, and Esc ends it', () => {
    const { shown, editor, content } = open();
    content.focus();
    const { doc } = editor.state;
    const start = doc.toString().split('\n').indexOf('line 3') + 1;
    // Shift and the arrows, or a drag, down two whole lines: it ends at the start of the third.
    editor.dispatch({
      selection: { anchor: doc.line(start).from, head: doc.line(start + 2).from },
    });
    const selected = keyState(shown);
    expect(selected.mode).toBe('visual');
    // The two lines it covers, not the third, where it ends.
    const at = selected.target.kind === 'line' ? selected.target.at : undefined;
    expect(at).toMatchObject({ file: 'a', side: 'new', from: 3, to: 4 });
    expect(press(content, 'Escape').defaultPrevented).toBe(true);
    expect(editor.state.selection.main.empty).toBe(true);
    expect(keyState(shown).mode).toBe('normal');
    // With nothing selected, Esc is the window's.
    expect(press(content, 'Escape').defaultPrevented).toBe(false);
  });

  test('so does it of part of a line, though other keys act on the line there, as with nothing selected', () => {
    const { shown, editor, content } = open();
    content.focus();
    expect(keyState(shown).selects).toBe(false);
    editor.dispatch({ selection: { anchor: 0, head: 3 } });
    expect(keyState(shown)).toMatchObject({ mode: 'normal', selects: true });
    expect(press(content, 'Escape').defaultPrevented).toBe(true);
    expect(editor.state.selection.main).toMatchObject({ anchor: 3, head: 3 });
    expect(keyState(shown).selects).toBe(false);
  });

  test('with nothing selected, `⌘C` copies the cursor’s line, and of a blank one its line break', () => {
    const blank = { old: [], new: ['one', '', 'two'] };
    const { shown, content } = open({ ...file, change: 'added', lines: blank });
    content.focus();
    for (const [line, text] of [
      [1, 'one'],
      [2, '\n'],
    ] as const) {
      shown.reveal({ kind: 'line', at: { file: 'a', side: 'new', line } });
      expect(copied(content)).toBe(text);
    }
  });

  test('a selection up to a fold’s start leaves it, and one into it takes it whole, marked as it’s copied', async () => {
    const changed = ['line 1, changed', ...lines.slice(1)];
    const { shown, editor, content } = open({
      ...file,
      change: 'modified',
      lines: { old: lines, new: changed },
    });
    content.focus();
    const { doc } = editor.state;
    /** Selects from new line 3 up to `to`: whether the fold is marked, what's copied, and to where. */
    const taken = async (to: number) => {
      editor.dispatch({ selection: { anchor: doc.toString().indexOf('line 3'), head: to } });
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const { target } = keyState(shown);
      return {
        marked: content.querySelector('.lo-collapsed')!.classList.contains('is-selected'),
        copied: copied(content),
        last: target.kind === 'line' && 'to' in target.at ? target.at.to : undefined,
      };
    };
    // It hides new lines 5 to 12.
    const start = doc.toString().indexOf('line 5');
    expect(await taken(start)).toEqual({ marked: false, copied: 'line 3\nline 4\n', last: 4 });
    const whole = { marked: true, copied: changed.slice(2).join('\n'), last: 12 };
    expect(await taken(start + 1)).toEqual(whole);
    expect(await taken(doc.length)).toEqual(whole);
  });

  test.each([
    ['a word', 'line 3', 'line 3'.length],
    ['whole lines, upwards, with their last line break', 'line 5', -'line 3\nline 4\n'.length],
    ['a whole line, upwards from the next', 'line 4', -'line 3\n'.length],
    ['a part of a line, upwards from the next', 'line 4', -'ne 3\n'.length],
  ])('%s selected is the same selected again in another view', (_, from, by) => {
    const { shown, editor, content } = open();
    content.focus();
    const anchor = editor.state.doc.toString().indexOf(from);
    editor.dispatch({ selection: { anchor, head: anchor + by } });
    const was = { selected: shown.selected()!, copied: copied(content) };
    expect(was.copied).toHaveLength(Math.abs(by));
    shown.destroy();
    parent!.remove();
    const next = open();
    expect(next.shown.select(was.selected)).toBe(true);
    next.shown.focus();
    expect({ selected: next.shown.selected(), copied: copied(next.content) }).toEqual(was);
  });

  test('takes the keys documented as its own, and leaves Lo’s letters to the registry', () => {
    const { content } = open();
    content.focus();
    const taken = ['j', 'k', '/', 'n', 'N'].filter((key) => press(content, key).defaultPrevented);
    expect(taken).toEqual(['j', 'k', '/', 'n', 'N']);
    // Those that search are the find bar's to answer.
    expect(finding.mock.calls).toEqual([['open'], ['next'], ['previous']]);
    // A letter that's a command of Lo's isn't typed, and isn't the editor's: the registry's
    // listener, on the window, has already run it.
    expect(press(content, 'e').defaultPrevented).toBe(false);
    expect(content.textContent).not.toContain('eline');
  });

  test('`j` and `k` move by a line of the document, keeping the column', () => {
    const { editor, content } = open();
    content.focus();
    const { doc } = editor.state;
    const third = Array.from({ length: doc.lines }, (_, at) => doc.line(at + 1)).find(
      (line) => line.text === 'line 3',
    )!;
    editor.dispatch({ selection: { anchor: third.from + 2 } });
    press(content, 'j');
    expect(editor.state.selection.main.head).toBe(doc.line(third.number + 1).from + 2);
    press(content, 'k');
    press(content, 'k');
    expect(editor.state.selection.main.head).toBe(doc.line(third.number - 1).from + 2);
  });

  test('`G` goes to the end and `g g`, its first `g` held for Lo’s sequences, to the top', () => {
    const { shown, editor, content } = open();
    content.focus();
    expect(press(content, 'G').defaultPrevented).toBe(true);
    expect(editor.state.selection.main.head).toBe(editor.state.doc.length);
    // It's a jump, as Vim's is, so `⌃o` comes back from it.
    expect(jumped).toHaveBeenCalledOnce();
    if (!isKeySource(shown)) throw new Error('A diff view takes keys handed back.');
    // A `g` alone is nothing of the editor's.
    expect(press(content, 'g').defaultPrevented).toBe(false);
    // The registry hands the `g` it held back as the next key doesn't go on with it: a `g`.
    shown.passKeys(['g']);
    // So the `g` being pressed is the editor's, not the start of another sequence of Lo's.
    expect(keyState(shown).pending).toBe(true);
    expect(press(content, 'g').defaultPrevented).toBe(true);
    expect(keyState(shown).pending).toBe(false);
    expect(editor.state.selection.main.head).toBe(0);
    expect(jumped).toHaveBeenCalledTimes(2);
  });

  test('marks the cursor line’s number, and its caret doesn’t blink', () => {
    const { editor, content } = open();
    content.focus();
    const { doc } = editor.state;
    const fifth = Array.from({ length: doc.lines }, (_, at) => doc.line(at + 1)).find(
      (line) => line.text === 'line 5',
    )!;
    editor.dispatch({ selection: { anchor: fifth.from } });
    const drawn = content.closest('.cm-editor')!;
    const marked = drawn.querySelectorAll('.cm-lineNumbers .cm-activeLineGutter');
    expect([...marked].map((number) => number.textContent)).toEqual(['5']);
    // The caret's layer blinks over a cycle this long: none.
    const caret = drawn.querySelector<HTMLElement>('.cm-cursorLayer');
    expect(caret?.style.animationDuration).toBe('0ms');
  });

  test('gets Vim as Vim keys go on, and loses it as they go off', () => {
    const { shown, editor } = open();
    setVim(true);
    expect(getCM(editor)).not.toBeNull();
    expect(keyState(shown).plain).toBe(false);
    setVim(false);
    expect(getCM(editor)).toBeNull();
    expect(keyState(shown).plain).toBe(true);
  });
});

/** A comment box outside any view, holding "Kept", with focus. */
function box() {
  parent = document.createElement('div');
  document.body.append(parent);
  const on = composerEvents();
  const made = createComposer(parent, { draft: 'Kept', nonce: 'n', label: 'Reply' }, on);
  made.focus();
  return { made, on, ...editorOf('Reply') };
}

describe('a comment box with Vim keys off', () => {
  test('is typed in from the moment it has focus, with no mode to say', () => {
    const { made, on, editor } = box();
    expect(getCM(editor)).toBeNull();
    expect(made.mode).toBe('insert');
    expect(on.mode).not.toHaveBeenCalled();
    made.close();
  });

  test('one Esc closes it, keeping the draft, but an Esc that cancels a composition', () => {
    const { made, on, content } = box();
    // An input method's `Esc` is its own: the text being composed goes, and the box stays.
    content.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        isComposing: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(on.close).not.toHaveBeenCalled();
    press(content, 'Escape');
    expect(on.close).toHaveBeenCalledExactlyOnceWith(true);
    made.close();
  });

  test('open as Vim keys go on, it’s still being typed in, and Esc leaves insert mode first', () => {
    const { made, on, editor, content } = box();
    setVim(true);
    expect(getCM(editor)?.state.vim?.insertMode).toBe(true);
    press(content, 'Escape');
    expect(on.close).not.toHaveBeenCalled();
    expect(made.mode).toBe('normal');
    setVim(false);
    expect(made.mode).toBe('insert');
    made.close();
  });
});
