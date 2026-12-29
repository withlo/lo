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

/** What Vim takes as `words` are entered at the prompt it opened in `editor`. */
function entered(editor: EditorView, words: string): Yank[] {
  const prompt = editor.dom.parentElement!.querySelector('input');
  if (!prompt) throw new Error('Vim opened no prompt.');
  prompt.value = words;
  prompt.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }),
  );
  return yanks.splice(0);
}

/** A diff of `of`, before any file's own. */
function show(of: DiffFile[]): DiffView {
  const on = { cursor: nothing, mode: nothing, file: nothing, jumped: nothing };
  const shown = createDiffView(
    parent,
    { files: of, layout: 'split', vimKeys: [], nonce: 'n' },
    { ...on, load: nothing, menu: nothing },
  );
  view = shown;
  return shown;
}

/** The diff of the files above, and the editor its newer side is in. */
function diff(): EditorView {
  const shown = show(files);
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
  { keys: ['2', 'y', 'y'], text: 'const one = two;\nconst three = four;', kind: 'lines' },
  { keys: ['V', 'y'], text: 'const one = two;', kind: 'lines' },
  { keys: ['Y'], text: 'const one = two;', kind: 'lines' },
])('$keys yanks $text for the window to copy', ({ keys, text, kind = 'text' }) => {
  expect(typed(diff(), a[0]!, keys)).toEqual([{ kind, text, without: all }]);
});

test('a yank up to what a search finds, either way, and none where it finds nothing', () => {
  const editor = diff();
  typed(editor, a[0]!, ['w', 'y', '/']);
  expect(entered(editor, 'three')).toEqual([
    { kind: 'text', text: 'one = two;\nconst ', without: all },
  ]);
  typed(editor, 'done();', ['y', '?']);
  expect(entered(editor, 'four')).toEqual([{ kind: 'text', text: 'four;', without: all }]);
  typed(editor, a[0]!, ['y', '/']);
  expect(entered(editor, 'nowhere')).toEqual([]);
  typed(editor, a[0]!, ['d', '/']);
  expect(entered(editor, 'three')).toEqual([]);
  // A search by itself, and what's yanked after it.
  typed(editor, a[0]!, ['/']);
  expect(entered(editor, 'three')).toEqual([]);
  expect(typed(editor, a[1]!, ['y', 'w'])).toEqual([
    { kind: 'text', text: 'const ', without: all },
  ]);
});

test('a yank up to a search that waits for files still to come takes nothing', async () => {
  const { id, path, change, header } = files[1]!;
  const shown = show([files[0]!, { id, path, change, header, coming: true }]);
  const editor = editorOf('After');
  typed(editor, a[0]!, ['y', '/']);
  expect(entered(editor, 'b 2')).toEqual([]);
  shown.setLines([{ id, lines: { old: [], new: b }, diff: diffText(undefined, 'b 1\nb 2\n') }]);
  await Promise.resolve();
  // The search goes on, as `/` alone does.
  expect(shown.probe.cursor()?.at).toMatchObject({ at: { file: 'b', line: 2 } });
  expect(yanks).toEqual([]);
});

test('files’ headers by themselves are their paths, as `⌘C` has them', () => {
  // Neither with its lines, which goes without saying, as nothing of them was asked for.
  show(files.map(({ id, path, change, header }) => ({ id, path, change, header, skip: 'large' })));
  const editor = editorOf('After');
  expect(typed(editor, 'src/b.ts', ['V', 'y'])).toEqual([
    { kind: 'path', text: 'src/b.ts', without: all },
  ]);
  expect(typed(editor, 'src/a.ts', ['V', 'j', 'y'])).toEqual([
    { kind: 'paths', text: 'src/a.ts\nsrc/b.ts', without: all },
  ]);
});

test.each([
  { where: 'among others', lines: ['one', '', 'two'], next: 'two' },
  { where: 'over a header', lines: ['one', ''], next: '' },
])('a blank line $where is a line', ({ lines, next }) => {
  show([
    { ...files[0]!, change: 'added', gaps: undefined, lines: { old: [], new: lines } },
    files[1]!,
  ]);
  const editor = editorOf('After');
  const blank = [{ kind: 'lines', text: '', without: all }];
  expect(typed(editor, '', ['V', 'y'])).toEqual(blank);
  expect(typed(editor, '', ['Y'])).toEqual(blank);
  // With what's after it: a header is no code.
  const [two] = typed(editor, '', ['2', 'y', 'y']);
  expect(two).toEqual({ ...blank[0], text: next === '' ? '' : `\n${next}` });
});

test('a yank is of code that’s loaded, across files too, and says what it’s without', () => {
  const editor = diff();
  // Lines collapsed at an end of it are taken whole, as `⌘C` takes them.
  const without = { lines: 26, files: 0, none: false };
  expect(typed(editor, 'done();', ['3', 'y', 'y'])).toEqual([
    { kind: 'lines', text: 'done();\nlast();', without },
  ]);
  expect(typed(editor, 'last();', ['y', 'G'])).toEqual([
    { kind: 'lines', text: 'last();\nb 1\nb 2', without },
  ]);
  expect(typed(editor, '', ['2', 'y', 'y'])).toEqual([
    { kind: 'lines', text: '', without: { ...without, none: true } },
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
  expect(typed(editor, 'b 1', ['y', 'w'])).toEqual([{ kind: 'text', text: 'b ', without: all }]);
  typed(editor, 'b 2', [':']);
  expect(entered(editor, 'y')).toEqual([{ kind: 'lines', text: 'b 2', without: all }]);
  // The lines it names, whatever was selected.
  typed(editor, 'b 2', ['V', ':']);
  expect(entered(editor, '1,1y')).toEqual([{ kind: 'lines', text: 'b 1', without: all }]);

  const on = { change: nothing, submit: nothing, close: nothing };
  const box = createComposer(parent, { draft: 'Kept', nonce: 'n', label: 'Reply' }, on);
  expect(typed(editorOf('Reply'), 'Kept', ['<Esc>', 'y', 'w'])).toEqual([]);
  expect(Vim.getRegisterController().getRegister().toString()).toBe('Kept');
  box.close();
});
