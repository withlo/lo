// @vitest-environment jsdom
// What a pull request's tab says of itself, drawn: its banners in order of urgency, one held as it
// leaves, one arriving behind the one shown said to a screen reader; and a read that fails after
// the view was drawn, which leaves the view and says why in the header's chip.

import { Banner, PRHeader } from '@lo/ui';
import { heldRegistry, holdRegistry, NO_TARGET } from '@lo/ui/commands';
import { act, createElement, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

import type * as Menus from '../../../window/commands/menus.tsx';
import { createRegistry } from '../../../window/commands/registry.ts';
import { defineView, Slots } from '../../../window/slots.tsx';
import { installBridge } from '../../../window/test/bridge.ts';
import type { LocalState, PullView } from '../contract.ts';
import feature from './index.ts';
import { blocked } from './banners.ts';
import { Banners, LocalItem, TabFailed, useHeaderConnection } from './Notes.tsx';
import { refreshingStore } from './refresh.ts';
import { banners, type BannerSaid, type PullTab } from './shared.ts';
import { showTabs } from './store.ts';

/** The views main was asked to draw whole again, and what trying again gives. */
const { whole, retried } = vi.hoisted(() => ({
  whole: { asked: [] as string[] },
  retried: vi.fn<() => Promise<void>>(),
}));
vi.mock('./main.ts', () => ({
  main: () => ({
    reload: () => Promise.resolve(),
    retry: retried,
    showWhole: ({ id }: { id: string }) => {
      whole.asked.push(id);
      return Promise.resolve();
    },
  }),
}));

// Each control whose menu a command opened, as a key does.
const menus = vi.hoisted(() => ({ opened: [] as Element[] }));
vi.mock('../../../window/commands/menus.tsx', async (original) => ({
  ...(await original<typeof Menus>()),
  openMenuOf: (element: Element) => {
    menus.opened.push(element);
    return true;
  },
}));

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  holdRegistry(createRegistry(feature.commands ?? [], 'mac'));
});

afterEach(() => {
  vi.restoreAllMocks();
});

const TAB: PullTab = { id: 't1', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 80 };

/** Draws `node` on the page, until the test ends. */
function draw(node: ReactNode): HTMLElement {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(node));
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  return host;
}

/** What a feature's banner says, kept where its banner and its switch both read it. */
function store(said: BannerSaid | undefined) {
  let now = said;
  const listeners = new Set<() => void>();
  return {
    get: () => now,
    set(next: BannerSaid | undefined) {
      now = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * A feature's banner view, `order` in the slot, drawing what `kept` says while it says it, with a
 * button, "Show r5", that takes the banner away, as its feature's own does, and with `dismiss`, a
 * Dismiss that does too, or one that asks where (`choices`).
 */
function bannerView(
  id: string,
  order: number,
  kept: ReturnType<typeof store>,
  dismiss: boolean | 'choices' = false,
) {
  function Drawn() {
    const said = useSyncExternalStore(kept.subscribe, kept.get);
    return said
      ? createElement(Banner, {
          tone: said.tone,
          title: said.title,
          action: { label: 'Show r5', onClick: () => kept.set(undefined) },
          ...(dismiss === true ? { onDismiss: () => kept.set(undefined) } : {}),
          ...(dismiss === 'choices' ? { dismissChoices: true } : {}),
        })
      : null;
  }
  return defineView(banners, {
    id,
    order,
    render: () => createElement(Drawn),
    said: () => kept.get(),
    subscribe: (_tab, listener) => {
      const stop = kept.subscribe(listener);
      return () => {
        stop();
      };
    },
  });
}

const titleOf = (host: HTMLElement) => host.querySelector('[data-lo-banners] strong')?.textContent;
const heard = (host: HTMLElement) => host.querySelector('[data-lo-banners-heard]')?.textContent;
const alerted = (host: HTMLElement) => host.querySelector('[data-lo-banners-alerted]')?.textContent;

/** Clicks `target`, as the reader does. */
function click(target: Element | null): void {
  act(() => {
    target?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

/** Runs command `id` through the window's registry, as the palette would. */
const run = (id: string) => heldRegistry()?.run(id, NO_TARGET);

/** Whether command `id` can run now, or why not. */
const can = (id: string) => heldRegistry()?.enabled(id, NO_TARGET);

/** Lets focus that's handed on, a microtask on, land. */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

describe('the tab’s banners', () => {
  it('show the most urgent first, then in the slot’s order, and say each once as it comes', () => {
    const watched = store({ tone: 'info', title: 'ravi-k pushed r5 after your approval' });
    const outcome = store(undefined);
    const start = store(undefined);
    const left = store(undefined);
    const host = draw(
      <Slots
        views={[
          bannerView('merge.watched', 7, watched),
          bannerView('merge.outcome', 5, outcome),
          bannerView('merge.left', 6, left),
          bannerView('stacks.start', 10, start),
        ]}
      >
        <Banners tab={TAB} view={undefined} />
      </Slots>,
    );
    expect(titleOf(host)).toBe('ravi-k pushed r5 after your approval');
    // The row says each banner, so the banner itself is still.
    expect(host.querySelector('[data-lo-banners] [role="status"]')?.getAttribute('aria-live')).toBe(
      'off',
    );
    // A failure comes first, before the slot's earlier views, and is said assertively.
    act(() => outcome.set({ tone: 'danger', title: 'Merge refused' }));
    expect(titleOf(host)).toBe('Merge refused');
    expect(alerted(host)).toBe('Merge refused');
    expect(heard(host)).toBe('');
    expect(host.querySelector('[aria-label="Next, 1 more"]')).not.toBeNull();
    // One that arrives behind the one shown is said politely.
    act(() => start.set({ tone: 'info', title: 'This diff includes #83’s changes' }));
    expect(titleOf(host)).toBe('Merge refused');
    expect(heard(host)).toBe('This diff includes #83’s changes');
    // "+1" brings the next to the front, which is said.
    click(host.querySelector('[aria-label="Next, 2 more"]'));
    expect(titleOf(host)).toBe('ravi-k pushed r5 after your approval');
    expect(heard(host)).toBe('ravi-k pushed r5 after your approval');
    // A title that changes in place isn't said again.
    act(() => watched.set({ tone: 'info', title: 'mira-chen pushed r5 after your approval' }));
    expect(heard(host)).toBe('ravi-k pushed r5 after your approval');
    // A danger one takes the front, even once "+1" chose another.
    act(() => left.set({ tone: 'danger', title: '#80 left the merge queue' }));
    expect(titleOf(host)).toBe('#80 left the merge queue');
    expect(alerted(host)).toBe('#80 left the merge queue');
    // What was said goes once a banner leaves.
    act(() => start.set(undefined));
    expect(heard(host)).toBe('');
    expect(alerted(host)).toBe('');
  });

  it('go to the next, and are dismissed, by commands that press "+1" and Dismiss', () => {
    const watched = store(undefined);
    const start = store(undefined);
    const host = draw(
      <Slots
        views={[
          bannerView('merge.watched', 7, watched, true),
          bannerView('stacks.start', 10, start),
        ]}
      >
        <Banners tab={TAB} view={undefined} />
      </Slots>,
    );
    expect(can('tab.nextBanner')).toBe('No messages');
    expect(can('tab.dismissBanner')).toBe('No messages');
    act(() => start.set({ tone: 'info', title: 'This diff includes #83’s changes' }));
    expect(can('tab.nextBanner')).toBe('No other messages');
    expect(can('tab.dismissBanner')).toBe('This message can’t be dismissed');
    act(() => watched.set({ tone: 'info', title: 'ravi-k pushed r5 after your approval' }));
    expect(titleOf(host)).toBe('ravi-k pushed r5 after your approval');
    act(() => {
      run('tab.nextBanner');
    });
    expect(titleOf(host)).toBe('This diff includes #83’s changes');
    act(() => {
      run('tab.nextBanner');
    });
    expect(titleOf(host)).toBe('ravi-k pushed r5 after your approval');
    expect(can('tab.dismissBanner')).toBe(true);
    act(() => {
      run('tab.dismissBanner');
    });
    expect(watched.get()).toBeUndefined();
    expect(titleOf(host)).toBe('This diff includes #83’s changes');
  });

  it('open the menu of a Dismiss that asks where, by the command that presses Dismiss, as a key does', () => {
    menus.opened.length = 0;
    const start = store({ tone: 'info', title: 'This diff includes #83’s changes' });
    const host = draw(
      <Slots views={[bannerView('stacks.start', 10, start, 'choices')]}>
        <Banners tab={TAB} view={undefined} />
      </Slots>,
    );
    expect(can('tab.dismissBanner')).toBe(true);
    act(() => {
      run('tab.dismissBanner');
    });
    expect(menus.opened).toHaveLength(1);
    expect(menus.opened[0]).toBe(host.querySelector('[data-lo-banner="dismiss"]'));
    expect(start.get()).toBeDefined();
  });

  it('hand focus to the view as the last one goes with it, as its own action takes it away', () => {
    // The row's move is under way, as it is in the window: it goes inert as it closes.
    Reflect.set(Element.prototype, 'getAnimations', () => []);
    onTestFinished(() => {
      Reflect.deleteProperty(Element.prototype, 'getAnimations');
    });
    vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(0);
    const outcome = store({ tone: 'danger', title: 'Merge refused' });
    const host = draw(
      <Slots views={[bannerView('merge.outcome', 5, outcome)]}>
        <Banners tab={TAB} view={undefined} />
        <div data-lo-middle tabIndex={-1} />
      </Slots>,
    );
    const show = [...host.querySelectorAll('button')].find(
      (each) => each.textContent === 'Show r5',
    );
    act(() => show?.focus());
    click(show ?? null);
    return settle().then(() => {
      expect(host.querySelector('[data-lo-banners] [data-closed]')).not.toBeNull();
      expect(document.activeElement).toBe(host.querySelector('[data-lo-middle]'));
    });
  });

  it('holds the last banner as its row closes, once its feature has none to draw', () => {
    // The row's move is under way, as it is in the window, so it holds what it held.
    Reflect.set(Element.prototype, 'getAnimations', () => []);
    onTestFinished(() => {
      Reflect.deleteProperty(Element.prototype, 'getAnimations');
    });
    vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(0);
    const left = store({ tone: 'danger', title: '#80 left the merge queue' });
    const host = draw(
      <Slots views={[bannerView('merge.left', 6, left)]}>
        <Banners tab={TAB} view={undefined} />
      </Slots>,
    );
    act(() => left.set(undefined));
    expect(host.querySelector('[data-lo-banners] [data-closed]')).not.toBeNull();
    expect(titleOf(host)).toBe('#80 left the merge queue');
  });
});

/** Has main say what `TAB` is drawn without, until the test ends. */
function drawnWithout(without: 'media' | 'all'): void {
  whole.asked.length = 0;
  showTabs({ tabs: [TAB], active: TAB.id, without: { [TAB.id]: without } });
  onTestFinished(() => showTabs({ tabs: [TAB], active: TAB.id }));
}

describe('a pull request the window stopped on', () => {
  it('says its pictures are links for as long as they are, and draws them as the reader asks', () => {
    drawnWithout('media');
    const host = draw(<Banners tab={TAB} view={undefined} />);
    expect(titleOf(host)).toBe('Lo’s window stopped twice here, so pictures and videos are links');
    expect(can('tab.dismissBanner')).toBe('This message can’t be dismissed');
    const [show] = host.querySelectorAll('[data-lo-banners] button');
    expect(show?.textContent).toBe('Show pictures');
    click(show ?? null);
    expect(whole.asked).toEqual([TAB.id]);
    act(() => showTabs({ tabs: [TAB], active: TAB.id }));
    expect(can('tab.dismissBanner')).toBe('No messages');
  });

  it('says why in place of its view where none of it is drawn, and draws it as the reader asks', () => {
    drawnWithout('all');
    const host = draw(<TabFailed tab={TAB} view={undefined} />);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      'Can’t open #80Lo’s window stopped on it three times in a row.',
    );
    const offered = [...host.querySelectorAll('button')];
    expect(offered.map((each) => each.textContent)).toEqual([
      'Try again',
      'Open on GitHub',
      'Close tab',
    ]);
    click(offered[0] ?? null);
    expect(whole.asked).toEqual([TAB.id]);
  });
});

/** A tab's view that was drawn, whose last read failed with GitHub's error. */
const failedRead: PullView = {
  id: 't1',
  loading: false,
  acting: { kind: 'account', login: 'rozed-bot' },
  header: null,
  connection: { kind: 'live' },
  problem: {
    kind: 'failed',
    cause: { kind: 'github' },
    details: '502 Bad Gateway',
    retryAt: Date.now() + 20_000,
  },
  shown: '5530830f535b2947f1b50a184dc58a9c7b2845ad',
  newer: null,
};

it('the banner for a base branch that changed waits for a refresh, which shows it itself', () => {
  const changed: PullView = { ...failedRead, problem: null, newStart: 'a'.repeat(40) };
  const banner = (view: PullView) => <Banners tab={TAB} view={view} />;
  showTabs({ tabs: [TAB], active: TAB.id });
  refreshingStore.setState({ ids: new Set([TAB.id]) });
  const host = draw(banner(changed));
  expect(titleOf(host)).toBeUndefined();
  // It only read, as while a comment's being written: the change is offered.
  act(() => refreshingStore.setState({ ids: new Set() }));
  expect(titleOf(host)).toBe('The base branch changed');
});

function Chip({ view }: { view: PullView }) {
  const chip = useHeaderConnection(TAB, view);
  return <p>{chip ? `${chip.kind} ${chip.tone} ${chip.label}` : 'none'}</p>;
}

/** The header with `view`'s chip, which opens its details. */
function Header({ view }: { view: PullView }) {
  return <PRHeader number={80} connection={useHeaderConnection(TAB, view)} />;
}

/** Draws `node` and opens its details with its button, which are then the last in what it returns. */
async function openDetails(node: ReactNode, button: string): Promise<HTMLElement> {
  // The window's root, which details are drawn into.
  let root = document.getElementById('root');
  if (!root) {
    const made = document.body.appendChild(document.createElement('div'));
    made.id = 'root';
    onTestFinished(() => made.remove());
    root = made;
  }
  click(draw(node).querySelector(button));
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  return root;
}

/** What the chip's details say on their line, a line each, once it's pressed. */
async function chipLines(view: PullView): Promise<string[]> {
  const root = await openDetails(<Header view={view} />, 'header button');
  const line = [...root.querySelectorAll('[role="dialog"]')].at(-1)?.querySelector('p');
  return [...(line?.childNodes ?? [])].map((part) => part.textContent ?? '');
}

describe('a read that fails after the view was drawn', () => {
  it('leaves the view, and says why in the header’s chip', async () => {
    expect(blocked(failedRead)).toBe(false);
    expect(draw(<TabFailed tab={TAB} view={failedRead} />).textContent).toBe('');
    // Amber while it counts down to trying again.
    expect(draw(<Chip view={failedRead} />).textContent).toBe('failed warn GitHub error');
    // Where GitHub didn't answer, it says so.
    const unanswered: PullView = {
      ...failedRead,
      problem: { kind: 'failed', cause: { kind: 'timeout' }, retryAt: null },
    };
    expect(draw(<Chip view={unanswered} />).textContent).toBe('failed danger No response');
    // A cause Lo can't tell is GitHub's error, as ever: only the connection says it can't reach it.
    const unknown: PullView = {
      ...failedRead,
      problem: { kind: 'failed', cause: { kind: 'unknown' }, retryAt: null },
    };
    expect(draw(<Chip view={unknown} />).textContent).toBe('failed danger GitHub error');
    // When GitHub last confirmed what's on screen goes under the line, in every state.
    const checked = Date.now() - 4 * 60_000;
    expect(await chipLines({ ...unanswered, checked })).toEqual([
      'GitHub didn’t respond.',
      'Checked 4 min ago',
    ]);
    const signedOut: PullView = {
      ...failedRead,
      problem: null,
      connection: { kind: 'signedOut', login: 'rozed-bot' },
      checked,
    };
    expect(await chipLines(signedOut)).toEqual(['rozed-bot is signed out.', 'Checked 4 min ago']);
    // Before anything was drawn, the failure takes the view's place, and the chip says nothing.
    const first = { ...failedRead, shown: null };
    expect(blocked(first)).toBe(true);
    expect(draw(<Chip view={first} />).textContent).toBe('none');
    // Nor while the connection waits: the view's problem says why, once.
    const resets = Date.now() + 25 * 60_000;
    const limited: PullView = {
      ...first,
      acting: { kind: 'anonymous' },
      connection: { kind: 'rateLimited', login: null, until: resets, secondary: false },
      problem: { kind: 'failed', cause: { kind: 'rateLimit', resets }, retryAt: resets },
    };
    expect(draw(<Chip view={limited} />).textContent).toBe('none');
    const away: PullView = {
      ...first,
      connection: {
        kind: 'offline',
        retryAt: Date.now() + 20_000,
        cause: { kind: 'offline' },
        error: 'fetch failed',
      },
      problem: { kind: 'failed', cause: { kind: 'offline' }, retryAt: Date.now() + 20_000 },
    };
    expect(draw(<Chip view={away} />).textContent).toBe('none');
  });
});

describe('the local copy, on a full disk', () => {
  const full: LocalState = { kind: 'failed', failure: 'diskFull' };

  it('says there that the cache couldn’t be cleared, and fetches again with what could', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const cleared = { now: false };
    installBridge({
      'settings.clearCache': () => {
        if (!cleared.now) throw new Error('The database is locked.');
        return { kept: 0 };
      },
    });
    retried.mockResolvedValue();
    const root = await openDetails(<LocalItem tab={TAB} local={full} view={undefined} />, 'button');
    const button = () => [...root.querySelectorAll('[role="dialog"] button')].at(-1) ?? null;
    const says = () => [
      root.querySelector('[role="dialog"] [role="alert"] p')?.textContent,
      button()?.textContent,
    ];
    /** Presses the button, and lets what that asks main for answer. */
    const press = async () => {
      click(button());
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    };
    expect(says()).toEqual(['Can’t fetch the local copy', 'Clear cache']);
    await press();
    expect(says()).toEqual(['Couldn’t clear the cache', 'Try again']);
    expect(retried).toHaveBeenCalledTimes(1);
    expect(quiet).toHaveBeenCalledTimes(1);
    cleared.now = true;
    await press();
    expect(says()).toEqual(['Can’t fetch the local copy', 'Clear cache']);
    expect(retried).toHaveBeenCalledTimes(2);
  });
});

/** The buttons of the account choice for a pull request `logins` can see. */
function buttons(logins: readonly string[]): string[] {
  const view: PullView = {
    ...failedRead,
    shown: null,
    problem: { kind: 'ask', logins: [...logins] },
  };
  const host = draw(<TabFailed tab={TAB} view={view} />);
  expect(host.querySelector('[data-lo-empty] p')?.textContent).toBe('Choose an account for #80');
  return [...host.querySelectorAll('button')].map((button) => button.textContent ?? '');
}

describe('a tab that needs an account chosen', () => {
  it('offers each of two accounts, or past two, the menu of them, whose key it shows, each the command that takes one', () => {
    expect(buttons(['rozed-bot', 'mira-chen'])).toEqual(['Open as rozed-bot', 'Open as mira-chen']);
    expect(buttons(['rozed-bot', 'mira-chen', 'ravi-k'])).toEqual(['Choose account…ga']);
  });
});
