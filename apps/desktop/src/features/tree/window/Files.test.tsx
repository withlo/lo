// @vitest-environment jsdom
import { ROW_HEIGHT } from '@lo/ui';
import { findScope, NO_TARGET, scopeTarget } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

import { createRegistry, registry } from '../../../window/commands/registry.ts';
import type * as RevisionsShared from '../../revisions/window/shared.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import type { Changed, TreeState } from '../contract.ts';
import {
  closeRow,
  markable,
  markViewed,
  move,
  openRow,
  setAll,
  show,
  showable,
} from './actions.ts';
import { Files } from './Files.tsx';
import feature from './index.ts';
import { fileOrder, followFile, holdTree, onShowFile } from './shared.ts';
import {
  choices,
  focus,
  onScreen,
  place,
  reveal,
  setOpen,
  showState,
  shown,
  states,
} from './store.ts';

// The tab on screen, for the keys that act on it; the tab feature isn't loaded.
const screen = vi.hoisted(() => ({ tab: undefined as unknown }));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => screen.tab,
}));

// `tree.mode`, as Settings has it: every tab's.
const setting = vi.hoisted(() => ({ mode: 'tree', heard: new Set<() => void>() }));
vi.mock('../../settings/window/shared.ts', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    settingNow: () => setting.mode,
    useSetting: () =>
      useSyncExternalStore(
        (listener: () => void) => {
          setting.heard.add(listener);
          return () => setting.heard.delete(listener);
        },
        () => setting.mode,
      ),
    changeSetting: (_setting: unknown, value: string) => {
      setting.mode = value;
      for (const listener of setting.heard) listener();
      return Promise.resolve(true);
    },
    settingRow: () => ({}),
  };
});

/** Lists every tab's files in `mode`, as `t` or Settings does. */
function listIn(mode: 'tree' | 'review'): void {
  act(() => {
    setting.mode = mode;
    for (const listener of setting.heard) listener();
  });
}

// What the panel says to main of its being drawn; anything else it asks fails, as with no main.
const said = vi.hoisted(() => [] as unknown[]);
vi.mock('./main.ts', async () => {
  const { client } = await import('../../../window/ipc.ts');
  const { contract } = await import('../contract.ts');
  const connected = client(contract, {
    invoke: (channel, input) => {
      if (channel !== 'tree.shown') return Promise.reject(new Error('no main here'));
      said.push(input);
      return Promise.resolve({ ok: true, value: undefined });
    },
    subscribe: () => () => {},
  });
  return { main: () => connected };
});

// The viewed marks, as `e` reads and toggles them, by path, and the last one there was for it to give.
const marks = vi.hoisted(() => new Set<string>());
const last = vi.hoisted(() => ({ path: undefined as string | undefined }));
vi.mock('../../revisions/window/shared.ts', async (original) => ({
  ...(await original<typeof RevisionsShared>()),
  toggleViewed: (_tab: string, file: { path: { text: string } }) => {
    if (marks.delete(file.path.text)) return { kind: 'clearing' };
    marks.add(file.path.text);
    return { kind: 'marking' };
  },
  passedOver: (_marks: unknown, path: { text: string }) => marks.has(path.text),
  markedByKey: (_tab: string, path: { text: string }, ends: boolean) => {
    last.path = ends ? path.text : undefined;
  },
  oneTooMany: (_tab: string, { path }: { path: { text: string } }) => last.path === path.text,
}));

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  createRegistry(feature.commands, 'mac');
});

const TAB: PullTab = { id: 't1', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 80 };

const change = (text: string, how: Changed['change'], previous?: string): Changed => ({
  path: { text },
  change: how,
  previous: previous === undefined ? null : { text: previous },
  generated: text === 'pnpm-lock.yaml' ? 'lockfile' : null,
});

/** #80's tree, as the local copy has it. */
const LOCAL: TreeState = {
  id: TAB.id,
  at: '57cc4a6dadfa23849df45e1084fd4869401bec53',
  listing: {
    kind: 'whole',
    entries: [
      'README.md',
      'assets/mark.png',
      'data/numbers.txt',
      'pnpm-lock.yaml',
      'src/format.ts',
      'src/parser.ts',
      'src/text/wrap.ts',
      'docs/guide/intro.md',
    ].map((text) => ({ path: { text }, kind: 'file' })),
  },
  from: 'local',
  changes: [
    change('assets/mark.png', 'modified'),
    change('data/numbers.txt', 'added'),
    change('pnpm-lock.yaml', 'modified'),
    change('src/format.ts', 'modified'),
    change('src/legacy.ts', 'deleted'),
    change('src/parser.ts', 'renamed', 'src/parse.ts'),
    change('src/text/wrap.ts', 'added'),
  ],
  changesFrom: 'local',
  partial: false,
  problem: null,
  omitted: 0,
  compared: null,
  start: null,
};

afterEach(() => {
  for (const store of [states, focus, onScreen, place, reveal]) store.set(TAB.id, undefined);
  choices.set(TAB.id, { changedOnly: false, opened: new Set(), closed: new Set() });
  setting.mode = 'tree';
});

/** Runs command `id` as its key does, with the count typed before it, if any. */
function run(id: string, count?: number): void {
  act(() => {
    registry().run(id, NO_TARGET, count);
  });
}

/** `e` on the file `file`, by its key. */
function pressE(file: string): void {
  act(() => {
    registry().run('tree.markViewed', { kind: 'file', file }, undefined, true);
  });
}

/** The panel for #80's tab, showing `state`. */
function render(state: TreeState = LOCAL) {
  act(() => showState(state));
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onRow = vi.fn<(tab: string, key: string, twisty: boolean) => void>();
  act(() => root.render(<Files tab={TAB} onRow={onRow} />));
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
  });
  const row = (key: string) => container.querySelector(`[data-key="${CSS.escape(key)}"]`);
  return { container, row, onRow };
}

describe('the files panel', () => {
  it('draws the tree with its marks: changes, a rename’s old name, a closed folder’s count, generated files', () => {
    const { container, row } = render();
    expect(container.querySelector('[role="tree"]')?.getAttribute('data-lo-scope')).toBe('tree');
    expect(row('src')?.getAttribute('aria-expanded')).toBe('true');
    expect(row('docs/guide')?.textContent).toBe('docs/guide');
    expect(row('docs/guide')?.getAttribute('aria-expanded')).toBe('false');
    expect(row('src/parser.ts')?.textContent).toContain('← parse.ts');
    expect(row('src/parser.ts')?.textContent).toContain('R');
    expect(row('src/legacy.ts')?.textContent).toContain('D');
    expect(row('pnpm-lock.yaml')?.textContent).toContain('gen');
    // README.md doesn't change: it's dimmed, with no mark.
    expect(row('README.md')?.className).toContain('text-fg-dim');
    act(() => setAll(TAB.id, false));
    expect(row('src')?.textContent).toContain('4');
  });

  it('goes on with the files it listed while the diff holds its view, its keys and marks too, and changes with it', () => {
    const { container, row, onRow } = render();
    const tree = () => container.querySelector('[role="tree"]');
    act(() => holdTree(TAB.id, true));
    onTestFinished(() => act(() => holdTree(TAB.id, false)));
    // The next comparison is still being worked out: main lists no changes yet.
    act(() => showState({ ...LOCAL, changes: null, compared: null }));
    expect(tree()?.hasAttribute('inert')).toBe(false);
    expect(tree()?.getAttribute('aria-busy')).toBe('true');
    expect(row('src/parser.ts')?.textContent).toContain('R');
    expect(fileOrder(TAB.id)).toContain('src/parser.ts');
    // A folder closes, a row is clicked and `e` marks it, as with nothing on its way.
    act(() => setOpen(TAB.id, 'src', false));
    expect(row('src/parser.ts')).toBeNull();
    act(() => setOpen(TAB.id, 'src', true));
    act(() => {
      row('src/parser.ts')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onRow).toHaveBeenLastCalledWith(TAB.id, 'src/parser.ts', false);
    expect(markable(TAB.id, 'src/parser.ts')).toBe(true);
    act(() => showState({ ...LOCAL, compared: [change('src/parser.ts', 'modified')] }));
    expect(row('src/parser.ts')?.hasAttribute('data-hit')).toBe(false);
    act(() => holdTree(TAB.id, false));
    expect(tree()?.hasAttribute('aria-busy')).toBe(false);
    expect(row('src/parser.ts')?.getAttribute('data-hit')).not.toBeNull();
  });

  it('keeps the file it marks in view as the next files come in, in the frame they do', () => {
    onScreen.set(TAB.id, 'src/parser.ts');
    // Ten rows show.
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(10 * ROW_HEIGHT);
    onTestFinished(() => void vi.restoreAllMocks());
    const { container, row } = render();
    const at = () => container.querySelector('[role="tree"]')!.scrollTop;
    const was = at();
    act(() => holdTree(TAB.id, true));
    onTestFinished(() => act(() => holdTree(TAB.id, false)));
    // The push deletes a file listed above it.
    act(() =>
      showState({ ...LOCAL, changes: [change('data/a.txt', 'deleted'), ...LOCAL.changes!] }),
    );
    expect(at()).toBe(was);
    act(() => holdTree(TAB.id, false));
    expect(row('data/a.txt')).not.toBeNull();
    expect(row('src/parser.ts')?.getAttribute('aria-current')).toBe('true');
    expect(at()).toBeGreaterThan(was);
  });

  it('says why only the changed files show', () => {
    const { container } = render({
      ...LOCAL,
      listing: { kind: 'changed', why: { kind: 'truncated' } },
      partial: true,
    });
    expect(container.querySelector('[role="note"]')?.textContent).toBe(
      'Unchanged files aren’t listedGitHub lists only part of this repo.First 3,000 changed files shown',
    );
    expect(container.querySelector('[data-key="README.md"]')).toBeNull();
  });

  it('says a stack’s layer shows the first 300 of its changed files, as GitHub compares no more', () => {
    const { container } = render({ ...LOCAL, partial: true, start: 'a'.repeat(40) });
    expect(container.querySelector('[role="note"]')?.textContent).toBe(
      'First 300 changed files shown',
    );
  });

  it('tells main while it’s drawn, so the files it lists are read soon only then', () => {
    said.length = 0;
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    act(() => root.render(<Files tab={TAB} onRow={vi.fn<() => void>()} />));
    expect(said).toEqual([{ id: TAB.id, shown: true }]);
    // The panel closed, as ⌘\ does.
    act(() => root.unmount());
    container.remove();
    expect(said).toEqual([
      { id: TAB.id, shown: true },
      { id: TAB.id, shown: false },
    ]);
  });
});

describe('a click', () => {
  it('makes the row clicked the keyboard’s, in the tree, a file’s or a folder’s', () => {
    const { container, row, onRow } = render();
    const tree = container.querySelector<HTMLElement>('[role="tree"]');
    const elsewhere = document.body.appendChild(document.createElement('button'));
    onTestFinished(() => elsewhere.remove());
    for (const key of ['src/format.ts', 'src']) {
      elsewhere.focus();
      // A click with no press before it, as a screen reader's, which focuses nothing itself.
      act(() => {
        row(key)?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      expect(focus.get(TAB.id)).toBe(key);
      expect(document.activeElement).toBe(tree);
      expect(tree?.getAttribute('aria-activedescendant')).toBe(row(key)?.id);
      expect(onRow).toHaveBeenLastCalledWith(TAB.id, key, false);
    }
  });
});

describe('following the diff', () => {
  it('marks the file the diff says is on screen, through the stand-in the diff will be', () => {
    const { row } = render();
    act(() => followFile(TAB.id, 'src/parser.ts'));
    expect(row('src/parser.ts')?.getAttribute('aria-current')).toBe('true');
    act(() => followFile(TAB.id, 'data/numbers.txt'));
    expect(row('src/parser.ts')?.getAttribute('aria-current')).toBeNull();
    expect(row('data/numbers.txt')?.getAttribute('aria-current')).toBe('true');
  });

  it('marks the file the tab was left on and scrolls to it, on a view that shows none', () => {
    // As the tab brings it back after a restart.
    onScreen.set(TAB.id, 'src/parser.ts');
    const { container, row } = render();
    expect(row('src/parser.ts')?.getAttribute('aria-current')).toBe('true');
    expect(container.querySelector('[role="tree"]')?.scrollTop).toBeGreaterThan(0);
  });

  it('asks the diff to show a changed file, and refuses while no diff can', () => {
    render();
    expect(showable(TAB.id, 'src/format.ts')).toBe('The diff isn’t open');
    expect(showable(TAB.id, 'README.md')).toBe('Whole files can’t open in this tab');
    const diff = vi.fn<(tab: string, file: string) => void>();
    const stop = onShowFile('diff', diff);
    onTestFinished(stop);
    expect(showable(TAB.id, 'src/format.ts')).toBe(true);
    act(() => show(TAB.id, 'src/format.ts'));
    const path = { text: 'src/format.ts' };
    expect(diff).toHaveBeenCalledWith(TAB.id, 'src/format.ts', path, false);
    expect(focus.get(TAB.id)).toBe('src/format.ts');
  });

  it('gives the diff the changed files in the panel’s order, which the mode changes', () => {
    render();
    expect(fileOrder(TAB.id)).toEqual([
      'assets/mark.png',
      'data/numbers.txt',
      'src/text/wrap.ts',
      'src/format.ts',
      'src/legacy.ts',
      'src/parser.ts',
      'pnpm-lock.yaml',
    ]);
    listIn('review');
    expect(fileOrder(TAB.id).at(-1)).toBe('pnpm-lock.yaml');
    expect(fileOrder(TAB.id)[0]).toBe('assets/mark.png');
  });
});

describe('the tree’s keys', () => {
  it('bring back the row they’re for, scrolled out of sight, and the next acts', () => {
    const { container, row } = render();
    const tree = container.querySelector<HTMLElement>('[role="tree"]')!;
    Object.defineProperty(tree, 'clientHeight', { value: ROW_HEIGHT * 3 });
    screen.tab = TAB;
    marks.clear();
    onTestFinished(() => {
      screen.tab = undefined;
      marks.clear();
    });
    const press = (id: string) =>
      act(() => {
        registry().run(id, scopeTarget(findScope(tree)), undefined, true);
      });
    act(() => focus.set(TAB.id, 'assets/mark.png'));
    tree.scrollTop = ROW_HEIGHT * 5;
    press('tree.markViewed');
    expect(tree.scrollTop).toBe(ROW_HEIGHT);
    expect(marks.size).toBe(0);
    press('tree.markViewed');
    expect([...marks]).toEqual(['assets/mark.png']);
    // A folder, as `⏎`, `h` and `l` open and close it.
    act(() => focus.set(TAB.id, 'assets'));
    for (const [key, open] of [
      ['tree.show', 'false'],
      ['tree.open', 'true'],
      ['tree.close', 'false'],
    ] as const) {
      const was = row('assets')?.getAttribute('aria-expanded');
      tree.scrollTop = ROW_HEIGHT * 5;
      press(key);
      expect(tree.scrollTop).toBe(0);
      expect(row('assets')?.getAttribute('aria-expanded')).toBe(was);
      press(key);
      expect(row('assets')?.getAttribute('aria-expanded')).toBe(open);
    }
    // One that moves goes on from the row, wherever it is.
    tree.scrollTop = ROW_HEIGHT * 5;
    press('tree.down');
    expect(focus.get(TAB.id)).not.toBe('assets');
  });

  it('go to the code of the file the keyboard is on, as `→` there does, and say why they can’t', () => {
    const { container } = render();
    screen.tab = TAB;
    const whole = vi.fn<(tab: string, file: string, path: unknown, enters: boolean) => void>();
    const stop = onShowFile('whole', whole);
    onTestFinished(() => {
      screen.tab = undefined;
      stop();
    });
    const tree = container.querySelector<HTMLElement>('[role="tree"]')!;
    const right = (file: string) => {
      act(() => focus.set(TAB.id, file));
      return registry().run('tree.enter', scopeTarget(findScope(tree)), undefined, true);
    };
    act(() => expect(right('README.md')).toBe(true));
    expect(whole.mock.calls).toEqual([[TAB.id, 'README.md', { text: 'README.md' }, true]]);
    expect(right('src/format.ts')).toBe('The diff isn’t open');
  });

  it('move down and up past the ends’ edges, open and close folders, and go to a row’s folder', () => {
    render();
    act(() => move(TAB.id, 1));
    expect(focus.get(TAB.id)).toBe('assets');
    act(() => closeRow(TAB.id));
    expect(choices.get(TAB.id).closed.has('assets')).toBe(true);
    act(() => openRow(TAB.id));
    expect(choices.get(TAB.id).opened.has('assets')).toBe(true);
    // On an open folder, `l` goes into it, and `h` back out.
    act(() => openRow(TAB.id));
    expect(focus.get(TAB.id)).toBe('assets/mark.png');
    act(() => closeRow(TAB.id));
    expect(focus.get(TAB.id)).toBe('assets');
    act(() => move(TAB.id, -1));
    expect(focus.get(TAB.id)).toBe('assets');
  });

  it('move by a count, to the first and last rows, and a page at a time', () => {
    render();
    screen.tab = TAB;
    onTestFinished(() => {
      screen.tab = undefined;
    });
    const rows = (shown.get(TAB.id)?.rows ?? []).filter((row) => row.kind !== 'group');
    const keyAt = (index: number) => rows.at(index)?.key;
    run('tree.down', 3);
    expect(focus.get(TAB.id)).toBe(keyAt(2));
    run('tree.bottom');
    expect(focus.get(TAB.id)).toBe(keyAt(-1));
    run('tree.up', 2);
    expect(focus.get(TAB.id)).toBe(keyAt(-3));
    run('tree.down', 99);
    expect(focus.get(TAB.id)).toBe(keyAt(-1));
    run('tree.top');
    expect(focus.get(TAB.id)).toBe(keyAt(0));
    // jsdom lays nothing out, so a page is a row.
    run('tree.pageDown');
    expect(focus.get(TAB.id)).toBe(keyAt(1));
    run('tree.pageUp');
    expect(focus.get(TAB.id)).toBe(keyAt(0));
  });

  it('⏎ on a folder opens it, or closes an open one, as a click does', () => {
    const { row } = render();
    screen.tab = TAB;
    onTestFinished(() => {
      screen.tab = undefined;
    });
    act(() => focus.set(TAB.id, 'src'));
    run('tree.show');
    expect(row('src')?.getAttribute('aria-expanded')).toBe('false');
    run('tree.show');
    expect(row('src')?.getAttribute('aria-expanded')).toBe('true');
    expect(focus.get(TAB.id)).toBe('src');
  });

  it('e marks a file or clears its mark, and with a count, even 1e, only marks', () => {
    render();
    marks.clear();
    marks.add('src/format.ts');
    onTestFinished(() => marks.clear());
    act(() => markViewed(TAB.id, 'src/format.ts', 1));
    expect(marks.has('src/format.ts')).toBe(true);
    expect(marks.size).toBe(2);
    act(() => markViewed(TAB.id, 'src/format.ts'));
    expect(marks.has('src/format.ts')).toBe(false);
  });

  it('e once too often after the last file does nothing', () => {
    render();
    for (const { path } of LOCAL.changes ?? []) marks.add(path.text);
    onTestFinished(() => marks.clear());
    marks.delete('src/format.ts');
    screen.tab = TAB;
    onTestFinished(() => {
      screen.tab = undefined;
    });
    pressE('src/format.ts');
    pressE('src/format.ts');
    expect(marks.has('src/format.ts')).toBe(true);
    // On another file it clears its mark, as ever.
    pressE('src/parser.ts');
    expect(marks.has('src/parser.ts')).toBe(false);
  });

  it('open and close every folder, the keyboard going to the outermost one', () => {
    const { row } = render();
    act(() => focus.set(TAB.id, 'src/text/wrap.ts'));
    act(() => setAll(TAB.id, false));
    expect(row('src')?.getAttribute('aria-expanded')).toBe('false');
    expect(focus.get(TAB.id)).toBe('src');
    act(() => setAll(TAB.id, true));
    expect(row('docs/guide')?.getAttribute('aria-expanded')).toBe('true');
    expect(row('src/text')?.getAttribute('aria-expanded')).toBe('true');
  });

  it('the file list keeps its selection when the local copy reorders it', () => {
    // GitHub's list, before .gitattributes marked a.pb.go generated.
    const github: TreeState = {
      ...LOCAL,
      listing: { kind: 'changed', why: { kind: 'tooManyBytes' } },
      from: 'github',
      changes: [change('a.pb.go', 'modified'), change('b.rs', 'modified')],
      changesFrom: 'github',
    };
    render(github);
    listIn('review');
    act(() => move(TAB.id, 1));
    expect(focus.get(TAB.id)).toBe('a.pb.go');
    expect(shown.get(TAB.id)?.rows.findIndex((row) => row.key === 'a.pb.go')).toBe(1);
    act(() =>
      showState({
        ...github,
        from: 'local',
        changesFrom: 'local',
        changes: [
          { ...change('a.pb.go', 'modified'), generated: 'attribute' },
          change('b.rs', 'modified'),
        ],
      }),
    );
    // It lists last, in Generated, still the keyboard's.
    expect(focus.get(TAB.id)).toBe('a.pb.go');
    expect(shown.get(TAB.id)?.rows.findIndex((row) => row.key === 'a.pb.go')).toBe(3);
  });
});
