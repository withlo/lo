// @vitest-environment jsdom
// `yy` in the diff, and what Vim yanks in code: which lines go on the clipboard, and what's said of
// them, and of those that can't.

import { diffText } from '@lo/diff';
import { createDiffView, type DiffFile, type DiffView, type Yank } from '@lo/ui/code';
import { isKeySource } from '@lo/ui/commands';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';

import { notices, withdraw } from '../../../window/commands/notices.tsx';
import { installBridge } from '../../../window/test/bridge.ts';
import type * as tabShared from '../../tab/window/shared.ts';
import type * as tabs from './tabs.ts';
import type * as whole from './whole.ts';

const now = vi.hoisted(() => ({ view: undefined as DiffView | undefined }));

vi.mock('../../tab/window/shared.ts', async (real) => ({
  ...(await real<typeof tabShared>()),
  activeTab: () => ({ kind: 'pull', id: 'v1' }),
}));
vi.mock('./tabs.ts', async (real) => ({
  ...(await real<typeof tabs>()),
  drawnFor: () => ({ view: now.view, tab: 'v1' }),
}));
vi.mock('./whole.ts', async (real) => ({
  ...(await real<typeof whole>()),
  wholeDrawn: () => false,
}));

const { default: feature } = await import('./index.ts');
const { copyYank } = await import('./copied.ts');

/** `src/a.ts`: line 2 blank, line 3 changed, and the last three left out of GitHub's diff. */
const old = ['a 1', '', 'a 3', 'a 4', 'a 5', '', '', ''];
const changed = old.with(2, 'a 3, changed');
const files: DiffFile[] = [
  {
    id: 'a',
    path: 'src/a.ts',
    change: 'modified',
    lines: { old, new: changed },
    gaps: [
      { side: 'old', from: 6, to: 8 },
      { side: 'new', from: 6, to: 8 },
    ],
    header: { additions: 1, deletions: 1 },
  },
  {
    id: 'b',
    path: 'big.json',
    change: 'modified',
    skip: 'large',
    header: { additions: 9000, deletions: 9000 },
  },
];

const nothing = (): void => {};

/** No boxes on the page, as jsdom lays out nothing. */
const noRects = () => Object.assign([], { item: () => null });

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

afterEach(() => {
  now.view?.destroy();
  now.view = undefined;
  document.body.replaceChildren();
  for (const { title, body } of notices()) withdraw(title, body);
});

/**
 * `yy` on new line `line` of `src/a.ts`, with a count or not, and with `unloaded` files selected too:
 * what's copied, and what's said.
 */
async function yank(line: number, count?: number, unloaded?: number) {
  const bridge = installBridge({ 'tab.copy': () => undefined });
  const view = createDiffView(
    document.body,
    { files, layout: 'inline', vimKeys: [], nonce: 'n' },
    {
      cursor: nothing,
      mode: nothing,
      file: nothing,
      jumped: nothing,
      load: nothing,
      menu: nothing,
    },
  );
  now.view = view;
  view.setDiff('a', diffText(`${old.join('\n')}\n`, `${changed.join('\n')}\n`));
  view.reveal({ kind: 'line', at: { file: 'a', side: 'new', line } });
  const target = isKeySource(view) ? view.keyState().target : undefined;
  if (target?.kind !== 'line') throw new Error('The cursor is on no line.');
  const command = feature.commands?.find((each) => each.id === 'diff.copyLines');
  void command?.handler?.run({ ...target, unloaded }, count);
  await vi.waitFor(() => expect(notices()).not.toEqual([]));
  return {
    copied: bridge.calls.map(([channel, input]) => [channel, Reflect.get(Object(input), 'text')]),
    said: notices().map(({ title }) => title),
  };
}

test.each([
  { name: 'the cursor’s line', at: [3], copied: 'a 3, changed', said: 'Copied lines' },
  { name: 'as many as a count says', at: [4, 2], copied: 'a 4\na 5', said: 'Copied lines' },
  { name: 'a blank line, as its line break', at: [2], copied: '\n', said: 'Copied lines' },
  {
    name: 'a blank line with the next',
    at: [2, 2],
    copied: '\na 3, changed',
    said: 'Copied lines',
  },
  {
    name: 'what’s loaded of them, saying how many aren’t',
    at: [4, 4, 1],
    copied: 'a 4\na 5',
    said: 'Copied without 2 lines and 1 file that aren’t loaded',
  },
] as const)('`yy` copies $name', async ({ at: [line, count, unloaded], copied, said }) => {
  expect(await yank(line, count, unloaded)).toEqual({
    copied: [['tab.copy', copied]],
    said: [said],
  });
});

test('`yy` on lines of which none is loaded copies nothing, and says why', async () => {
  expect(await yank(6)).toEqual({ copied: [], said: ['These lines aren’t loaded'] });
});

interface Yanked {
  name: string;
  /** Whole lines by default. */
  kind?: Yank['kind'];
  yanked: string;
  /** What's copied, where that's something else. */
  copied?: string;
  /** How many of the lines asked for aren't loaded, and whether that's all of them. */
  missing?: number;
  none?: boolean;
  said: string;
}

test.each<Yanked>([
  { name: 'part of a line', kind: 'text', yanked: 'const ', said: 'Copied text' },
  { name: 'whole lines', yanked: 'a 4\na 5', said: 'Copied lines' },
  { name: 'a blank line', yanked: '', copied: '\n', said: 'Copied lines' },
  { name: 'a file’s header', kind: 'path', yanked: 'src/a.ts', said: 'Copied path' },
  { name: 'two headers', kind: 'paths', yanked: 'src/a.ts\nbig.json', said: 'Copied paths' },
  {
    name: 'lines that aren’t all loaded',
    yanked: 'a 5',
    missing: 1,
    said: 'Copied without 1 line that isn’t loaded',
  },
  {
    name: 'none that’s loaded',
    yanked: '',
    missing: 2,
    none: true,
    said: 'These lines aren’t loaded',
  },
])(
  'a yank of $name says "$said"',
  async ({ kind = 'lines', yanked, copied = yanked, missing = 0, none = false, said }) => {
    const bridge = installBridge({ 'tab.copy': () => undefined });
    await copyYank({ kind, text: yanked, without: { lines: missing, files: 0, none } });
    expect(bridge.calls).toEqual(none ? [] : [['tab.copy', { text: copied }]]);
    expect(notices().map(({ title }) => title)).toEqual([said]);
  },
);
