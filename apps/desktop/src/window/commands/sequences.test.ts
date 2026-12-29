// Two keys pressed one after another, everywhere: every first key of a sequence of Lo's, then every
// key there is, in each scope of the window, with Vim keys off and on. They run the command bound to
// both there, or none at all, however long the pause between them: never what the second runs
// alone, as `x` resolves a thread and `e` marks a file viewed. In a code view with Vim, Vim gets
// both, and only Vim; anywhere else the reader is told where they work, or that they don't.

import {
  commandsOf,
  engineScopes,
  isOwned,
  keyLabels,
  listOf,
  noSequence,
  parseKeys,
  Registry,
  scopesOf,
  systemStrokes,
  vimKeys,
  type Command,
  type Declarations,
  type KeySource,
  type Mode,
  type Stroke,
} from '@lo/ui/commands';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { checkDeclarations } from './declarations.ts';

const features = checkDeclarations(
  import.meta.glob<Declarations>('../../features/*/keys.ts', { eager: true, import: 'default' }),
);
const declared = features.flatMap(commandsOf);

/** The keys of `spec` as macOS has them, when it has them. */
function strokesOf(command: Command): (readonly Stroke[])[] {
  if (command.when?.system === 'linux') return [];
  return command.keys.flatMap((spec) => {
    if (typeof spec !== 'string' && spec.on !== 'mac') return [];
    return [systemStrokes(parseKeys(typeof spec === 'string' ? spec : spec.keys), 'mac')];
  });
}

/** Keys as they're typed, and as the status bar shows them: `]f`. */
function written(strokes: readonly Stroke[]): string {
  return keyLabels(strokes, 'mac').join('');
}

/** Every command of two keys, by them. */
const sequences = new Map<string, Command[]>();
for (const command of declared) {
  for (const strokes of strokesOf(command)) {
    if (strokes.length === 1) continue;
    sequences.set(written(strokes), [...(sequences.get(written(strokes)) ?? []), command]);
  }
}
const firsts = [...new Set([...sequences.keys()].map((keys) => keys[0]!))];
const named = ['enter', 'tab', 'space', 'backspace', 'up', 'down', 'left', 'right', 'home', 'end'];
/** Every key that types, and those lists and code move by. */
const seconds = [
  ...Array.from({ length: 0x7e - 0x20 }, (_, at) => String.fromCodePoint(0x21 + at)),
  ...named,
].map((key) => systemStrokes(parseKeys(key), 'mac')[0]!);

/** Somewhere a key can be pressed: a scope, and for a code view, whether it has Vim and its mode. */
interface Spot {
  readonly name: string;
  readonly scope: string;
  readonly view?: { readonly plain: boolean; readonly mode: Mode };
}

const codeViews = ['diff', 'file'];
const modes = ['normal', 'visual'] as const;
const spots: Spot[] = [
  ...scopesOf(features)
    // A menu's and a palette's keys are their own, and a comment box is typed in without Vim.
    .filter((scope) => !['menu', 'palette', 'finder', 'find', 'box'].includes(scope))
    .filter((scope) => !codeViews.includes(scope))
    .map((scope) => ({ name: scope, scope })),
  ...codeViews.flatMap((scope) =>
    modes.map((mode) => ({
      name: `${scope}, ${mode}, Vim keys off`,
      scope,
      view: { plain: true, mode },
    })),
  ),
  ...[...codeViews, 'box'].flatMap((scope) =>
    modes.map((mode) => ({
      name: `${scope}, ${mode}, Vim keys on`,
      scope,
      view: { plain: false, mode },
    })),
  ),
];

/** Whether `command` works at `spot`, by what it declares. */
function worksAt(command: Command, { scope, view }: Spot): boolean {
  const { when } = command;
  if (when?.scope !== undefined && !listOf(when.scope).includes(scope)) return false;
  // One for what's under the cursor, or on the row, alone: nothing here is.
  if (when?.except?.includes(scope) || when?.on !== undefined) return false;
  return !view || when?.mode === undefined || listOf(when.mode).includes(view.mode);
}

const ran: string[] = [];
const toVim: string[] = [];
const said: string[] = [];
const registry = new Registry({
  system: 'mac',
  commands: declared.map((command) =>
    isOwned(command) ? command : { ...command, handler: { run: () => undefined } },
  ),
  // Asked for, whatever comes of it: what it acts on isn't there to run it on.
  onAsked: ({ id }) => ran.push(id),
  onNoSequence: (strokes, scope, within) => said.push(noSequence(registry, strokes, scope, within)),
});

/** The first keys Vim itself waits after, in each mode, as a code view's own tests find. */
const vimWaits = { normal: '[]dgyz', visual: '[]gz', insert: '' };

/** A code view at `spot`, with a line of its diff to act on, and what Vim holds, if it has Vim. */
function viewAt({ view }: Spot): KeySource | undefined {
  return (
    view && {
      keyState: () => ({
        ...view,
        pending: !view.plain && toVim.length === 1 && vimWaits[view.mode].includes(toVim[0]!),
        target: { kind: 'line', at: { file: 'f0', side: 'new', line: 1 } },
      }),
      passKeys: (keys) => toVim.push(...keys),
      clearPending: () => undefined,
      setVimKeys: () => undefined,
    }
  );
}

/** Presses `first`, waits `pause` ms and presses `second` at `spot`: what came of them. */
function press(spot: Spot, source: KeySource | undefined, keys: readonly Stroke[], pause: number) {
  for (const list of [ran, toVim, said]) list.length = 0;
  const place = { scope: { name: spot.scope, element: undefined, source }, text: undefined };
  const handled = keys.map((stroke, at) => {
    if (at > 0) vi.advanceTimersByTime(pause);
    const { kind } = registry.handle({ strokes: [stroke], repeat: false, composing: false }, place);
    // The listener lets it through to what has the keyboard, the code view's Vim there.
    if (kind === 'pass') toVim.push(vimKeys([stroke]));
    return kind;
  });
  registry.drop();
  return { ran: [...ran], toVim: toVim.join(''), said: [...said], handled };
}

/** What the reader is told of `keys` pressed at the spot named `name`. */
function saidAt(name: string, keys: string): string | undefined {
  const spot = spots.find((each) => each.name === name)!;
  return press(spot, viewAt(spot), systemStrokes(parseKeys(keys), 'mac'), 10).said[0];
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** What each key that searches runs at the spot named `name`, or itself, where it's the code's own. */
function searchesAt(name: string): string[] {
  const spot = spots.find((each) => each.name === name)!;
  const source = viewAt(spot);
  return ['/', 'n', 'N', 'cmd+f'].map((key) => {
    const came = press(spot, source, systemStrokes(parseKeys(key), 'mac'), 10);
    return came.ran[0] ?? came.toVim;
  });
}

test('`/`, `n` and `N` search around the code as `⌘F` does, and are its own in it', () => {
  const everywhere = ['find.slash', 'find.nextAgain', 'find.previousAgain', 'find.open'];
  const around = ['tree', 'stack', 'threads', 'thread', 'references', 'timeline', 'overview'];
  for (const name of around) {
    expect([name, ...searchesAt(name)]).toEqual([name, ...everywhere]);
  }
  for (const vim of ['on', 'off']) {
    expect(searchesAt(`diff, normal, Vim keys ${vim}`)).toEqual(['/', 'n', 'N', 'find.open']);
  }
  expect(searchesAt('recent')[0]).toBe('open.filter');
});

describe('two keys, where they’re no command', () => {
  test('are looked for from every first key there is', () => {
    expect(firsts.toSorted()).toEqual(['[', ']', 'd', 'g', 'y', 'z']);
    expect(spots.map(({ scope }) => scope)).toEqual(
      expect.arrayContaining(['tree', 'threads', 'thread', 'timeline', 'overview', 'merge']),
    );
    expect(engineScopes).toContain('window');
  });

  test.each(spots.map((spot) => [spot.name, spot] as const))('run nothing: %s', (_name, spot) => {
    const source = viewAt(spot);
    const vims = spot.view?.plain === false;
    const wrong: string[] = [];
    for (const first of firsts.map((key) => systemStrokes(parseKeys(key), 'mac')[0]!)) {
      for (const second of seconds) {
        const keys = [first, second];
        const here = (sequences.get(written(keys)) ?? []).filter((each) => worksAt(each, spot));
        for (const pause of [10, 5_000]) {
          const came = press(spot, source, keys, pause);
          // Vim runs `d` and `y` as they're pressed on a selection: what follows is pressed alone.
          const alone = came.handled[0] === 'pass' && !vimWaits[spot.view!.mode].includes(first.id);
          if (alone) continue;
          // With Vim, a motion is Vim's to run.
          const mine = here.filter(({ vim }) => vim !== 'own' && !(vims && vim === 'motion'));
          const both = came.toVim === vimKeys(keys);
          const ok =
            mine.length > 0
              ? came.ran.length === 1 && mine.some(({ id }) => came.ran[0] === id)
              : came.ran.length === 0 &&
                (vims || here.length > 0
                  ? both && came.said.length === 0
                  : came.toVim === '' && came.said.length === 1);
          if (!ok) wrong.push(`${written(keys)} after ${pause} ms: ${JSON.stringify(came)}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  test('say where they’d work, or that they’re no shortcut', () => {
    expect(saidAt('threads', '] x')).toBe('`]x` isn’t a shortcut');
    expect(saidAt('diff, normal, Vim keys off', 'g e')).toBe('`ge` isn’t a shortcut');
    expect(saidAt('tree', '] f')).toBe('`]f` works in the diff');
    expect(saidAt('tree', 'g d')).toBe('`gd` works in code');
    expect(saidAt('timeline', 'y p')).toBe('`yp` works in code and the files');
    expect(saidAt('tree', '] t')).toBe('`]t` works in the diff and the merge panel');
    expect(saidAt('file, normal, Vim keys off', '] f')).toBe('`]f` works in the diff');
    expect(saidAt('diff, normal, Vim keys off', '] n')).toBe('`]n` works in the timeline');
    expect(saidAt('diff, visual, Vim keys off', 'g i')).toBe('`gi` works with nothing selected');
    expect(saidAt('dialog', 'g 1')).toBe('`g1` doesn’t work here');
  });
});
