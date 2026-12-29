// @vitest-environment jsdom
// What Vim yanks in a code view, for the window to copy: the code alone, in every view and by every
// key that yanks, and nothing that's deleted, or yanked in a comment box.

import { EditorView } from '@codemirror/view';
import { diffText } from '@lo/diff';
import { getCM, Vim } from '@replit/codemirror-vim';
import { afterEach, beforeAll, beforeEach, expect, test } from 'vitest';

import type { DiffFile, DiffView, FileView } from './api.ts';
import { createComposer } from './composer.ts';
import { createFileView } from './file.ts';
import { setVim } from './mode.ts';
import { createDiffView } from './view.ts';
import { copyYanks, type Yank } from './yank.ts';

const noRects = (): DOMRectList => Object.assign([], { item: () => null });
const nothing = (): void => {};

/** jsdom has no fonts, no resize observer and no layout: the view needs only that they exist. */
beforeAll(() => {
  Object.defineProperty(document, 'fonts', {
    value: { addEventListener() {}, removeEventListener() {} },
  });
  Object.defineProperty(Range.prototype, 'getClientRects', { value: noRects });
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { value: () => new DOMRect() });
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
});

/** `src/a.ts`, its first line changed and its last 26 left out of GitHub's diff, and `src/b.ts`. */
const a = [
  'const one = two;',
  'const three = four;',
  'done();',
  'last();',
  ...Array.from({ length: 26 }, () => ''),
];
const old = a.with(0, 'const one = 1;');
const b = ['b 1', 'b 2'];
const files: DiffFile[] = [
  {
    id: 'a',
    path: 'src/a.ts',
    change: 'modified',
    lines: { old, new: a },
    gaps: [
      { side: 'old', from: 5, to: 30 },
      { side: 'new', from: 5, to: 30 },
    ],
    header: { additions: 1, deletions: 1 },
  },
  {
    id: 'b',
    path: 'src/b.ts',
    change: 'added',
    lines: { old: [], new: b },
    header: { additions: 2, deletions: 0 },
  },
];

let parent: HTMLElement;
let view: DiffView | FileView | undefined;
let yanks: Yank[] = [];

beforeEach(() => {
  setVim(true);
  yanks = [];
  copyYanks((yank) => yanks.push(yank));
  parent = document.createElement('div');
  parent.className = 'lo-app';
  document.body.append(parent);
});

afterEach(() => {
  view?.destroy();
  view = undefined;
  parent.remove();
  setVim(false);
});

/** The editor labelled `label`, with focus, as only this folder's tests may reach it. */
function editorOf(label: string): EditorView {
  const content = parent.querySelector<HTMLElement>(`.cm-content[aria-label="${label}"]`);
  if (!content) throw new Error(`No editor is labelled ${label}.`);
  content.tabIndex = 0;
  content.focus();
  const editor: unknown = Reflect.get(Reflect.get(Reflect.get(content, 'cmTile'), 'root'), 'view');
  if (!(editor instanceof EditorView)) throw new Error(`${label} has no editor.`);
  return editor;
}

/** What Vim takes as `keys` are typed in `editor`, its cursor at the start of the line `from`. */
function typed(editor: EditorView, from: string, keys: readonly string[]): Yank[] {
  const at = editor.state.doc.toString().split('\n').indexOf(from) + 1;
  editor.dispatch({ selection: { anchor: editor.state.doc.line(at).from } });
  for (const key of keys) Vim.handleKey(getCM(editor)!, key, 'user');
  return yanks.splice(0);
}

/** The diff of the files above, and the editor its newer side is in. */
function diff(): EditorView {
  const on = { cursor: nothing, mode: nothing, file: nothing, jumped: nothing };
  const shown = createDiffView(
    parent,
    { files, layout: 'split', vimKeys: [], nonce: 'n' },
    { ...on, load: nothing, menu: nothing },
  );
  view = shown;
  shown.setDiff('a', diffText(`${old.join('\n')}\n`, `${a.join('\n')}\n`));
  shown.setDiff('b', diffText(undefined, `${b.join('\n')}\n`));
  return editorOf('After');
}

const all = { lines: 0, files: 0, none: false };

test.each([
  { keys: ['y', 'w'], text: 'const ' },
  { keys: ['w', 'y', 'i', 'w'], text: 'one' },
  { keys: ['w', 'y', '$'], text: 'one = two;' },
  { keys: ['v', 'e', 'y'], text: 'const' },
  // In a register the reader names, and in the clipboard's own.
  { keys: ['"', 'a', 'y', 'w'], text: 'const ' },
  { keys: ['"', '+', 'y', 'w'], text: 'const ' },
  { keys: ['2', 'y', 'y'], text: 'const one = two;\nconst three = four;', lines: true },
  { keys: ['V', 'y'], text: 'const one = two;', lines: true },
  { keys: ['Y'], text: 'const one = two;', lines: true },
])('$keys yanks $text for the window to copy', ({ keys, text, lines = false }) => {
  expect(typed(diff(), a[0]!, keys)).toEqual([{ text, lines, without: all }]);
});

test('a yank is of code that’s loaded, across files too, and says what it’s without', () => {
  const editor = diff();
  // Lines collapsed at an end of it are taken whole, as `⌘C` takes them.
  const without = { lines: 26, files: 0, none: false };
  expect(typed(editor, 'done();', ['3', 'y', 'y'])).toEqual([
    { text: 'done();\nlast();', lines: true, without },
  ]);
  expect(typed(editor, 'last();', ['y', 'G'])).toEqual([
    { text: 'last();\nb 1\nb 2', lines: true, without },
  ]);
  expect(typed(editor, '', ['2', 'y', 'y'])).toEqual([
    { text: '', lines: true, without: { ...without, none: true } },
  ]);
});

test('nothing is yanked by what deletes, by the register that keeps nothing, or by a motion that finds nothing', () => {
  const editor = diff();
  for (const keys of ['d w', 'd d', 'c w', 'x', '" _ y w', 'y t (', 'v d']) {
    expect([keys, typed(editor, a[0]!, keys.split(' '))]).toEqual([keys, []]);
  }
});

test('Vim’s registers have it as well, and Vim’s own words for it aren’t shown', () => {
  const editor = diff();
  typed(editor, a[0]!, ['"', 'q', 'y', 'w']);
  expect(Vim.getRegisterController().getRegister('q').toString()).toBe('const ');
  typed(editor, a[1]!, ['2', 'y', 'y']);
  expect(Vim.getRegisterController().getRegister().toString()).toBe(
    'const three = four;\ndone();\n',
  );
  expect(parent.querySelector('.cm-vim-message')).toBeNull();
});

test('a file shown whole and `:y` yank too, and a comment box doesn’t', () => {
  view = createFileView(
    parent,
    { id: 'b', path: 'src/b.ts', lines: b, vimKeys: [], nonce: 'n' },
    { cursor: nothing, mode: nothing, jumped: nothing, menu: nothing },
  );
  const editor = editorOf('src/b.ts');
  expect(typed(editor, 'b 1', ['y', 'w'])).toEqual([{ text: 'b ', lines: false, without: all }]);
  typed(editor, 'b 2', [':']);
  const prompt = editor.dom.parentElement!.querySelector('input')!;
  prompt.value = 'y';
  prompt.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }),
  );
  expect(yanks.splice(0)).toEqual([{ text: 'b 2', lines: true, without: all }]);

  const on = { change: nothing, submit: nothing, close: nothing };
  const box = createComposer(parent, { draft: 'Kept', nonce: 'n', label: 'Reply' }, on);
  expect(typed(editorOf('Reply'), 'Kept', ['<Esc>', 'y', 'w'])).toEqual([]);
  expect(Vim.getRegisterController().getRegister().toString()).toBe('Kept');
  box.close();
});
