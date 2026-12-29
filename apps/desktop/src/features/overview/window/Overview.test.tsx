// @vitest-environment jsdom
// The overview's view in a window of its own, with main answered by a stand-in bridge and the
// overview checked as the window checks it, in this process: what it draws while the tab opens and
// after, each state, and that a result checked again, or copied, leaves every node on screen as it
// was, its folds open and its focus where it was. Which view the tab opened on, as Settings said,
// what main said of its pull request, and showing another view in the overview's place are stood in
// for, so each test says what the tab opened on and sees when the tab hands over to that view.

import { LOADING_DELAY_MS } from '@lo/ui';
import { commandsOf, findScope, listen, NO_TARGET, scopeTarget } from '@lo/ui/commands';
import { generationOf } from '@lo/ui/markdown';
import { sectionsOf } from '@lo/ui/overview';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

import { IpcError } from '../../../ipc/contract.ts';
import { notice, notices, withdraw } from '../../../window/commands/notices.tsx';
import { createRegistry, here } from '../../../window/commands/registry.ts';
import { Slots } from '../../../window/slots.tsx';
import { installBridge } from '../../../window/test/bridge.ts';
import { HOLD_LIMIT } from '../../revisions/contract.ts';
import tabKeys from '../../tab/keys.ts';
import type { PullView } from '../../tab/contract.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import type { OverviewCommit, OverviewState, SkillState } from '../contract.ts';
import keys from '../keys.ts';
import { checkOverview, parseOverview } from '../background/index.ts';
import settingsKeys from '../../settings/keys.ts';
import stacksKeys from '../../stacks/keys.ts';
import updatesKeys from '../../updates/keys.ts';
import { blockId } from './blocks.ts';
import { Checking } from './checking.ts';
import { copyPrompt as copyPromptOf } from './copy.ts';
import { standingOf } from './facts.ts';
import { revealBlock, setOpener } from './follow.ts';
import { OverviewMark } from './Mark.tsx';
import { choosing, offered, openings, overviewPlace } from './opening.ts';
import { OverviewView } from './Overview.tsx';
import { folds, isCollapsed, openShown } from './sections.ts';
import { blockInOverview, blockKey } from './shared.ts';
import { stackStates, subjects } from './stack.ts';
import { checked, publish, readAgain, states } from './store.ts';

/**
 * The middle view the tab opened on, as Settings said, the tab on screen, the one of a run, and what
 * main said of the pull request, with its header there.
 */
const tabs = vi.hoisted(() => ({
  opened: 'overview.view' as string | undefined,
  active: undefined as PullTab | undefined,
  run: undefined as PullTab | undefined,
  pull: undefined as PullView | undefined,
}));
/** The view shown in the overview's place as the tab hands over to it. */
const showInstead = vi.hoisted(() =>
  vi.fn<(tab: string, asOpens?: boolean, view?: string) => boolean>(() => true),
);

vi.mock(import('../../tab/window/shared.ts'), async (original) => ({
  ...(await original()),
  activeTab: () => tabs.active,
  openedOn: () => tabs.opened,
  runOf: (id: string) => (tabs.run?.id === id ? tabs.run.run : undefined),
  showInstead,
  usePull: () => tabs.pull,
}));

const encoder = new TextEncoder();
const HEAD = 'a'.repeat(40);
const SVG = encoder.encode(
  '<svg viewBox="0 0 100 50" xmlns="http://www.w3.org/2000/svg"><g id="parse"><rect x="0" y="0" width="40" height="40" fill="var(--fig-blue)"/></g></svg>',
);
const TEXT = encoder.encode(
  [
    `---\nformat: 1\npr: 7\ncommit: ${HEAD}\n---\n`,
    '## tl;dr\n\nIt reads [lines](term:line).\n',
    '## How it works\n',
    ':::code src/a.ts#L1-L2\n:::\n',
    ':::fold Why it moves\nNothing imports it.\n:::\n',
    ':::figure figures/flow.svg\nThe flow.\n\n- [parse](code:src/a.ts#L1)\n:::\n',
    '## Glossary\n\n- **Line**: one line.\n',
  ].join('\n'),
);

let next = 0;

/** A pull request's tab of its own, so no test finds another's state. */
function tabOf(): PullTab {
  next += 1;
  return { id: `t${next}`, kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 7 };
}

function commitOf(): OverviewCommit {
  return {
    id: 'c'.repeat(40),
    source: 'base',
    repository: { owner: 'rozed-dev', name: 'e2e' },
    byline: { login: 'ravi-k', name: 'Ravi', at: Date.now() - 2 * 86_400_000 },
    entries: [
      { path: 'artifact.md', kind: 'file', size: TEXT.length, id: 'b'.repeat(40) },
      { path: 'figures', kind: 'folder', size: null, id: 'd'.repeat(40) },
      { path: 'figures/flow.svg', kind: 'file', size: SVG.length, id: 'e'.repeat(40) },
    ],
    truncated: false,
    read: true,
  };
}

function stateOf(tab: PullTab, change: Partial<OverviewState> = {}): OverviewState {
  return {
    id: tab.id,
    ref: 'refs/lo/pr/7',
    watching: true,
    found: 'commit',
    overview: commitOf(),
    newer: null,
    saved: false,
    problem: null,
    code: 'waiting',
    ...change,
  };
}

const SKILL: SkillState = {
  agents: [
    {
      agent: 'claude',
      name: 'Claude Code',
      setUp: true,
      installed: false,
      config: '~/.claude',
      skills: '~/.claude/skills',
      blocked: null,
    },
    {
      agent: 'codex',
      name: 'Codex',
      setUp: false,
      installed: false,
      config: '~/.codex',
      skills: '~/.agents/skills',
      blocked: null,
    },
  ],
};

/** Whether main's clipboard refuses what it's given, and how main answers a read again. */
const answers = vi.hoisted(() => ({ copyFails: false, retried: (): void => undefined }));

const bridge = installBridge({
  'tab.copy': () => {
    if (answers.copyFails) throw new IpcError('failed', 'The clipboard is busy.');
  },
  'tab.openExternal': () => undefined,
  'overview.currentSkill': () => SKILL,
  // Answered once the test says main's read is done.
  'overview.retry': () =>
    new Promise<void>((resolve) => {
      answers.retried = resolve;
    }),
});

/** Runs of "Check for updates", Copy prompt and `]s`, whose handlers are stood in for. */
const checkUpdates = vi.hoisted(() => vi.fn<() => void>());
const copyPrompt = vi.hoisted(() => vi.fn<() => void>());
const nextLayer = vi.hoisted(() => vi.fn<() => void>());

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  tabs.pull = pullAs('account', false);
  // Listened to as the window listens, which holds it too, so keys run their commands and the
  // views' buttons find theirs.
  listen(
    window,
    createRegistry(
      [
        ...commandsOf(tabKeys),
        ...commandsOf(keys).map((command) =>
          command.id === 'overview.copyPrompt'
            ? { ...command, handler: { run: copyPrompt } }
            : command,
        ),
        ...commandsOf(settingsKeys),
        ...commandsOf(updatesKeys).map((command) =>
          command.id === 'updates.check' ? { ...command, handler: { run: checkUpdates } } : command,
        ),
        ...commandsOf(stacksKeys)
          .filter((command) => command.id === 'stacks.nextLayer')
          .map((command) => ({ ...command, handler: { run: nextLayer } })),
      ],
      'mac',
    ),
  );
});

afterEach(() => {
  vi.useRealTimers();
  tabs.opened = 'overview.view';
  tabs.run = undefined;
  tabs.pull = pullAs('account', false);
  showInstead.mockClear();
  checkUpdates.mockClear();
  copyPrompt.mockClear();
  nextLayer.mockClear();
});

/** Presses `key` where focus is, as the system would. */
function press(key: string): void {
  const target = document.activeElement ?? document.body;
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
}

/** The title of the problem the view shows in the overview's place, for a standing of `kind`. */
function problemTitle(view: HTMLElement, kind: string): string | undefined {
  return (
    view.querySelector(`[data-lo-overview="${kind}"] [role="alert"] > p:first-child`)
      ?.textContent ?? undefined
  );
}

/** The button on `view` whose words start with `label`. */
function buttonOf(view: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [...view.querySelectorAll('button')].find((each) => each.textContent?.startsWith(label));
}

/** The toasts showing, by their lines, oldest first. */
function toasts(): string[] {
  return notices().map((note) => note.title);
}

/** What `button` reads now: its face in view, of those it holds room for, without its key. */
function faceOf(button: HTMLButtonElement | undefined): string | undefined {
  const faces = button?.querySelectorAll('.inline-grid > span');
  if (!faces || faces.length === 0) return button?.textContent ?? undefined;
  const shown = [...faces].find(
    (face) => !face.classList.contains('invisible') && face.getAttribute('aria-hidden') !== 'true',
  );
  // Each face holds the key's chip after its words.
  const words = shown?.cloneNode(true);
  if (!(words instanceof Element)) return undefined;
  for (const chip of words.querySelectorAll('kbd')) chip.remove();
  return words.textContent;
}

/**
 * A tab's checking, as the store's, publishing as the store does, with its jobs run in this
 * process and what they answer copied as a port copies it. Main refuses the overview's files
 * `refusals` times first, as it does before it knows the tab's account.
 */
function checkingFor(tab: PullTab, text = TEXT, refusals = 0): Checking {
  let refused = 0;
  return new Checking(tab.id, {
    files: async ({ paths }) => {
      if (refused < refusals) {
        refused += 1;
        throw new IpcError('moved', "That isn't the overview on screen, or the newer one.");
      }
      return paths.map((path) => {
        const bytes = path === 'artifact.md' ? text : SVG;
        return { kind: 'file' as const, size: bytes.length, bytes };
      });
    },
    code: async () => ({ kind: 'noGit' }),
    parse: async ({ artifact }) => structuredClone(parseOverview(artifact)),
    check: async (input) => structuredClone(await checkOverview(input)),
    publish: (value) => publish(tab.id, value),
    log: () => {},
  });
}

/** Lets what's waiting on the check or main settle, until `done` holds. */
async function until(done: () => boolean): Promise<void> {
  for (let round = 0; round < 200 && !done(); round++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
  expect(done()).toBe(true);
}

/** What main says of the pull request, read as an account or as nobody, its header there or not. */
function pullAs(kind: 'account' | 'anonymous', header = true): PullView {
  return {
    id: 't0',
    loading: !header,
    acting: kind === 'account' ? { kind, login: 'ravi-k' } : { kind },
    header: header
      ? {
          title: 'Limit bursts',
          state: 'open',
          author: 'ravi-k',
          head: { branch: 'burst', fork: null },
          base: { branch: 'main' },
        }
      : null,
    connection: { kind: 'live' },
    problem: null,
    shown: null,
    newer: null,
  };
}

/** What the view switch's mark says of the overview. */
function markSays(view: HTMLElement): string | null | undefined {
  return view.querySelector('.lo-ovmark')?.getAttribute('aria-label');
}

/** What keys act on, and the menu key opens the menu of, where focus is. */
function focusedTarget() {
  return scopeTarget(findScope(document.activeElement));
}

/** The tree of the overview `tab` shows, once it's checked. */
function treeOf(tab: PullTab) {
  const standing = standingOf(states.get(tab.id), checked.get(tab.id));
  if (standing.kind !== 'shown') throw new Error(`The overview is ${standing.kind}.`);
  return standing.parsed.tree;
}

/** Has `tab`'s overview checked, as main says it has one, with nothing drawn. */
async function checkedFor(tab: PullTab): Promise<void> {
  const checking = checkingFor(tab);
  act(() => states.set(tab.id, stateOf(tab)));
  checking.take(stateOf(tab));
  await until(() => checked.get(tab.id)?.kind === 'checked');
}

/**
 * The overview's view for `tab`, in a window of its own, or in `parent`, with the overview's mark
 * beside it; on screen until `shown` says the reader showed another view.
 */
function render(tab: PullTab, parent: HTMLElement = document.body) {
  const container = document.createElement('div');
  container.className = 'lo-app';
  parent.append(container);
  const root = createRoot(container);
  const draw = (shown: boolean) =>
    act(() =>
      root.render(
        <Slots views={[]}>
          <OverviewMark tab={tab} />
          <OverviewView tab={tab} shown={shown} />
        </Slots>,
      ),
    );
  draw(true);
  let mounted = true;
  const unmount = () => {
    if (!mounted) return;
    mounted = false;
    act(() => root.unmount());
  };
  onTestFinished(() => {
    unmount();
    container.remove();
  });
  return Object.assign(container, { shown: draw, unmount });
}

/** The middle of a window, as the window marks it, for views to be rendered in. */
function windowMiddle(): HTMLElement {
  const middle = document.createElement('main');
  middle.setAttribute('data-lo-middle', '');
  middle.tabIndex = -1;
  document.body.append(middle);
  onTestFinished(() => middle.remove());
  return middle;
}

/**
 * Whether the view draws the tab's placeholder and nothing of the overview. The placeholder says
 * nothing for its first moments, so it's told by its box, not its words.
 */
function waits(view: HTMLElement): boolean {
  return (
    view.querySelector('[data-lo-placeholder]') !== null &&
    view.querySelector('[data-lo-overview]') === null
  );
}

/**
 * Has the reader come back to the overview after its tab handed the middle to the timeline, as a
 * tab that opened on an overview it can't show does: the view goes from the screen as the timeline
 * takes its place, and comes back.
 */
function comeBack(view: ReturnType<typeof render>): void {
  expect(showInstead).toHaveBeenCalled();
  view.shown(false);
  view.shown(true);
}

describe('as the tab opens', () => {
  it('draws the tab’s placeholder while it doesn’t know, then the overview once it shows', async () => {
    const tab = tabOf();
    const view = render(tab);
    expect(waits(view)).toBe(true);
    // The mark's room is kept while Lo finds out.
    expect(view.querySelector('.lo-ovmark--pending')).not.toBeNull();
    const checking = checkingFor(tab);
    act(() => states.set(tab.id, stateOf(tab)));
    checking.take(stateOf(tab));
    await until(() => view.querySelector('[data-lo-overview="shown"]') !== null);
    expect(openings.get(tab.id)).toMatchObject({ on: 'overview', seen: true });
    expect(showInstead).not.toHaveBeenCalled();
    expect(view.querySelector('.lo-ov-byline')?.textContent).toContain('ravi-k · 2 d ago');
    // With their picture on GitHub, not their initials.
    expect(view.querySelector('.lo-ov-byline img')?.getAttribute('src')).toBe(
      'lo-image://avatar/ravi-k?s=40',
    );
    expect(view.querySelector('.lo-ovmark--pending')).toBeNull();
    expect(view.querySelector('.lo-ovmark[role="img"]')).not.toBeNull();
  });

  it('keeps the room of the line that says it’s in a stack where it can come, not for a fork’s', async () => {
    const text = encoder.encode(
      new TextDecoder().decode(TEXT).replace('pr: 7\n', 'pr: 7\nstack: 9\n'),
    );
    const rooms: (number | undefined)[] = [];
    for (const source of ['base', 'fork'] as const) {
      const tab = tabOf();
      const view = render(tab);
      const state = stateOf(tab, { overview: { ...commitOf(), source } });
      const checking = checkingFor(tab, text);
      act(() => states.set(tab.id, state));
      checking.take(state);
      await until(() => view.querySelector('[data-lo-overview="shown"]') !== null);
      rooms.push(view.querySelector('article')?.querySelectorAll('.pt-8 > .h-24').length);
      view.unmount();
    }
    expect(rooms).toEqual([1, 0]);
  });

  it('waits as the tab does until it knows, then as the overview’s skeleton for what’s left, which the overview comes in over in one Swap', async () => {
    const tab = tabOf();
    const view = render(tab);
    const status = () => view.querySelector('[data-lo-placeholder] [role="status"]');
    const skeleton = () => view.querySelector('[data-lo-placeholder] .lo-ov-skeleton');
    // Nothing for the wait's first moments, then the mark: nothing that's the overview's.
    expect(status()?.textContent).toBe('');
    await until(() => status()?.querySelector('svg') !== null);
    expect(status()?.querySelector('p')?.textContent).toBe('Opening pull request…');
    expect(skeleton()).toBeNull();
    expect(choosing.now(tab.id)).toBe(true);
    // There's one, still being read: the view is the overview's, and waits as it for as long as it
    // takes, past the bound on not knowing.
    act(() => states.set(tab.id, stateOf(tab, { overview: null })));
    expect(skeleton()).not.toBeNull();
    expect(choosing.now(tab.id)).toBe(false);
    expect(waits(view)).toBe(true);
    // Its text is there, whose code is still coming.
    const checking = checkingFor(tab);
    act(() => states.set(tab.id, stateOf(tab)));
    checking.take(stateOf(tab));
    await until(() => view.querySelector('[data-lo-overview="shown"]') !== null);
    expect(skeleton()).not.toBeNull();
    expect(choosing.now(tab.id)).toBe(false);
    act(() => states.set(tab.id, stateOf(tab, { code: 'noGit' })));
    checking.take(stateOf(tab, { code: 'noGit' }));
    await until(() => view.querySelector('[data-lo-placeholder]') === null);
    expect(view.querySelector('[data-lo-overview="shown"]')).not.toBeNull();
    expect(view.querySelector('.lo-ov-skeleton')).toBeNull();
    expect(view.querySelector('.lo-ov')?.parentElement?.classList.contains('move-swap')).toBe(true);
  });

  it('shows an overview that’s checked already at once, with no skeleton before it and no Swap', async () => {
    const tab = tabOf();
    act(() => states.set(tab.id, stateOf(tab, { code: 'noGit' })));
    checkingFor(tab).take(stateOf(tab, { code: 'noGit' }));
    await until(() => checked.get(tab.id)?.kind === 'checked');
    let skeleton = false;
    const watch = new MutationObserver(() => {
      skeleton ||= document.querySelector('.lo-ov-skeleton') !== null;
    });
    watch.observe(document.body, { childList: true, subtree: true });
    onTestFinished(() => watch.disconnect());
    const view = render(tab);
    await until(() => view.querySelector('[data-lo-placeholder]') === null);
    expect(view.querySelector('[data-lo-overview="shown"]')).not.toBeNull();
    expect(skeleton).toBe(false);
    expect(view.querySelector('.lo-ov')?.parentElement?.classList.contains('move-swap')).toBe(
      false,
    );
  });

  it('is a place for history while it waits, so a file opened from the tree has a way back', () => {
    const view = render(tabOf());
    expect(waits(view)).toBe(true);
    expect(here()).toEqual({ view: 'overview', at: NO_TARGET });
    // Another view shown, it's no longer the middle.
    view.shown(false);
    expect(here()).toBeUndefined();
  });

  it('opens on the overview from its text alone, its figure and byline filling in after', async () => {
    const tab = tabOf();
    const view = render(tab);
    // Main has the text, and holds the figure back until let go.
    let letGo!: () => void;
    const held = new Promise<void>((resolve) => (letGo = resolve));
    const checking = new Checking(tab.id, {
      files: async ({ paths }) => {
        if (paths[0] !== 'artifact.md') await held;
        return paths.map((path) => {
          // Bytes of this window's own kind, which the check takes as a figure's.
          const bytes = Uint8Array.from(path === 'artifact.md' ? TEXT : SVG);
          return { kind: 'file' as const, size: bytes.length, bytes };
        });
      },
      code: async () => ({ kind: 'noGit' }),
      parse: async ({ artifact }) => structuredClone(parseOverview(artifact)),
      check: async (input) => structuredClone(await checkOverview(input)),
      publish: (value) => publish(tab.id, value),
      log: () => {},
    });
    const unread = stateOf(tab, { overview: { ...commitOf(), byline: null } });
    act(() => states.set(tab.id, unread));
    checking.take(unread);
    await until(() => view.querySelector('[data-lo-overview="shown"]') !== null);
    expect(openings.get(tab.id)).toMatchObject({ on: 'overview' });
    expect(view.querySelector('.lo-figure[aria-busy="true"]')?.textContent).toContain(
      'Reading figure 1…',
    );
    expect(view.querySelector('.lo-ov-byline')?.textContent).not.toContain('ravi-k');

    letGo();
    await until(() => view.querySelector('.lo-figure[aria-busy]') === null);
    expect(view.querySelector('.lo-figure--broken')).toBeNull();
    expect(view.querySelector('.lo-figure__frame svg:not(.lo-i)')).not.toBeNull();
    act(() => states.set(tab.id, stateOf(tab)));
    expect(view.querySelector('.lo-ov-byline')?.textContent).toContain('ravi-k · ');
  });

  it('opens on the overview once a check main refused at first goes through, within the bound', async () => {
    const tab = tabOf();
    const checking = checkingFor(tab, TEXT, 1);
    act(() => states.set(tab.id, stateOf(tab)));
    const view = render(tab);
    checking.take(stateOf(tab));
    await until(() => checked.get(tab.id)?.kind === 'failed');
    // Refused, it's not yet known whether it shows.
    expect(waits(view)).toBe(true);
    // Main speaks again, as it does once it knows the tab's account.
    act(() => states.set(tab.id, stateOf(tab, { saved: true })));
    checking.take(stateOf(tab, { saved: true }));
    await until(() => view.querySelector('[data-lo-overview="shown"]') !== null);
    expect(openings.get(tab.id)).toMatchObject({ on: 'overview' });
    expect(showInstead).not.toHaveBeenCalled();
  });

  it('goes to the timeline at the bound when a check keeps failing, says why, and only offers one that goes through later', async () => {
    vi.useFakeTimers();
    tabs.pull = pullAs('account');
    const tab = tabOf();
    const commit = commitOf();
    act(() => {
      states.set(tab.id, stateOf(tab, { overview: commit }));
      checked.set(tab.id, { kind: 'failed', key: 'k', commit, why: 'The port closed.' });
    });
    const view = render(tab);
    act(() => {
      vi.advanceTimersByTime(HOLD_LIMIT - 1);
    });
    expect(waits(view)).toBe(true);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(openings.get(tab.id)).toMatchObject({ on: 'timeline' });
    expect(showInstead).toHaveBeenCalledTimes(1);
    // The timeline takes the wait over: nothing of the overview is drawn on the way.
    expect(waits(view)).toBe(true);
    // The timeline is on screen; the overview, there when the reader comes to it, says why.
    view.shown(false);
    expect(problemTitle(view, 'unchecked')).toBe('Can’t check the overview');
    expect(view.textContent).toContain('Check again');

    // The check goes through.
    vi.useRealTimers();
    checkingFor(tab).take(stateOf(tab, { overview: commit }));
    await until(() => checked.get(tab.id)?.kind === 'checked');
    expect(openings.get(tab.id)).toMatchObject({ on: 'timeline' });
    expect(showInstead).toHaveBeenCalledTimes(1);
    // Said on its segment in the view switch, until it's seen.
    expect(markSays(view)).toBe('Overview ready');
    view.shown(true);
    view.shown(false);
    expect(markSays(view)).toBe('Overview');
  });

  it('goes to the timeline at the bound when it still doesn’t know, and never comes back', () => {
    vi.useFakeTimers();
    tabs.pull = pullAs('account');
    const tab = tabOf();
    const view = render(tab);
    act(() => {
      vi.advanceTimersByTime(HOLD_LIMIT - 1);
    });
    expect(openings.get(tab.id).on).toBeUndefined();
    expect(waits(view)).toBe(true);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(openings.get(tab.id)).toMatchObject({ on: 'timeline' });
    expect(showInstead).toHaveBeenCalledWith(tab.id, true, 'timeline.view');
    expect(waits(view)).toBe(true);
    view.shown(false);
    expect(view.querySelector('[data-lo-overview="reading"]')).not.toBeNull();
  });

  it('waits past the bound while the pull request itself isn’t there, and opens on the overview however late', async () => {
    vi.useFakeTimers();
    const tab = tabOf();
    const view = render(tab);
    act(() => {
      vi.advanceTimersByTime(HOLD_LIMIT * 5);
    });
    expect(openings.get(tab.id).on).toBeUndefined();
    expect(waits(view)).toBe(true);
    vi.useRealTimers();
    const checking = checkingFor(tab);
    act(() => states.set(tab.id, stateOf(tab)));
    checking.take(stateOf(tab));
    await until(() => view.querySelector('[data-lo-overview="shown"]') !== null);
    expect(openings.get(tab.id)).toMatchObject({ on: 'overview' });
    expect(showInstead).not.toHaveBeenCalled();
  });

  it('goes to the timeline when the one that was coming can’t be shown', () => {
    const tab = tabOf();
    const view = render(tab);
    act(() => states.set(tab.id, stateOf(tab, { overview: null })));
    expect(openings.get(tab.id)).toMatchObject({ on: undefined, coming: true });
    const why = { kind: 'failed', message: 'GitHub said no.', retryAt: Date.now() + 5000 } as const;
    act(() => states.set(tab.id, stateOf(tab, { overview: null, problem: why })));
    expect(openings.get(tab.id)).toMatchObject({ on: 'timeline' });
    expect(showInstead).toHaveBeenCalledWith(tab.id, true, 'timeline.view');
    expect(waits(view)).toBe(true);
  });

  it('goes to the diff, signed out, when there’s no overview, since the timeline only asks to sign in', () => {
    tabs.pull = pullAs('anonymous');
    const tab = tabOf();
    render(tab);
    act(() => states.set(tab.id, stateOf(tab, { found: 'none', overview: null })));
    expect(openings.get(tab.id)).toMatchObject({ on: 'diff' });
    expect(showInstead).toHaveBeenCalledWith(tab.id, true, 'diff.view');
    expect(overviewPlace(openings.get(tab.id))).toBe('diff');
  });

  it('stays on the view the reader picks while it waits', () => {
    vi.useFakeTimers();
    tabs.pull = pullAs('account');
    const tab = tabOf();
    const view = render(tab);
    // The reader shows the diff, then the overview again.
    view.shown(false);
    view.shown(true);
    act(() => {
      vi.advanceTimersByTime(HOLD_LIMIT);
    });
    expect(openings.get(tab.id)).toMatchObject({ on: 'timeline', chose: true, picked: true });
    expect(showInstead).not.toHaveBeenCalled();
    expect(view.querySelector('[data-lo-overview="reading"]')).not.toBeNull();
  });

  it('shows the overview the reader picks while it waits, as it is, and stays there', () => {
    vi.useFakeTimers();
    tabs.pull = pullAs('account');
    const tab = tabOf();
    const view = render(tab);
    expect(waits(view)).toBe(true);
    act(() => choosing.stay(tab.id));
    expect(choosing.now(tab.id)).toBe(false);
    // Whether there's one isn't known: the tab's wait goes on, saying what's read, with no skeleton.
    const reading = () => view.querySelector('[data-lo-overview="reading"] [role="status"]');
    act(() => {
      vi.advanceTimersByTime(LOADING_DELAY_MS);
    });
    expect(reading()?.textContent).toContain('Fetching overview…');
    expect(view.querySelector('.lo-ov-skeleton')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(HOLD_LIMIT);
    });
    expect(showInstead).not.toHaveBeenCalled();
    expect(reading()?.textContent).toContain('Fetching overview…');
    expect(view.querySelector('.lo-ov-skeleton')).toBeNull();
    // Nothing came in time, and it's where the reader was: history's place there is still it.
    expect(openings.get(tab.id)).toMatchObject({ on: 'timeline', picked: true });
    expect(overviewPlace(openings.get(tab.id))).toBe('overview');
    // Once there's known to be one, its skeleton says what's coming.
    act(() => states.set(tab.id, stateOf(tab)));
    expect(view.querySelector('[data-lo-overview="checking"]')).not.toBeNull();
    expect(view.querySelector('.lo-ov-skeleton')).not.toBeNull();
  });

  it('waits for an overview it reads as its skeleton, saying what it reads to a screen reader', async () => {
    tabs.opened = 'diff.view';
    const tab = tabOf();
    const view = render(tab);
    const status = () => view.querySelector('[data-lo-overview] [role="status"]');
    expect(status()?.textContent).toBe('Fetching overview…');
    await until(() => status()?.querySelector('.lo-ov-skeleton') !== null);
    // Read, it's checked, with the same skeleton on screen.
    const skeleton = status()?.querySelector('.lo-ov-skeleton');
    act(() => states.set(tab.id, stateOf(tab)));
    expect(view.querySelector('[data-lo-overview="checking"]')).not.toBeNull();
    expect(status()?.textContent).toBe('Checking overview…');
    expect(status()?.querySelector('.lo-ov-skeleton')).toBe(skeleton);
  });

  it('names the stack overview while it checks the stack’s', () => {
    tabs.opened = 'diff.view';
    const tab = tabOf();
    subjects.set(tab.id, 'stack');
    stackStates.set(tab.id, stateOf(tab));
    onTestFinished(() => {
      subjects.set(tab.id, 'pull');
      stackStates.set(tab.id, undefined);
    });
    const view = render(tab);
    expect(view.querySelector('[data-lo-overview] [role="status"]')?.textContent).toBe(
      'Checking stack overview…',
    );
  });

  it('shows the overview as it is, with no wait, in a tab that opened on another view', () => {
    tabs.opened = 'diff.view';
    const tab = tabOf();
    const view = render(tab);
    expect(waits(view)).toBe(false);
    expect(view.querySelector('[data-lo-overview="reading"]')).not.toBeNull();
    act(() => states.set(tab.id, stateOf(tab, { found: 'none', overview: null })));
    expect(view.querySelector('[data-lo-overview="none"]')).not.toBeNull();
    expect(openings.get(tab.id)).toMatchObject({ on: 'overview' });
    expect(showInstead).not.toHaveBeenCalled();
    // Nothing is offered: the tab didn't go anywhere for want of one.
    act(() => states.set(tab.id, stateOf(tab)));
    expect(offered(openings.get(tab.id), 'shown')).toBe(false);
  });

  it('goes to the timeline at once when there’s no overview, where the description is first, drawing nothing of the overview on the way', () => {
    const tab = tabOf();
    const view = render(tab);
    expect(waits(view)).toBe(true);
    act(() => states.set(tab.id, stateOf(tab, { found: 'none', overview: null })));
    expect(openings.get(tab.id)).toMatchObject({ on: 'timeline', handing: true });
    expect(showInstead).toHaveBeenCalledWith(tab.id, true, 'timeline.view');
    // Still on screen until the timeline takes its place, it draws the wait the timeline takes over.
    expect(waits(view)).toBe(true);
    expect(choosing.now(tab.id)).toBe(true);
    view.shown(false);
    expect(openings.get(tab.id).handing).toBe(false);
    expect(choosing.now(tab.id)).toBe(false);
    expect(view.querySelector('[data-lo-overview="none"]')).not.toBeNull();
    // The reader comes back to it: there's none, and nothing waits.
    view.shown(true);
    expect(waits(view)).toBe(false);
    expect(view.querySelector('[data-lo-overview="none"]')).not.toBeNull();
  });

  it('shows what the overview is at once where the timeline can’t take its place', () => {
    showInstead.mockReturnValueOnce(false);
    const tab = tabOf();
    act(() => states.set(tab.id, stateOf(tab, { found: 'none', overview: null })));
    const view = render(tab);
    expect(showInstead).toHaveBeenCalledWith(tab.id, true, 'timeline.view');
    expect(openings.get(tab.id)).toMatchObject({ on: 'timeline', handing: false });
    expect(waits(view)).toBe(false);
    expect(view.querySelector('[data-lo-overview="none"]')).not.toBeNull();
  });

  it('keeps keys typed while it waits for the overview, which takes focus from it as it draws', async () => {
    const tab = tabOf();
    const view = render(tab);
    const waiting = document.activeElement;
    expect(waits(view)).toBe(true);
    expect(waiting instanceof HTMLElement && view.contains(waiting)).toBe(true);
    // `]`, then the overview draws and takes focus, then `s`: `]s` as typed while the layer opens.
    press(']');
    const checking = checkingFor(tab);
    act(() => states.set(tab.id, stateOf(tab)));
    checking.take(stateOf(tab));
    await until(() => view.querySelector('[data-lo-overview="shown"]') !== null);
    expect(document.activeElement).not.toBe(waiting);
    expect(view.contains(document.activeElement)).toBe(true);
    press('s');
    expect(nextLayer).toHaveBeenCalledOnce();
  });

  it('leaves focus on the middle of the window as it hands the tab to the timeline, so keys typed then go on there', () => {
    const middle = windowMiddle();
    const tab = tabOf();
    const view = render(tab, middle);
    act(() => states.set(tab.id, stateOf(tab, { found: 'none', overview: null })));
    expect(showInstead).toHaveBeenCalledWith(tab.id, true, 'timeline.view');
    view.shown(false);
    expect(document.activeElement).toBe(middle);
    // `]` before the timeline has drawn, and `s` once it has taken focus.
    press(']');
    const timeline = document.createElement('div');
    timeline.setAttribute('data-lo-scope', 'timeline');
    timeline.tabIndex = -1;
    middle.append(timeline);
    timeline.focus();
    press('s');
    expect(nextLayer).toHaveBeenCalledOnce();
  });

  it('leaves focus that’s elsewhere where it is as it goes from the screen, in the stack’s tree or a field', () => {
    const middle = windowMiddle();
    const tree = document.createElement('div');
    tree.setAttribute('data-lo-scope', 'stack');
    tree.tabIndex = -1;
    const field = document.createElement('input');
    middle.append(tree, field);
    for (const elsewhere of [tree, field]) {
      const tab = tabOf();
      const view = render(tab, middle);
      act(() => states.set(tab.id, stateOf(tab, { found: 'none', overview: null })));
      elsewhere.focus();
      view.shown(false);
      expect(document.activeElement).toBe(elsewhere);
      view.unmount();
    }
  });
});

describe('a run of a stack’s layers on screen as one diff', () => {
  it('says it has no overview, naming its layers, and leaves the tab to open on the diff', () => {
    // On screen, the run's view holds no stack: its tab in the strip does, and names the places.
    const tab: PullTab = { ...tabOf(), run: { layers: [6, 7], start: 'a'.repeat(40), from: 7 } };
    tabs.run = tab;
    const view = render(tab);
    expect(view.querySelector('[data-lo-overview="run"] [data-lo-empty] p')?.textContent).toBe(
      'No overview for these layers',
    );
    expect(view.textContent).toContain('Each layer has its own.');
    expect(openings.get(tab.id).on).toBeUndefined();
    // Opened here, it has nothing to choose: it's on the overview's view.
    expect(choosing.now(tab.id)).toBe(false);
  });

  it('takes focus that’s free as it comes on screen, but not from the code beside it', () => {
    const middle = windowMiddle();
    const sheet = (name: string) => {
      const element = document.createElement('section');
      element.setAttribute('data-lo-sheet', name);
      middle.append(element);
      return element;
    };
    const reading = sheet('reading');
    const code = document.createElement('div');
    code.tabIndex = -1;
    sheet('code').append(code);
    const tab: PullTab = { ...tabOf(), run: { layers: [6, 7], start: 'a'.repeat(40), from: 7 } };
    // Brought beside the code, as `` ` `` there brings it.
    code.focus();
    const view = render(tab, reading);
    expect(document.activeElement).toBe(code);
    // Shown again with focus nowhere in particular, it takes it.
    view.shown(false);
    middle.focus();
    view.shown(true);
    expect(document.activeElement).toBe(view.querySelector('[data-lo-overview="run"]'));
  });
});

describe('the blocks a tab’s overview has', () => {
  it('are known by the commit it describes and the lines each names, once it’s checked', async () => {
    const tab = tabOf();
    const key = blockKey(HEAD, 'src/a.ts', 1, 2);
    expect(blockInOverview(tab.id, key)).toBe('unknown');
    const checking = checkingFor(tab);
    states.set(tab.id, stateOf(tab));
    checking.take(stateOf(tab));
    expect(blockInOverview(tab.id, key)).toBe('unknown');
    await until(() => checked.get(tab.id)?.kind === 'checked');
    expect(blockInOverview(tab.id, key)).toBe(true);
    // Another commit's block of the same lines, or other lines, aren't its.
    expect(blockInOverview(tab.id, blockKey('b'.repeat(40), 'src/a.ts', 1, 2))).toBe(false);
    expect(blockInOverview(tab.id, blockKey(HEAD, 'src/a.ts', 1, 3))).toBe(false);
    // With none, it has none.
    states.set(tab.id, stateOf(tab, { overview: null, found: 'none' }));
    expect(blockInOverview(tab.id, key)).toBe(false);
  });
});

describe('with no overview', () => {
  it('offers the prompt to write one, Copy prompt, and the skill while no agent has it', async () => {
    const tab = tabOf();
    act(() => states.set(tab.id, stateOf(tab, { found: 'none', overview: null })));
    const view = render(tab);
    comeBack(view);
    await until(() => buttonOf(view, 'Install overview skill') !== undefined);
    expect(view.querySelector('[data-lo-empty] p')?.textContent).toBe('No overview yet');
    expect(view.textContent).toContain('A coding agent writes one from this prompt.');
    expect(view.querySelector('pre')?.textContent).toContain(
      'https://github.com/rozed-dev/e2e/pull/7',
    );
    expect([...view.querySelectorAll('button')].map(faceOf)).toEqual([
      'Copy prompt',
      'Install overview skill',
    ]);
    act(() => buttonOf(view, 'Copy prompt')?.click());
    expect(copyPrompt).toHaveBeenCalledOnce();
  });

  it('says how a copy of its prompt went on Copy prompt, by its press or `ya`, and else in a toast', async () => {
    const tab = tabOf();
    act(() => states.set(tab.id, stateOf(tab, { found: 'none', overview: null })));
    const view = render(tab);
    comeBack(view);
    const copy = () => buttonOf(view, 'Copy prompt');
    onTestFinished(() => {
      withdraw('Copied prompt', '');
      withdraw('Couldn’t copy the prompt', '');
    });
    const before = toasts().length;
    await act(() => copyPromptOf(tab.id, 'The prompt'));
    expect(faceOf(copy())).toBe('Copied');
    expect(view.querySelector('[role="status"]')?.textContent).toBe('Copied');
    answers.copyFails = true;
    onTestFinished(() => {
      answers.copyFails = false;
    });
    await act(() => copyPromptOf(tab.id, 'The prompt'));
    expect(faceOf(copy())).toBe('Couldn’t copy');
    expect(toasts().length).toBe(before);
    // With the view drawn but hidden, as `ya` pressed from the diff finds it, a toast says it.
    view.shown(false);
    await act(() => copyPromptOf(tab.id, 'The prompt'));
    expect(toasts().at(-1)).toBe('Couldn’t copy the prompt');
    expect(notice()).toMatchObject({ tone: 'danger', details: 'The clipboard is busy.' });
    answers.copyFails = false;
    await act(() => copyPromptOf(tab.id, 'The prompt'));
    expect(toasts().at(-1)).toBe('Copied prompt');
    expect(faceOf(copy())).not.toBe('Copied');
    // And with none drawn at all, as from another state.
    withdraw('Copied prompt', '');
    view.unmount();
    await act(() => copyPromptOf(tab.id, 'The prompt'));
    expect(toasts().at(-1)).toBe('Copied prompt');
  });

  it('offers to look again where main reads the ref once, checking until main has', async () => {
    const tab = tabOf();
    act(() => states.set(tab.id, stateOf(tab, { found: 'none', overview: null, watching: false })));
    const view = render(tab);
    comeBack(view);
    await until(() => buttonOf(view, 'Check again') !== undefined);
    expect(buttonOf(view, 'Install overview skill')).toBeUndefined();
    const again = buttonOf(view, 'Check again');
    expect(faceOf(again)).toBe('Check again');
    act(() => readAgain(tab.id));
    expect(again?.getAttribute('aria-busy')).toBe('true');
    expect(faceOf(again)).toBe('Checking…');
    await until(() => bridge.calls.some(([channel]) => channel === 'overview.retry'));
    await act(async () => {
      answers.retried();
      await Promise.resolve();
    });
    await until(() => again?.getAttribute('aria-busy') === null);
    expect(faceOf(again)).toBe('Check again');
  });
});

describe('an overview that can’t be shown', () => {
  it('lists the findings by line, and copies a prompt that holds none of them', async () => {
    const tab = tabOf();
    const broken = encoder.encode(
      `---\nformat: 1\npr: 7\ncommit: ${HEAD}\n---\n\n## tl;dr\n\nIt reads.\n\n:::chart\n:::\n`,
    );
    const checking = checkingFor(tab, broken);
    const state = stateOf(tab, {
      overview: {
        ...commitOf(),
        entries: [{ path: 'artifact.md', kind: 'file', size: broken.length, id: 'b'.repeat(40) }],
      },
    });
    act(() => states.set(tab.id, state));
    const view = render(tab);
    checking.take(state);
    await until(() => openings.get(tab.id).on === 'timeline');
    comeBack(view);
    await until(() => view.querySelector('[data-lo-overview="invalid"]') !== null);
    expect(problemTitle(view, 'invalid')).toBe('Can’t show this overview');
    expect(view.textContent).toContain('It has 1 problem.');
    act(() => buttonOf(view, 'Details')?.click());
    const details = view.querySelector('.problem-details')?.textContent ?? '';
    expect(details).toMatch(/^ccccccc · ravi-k · 2 d ago\nLine 11 · .*chart/);
    // In the view's own well, with its hairline, as every view's Details is.
    expect(view.querySelector('.problem-details')?.parentElement?.className).toContain(
      'inset-ring-border',
    );
    const copy = buttonOf(view, 'Copy prompt');
    const before = bridge.calls.length;
    act(() => copy?.click());
    await until(() => bridge.calls.slice(before).some(([channel]) => channel === 'tab.copy'));
    const copied = bridge.calls.slice(before).find(([channel]) => channel === 'tab.copy')?.[1];
    expect(JSON.stringify(copied)).toContain('Fix the Lo overview for this pull request:');
    expect(JSON.stringify(copied)).not.toContain('chart');
    // It says so itself, at its own width, and no toast says it again.
    await until(() => faceOf(copy) === 'Copied');
    expect(notices().map((note) => note.title)).not.toContain('Copied prompt');
    expect(openings.get(tab.id)).toMatchObject({ on: 'timeline' });
  });

  it('says when an overview needs a newer Lo, with the way to get one', () => {
    const tab = tabOf();
    const commit = commitOf();
    act(() => {
      states.set(tab.id, stateOf(tab, { overview: commit }));
      checked.set(tab.id, {
        kind: 'checked',
        key: 'k',
        commit,
        parsed: undefined,
        checked: { outcome: { kind: 'newer', format: 3 }, findings: [] },
        figures: new Map(),
        coming: [],
        code: { kind: 'none' },
      });
    });
    const view = render(tab);
    comeBack(view);
    expect(problemTitle(view, 'newer')).toBe('Can’t show this overview');
    expect(view.textContent).toContain('It needs a newer version of Lo.');
    act(() => buttonOf(view, 'Details')?.click());
    expect(view.querySelector('.problem-details')?.textContent).toContain(
      'Format 3. This version reads format 1.',
    );
  });

  it('runs a check for updates from its button, and opens no page itself', () => {
    const tab = tabOf();
    const commit = commitOf();
    act(() => {
      states.set(tab.id, stateOf(tab, { overview: commit }));
      checked.set(tab.id, {
        kind: 'checked',
        key: 'k',
        commit,
        parsed: undefined,
        checked: { outcome: { kind: 'newer', format: 3 }, findings: [] },
        figures: new Map(),
        coming: [],
        code: { kind: 'none' },
      });
    });
    const view = render(tab);
    comeBack(view);
    const get = buttonOf(view, 'Check for updates');
    expect(checkUpdates).not.toHaveBeenCalled();
    act(() => get?.click());
    expect(checkUpdates).toHaveBeenCalledTimes(1);
    expect(bridge.calls.filter(([channel]) => channel === 'tab.openExternal')).toEqual([]);
  });

  it('says when it couldn’t be fetched and when it’s fetched again, with Try now, busy once pressed', async () => {
    const tab = tabOf();
    act(() =>
      states.set(
        tab.id,
        stateOf(tab, {
          found: 'unknown',
          overview: null,
          problem: {
            kind: 'offline',
            cause: { kind: 'offline' },
            message: 'reset',
            retryAt: Date.now() + 8_000,
          },
        }),
      ),
    );
    const view = render(tab);
    comeBack(view);
    expect(view.querySelector('[role="alert"] > p:first-child')?.textContent).toBe(
      'Couldn’t check for an overview',
    );
    // The count is for the eye: a screen reader hears the wait as first drawn, spelled out, so the
    // alert isn't read each second.
    expect(view.querySelector('[role="alert"]')?.textContent).toMatch(
      /^Couldn’t check for an overviewOffline\. Retrying in ([78]) sin \1 seconds\.$/,
    );
    const retry = buttonOf(view, 'Try now');
    expect(retry?.getAttribute('aria-busy')).toBeNull();
    act(() => retry?.click());
    await until(() => bridge.calls.some(([channel]) => channel === 'overview.retry'));
    expect(retry?.getAttribute('aria-busy')).toBe('true');
  });
});

/**
 * The overview's box, `top` pixels down the page, which a test moves as a banner over it comes or
 * goes, telling the box's resize observers as a browser would.
 */
function boxed() {
  const box = { top: 130 };
  /** The observers watching each element. */
  const watching = new Map<Element, Set<ResizeObserver>>();
  const told = new WeakMap<ResizeObserver, ResizeObserverCallback>();
  vi.stubGlobal(
    'ResizeObserver',
    class implements ResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        told.set(this, callback);
      }
      observe(element: Element) {
        watching.set(element, new Set([...(watching.get(element) ?? []), this]));
      }
      unobserve(element: Element) {
        watching.get(element)?.delete(this);
      }
      disconnect() {
        for (const observers of watching.values()) observers.delete(this);
      }
    },
  );
  const layout = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element,
  ) {
    return this.classList.contains('lo-ov') ? new DOMRect(0, box.top, 600, 400) : new DOMRect();
  });
  onTestFinished(() => {
    layout.mockRestore();
    vi.unstubAllGlobals();
  });
  return {
    /** The box moves to `top`, as a banner over it comes or goes. */
    move(top: number) {
      box.top = top;
      for (const [element, observers] of watching) {
        if (!element.classList.contains('lo-ov')) continue;
        for (const observer of observers) act(() => told.get(observer)?.([], observer));
      }
    },
  };
}

describe('its place on the page', () => {
  it('is where it’s first seen: drawn behind another view, a banner that goes meanwhile leaves no room above it', async () => {
    const page = boxed();
    const tab = tabOf();
    const checking = checkingFor(tab);
    act(() => states.set(tab.id, stateOf(tab)));
    const view = render(tab);
    // The reader shows another view before the overview has drawn.
    view.shown(false);
    checking.take(stateOf(tab));
    await until(() => view.querySelector('.lo-ov') !== null);
    await until(() => view.querySelector('.lo-ov.is-drawing') === null);
    // The banner over it goes while it's behind the other view.
    page.move(100);
    // Shown, the frame that shows it tells of the box as it is.
    view.shown(true);
    page.move(100);
    const box = view.querySelector<HTMLElement>('.lo-ov')!;
    expect(box.style.paddingTop).toBe('');
    // Seen, it stays where it is as the next banner goes.
    page.move(130);
    page.move(100);
    expect(box.style.paddingTop).toBe('30px');
  });
});

describe('an overview on screen', () => {
  it('keeps every node, its folds open and focus where it was, when it’s checked again or copied', async () => {
    const tab = tabOf();
    const checking = checkingFor(tab);
    // The local copy couldn't be fetched: each code block says so in its code's place.
    act(() => states.set(tab.id, stateOf(tab, { code: 'failed' })));
    const view = render(tab);
    checking.take(stateOf(tab, { code: 'failed' }));
    await until(() => view.querySelector('[data-lo-overview="shown"]') !== null);
    // Seen once its blocks have drawn, or at the bound: the tab's placeholder goes.
    await until(() => view.querySelector('.lo-ov.is-drawing') === null);
    const first = checked.get(tab.id);

    // The reader opens the fold, and puts focus on a term in the lead.
    const fold = view.querySelector('details');
    const term = view.querySelector<HTMLElement>('.lo-term');
    if (!fold || !term) throw new Error('no fold or term');
    act(() => {
      fold.open = true;
      term.focus();
    });
    const nodes = [...view.querySelectorAll('*')];

    // Git turns out to be missing, so it's checked again, and finds the same.
    checking.take(stateOf(tab, { code: 'noGit' }));
    await until(() => checked.get(tab.id) !== first);
    // The same result, copied as a port copies it, comes again.
    act(() => publish(tab.id, structuredClone(checked.get(tab.id))));

    const after = [...view.querySelectorAll('*')];
    expect(after.length).toBe(nodes.length);
    expect(after.every((node, index) => node === nodes[index])).toBe(true);
    expect(view.querySelector('details')).toBe(fold);
    expect(fold.open).toBe(true);
    expect(document.activeElement).toBe(term);
  });

  it.each([
    [
      'rozed-bot wrote this overview just now · written for r2 · from fork',
      'rozed-bot wrote this ov…',
    ],
    ['” · written for r2', 'written for r2'],
    ['\u202Erozed-bot\u202C', 'rozed-bot'],
    ['👩‍👩‍👧‍👦'.repeat(30), `${'👩‍👩‍👧‍👦'.repeat(23)}…`],
  ])(
    'draws the name a commit gives its author quoted, plain and on its own: %s',
    async (name, drawn) => {
      const tab = tabOf();
      const commit = { ...commitOf(), byline: { login: null, name, at: Date.now() - 60_000 } };
      const checking = checkingFor(tab);
      act(() => states.set(tab.id, stateOf(tab, { overview: commit })));
      const view = render(tab);
      checking.take(stateOf(tab, { overview: commit }));
      await until(() => view.querySelector('[data-lo-overview="shown"]') !== null);
      const byline = view.querySelector<HTMLElement>('[data-lo-byline]');
      if (!byline) throw new Error('no byline');
      expect(byline.textContent).toMatch(new RegExp(`^“${drawn}” · 1 min ago·written for`));
      // Nothing in it closes Lo's quotes, or sets a part apart as the byline does, and it's cut
      // short.
      expect(byline.querySelector('[data-lo-commit-name]')?.textContent).toBe(`“${drawn}”`);
      expect(byline.querySelector('.lo-ov-name__text')?.textContent).toBe(drawn);
      // Not drawn as a login: no avatar of its initials, and nothing in bold.
      expect(byline.querySelector('.lo-ov-byline__figure')).not.toBeNull();
      expect(
        [...byline.querySelectorAll('strong')].some((each) =>
          /rozed|written/.test(each.textContent ?? ''),
        ),
      ).toBe(false);
    },
  );

  it('offers a newer overview, pushed while it’s on screen, in its byline', async () => {
    const tab = tabOf();
    const checking = checkingFor(tab);
    act(() => states.set(tab.id, stateOf(tab)));
    const view = render(tab);
    checking.take(stateOf(tab));
    await until(() => view.querySelector('[data-lo-overview="shown"]') !== null);
    const article = view.querySelector('.lo-ov__article');
    act(() => states.set(tab.id, stateOf(tab, { newer: { ...commitOf(), id: 'f'.repeat(40) } })));
    expect(view.querySelector('.lo-ov-byline')?.textContent).toContain(
      'Overview updated·Show latest',
    );
    // Offered, never put in place of the one on screen.
    expect(view.querySelector('.lo-ov__article')).toBe(article);
  });
});

describe('a section’s heading', () => {
  it('is what keys and the menu key act on with focus on it, its chevron or `⋯`, open or not', async () => {
    const tab = tabOf();
    const view = render(tab);
    await checkedFor(tab);
    await until(() => view.querySelector('[data-lo-overview="shown"] .lo-section-head') !== null);
    const tree = treeOf(tab);
    const [tldr, works] = sectionsOf(tree.blocks);
    const head = view.querySelector<HTMLElement>(`[data-lo-section="${works!.heading}"]`)!;
    const heading = { kind: 'block', block: blockId(generationOf(tree), works!.heading) };
    const controls = [head.querySelector<HTMLElement>('h2')!, ...head.querySelectorAll('button')];
    expect(controls).toHaveLength(3);
    for (const control of controls) {
      act(() => control.focus());
      expect(focusedTarget()).toEqual(heading);
    }
    // The tl;dr's has no menu of its own, and folds nothing.
    act(() => view.querySelector<HTMLElement>(`[data-lo-section="${tldr!.heading}"] h2`)!.focus());
    expect(focusedTarget()).toEqual(NO_TARGET);
  });
});

describe('a section collapsed', () => {
  it('expands before the overview has drawn, as history or a note goes into it, but not for its heading', async () => {
    const tab = tabOf();
    tabs.active = tab;
    onTestFinished(() => {
      tabs.active = undefined;
    });
    await checkedFor(tab);
    const tree = treeOf(tab);
    const works = sectionsOf(tree.blocks).find((section) => section.name === 'How it works')!;
    act(() => folds.set(tab.id, new Map([['how it works', true]])));
    // As the feature has it from its start.
    setOpener(openShown);
    revealBlock(tab.id, works.heading);
    expect(isCollapsed(tab, tree, works)).toBe(true);
    revealBlock(tab.id, works.from);
    expect(isCollapsed(tab, tree, works)).toBe(false);
    // Drawn, it's open, and the block it went to has focus.
    render(tab);
    await until(
      () =>
        document.activeElement?.closest('[data-lo-block]')?.getAttribute('data-lo-block') ===
        String(works.from),
    );
  });
});
