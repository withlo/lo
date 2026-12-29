// @vitest-environment jsdom
// Lo's keys don't depend on Vim. With Vim keys off, as Lo starts, every command with a key still
// runs from that key wherever it's declared to; the only keys that go are Vim's own. A command
// added with a key that only Vim's modes could reach fails here.

import { diffText } from '@lo/diff';
import { createDiffView, type DiffView, type FindKey, plainKeys } from '@lo/ui/code';
import {
  Bindings,
  codeScopes,
  declaredBindings,
  isKeySource,
  isOwned,
  listen,
  listOf,
  Registry,
  type Command,
  type Focus,
  type Mode,
  type System,
  type TargetKind,
} from '@lo/ui/commands';
import { beforeAll, describe, expect, test } from 'vitest';

import { featureCommands } from '../../../window/features.ts';

const commands = featureCommands();

/**
 * Vim's own keys that a code view runs itself with Vim keys off, by their commands, with what they
 * do from line 3 of 5: the line they go to, the file's header above the first for `top`, or what
 * they ask of the find bar.
 */
const PLAIN: Readonly<Record<string, readonly [keys: string, does: number | 'top' | FindKey]>> = {
  'diff.down': [plainKeys.down, 4],
  'diff.up': [plainKeys.up, 2],
  'diff.top': [plainKeys.top, 'top'],
  'diff.bottom': [plainKeys.bottom, 5],
  'diff.search': [plainKeys.search, 'open'],
  'diff.nextMatch': [plainKeys.nextMatch, 'next'],
  'diff.previousMatch': [plainKeys.previousMatch, 'previous'],
};

/** Vim's own keys with nothing to do without Vim: lines are selected with Shift, or by dragging,
 * and copied by `⌘C` or `yy`, and a box has no mode to leave. */
const VIM_ONLY = ['comments.leaveInsert', 'diff.select', 'diff.yank'];

const isCode = (scope: string): boolean => (codeScopes as readonly string[]).includes(scope);

/**
 * Where `command` should run with Vim keys off, in `scope`: a code view with no Vim is in normal
 * mode to Lo's keys, or in visual mode while lines are selected, and a comment box is typed in.
 * The key acts on what the command is for, if it's for one (`when.on`), and on nothing else.
 */
function places(command: Command, scope: string): Focus[] {
  const on = (kind: TargetKind | 'card') => kind === command.when?.on;
  if (!isCode(scope)) return [{ scope, text: false, on }];
  const plain: Mode[] = scope === 'box' ? ['insert'] : ['normal', 'visual'];
  const asked = listOf(command.when?.mode);
  return plain
    .filter((mode) => asked.length === 0 || asked.includes(mode))
    .map((mode) => ({ scope, text: false, view: { mode, pending: false, plain: true }, on }));
}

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

/** Where the cursor is in `view`, on a file of 5 lines: its line, or `top`, the file's header. */
function cursorIn(view: DiffView): number | 'top' | undefined {
  const target = isKeySource(view) ? view.keyState().target : undefined;
  if (target?.kind === 'header') return 'top';
  return target?.kind === 'line' && 'line' in target.at ? target.at.line : undefined;
}

/**
 * What `keys` do in the diff from its file's line 3, pressed one after another with Vim keys off and
 * every one of the app's commands there to take them first.
 */
function pressed(system: System, keys: string): number | 'top' | FindKey | undefined {
  const lines = Array.from({ length: 5 }, (_, at) => `line ${at + 1}`);
  let found: FindKey | undefined;
  const view = createDiffView(
    document.body,
    {
      files: [
        {
          id: 'a',
          path: 'src/a.ts',
          change: 'added',
          lines: { old: [], new: lines },
          header: { additions: 5, deletions: 0 },
        },
      ],
      layout: 'split',
      vimKeys: [],
      nonce: 'n',
    },
    {
      cursor: nothing,
      mode: nothing,
      file: nothing,
      jumped: nothing,
      load: nothing,
      menu: nothing,
      find: (key) => void (found = key),
    },
  );
  const stop = listen(window, new Registry({ system, commands }));
  view.setDiff('a', diffText(undefined, lines.join('\n')));
  view.reveal({ kind: 'line', at: { file: 'a', side: 'new', line: 3 } });
  const code = document.querySelector<HTMLElement>('.cm-content[aria-label="After"]')!;
  code.tabIndex = 0;
  code.focus();
  expect(cursorIn(view)).toBe(3);
  for (const key of keys.split(' ')) {
    code.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  }
  const does = found ?? cursorIn(view);
  stop();
  view.destroy();
  document.body.replaceChildren();
  return does;
}

describe.each(['mac', 'linux'] as const)('with Vim keys off, on %s', (system: System) => {
  const declared = declaredBindings(commands, system);
  const bindings = new Bindings(system, declared);

  test('every key of Lo’s runs its command wherever the command is declared', () => {
    const lost: string[] = [];
    let checked = 0;
    for (const { command, strokes } of declared) {
      if (isOwned(command)) continue;
      const named = listOf(command.when?.scope);
      // One for anywhere is tried where there's no code, and in each view of code it's not kept
      // from. (Not in a box, which is typed in, whatever keys are on.)
      const scopes = named.length === 0 ? ['tab', 'diff', 'file', 'peek'] : named;
      for (const scope of scopes) {
        if (command.when?.except?.includes(scope)) continue;
        const runs = places(command, scope).some((focus) => {
          const found = bindings.find(strokes, focus).command;
          // A view's own command on the same key comes first, as it does with Vim keys on.
          return found === command || (named.length === 0 && found?.when?.scope !== undefined);
        });
        if (!runs) lost.push(`${command.id} in ${scope}`);
        checked += isCode(scope) ? 1 : 0;
      }
    }
    expect(lost).toEqual([]);
    expect(checked).toBeGreaterThan(50);
  });

  test('the keys documented as Vim’s own are the code view’s plain keys, but Vim’s alone', () => {
    const own = commands.filter((command) => command.vim === 'own');
    expect(own.map((command) => command.id).toSorted()).toEqual(
      [...Object.keys(PLAIN), ...VIM_ONLY].toSorted(),
    );
    const does = Object.fromEntries(
      own
        .filter((command) => command.id in PLAIN)
        .map(({ id, keys: [keys] }) => {
          if (typeof keys !== 'string')
            throw new Error(`${id}'s keys aren't the same on each system.`);
          return [id, [keys, pressed(system, keys)]];
        }),
    );
    expect(does).toEqual(PLAIN);
  });
});
