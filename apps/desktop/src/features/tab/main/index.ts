// The tab feature in main: it keeps the window's tabs, tells the window each time they change, and
// opens them for other features, as links from other apps will. Each view of a pull request's tab,
// one for each layer of a stack it has shown, watches its pull request with its account's poller,
// and fetches its local copy once it's shown. Other features follow a pull request's tab by its
// view on screen. It also copies text and opens github.com pages for every feature, and shows a
// local copy's folder and copies its path. And it keeps the window's own state: the layout every
// pull request's tab draws its row with, and where the window is, how big, and whether it fills
// the screen, which it puts back as the window opens.

import { existsSync } from 'node:fs';

import { RepoRef } from '@lo/github';
import { app, clipboard, dialog, screen, shell, type BrowserWindow } from 'electron';

import { IpcError } from '../../../ipc/contract.ts';
import { openPage } from '../../../main/browser.ts';
import { offlineAfter } from '../../../main/environment.ts';
import { defineFeature, type FeatureContext } from '../../../main/features.ts';
import { provides } from '../../../main/services.ts';
import { tokens } from '../../../main/tokens.ts';
import { github } from '../../accounts/service.ts';
import { settings } from '../../settings/service.ts';
import { login as accountLogin } from '../../accounts/contract.ts';
import {
  contract,
  glossaryOpening,
  heading as headingSchema,
  isGithubPage,
  oid,
  opening as openingSchema,
  queueOpening,
  run as runSchema,
  stack as stackSchema,
  viewIds,
  viewsOnScreen,
  type Tabs,
} from '../contract.ts';
import { tabs } from '../service.ts';
import { before, open as openOn } from '../settings.ts';
import { carryOver } from './carry.ts';
import { Crashes } from './crashes.ts';
import { folderToShow } from './local.ts';
import { Refreshes } from './refreshes.ts';
import { revive } from './revive.ts';
import { TabSends, type TabSubject } from './sends.ts';
import { Starts } from './starts.ts';
import { Switcher } from './switch.ts';
import { createTabs, type TabList } from './tabs.ts';
import { Watcher } from './watcher.ts';
import { createPlaces, createWindowStore, type WindowStore } from './window.ts';

/** A run's layers, as the tab keeps them. */
const runLayers = runSchema.shape.layers;

let kept: TabList | undefined;
let watcher: Watcher | undefined;
let sends: TabSends | undefined;
let switcher: Switcher | undefined;
/** Stops hearing which accounts are removed. */
let stopAccounts: (() => void) | undefined;
/** Stops telling the accounts feature who the tabs act as. */
let stopSends: (() => void) | undefined;
/** Other features following pull requests' tabs, which may start listening before the watcher. */
const following = new Set<(id: string) => void>();
/**
 * Other features following the tabs themselves: which are open, and which is on screen, each pull
 * request's tab by its view on screen.
 */
const watchingTabs = new Set<(value: Tabs) => void>();

const log = (line: string) => console.error(`tab: ${line}`);

/** What the window stopped on, crashed or hung. */
const crashes = new Crashes();

/** The tabs as the window hears of them, with what it draws a view without. */
function told(value: Tabs): Tabs {
  const without = crashes.of(viewIds(value.tabs));
  return without ? { ...value, without } : value;
}

/** What reads each part of a tab again as the reader asks, all at once. */
const refreshes = new Refreshes(log);

/** The tabs, read from the database the first time anything asks for them. */
function tabsOf({ database, publish }: FeatureContext<typeof contract>): TabList {
  kept ??= createTabs({
    database,
    changed: (value) => {
      publish('tabs', told(value));
      watcher?.follow(value);
      const views = viewsOnScreen(value);
      for (const listener of watchingTabs) {
        try {
          listener(views);
        } catch (error) {
          log(`a listener failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    },
  });
  return kept;
}

let windowStore: WindowStore | undefined;

/** The window's own state, read from the database the first time anything asks for it. */
function windowOf({ database }: FeatureContext<typeof contract>): WindowStore {
  windowStore ??= createWindowStore(database, {
    left: { min: tokens.size('lo-panel-left-min-w'), max: tokens.size('lo-panel-left-max-w') },
    threads: { min: tokens.size('lo-panel-right-min-w'), max: tokens.size('lo-panel-right-max-w') },
  });
  return windowStore;
}

/** Stops keeping the windows' places, which the feature does from the time it starts. */
let stopPlaces: (() => void) | undefined;

/** Stops bringing the windows back, each by its own. */
const stopRevivals = new Set<() => void>();

/** Stops watching the key `tab.open` replaced. */
let stopBefore: (() => void) | undefined;

/** The watcher, which starts with the feature. */
function watching(): Watcher {
  if (!watcher) throw new IpcError('unavailable', 'Tabs aren’t ready yet.');
  return watcher;
}

/** The watcher, once it's checked that `id` is a view of a pull request's tab. */
function pullTab(id: string): Watcher {
  const running = watching();
  if (!running.has(id)) {
    throw new IpcError('missing', 'There’s no pull request’s tab with that id.');
  }
  return running;
}

/** What tab `id`, or view `id`, is of now: who it acts as, and in which repository. */
function subjectOf(id: string): TabSubject | undefined {
  const pull = watcher?.info(id);
  if (pull) {
    const { owner, name } = pull.repository;
    const { acting } = pull;
    return {
      login: acting?.kind === 'account' ? acting.login : undefined,
      repo: new RepoRef(owner, name),
    };
  }
  const tab = kept?.list().tabs.find((each) => each.id === id);
  return tab?.kind === 'queue' || tab?.kind === 'glossary'
    ? { login: tab.login, repo: new RepoRef(tab.owner, tab.repo) }
    : undefined;
}

/** The accounts the tabs open on `repo` act as: its pull requests', its merge queues' and its glossary's. */
function actingIn(repo: RepoRef): string[] {
  const others = (kept?.list().tabs ?? []).flatMap((tab) =>
    (tab.kind === 'queue' || tab.kind === 'glossary') &&
    new RepoRef(tab.owner, tab.repo).equals(repo)
      ? [tab.login]
      : [],
  );
  return [...(watcher?.acting(repo) ?? []), ...others];
}

/** What switches a repository's account, which starts with the feature. */
function switching(): Switcher {
  if (!switcher) throw new IpcError('unavailable', 'Tabs aren’t ready yet.');
  return switcher;
}

/** Who each tab sends as, which starts with the feature. */
function sending(): TabSends {
  if (!sends) throw new IpcError('unavailable', 'Tabs aren’t ready yet.');
  return sends;
}

export default defineFeature(contract, {
  uses: [github, settings],
  provide: (context) => [
    provides(tabs, {
      list: () => viewsOnScreen(tabsOf(context).list()),
      // Checked as a request's input is: what another feature hands over may come from a link.
      open: (opening, as, heading) =>
        tabsOf(context).open(
          opening.kind === 'queue'
            ? queueOpening.parse(opening)
            : opening.kind === 'glossary'
              ? glossaryOpening.parse(opening)
              : openingSchema.parse(opening),
          as === undefined ? undefined : { login: accountLogin.parse(as.login) },
          headingSchema.optional().parse(heading),
        ),
      acting: (repo) => tabsOf(context).acting(repo),
      // Checked too: the stack's numbers and branch come from GitHub.
      setLayers: (id, stack) =>
        tabsOf(context).setLayers(id, stack === undefined ? undefined : stackSchema.parse(stack)),
      // Checked too: the layers and the start come from GitHub.
      openRun: (id, run) =>
        tabsOf(context).openRun(id, {
          layers: runLayers.parse(run.layers),
          start: oid.parse(run.start),
        }),
      pull: (id) => watcher?.info(id),
      written: (id, login) => watcher?.written(id, login),
      onPull(listener) {
        following.add(listener);
        return () => {
          following.delete(listener);
        };
      },
      onTabs(listener) {
        watchingTabs.add(listener);
        return () => {
          watchingTabs.delete(listener);
        };
      },
      // Checked too: the commit comes from GitHub.
      compareFrom: (id, commit) =>
        watcher?.compareFrom(id, commit === undefined ? undefined : oid.parse(commit)),
      ownStart: (id, commit) => watcher?.ownStart(id, commit),
      clone: (id) => watcher?.clone(id),
      drawn: (id, head) => watcher?.drawn(id, head),
      stay: (id, head) => watcher?.stay(id, head),
      takeStart: (id) => watcher?.takeStart(id),
      place: (id, part) => tabsOf(context).place(id, part),
      keepPlace: (id, part, place) => tabsOf(context).keepPlace(id, part, place),
      begin: (id, login) => sending().begin(id, login),
      sending: (...asked) => sending().sending(...asked),
      onRefresh: (refresher, shows) => refreshes.listen(refresher, shows),
    }),
  ],
  handlers: {
    list: (_input, context) => told(tabsOf(context).whole()),
    open: (opening, context) => tabsOf(context).open(opening),
    close({ ids = [] }, context) {
      tabsOf(context).close(...ids);
    },
    reopen(_input, context) {
      tabsOf(context).reopen();
    },
    select(choice, context) {
      tabsOf(context).select(choice);
    },
    layer: ({ id, number, heading }, context) => tabsOf(context).layer(id, number, heading),
    move: (input, context) =>
      'to' in input
        ? tabsOf(context).move(input.id, input.to, input.strip)
        : tabsOf(context).step(input.id, input.step, input.strip),
    state: ({ id }) => watching().snapshot(id),
    reload: ({ id, head }) => pullTab(id).reload(id, head),
    takeStart({ id }) {
      pullTab(id).takeStart(id);
    },
    showWhole({ id }, context) {
      crashes.show(id, Date.now());
      context.publish('tabs', told(tabsOf(context).list()));
    },
    retry({ id }) {
      pullTab(id).retry(id);
    },
    refresh: ({ id, front }) => refreshes.refresh(id, front),
    showLocal({ id }) {
      // The clone's folder as main keeps it, shown in its folder and never opened, so nothing in
      // it runs.
      shell.showItemInFolder(folderToShow(pullTab(id).localFolder(id), existsSync));
    },
    async copyLocal({ id }) {
      const folder = pullTab(id).localFolder(id);
      if (folder === undefined) throw new IpcError('notReady', 'The local copy isn’t ready.');
      await clipboard.writeText(folder);
    },
    async choose({ id, login }) {
      await pullTab(id).choose(id, login);
    },
    accountsFor: ({ id }) => switching().accounts(id),
    switchAccount: ({ id, login }) => switching().switch(id, login),
    async copy({ text }) {
      await clipboard.writeText(text);
    },
    layout: (_input, context) => windowOf(context).layout(),
    keepLayout(layout, context) {
      windowOf(context).keepLayout(layout);
    },
    keepPlace({ id, part, place }, context) {
      tabsOf(context).keepPlace(id, part, place ?? undefined);
    },
    async openExternal({ url }) {
      // The contract refuses anything else; this holds even if it's loosened.
      if (!isGithubPage(url)) throw new IpcError('refused', 'Only pages on github.com open.');
      // In the system's browser, or the program `LO_BROWSER` names in a build run from source.
      await openPage(url);
    },
  },
  start(context) {
    // Each window opens where the last one was.
    const placing = createPlaces(windowOf(context), log);
    const follow = (_event: unknown, window: BrowserWindow) =>
      placing.follow(
        window,
        screen.getAllDisplays().map((display) => display.workArea),
      );
    app.on('browser-window-created', follow);
    // Each comes back where it was if it crashes or hangs.
    const reviving = (_event: unknown, window: BrowserWindow) => {
      const stop = revive(window, {
        stopped: () => {
          const { tabs: open, active } = viewsOnScreen(tabsOf(context).list());
          const shown = open.find((tab) => tab.id === active);
          return crashes.stopped(shown?.kind === 'pull' ? shown.id : undefined, Date.now());
        },
        ask: async (question) => (await dialog.showMessageBox(window, question)).response,
        asked: () => crashes.asked(),
        back: () => context.publish('crashed', true),
        quit: () => app.quit(),
        log,
      });
      stopRevivals.add(stop);
      window.once('closed', () => stopRevivals.delete(stop));
    };
    app.on('browser-window-created', reviving);
    stopPlaces = () => {
      app.off('browser-window-created', follow);
      app.off('browser-window-created', reviving);
      placing.stop();
    };
    // The window reads it as a pull request's tab opens, and changes it from Settings.
    const file = context.use(settings);
    file.declare(openOn);
    // A value saved under the key it replaced, carried over once.
    stopBefore = file.watch(before, (value) => {
      if (value !== null) void carryOver(file, value, log);
    });
    const list = tabsOf(context);
    watcher = new Watcher({
      offlineAfter: offlineAfter({ packaged: app.isPackaged, env: process.env }),
      github: context.use(github),
      git: context.git,
      publish: {
        pull: (value) => context.publish('pull', value),
        files: (value) => context.publish('files', value),
        local: (value) => context.publish('local', value),
      },
      store: {
        kept: (id) => list.kept(id),
        acting: (repo) => list.acting(repo),
        keep(id, { title, state, saved, login, repository }) {
          if (title !== undefined && state !== undefined) {
            list.describe(id, { title, state, saved });
          }
          if (login !== undefined || repository !== undefined) {
            list.remember(id, { login, repository });
          }
        },
        forgetAccount: (login) => list.forgetAccount(login),
      },
      starts: new Starts(context.database),
      log,
    });
    watcher.onChange((id) => {
      for (const listener of following) listener(id);
    });
    const reading = watcher;
    const accounts = context.use(github);
    stopAccounts = accounts.onEvent((event) => {
      if (event.kind === 'removed') list.forgetAccount(event.login);
    });
    sends = new TabSends({ sends: accounts.sends, subject: subjectOf });
    stopSends = accounts.sends.follow(actingIn);
    const changing = new Switcher({
      github: accounts,
      tabs: {
        subject: subjectOf,
        names: (id, also) => list.names(id, also),
        waiting: (repos) => sending().waiting(repos),
        // The tabs first, all in one write: one that can't be made changes none of them.
        actAs(poller, names) {
          list.actAs(poller.login, names);
          reading.actAs(poller, names);
        },
      },
      publish: (value) => context.publish('accounts', value),
      log,
    });
    switcher = changing;
    watcher.onChange(() => changing.changed());
    watchingTabs.add(() => changing.changed());
    // A pull request's tab reads its pull request, what the diff and the timeline show first while
    // they're on screen, and the open pull requests its stack's tree is drawn from, if it has one.
    refreshes.listen(
      (id, front) =>
        reading.has(id)
          ? reading.refresh(id, {
              front,
              list: list
                .list()
                .tabs.some(
                  (tab) =>
                    tab.kind === 'pull' && tab.stack !== undefined && viewIds([tab]).includes(id),
                ),
            })
          : undefined,
      ['diff', 'timeline'],
    );
    watcher.follow(list.list());
  },
  stop() {
    stopPlaces?.();
    stopPlaces = undefined;
    for (const stop of stopRevivals) stop();
    stopRevivals.clear();
    stopBefore?.();
    stopBefore = undefined;
    following.clear();
    watchingTabs.clear();
    refreshes.clear();
    stopAccounts?.();
    stopAccounts = undefined;
    stopSends?.();
    stopSends = undefined;
    switcher?.stop();
    watcher?.stop();
  },
});
