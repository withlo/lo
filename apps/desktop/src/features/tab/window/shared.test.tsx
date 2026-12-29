// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

import { LOADING_DELAY_MS } from '@lo/ui';
import { NO_TARGET } from '@lo/ui/commands';

import { setMiddle } from '../../../window/commands/registry.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import type { Tab } from '../contract.ts';
import { viewFocus } from './layout.ts';
import { middleIds, opening, panels, wentAtOnce } from './panels.ts';
import {
  activeTab,
  focusNowhereFor,
  middleShown,
  onClosed,
  onPullView,
  onTabSwitch,
  onViewsShown,
  openedOn,
  pullOf,
  setViewsShown,
  showingMiddle,
  showInstead,
  showMiddle,
  showTabOf,
  stillChoosing,
  tabState,
  useActiveTab,
  usePostMedia,
  useRunLayers,
  useTabState,
  waitLeft,
  type PullView,
} from './shared.ts';
import { showPull, showTabs } from './store.ts';

/** How long each tab has waited, as its placeholders say: nothing for one not waiting. */
const waited = vi.hoisted(() => new Map<string, number>());

vi.mock(import('./Placeholder.tsx'), async (original) => ({
  ...(await original()),
  waitedFor: (tab: string) => waited.get(tab),
}));

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

const fd: Tab = { id: 'fd', kind: 'pull', owner: 'sharkdp', repo: 'fd', number: 2212 };
const bat: Tab = { id: 'bat', kind: 'pull', owner: 'sharkdp', repo: 'bat', number: 7 };

afterEach(() => {
  showTabs({ tabs: [{ id: 'recent', kind: 'recent' }], active: 'recent' });
});

/** Renders `element` into a fresh root, and what it shows. */
function render(element: ReactNode): { text: () => string } {
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(element));
  onTestFinished(() => act(() => root.unmount()));
  return { text: () => container.textContent };
}

/** The tab on screen, by its repository and number. */
function Title() {
  const tab = useActiveTab();
  return tab?.kind === 'pull' ? `${tab.repo}#${tab.number}` : 'none';
}

describe('the tab on screen', () => {
  it('is what main last said, and re-renders what reads it', () => {
    showTabs({ tabs: [fd, bat], active: 'fd' });
    expect(activeTab()).toBe(fd);
    const shown = render(<Title />);
    expect(shown.text()).toBe('fd#2212');
    act(() => showTabs({ tabs: [fd, bat], active: 'bat' }));
    expect(shown.text()).toBe('bat#7');
  });
});

describe('a wait for a first read', () => {
  it('counts from the view’s first coming on screen, and shows nothing at least', () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    showTabs({ tabs: [fd, bat], active: 'fd' });
    vi.advanceTimersByTime(400);
    expect(waitLeft('fd', 1_000)).toBe(600);
    // Not on screen yet, it begins now.
    expect(waitLeft('bat', 1_000)).toBe(1_000);
    showTabs({ tabs: [fd, bat], active: 'bat' });
    vi.advanceTimersByTime(400);
    showTabs({ tabs: [fd, bat], active: 'fd' });
    expect(waitLeft('fd', 1_000)).toBe(LOADING_DELAY_MS);
    expect(waitLeft('bat', 1_000)).toBe(600);
    // Closed and opened again, it begins anew.
    showTabs({ tabs: [bat], active: 'bat' });
    showTabs({ tabs: [fd, bat], active: 'fd' });
    expect(waitLeft('fd', 1_000)).toBe(1_000);
  });
});

/** View `id` as main says it. */
const viewSaid = (id: string): PullView => ({
  id,
  loading: false,
  acting: null,
  header: null,
  connection: { kind: 'live' },
  problem: null,
  shown: null,
  newer: null,
});

describe('a view of a pull request', () => {
  it('is heard each time main says it anew, and no other', () => {
    showTabs({ tabs: [fd, bat], active: 'fd' });
    const heard = vi.fn<() => void>();
    const stop = onPullView('fd', heard);
    showPull(viewSaid('bat'));
    expect(heard).not.toHaveBeenCalled();
    showPull(viewSaid('fd'));
    showPull({ ...viewSaid('fd'), loading: true });
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    showPull(viewSaid('fd'));
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

/** Whether a post in view `tab` loads its picture and its video, from the tab's account. */
function Media({ tab }: { tab: string }) {
  const { images, videos } = usePostMedia(tab);
  const at = 'https://github.com/user-attachments/assets/2b7f1c1e-0a51-4d0b-9f6a-3c1a7f3b8a10';
  return [images(at), videos(at)].map((address) => (address === undefined ? 'link' : 'drawn'));
}

describe('a view the window stopped on twice', () => {
  it('loads none of its posts’ pictures and videos, until it’s drawn whole again', () => {
    showTabs({ tabs: [fd, bat], active: 'fd', without: { fd: 'media' } });
    const [stopped, other] = [render(<Media tab="fd" />), render(<Media tab="bat" />)];
    expect([stopped.text(), other.text()]).toEqual(['linklink', 'drawndrawn']);
    act(() => showTabs({ tabs: [fd, bat], active: 'fd' }));
    expect(stopped.text()).toBe('drawndrawn');
  });
});

describe('a stack’s tab on screen', () => {
  const stack: Tab = { ...fd, title: 'Add --jemalloc', layer: 2213, layers: [2212, 2213] };

  it('is its view on screen, by the view’s id and its layer’s number', () => {
    showTabs({ tabs: [stack, bat], active: 'fd' });
    expect(activeTab()).toEqual({
      id: 'fd:2213',
      kind: 'pull',
      owner: 'sharkdp',
      repo: 'fd',
      number: 2213,
      title: 'Add --jemalloc',
    });
    // The same view each time it's asked for, until main says something new.
    expect(activeTab()).toBe(activeTab());
    const shown = render(<Title />);
    expect(shown.text()).toBe('fd#2213');
    act(() => showTabs({ tabs: [{ ...stack, layer: undefined }, bat], active: 'fd' }));
    expect(shown.text()).toBe('fd#2212');
    expect(activeTab()?.id).toBe('fd');
  });

  it('keeps each view’s state and what main said of it until the tab closes', () => {
    const count = tabState(() => 0);
    showTabs({ tabs: [stack, bat], active: 'fd' });
    count.set('fd', 3);
    count.set('fd:2213', 4);
    const view: PullView = {
      id: 'fd:2213',
      loading: false,
      acting: null,
      header: null,
      connection: { kind: 'live' },
      problem: null,
      shown: null,
      newer: null,
    };
    showPull(view);
    showTabs({ tabs: [{ ...stack, layer: undefined }, bat], active: 'bat' });
    expect([count.get('fd'), count.get('fd:2213')]).toEqual([3, 4]);
    expect(pullOf('fd:2213')).toBe(view);
    // A view of a layer the tab has none of isn't kept.
    showPull({ ...view, id: 'fd:2214' });
    expect(pullOf('fd:2214')).toBeUndefined();
    showTabs({ tabs: [bat], active: 'bat' });
    expect([count.get('fd'), count.get('fd:2213')]).toEqual([0, 0]);
    expect(pullOf('fd:2213')).toBeUndefined();
  });

  it('says which views closed, a layer’s as the stack loses it, and each view’s as its tab goes', () => {
    const closed: string[] = [];
    showTabs({ tabs: [stack, bat], active: 'fd' });
    onTestFinished(onClosed((id) => closed.push(id)));
    // Shown on another layer, the stack's views stay open.
    showTabs({ tabs: [{ ...stack, layer: undefined }, bat], active: 'fd' });
    expect(closed).toEqual([]);
    showTabs({ tabs: [{ ...stack, layer: undefined, layers: [2212] }, bat], active: 'fd' });
    expect(closed).toEqual(['fd:2213']);
    showTabs({ tabs: [bat], active: 'bat' });
    expect(closed).toEqual(['fd:2213', 'fd']);
  });
});

describe('a merge queue’s tab, or a glossary’s', () => {
  it('says its repo was switched to another account, whatever case its name comes in', () => {
    const repo = { owner: 'rozed-dev', repo: 'e2e' };
    const tabs = (queue: string, glossary: string): Tab[] => [
      bat,
      { id: 'q', kind: 'queue', ...repo, branch: 'main', login: queue },
      { id: 'g', kind: 'glossary', ...repo, login: glossary },
    ];
    const switched: string[] = [];
    onTestFinished(onTabSwitch((id) => switched.push(id)));
    showTabs({ tabs: tabs('rozed-bot', 'rozed-bot'), active: 'q' });
    showTabs({ tabs: tabs('Rozed-Bot', 'rozed-bot'), active: 'g' });
    expect(switched).toEqual([]);
    showTabs({ tabs: tabs('elle-kzn', 'elle-kzn'), active: 'g' });
    expect(switched).toEqual(['q', 'g']);
    showTabs({ tabs: [bat], active: 'bat' });
  });
});

/** The layers the run view `id` spans, as the empty states of other views name them. */
function Layers({ id }: { id: string }) {
  return useRunLayers(id);
}

describe('a run of a stack’s layers on screen as one diff', () => {
  it('names its layers by their places in its tab’s stack, once the stack holds them', () => {
    const run = { layers: [2213, 2214], start: 'a'.repeat(40), from: 2213 };
    showTabs({ tabs: [{ ...fd, run }, bat], active: 'fd' });
    const shown = render(<Layers id="fd:2213-2214" />);
    expect(shown.text()).toBe('these layers');
    const stack = { layers: [2212, 2213, 2214], root: 'main' };
    act(() => showTabs({ tabs: [{ ...fd, run, stack }, bat], active: 'fd' }));
    expect(shown.text()).toBe('layers 2–3');
    // A stack that has lost one of them names neither.
    act(() =>
      showTabs({
        tabs: [{ ...fd, run, stack: { ...stack, layers: [2212, 2213] } }, bat],
        active: 'fd',
      }),
    );
    expect(shown.text()).toBe('these layers');
  });
});

describe('showing another tab', () => {
  it('asks main for the tab that holds a view, and for nothing where it’s on screen or gone', async () => {
    const bridge = installBridge({ 'tab.select': () => undefined });
    showTabs({ tabs: [fd, bat], active: 'fd' });
    await showTabOf('fd');
    await showTabOf('gone');
    expect(bridge.calls).toEqual([]);
    await showTabOf('bat');
    expect(bridge.calls).toEqual([['tab.select', { id: 'bat' }]]);
  });
});

describe('state kept for each tab', () => {
  it('starts as made, once a tab, and keeps each tab’s apart', () => {
    let made = 0;
    const open = tabState(() => {
      made += 1;
      return { folders: ['src'] };
    });
    showTabs({ tabs: [fd, bat], active: 'fd' });
    expect(open.get('fd')).toEqual({ folders: ['src'] });
    // The same value each time it's asked for, until it's set.
    expect(open.get('fd')).toBe(open.get('fd'));
    expect(made).toBe(1);
    open.update('fd', ({ folders }) => ({ folders: [...folders, 'docs'] }));
    open.set('bat', { folders: [] });
    expect(open.get('fd')).toEqual({ folders: ['src', 'docs'] });
    expect(open.get('bat')).toEqual({ folders: [] });
  });

  it('holds undefined as a value of its own', () => {
    const picked = tabState<string | undefined>(() => 'README.md');
    picked.set('fd', undefined);
    expect(picked.get('fd')).toBeUndefined();
  });

  it('goes as its tab closes, and starts afresh for a tab opened since', () => {
    const count = tabState(() => 0);
    showTabs({ tabs: [fd, bat], active: 'fd' });
    count.set('fd', 3);
    count.set('bat', 5);
    showTabs({ tabs: [bat], active: 'bat' });
    expect(count.get('bat')).toBe(5);
    expect(count.get('fd')).toBe(0);
  });

  it('re-renders what reads a tab’s value when it’s set, and only that tab’s', () => {
    const count = tabState(() => 0);
    showTabs({ tabs: [fd, bat], active: 'fd' });
    let renders = 0;
    function Count({ tab }: { tab: string }) {
      renders += 1;
      return `${tab}: ${useTabState(count, tab, (value) => value * 2)}`;
    }
    const shown = render(<Count tab="fd" />);
    expect(shown.text()).toBe('fd: 0');
    act(() => count.set('fd', 2));
    expect(shown.text()).toBe('fd: 4');
    const before = renders;
    act(() => count.set('bat', 9));
    expect(renders).toBe(before);
  });
});

describe('the middle views', () => {
  it('show one by its id, as the tab draws them, and say when the tab has no such view', () => {
    showTabs({ tabs: [fd, bat], active: 'fd' });
    const drawn = middleIds.ids;
    onTestFinished(() => {
      middleIds.ids = drawn;
    });
    middleIds.ids = ['overview.view', 'diff.view', 'diff.whole'];
    expect(showMiddle('fd', 'diff.whole')).toBe(true);
    expect(panels.get('fd').middle).toBe('diff.whole');
    expect(panels.get('bat').middle).toBeUndefined();
    expect(showMiddle('fd', 'timeline.view')).toBe(false);
    expect(showInstead('fd')).toBe(false);
    expect(panels.get('fd').middle).toBe('diff.whole');
    expect(showMiddle('fd', 'diff.view')).toBe(true);
    expect(panels.get('fd')).toEqual({ middle: 'diff.view' });
  });

  it('say which the tab opened on, and show the timeline in place of one that’s gone', () => {
    showTabs({ tabs: [fd, bat], active: 'fd' });
    const drawn = middleIds.ids;
    onTestFinished(() => {
      middleIds.ids = drawn;
      opening.clear();
    });
    middleIds.ids = ['overview.view', 'diff.view', 'timeline.view'];
    // As the tab is first drawn, before its panels keep what it opened on.
    opening.set('bat', 'overview.view');
    expect(openedOn('bat')).toBe('overview.view');
    expect(middleShown('bat')).toBe('overview.view');
    // Kept, the overview hands over to the timeline.
    opening.delete('bat');
    panels.update('bat', (current) => ({
      ...current,
      middle: 'overview.view',
      opened: 'overview.view',
    }));
    expect(showInstead('bat')).toBe(true);
    expect(middleShown('bat')).toBe('timeline.view');
    expect(openedOn('bat')).toBe('overview.view');
    // The overview gone while it's on screen, the timeline stands in until it's back.
    showMiddle('bat', 'overview.view');
    middleIds.ids = ['diff.view', 'timeline.view'];
    expect(middleShown('bat')).toBe('timeline.view');
    middleIds.ids = ['overview.view', 'diff.view', 'timeline.view'];
    expect(middleShown('bat')).toBe('overview.view');
  });

  it('say one is on screen only once a tab that opened on it has chosen to stay there, as it does when the reader asks for it', () => {
    showTabs({ tabs: [fd, bat], active: 'fd' });
    const { ids, choosing } = middleIds;
    let chosen = false;
    middleIds.ids = ['overview.view', 'diff.view', 'timeline.view'];
    middleIds.choosing = [
      { now: () => !chosen, subscribe: () => () => {}, stay: () => (chosen = true) },
      undefined,
      undefined,
    ];
    onTestFinished(() => {
      Object.assign(middleIds, { ids, choosing });
    });
    panels.set('fd', { middle: 'overview.view', opened: 'overview.view' });
    setViewsShown('fd', ['overview.view']);
    const handler = showingMiddle('overview.view');
    expect(handler.checked?.(NO_TARGET)).toBe(false);
    expect(stillChoosing('fd')).toBe(true);
    expect(showMiddle('fd', 'overview.view')).toBe(true);
    expect(chosen).toBe(true);
    expect(handler.checked?.(NO_TARGET)).toBe(true);
    expect(stillChoosing('fd')).toBe(false);
    // A tab that opened on another view has chosen: it's on the overview as it's shown there.
    chosen = false;
    panels.set('fd', { middle: 'overview.view', opened: 'diff.view' });
    expect(handler.checked?.(NO_TARGET)).toBe(true);
    expect(stillChoosing('fd')).toBe(false);
    expect(showMiddle('fd', 'overview.view')).toBe(true);
    expect(chosen).toBe(false);
  });

  it('are told as a tab first draws them, and each time it draws others', () => {
    showTabs({ tabs: [fd, bat], active: 'fd' });
    const heard: [string, readonly string[]][] = [];
    const stop = onViewsShown((tab, ids) => heard.push([tab, ids]));
    setViewsShown('fd', ['overview.view']);
    setViewsShown('fd', ['overview.view']);
    setViewsShown('fd', ['overview.view', 'diff.view']);
    setViewsShown('bat', ['diff.view']);
    stop();
    setViewsShown('bat', ['timeline.view']);
    expect(heard).toEqual([
      ['fd', ['overview.view']],
      ['fd', ['overview.view', 'diff.view']],
      ['bat', ['diff.view']],
    ]);
  });

  it('have the view switch go to the timeline at once where the tab goes there by itself before its wait shows', () => {
    showTabs({ tabs: [fd, bat], active: 'fd' });
    const drawn = middleIds.ids;
    onTestFinished(() => {
      middleIds.ids = drawn;
      waited.clear();
    });
    middleIds.ids = ['overview.view', 'diff.view', 'timeline.view'];
    // As it opens, a moment into its wait: the reader has seen nothing to follow.
    waited.set('fd', LOADING_DELAY_MS - 1);
    expect(showInstead('fd', true)).toBe(true);
    expect(wentAtOnce.get('fd')).toBe('timeline.view');
    wentAtOnce.set('fd', undefined);
    // Once its wait shows, the thumb slides there, as it does for what the reader does.
    waited.set('bat', LOADING_DELAY_MS);
    expect(showInstead('bat', true)).toBe(true);
    expect(wentAtOnce.get('bat')).toBeUndefined();
    showMiddle('bat', 'overview.view');
    waited.set('bat', 0);
    expect(showInstead('bat')).toBe(true);
    expect(wentAtOnce.get('bat')).toBeUndefined();
  });
});

/** The window's middle with the code beside a reading view, each with a view drawn in it. */
function drawTwo() {
  const main = document.createElement('main');
  main.setAttribute('data-lo-middle', '');
  main.tabIndex = -1;
  const view = (sheet: string) => {
    const section = document.createElement('section');
    section.setAttribute('data-lo-sheet', sheet);
    const own = document.createElement('div');
    own.tabIndex = -1;
    section.append(own);
    main.append(section);
    return own;
  };
  const reading = view('reading');
  const code = view('code');
  // The reading view's note while it waits, which holds keys typed meanwhile.
  const note = document.createElement('div');
  note.setAttribute('data-lo-middle', '');
  note.tabIndex = -1;
  reading.append(note);
  const panel = document.createElement('button');
  document.body.append(main, panel);
  const focus = viewFocus.now;
  onTestFinished(() => {
    viewFocus.now = focus;
    main.remove();
    panel.remove();
  });
  return { main, reading, code, note, panel };
}

/** The tab `fd` on screen on `ids`, each drawn in its place with something to take focus, and a tree. */
function onViews(...ids: string[]) {
  showTabs({ tabs: [fd, bat], active: 'fd' });
  const { ids: were, choosing } = middleIds;
  Object.assign(middleIds, { ids: ['overview.view', 'diff.view', 'timeline.view'], choosing: [] });
  panels.set('fd', { middle: ids[0], opened: ids[0] });
  setViewsShown('fd', ids);
  const main = document.createElement('main');
  main.setAttribute('data-lo-middle', '');
  main.tabIndex = -1;
  const views = document.createElement('div');
  views.setAttribute('data-lo-views', '');
  const tree = document.createElement('div');
  tree.tabIndex = -1;
  document.body.append(tree, main);
  main.append(views);
  const stops = ids.map((id) => {
    const view = document.createElement('div');
    view.setAttribute('data-lo-middle-view', id);
    const own = document.createElement('div');
    own.tabIndex = -1;
    view.append(own);
    views.append(view);
    return setMiddle({
      focus: () => own.focus(),
      root: () => own,
      holds: (focused) => focused === own,
      here: () => undefined,
    });
  });
  onTestFinished(() => {
    for (const stop of stops) stop();
    main.remove();
    tree.remove();
    Object.assign(middleIds, { ids: were, choosing });
  });
  tree.focus();
  const on = () => {
    const { activeElement } = document;
    if (activeElement === tree) return 'tree';
    if (activeElement === main) return 'nowhere';
    return activeElement?.parentElement?.getAttribute('data-lo-middle-view');
  };
  return { on, press: (id: string) => void showingMiddle(id).run(NO_TARGET) };
}

describe('the key of a view', () => {
  it('goes to one on screen already, from a panel or the view beside it, and shows nothing else', () => {
    const { on, press } = onViews('timeline.view', 'diff.view');
    for (const id of ['timeline.view', 'diff.view', 'timeline.view']) {
      press(id);
      expect(on()).toBe(id);
    }
    expect(panels.get('fd').middle).toBe('timeline.view');
  });

  it('has one that comes in place of the only one on screen take the keyboard as it’s drawn', () => {
    const { on, press } = onViews('timeline.view');
    press('diff.view');
    expect(panels.get('fd').middle).toBe('diff.view');
    // For the view that comes to take.
    expect(on()).toBe('nowhere');
  });
});

describe('focus nowhere in particular', () => {
  it('goes to the view with focus, of two side by side', () => {
    const { main, reading, code } = drawTwo();
    main.focus();
    viewFocus.now = 'reading';
    expect(focusNowhereFor(reading)).toBe(true);
    expect(focusNowhereFor(code)).toBe(false);
    viewFocus.now = 'code';
    expect(focusNowhereFor(reading)).toBe(false);
    expect(focusNowhereFor(code)).toBe(true);
  });

  it('isn’t a waiting view’s note, which the code beside leaves to that view', () => {
    const { reading, code, note } = drawTwo();
    viewFocus.now = 'reading';
    note.focus();
    expect(focusNowhereFor(code)).toBe(false);
    viewFocus.now = 'code';
    expect(focusNowhereFor(code)).toBe(false);
    // The note's view takes it back as itself, not as focus nowhere in particular.
    expect(focusNowhereFor(reading)).toBe(false);
  });

  it('is focus left in a view now hidden, but not focus in a view or a panel', () => {
    const { reading, code, panel } = drawTwo();
    viewFocus.now = 'code';
    reading.focus();
    expect(focusNowhereFor(code)).toBe(false);
    reading.closest('section')?.setAttribute('inert', '');
    expect(focusNowhereFor(code)).toBe(true);
    panel.focus();
    expect(focusNowhereFor(code)).toBe(false);
  });

  it('goes to a view drawn outside the two, whichever has focus', () => {
    const own = document.createElement('div');
    document.body.append(own);
    onTestFinished(() => own.remove());
    const was = document.activeElement;
    if (was instanceof HTMLElement) was.blur();
    expect(focusNowhereFor(own)).toBe(true);
  });
});
