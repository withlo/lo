import { handlers, type History, type NoTarget, type TabTarget } from '@lo/ui/commands';
import { createElement } from 'react';

import { menuStale } from '../../../window/commands/bar.ts';
import { openMenuOf } from '../../../window/commands/menus.tsx';
import { announce, fail, remark, saidBy } from '../../../window/commands/notices.tsx';
import { registry } from '../../../window/commands/registry.ts';
import type { WindowFeature } from '../../../window/features.ts';
import { client } from '../../../window/ipc.ts';
import { defineView } from '../../../window/slots.tsx';
import { contract as app } from '../../app/contract.ts';
import { overviews } from '../../overview/window/shared.ts';
import { settingRow } from '../../settings/window/shared.ts';
import { overviewRows } from '../../welcome/window/shared.ts';
import {
  layerOf,
  onScreen,
  viewIds,
  type Choice,
  type PlaceChoice,
  type Tab,
} from '../contract.ts';
import keys from '../keys.ts';
import { open as openOn } from '../settings.ts';
import { follow } from './follow.ts';
import { copyLocalPath, localShowable, showLocalCopy } from './localCopy.ts';
import { main } from './main.ts';
import { moreStore, setMoreOpen } from './more.ts';
import { switchesStore, takeAccounts } from './accounts.ts';
import { choosable, chooseAccount } from './Notes.tsx';
import { OpenOnChoice, OpenOnRow, useOpenOnLine } from './OpenOn.tsx';
import { blocked } from './banners.ts';
import { closeMerged, closeOthers, closeTab, mergedTabs, tabsBeside } from './closing.ts';
import {
  besideDescription,
  besideDrawable,
  besideDrawn,
  drawable,
  drawnRow,
  firstLayout,
  keepLayout,
  layout,
  loadLayout,
  panelDrawn,
  resetLayout,
  resettable,
  resetWidth,
  row,
  steppable,
  stepWidth,
  togglePanel,
  viewCounts,
  type Edge,
} from './layout.ts';
import { inStrip, movable, showable, stepTab } from './order.ts';
import {
  bringView,
  focusView,
  keepPanelFocus,
  kindOf,
  middleIds,
  panels,
  stepAmong,
  toggleBeside,
  toggleRight,
  viewsOf,
} from './panels.ts';
import { keepPlaces } from './places.ts';
import { PullRequestTab } from './PullRequestTab.tsx';
import { refresh, refreshable, refreshingStore } from './refresh.ts';
import { activeTab, kinds, middleShown, openOnGithub, type PullTab, viewsShown } from './shared.ts';
import { pullsStore, showFiles, showLocal, showPull, showTabs, tabsStore } from './store.ts';

declare global {
  interface Window {
    /** The registry's history, for the smoke test, in a build run from source. */
    loHistory?: History;
  }
}

/** Asks main to show a tab. */
function select(choice: Choice): Promise<void> {
  return main().select(choice);
}

/** The command that shows the tab `choice` names, as it's asked, while that's one to show. */
function showing(choice: () => PlaceChoice) {
  return {
    run: () => select(choice()),
    enabled: () => showable(tabsStore.getState(), choice()),
  };
}

/** The command that shows the tab at `position`, from 1, as the strip shows them. */
const nth = (position: number) => showing(() => ({ position, strip: inStrip() }));

/** The pull request's tab on screen, or why a key for one can't run. */
function pullOnScreen(): Extract<Tab, { kind: 'pull' }> | string {
  const tab = activeTab();
  return tab?.kind === 'pull' ? tab : 'Open a pull request first';
}

/**
 * The views `` ` `` and `~` step through, by whether each has a label: those the header's switch
 * lists, or with the code beside, its reading views, which take the reading view's place.
 */
function steppedThrough(two: boolean): readonly boolean[] {
  const { labeled, ids } = middleIds;
  return two ? labeled.map((has, at) => has && kindOf(ids[at]) === 'reading') : labeled;
}

/**
 * Steps the tab on screen's middle view by `step` among those the header's switch lists, round the
 * ends; with the code beside, its reading view among the reading views. A view with no label, such
 * as a file whole, opens from what it shows and isn't stepped to.
 */
function stepMiddle(step: 1 | -1): void {
  const tab = pullOnScreen();
  if (typeof tab === 'string') return;
  const two = besideDrawn();
  const { ids } = middleIds;
  const from = two ? viewsShown(tab.id)[0] : middleShown(tab.id);
  const at = Math.max(0, ids.indexOf(from ?? ''));
  const next = ids[stepAmong(at, step, steppedThrough(two))];
  if (next !== undefined) bringView(tab.id, next, two);
}

/**
 * Why the middle view can't change: there's no pull request on screen, or one view at most, or
 * with the code beside, one reading view.
 */
function middleSteps(): true | string {
  const tab = pullOnScreen();
  if (typeof tab === 'string') return tab;
  const two = besideDrawn();
  const listed = steppedThrough(two).filter(Boolean).length;
  if (listed > 1) return true;
  return two ? 'No other view to show' : 'Only one view so far';
}

/** Why the code can't be put beside a reading view, or taken away, in the tab on screen. */
function besideSwitch(): true | string {
  const tab = activeTab();
  // Recent, Settings and a merge queue have no row to lay out.
  if (tab?.kind !== 'pull') return '';
  const why = rowless();
  if (why !== undefined) return why;
  if (viewCounts.reading === 0 || viewCounts.code === 0) return '';
  return besideDrawable();
}

/** Why `\` has no other view to go to, where the tab shows one. */
const ONE_VIEW = 'Only one view on screen';

/**
 * The other of the two views on screen in tab `tab`, the one on screen, from the one focus is in, or
 * why there's none to go to.
 */
function otherView(tab: PullTab): { readonly id: string } | string {
  const none = rowless();
  if (none !== undefined) return none;
  const saved = layout.getState();
  if (!saved.beside || viewCounts.reading === 0 || viewCounts.code === 0) return ONE_VIEW;
  const id = document.activeElement
    ?.closest('[data-lo-views] [data-lo-middle-view]')
    ?.getAttribute('data-lo-middle-view');
  const shown = viewsShown(tab.id);
  if (!id || !shown.includes(id)) return 'Go to a view first';
  const other = shown.find((each) => each !== id);
  if (other !== undefined) return { id: other };
  // With room for one, the other of the tab's two.
  const two = viewsOf(tab.id, panels.get(tab.id), undefined, true);
  if (!two.beside) return ONE_VIEW;
  return { id: kindOf(id) === 'code' ? two.reading : two.code };
}

/** Whether `\` has another view to go to in the tab on screen, or why not. */
function hasOtherView(): true | string {
  const tab = pullOnScreen();
  if (typeof tab === 'string') return tab;
  const other = otherView(tab);
  return typeof other === 'string' ? other : true;
}

/**
 * Goes to the other view, as `\` does: focus goes into it, or with room for only one, it's drawn in
 * the place of the one that had focus, and takes it.
 */
function goToOtherView(): void {
  const tab = pullOnScreen();
  if (typeof tab === 'string') return;
  const other = otherView(tab);
  if (typeof other === 'string') return;
  const { id } = other;
  if (viewsShown(tab.id).length === 2) {
    focusView(id);
    return;
  }
  panels.update(tab.id, (current) => ({ ...current, middle: id }));
}

/** Asks main what it has for every view of a pull request's tab the window has heard nothing of. */
function catchUp(): void {
  const { views } = pullsStore.getState();
  const unheard = tabsStore
    .getState()
    .tabs.flatMap((tab) => (tab.kind === 'pull' ? viewIds([tab]) : []))
    .filter((id) => !views.has(id));
  for (const id of unheard) {
    main()
      .state({ id })
      .then((state) => {
        if (!state) return;
        // A topic that arrived meanwhile is newer.
        if (!pullsStore.getState().views.has(id)) showPull(state.pull);
        if (state.files && !pullsStore.getState().files.has(id)) showFiles(state.files);
        if (!pullsStore.getState().locals.has(id)) showLocal(state.local);
      })
      .catch((error: unknown) => console.error("Lo couldn't ask about a tab:", error));
  }
}

/** The tab a command acts on: `target`'s, by its id, or the one on screen where it names none. */
function idOf(target: TabTarget | NoTarget): string | undefined {
  return target.kind === 'tab' ? target.tab : undefined;
}

/**
 * The pull request's tab `target` names, or the one on screen, as its view there, or why there's
 * none.
 */
function pullOf(target: TabTarget | NoTarget): Extract<Tab, { kind: 'pull' }> | string {
  const id = idOf(target);
  if (id === undefined) return pullOnScreen();
  const found = tabsStore.getState().tabs.find((tab) => tab.id === id);
  const tab = found && onScreen(found);
  return tab?.kind === 'pull' ? tab : 'Tab isn’t a pull request';
}

/** The link to `target`'s pull request, in a stack's tab the layer it shows, or `''` with none. */
function linkOf(target: TabTarget | NoTarget): string {
  const tab = pullOf(target);
  if (typeof tab === 'string') return '';
  return `https://github.com/${tab.owner}/${tab.repo}/pull/${layerOf(tab)}`;
}

/** Why `target` has no pull request to link to, or `true` when it has. */
function linkable(target: TabTarget | NoTarget): true | string {
  const tab = pullOf(target);
  return typeof tab === 'string' ? tab : true;
}

/** Whether a right-click menu on `target` lists what's done with a pull request: on one's tab. */
function onPull(target: TabTarget | NoTarget): boolean {
  return linkable(target) === true;
}

/** The branch `target`'s pull request merges from, once Lo has read it. */
function branchOf(target: TabTarget | NoTarget): string | undefined {
  const tab = pullOf(target);
  if (typeof tab === 'string') return undefined;
  return pullsStore.getState().views.get(tab.id)?.header?.head.branch;
}

/** Copies `text`, `what` of a pull request, and says so, or what failed. */
async function copy(text: string, what: 'link' | 'branch name'): Promise<void> {
  try {
    await main().copy({ text });
  } catch (error) {
    console.error(`Lo couldn't copy the ${what}:`, error);
    fail(`Couldn’t copy the ${what}`, saidBy(error));
    return;
  }
  announce(`Copied ${what}`);
}

/** Copies the link to `target`'s pull request. */
async function copyLink(target: TabTarget | NoTarget): Promise<void> {
  const link = linkOf(target);
  if (link !== '') await copy(link, 'link');
}

/** Copies the name of the branch `target`'s pull request merges from. */
async function copyBranch(target: TabTarget | NoTarget): Promise<void> {
  const branch = branchOf(target);
  if (branch !== undefined) await copy(branch, 'branch name');
}

/** Opens `target`'s pull request on GitHub, and says so if that failed. */
async function openThere(target: TabTarget | NoTarget): Promise<void> {
  const url = linkOf(target);
  if (url !== '') await openOnGithub(url);
}

/** The banner row's button `kind`, "+1" or Dismiss, on the banner the tab on screen shows. */
function bannerButton(kind: 'more' | 'dismiss'): HTMLElement | undefined {
  const found = document.querySelectorAll<HTMLElement>(
    `[data-lo-banners] [data-lo-banner="${kind}"]`,
  );
  return [...found].find((button) => button.closest('[inert]') === null);
}

/** Whether the banner on screen has the button `kind`, or why not. */
function pressable(kind: 'more' | 'dismiss'): true | string {
  if (bannerButton(kind)) return true;
  const shown = document.querySelector('[data-lo-banners] :is([role="status"], [role="alert"])');
  if (!shown) return 'No messages';
  return kind === 'more' ? 'No other messages' : 'This message can’t be dismissed';
}

/** Why the pull request on screen has no row to lay out: there's none, or it can't be shown. */
function rowless(): string | undefined {
  const tab = pullOnScreen();
  if (typeof tab === 'string') return tab;
  // Its panels' controls are off with the rest of what it can't show, or isn't drawn.
  if (tabsStore.getState().without?.[tab.id] === 'all') return '';
  return blocked(pullsStore.getState().views.get(tab.id)) ? '' : undefined;
}

/** Whether panel `edge` can open or close in the pull request on screen, or why not. */
function switchable(edge: Edge, none: string): true | string {
  const why = rowless();
  if (why !== undefined) return why;
  if ((edge === 'left' ? viewCounts.left : viewCounts.right) === 0) return none;
  return drawable(edge);
}

/** Whether panel `edge` is drawn in the pull request on screen. */
function drawnOnScreen(edge: Edge): boolean {
  return rowless() === undefined && panelDrawn(edge);
}

/** What the app menu shows of the row: which panels are drawn, and which can't be. */
function rowShown(): string {
  const { left, threads, views, cramped } = drawnRow();
  return JSON.stringify([left !== undefined, threads !== undefined, views.length, cramped]);
}

/** Why `target`, a tab or the one on screen, can't be closed, or `true` when it can. */
function closable(target: TabTarget | NoTarget): true | string {
  const { tabs, active } = tabsStore.getState();
  const id = idOf(target) ?? active;
  return tabs.find((tab) => tab.id === id)?.kind === 'recent'
    ? 'Recent pull requests can’t be closed'
    : true;
}

/**
 * Whether a tab's right-click menu lists moving it, and closing it or others: not on Recent pull
 * requests, which never moves or closes and is there alone, so its tab opens no menu with nothing
 * to run.
 */
function notRecent(target: TabTarget | NoTarget): boolean {
  if (target.kind !== 'tab') return true;
  return tabsStore.getState().tabs.find((tab) => tab.id === target.tab)?.kind !== 'recent';
}

export default {
  commands: handlers(keys, {
    show1: nth(1),
    show2: nth(2),
    show3: nth(3),
    show4: nth(4),
    show5: nth(5),
    show6: nth(6),
    show7: nth(7),
    show8: nth(8),
    showLast: showing(() => ({ last: true })),
    next: showing(() => ({ step: 1, strip: inStrip() })),
    previous: showing(() => ({ step: -1, strip: inStrip() })),
    moveLeft: {
      run: (target) => stepTab(target, -1),
      enabled: (target) => movable(tabsStore.getState(), target, -1, inStrip()),
      listed: notRecent,
    },
    moveRight: {
      run: (target) => stepTab(target, 1),
      enabled: (target) => movable(tabsStore.getState(), target, 1, inStrip()),
      listed: notRecent,
    },
    more: {
      run: () => setMoreOpen(true),
      enabled: () => moreStore.getState().folded.length > 0 || 'Every tab fits',
    },
    leftPanel: {
      run: () => {
        togglePanel('left');
      },
      enabled: () => switchable('left', 'No left panel yet'),
      checked: () => drawnOnScreen('left'),
    },
    rightPanel: {
      run: () => toggleRight('key'),
      enabled: () => switchable('threads', 'No threads panel yet'),
      checked: () => drawnOnScreen('threads'),
    },
    beside: {
      run: () => {
        toggleBeside();
      },
      enabled: besideSwitch,
      checked: () => rowless() === undefined && besideDrawn(),
      described: () => besideDescription(overviews.now()),
    },
    otherView: { run: goToOtherView, enabled: hasOtherView },
    widen: { run: () => stepWidth(1), enabled: () => steppable(1) },
    narrow: { run: () => stepWidth(-1), enabled: () => steppable(-1) },
    resetWidth: { run: resetWidth, enabled: resettable },
    resetLayout: {
      run: resetLayout,
      enabled: () => (rowless() === undefined && !firstLayout()) || '',
    },
    nextView: { run: () => stepMiddle(1), enabled: middleSteps },
    previousView: { run: () => stepMiddle(-1), enabled: middleSteps },
    openOnGithub: { run: openThere, enabled: linkable, listed: onPull },
    copyLink: { run: copyLink, enabled: linkable, listed: onPull },
    copyBranch: {
      run: copyBranch,
      enabled: (target) => {
        const on = linkable(target);
        if (on !== true) return on;
        return branchOf(target) !== undefined || 'Branch isn’t known yet';
      },
      listed: onPull,
    },
    refresh: { run: refresh, enabled: refreshable },
    showLocalCopy: { run: showLocalCopy, enabled: localShowable },
    copyLocalPath: { run: copyLocalPath, enabled: localShowable },
    // As a click on the banner's own button, which hands focus on as it does.
    nextBanner: { run: () => bannerButton('more')?.click(), enabled: () => pressable('more') },
    // One that asks where opens its menu as a key does, with its first row ready.
    dismissBanner: {
      run: () => {
        const button = bannerButton('dismiss');
        if (button?.getAttribute('aria-haspopup') === 'menu') openMenuOf(button);
        else button?.click();
      },
      enabled: () => pressable('dismiss'),
    },
    chooseAccount: {
      run: (target) => {
        const tab = activeTab();
        if (tab) chooseAccount(tab, target.kind === 'row' ? target.row : null);
      },
      enabled: () => choosable(activeTab()),
    },
    // Main closes the tab on screen as it has it, so two quick presses close two tabs.
    close: {
      run: (target) => closeTab(idOf(target)),
      enabled: closable,
      listed: notRecent,
    },
    closeOthers: {
      run: (target) => closeOthers(idOf(target)),
      enabled: (target) => tabsBeside(idOf(target)).length > 0 || 'No other tabs',
      listed: notRecent,
    },
    closeMerged: {
      run: closeMerged,
      enabled: () => mergedTabs().length > 0 || 'No merged tabs',
      listed: notRecent,
    },
    reopen: {
      run: () => main().reopen(),
      enabled: () => tabsStore.getState().closed ?? 'No closed tabs',
      // On Recent pull requests, its only row, while there's one to open.
      listed: (target) => notRecent(target) || tabsStore.getState().closed === true,
    },
  }),
  views: [
    defineView(kinds, {
      id: 'tab.pull',
      order: 0,
      render: ({ tab }) => (tab.kind === 'pull' ? createElement(PullRequestTab, { tab }) : null),
    }),
    // Settings › Pull requests, after whether overviews show (5).
    settingRow(openOn, { order: 10, control: OpenOnChoice, useLine: useOpenOnLine }),
    // The welcome's step that says what an overview is, after whether there are overviews (10).
    defineView(overviewRows, {
      id: 'tab.openOnRow',
      order: 20,
      render: () => createElement(OpenOnRow),
    }),
  ],
  start() {
    const tabs = main();
    // The registry and the title follow the tabs from the first time main says what they are.
    follow(registry(), tabsStore, (title) => {
      document.title = title;
    });
    // The layout first, so the first frame of a tab is laid out as it was kept; then each change
    // to it is kept. Without it, the tabs draw on the first layout.
    const laidOut = loadLayout()
      .catch((error: unknown) => console.error("Lo couldn't read the window's layout:", error))
      .finally(keepLayout);
    // Subscribed first, so no change is missed between main giving the tabs and the window having
    // them. One before that is in what main gives, which alone says where the reader was in each.
    let given = false;
    tabs.subscribe('tabs', (value) => {
      if (given) void laidOut.then(() => showTabs(value));
    });
    tabs.subscribe('pull', showPull);
    tabs.subscribe('accounts', takeAccounts);
    tabs.subscribe('files', showFiles);
    tabs.subscribe('local', showLocal);
    tabs.subscribe('crashed', () => remark('Lo’s window crashed and reloaded'));
    tabsStore.subscribe(catchUp);
    keepPlaces((id, part, place) => {
      tabs
        .keepPlace({ id, part, place })
        .catch((error: unknown) => console.error("Lo couldn't keep a tab's place:", error));
    });
    keepPanelFocus();
    // The app menu's checks, and what it dims, follow the tabs and their panels however they move:
    // as the layout changes, and as the row's width puts a panel away or brings it back, but not at
    // each frame of a drag.
    for (const store of [tabsStore, panels, layout, refreshingStore]) {
      store.subscribe(() => menuStale());
    }
    let choice = choosable(activeTab());
    for (const store of [pullsStore, switchesStore]) {
      store.subscribe(() => {
        const now = choosable(activeTab());
        if (now === choice) return;
        choice = now;
        menuStale();
      });
    }
    let shownRow = rowShown();
    row.subscribe(() => {
      const now = rowShown();
      if (now === shownRow) return;
      shownRow = now;
      menuStale();
    });
    tabs
      .list()
      .then(async (value) => {
        given = true;
        await laidOut;
        showTabs(value);
      })
      .catch((error: unknown) => {
        given = true;
        console.error("Lo couldn't list its tabs:", error);
      });
    // The smoke test records places of its own in the history, to walk them by key.
    client(app)
      .info()
      .then(({ packaged }) => {
        if (!packaged) window.loHistory = registry().history;
      })
      .catch((error: unknown) => console.error("Lo couldn't ask how it was built:", error));
  },
} satisfies WindowFeature;
