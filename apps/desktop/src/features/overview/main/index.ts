// The overview feature in main: for each pull request's tab, its overview and its repository's
// definitions, read from GitHub's REST API as the tab's account and sent to the window each time
// they change, with their files on request; for each glossary's tab, its repository's definitions,
// the same way; and an edit of a term of the definitions, or its deletion, written as the tab's
// account. What's read is kept in the database, which clearing the cache empties. While Settings
// turns overviews off, and until Lo has read the settings file, nothing is read.

import { isOnScreen, RepoRef, type GithubClient, type ReadPriorityNow } from '@lo/github';

import { IpcError } from '../../../ipc/contract.ts';
import { jobs } from '../../../ipc/jobs.ts';
import { mainJobs } from '../../../main/background.ts';
import { defineFeature, type FeatureContext } from '../../../main/features.ts';
import { watchPresence } from '../../../main/screen.ts';
import { provides } from '../../../main/services.ts';
import { github } from '../../accounts/service.ts';
import { clearing, settings } from '../../settings/service.ts';
import type { Acting, GlossaryOpening } from '../../tab/contract.ts';
import { tabs } from '../../tab/service.ts';
import { contract } from '../contract.ts';
import { contract as overviewJobs } from '../jobs.ts';
import { overviews } from '../service.ts';
import { auto, collapsed, ignored, on as overviewsOn } from '../settings.ts';
import { Blobs } from './blobs.ts';
import { codeReply, readKey } from './code.ts';
import { Edits } from './edits.ts';
import { GlossaryTabs } from './glossaries.ts';
import { LayerReads } from './layers.ts';
import { SavedRefs } from './saved.ts';
import { installSkill, skillState } from './skill.ts';
import { Overviews } from './switch.ts';
import { KeptStores, Stores, TabStore } from './terms.ts';
import { OverviewTab } from './watch.ts';
import { Workflows } from './workflow.ts';

const followed = new Map<string, OverviewTab>();
/** The overview of the stack each tab follows, beside its own, while the window asks for one. */
const stacks = new Map<string, OverviewTab>();
/** Each followed tab's repository's definitions. */
const definitions = new Map<string, TabStore>();
/** Each glossary's tab's, once the feature has started. */
let glossaries: GlossaryTabs | undefined;
const stops: (() => void)[] = [];
/** Whether overviews are on, as the settings file says: off until Lo has read it. */
const switched = new Overviews();
/**
 * Whether Lo's window is on screen, in front or behind another window, which reads the ref on
 * screen more often.
 */
let foreground = false;
let kept: Kept | undefined;

/** What's kept of overviews and definitions. */
interface Kept {
  blobs: Blobs;
  saved: SavedRefs;
  /** Stacks' overviews. */
  stacked: SavedRefs;
  stores: Stores;
  /** What stacks' layers' overviews and descriptions were read. */
  layers: LayerReads;
  /** The edits of the definitions main writes. */
  edits: Edits;
  /** Which overview workflow each repository has. */
  workflows: Workflows;
}

const log = (line: string) => console.error(`overview: ${line}`);

/** The overview's jobs in the background process, as main runs them. */
const background = jobs(overviewJobs, mainJobs);

function tabOf(id: string): OverviewTab {
  const tab = followed.get(id);
  if (!tab) throw new IpcError('missing', 'There’s no pull request’s tab with that id.');
  return tab;
}

/** Tab `id`'s repository's definitions: a pull request's tab's or a glossary's tab's. */
function storeOf(id: string): TabStore | undefined {
  return definitions.get(id) ?? glossaries?.store(id);
}

function definitionsOf(id: string): TabStore {
  const store = storeOf(id);
  if (!store) throw new IpcError('missing', 'There’s no tab with that id.');
  return store;
}

/**
 * Who edits tab `id`'s repository's definitions, the tab's account, and which repository that is;
 * refused for a term that waits for pull request `waits`, if it does, where that's not the one the
 * tab shows.
 */
function editorOf(
  context: FeatureContext<typeof contract>,
  id: string,
  waits: number | null = null,
): { login: string; repository: RepoRef } {
  const glossary = glossaries?.tab(id);
  if (glossary) {
    if (waits !== null) throw new IpcError('invalid', 'Terms wait only in a pull request’s tab.');
    return { login: glossary.login, repository: new RepoRef(glossary.owner, glossary.repo) };
  }
  const info = context.use(tabs).pull(id);
  if (!info || !definitions.has(id)) {
    throw new IpcError('missing', 'There’s no pull request’s tab with that id.');
  }
  if (info.acting?.kind !== 'account') throw new IpcError('refused', 'Sign in to edit terms');
  if (waits !== null && waits !== info.number) {
    throw new IpcError('invalid', 'Terms wait only for the pull request the tab shows.');
  }
  // A fork's pull request edits its base repository's.
  return {
    login: info.acting.login,
    repository: new RepoRef(info.repository.owner, info.repository.name),
  };
}

/**
 * Runs `request` as `acting`, in its account's queue as `priority` says, as the rest of what a tab
 * on screen shows unless it's given, or as nobody.
 */
async function readAs<T>(
  context: FeatureContext<typeof contract>,
  acting: Acting,
  request: (client: GithubClient) => Promise<T>,
  priority: ReadPriorityNow = 'next',
): Promise<T> {
  const access = context.use(github);
  if (acting.kind === 'anonymous') return request(access.anonymous);
  const poller = await access.poller(acting.login);
  return poller.readOnce(request, undefined, priority);
}

/** Lo came back on screen, or went off it. */
function setForeground(context: FeatureContext<typeof contract>, front: boolean): void {
  foreground = front;
  for (const tab of [...followed.values(), ...stacks.values()]) tab.setForeground(front);
  const { active } = context.use(tabs).list();
  for (const [id, store] of definitions) store.show(front && id === active);
  followGlossaries(context);
}

/** Follows the glossaries' tabs open, while overviews are on. */
function followGlossaries(context: FeatureContext<typeof contract>): void {
  glossaries?.follow(context.use(tabs).list(), switched.on(), foreground);
}

/**
 * The glossary tab `id` shows, as it shows it, or the one of the base repository of pull request's
 * tab `id`'s pull request, as the account it acts as.
 */
function glossaryFor(context: FeatureContext<typeof contract>, id: string): GlossaryOpening {
  const service = context.use(tabs);
  const shown = service.list().tabs.find((tab) => tab.id === id);
  if (shown?.kind === 'glossary') {
    const { owner, repo, login } = shown;
    return { kind: 'glossary', owner, repo, login };
  }
  const info = service.pull(id);
  if (!info) throw new IpcError('missing', 'There’s no pull request’s tab with that id.');
  if (info.acting?.kind !== 'account') {
    throw new IpcError('refused', 'Sign in to open the glossary');
  }
  // A fork's pull request's is its base repository's.
  return {
    kind: 'glossary',
    owner: info.repository.owner,
    repo: info.repository.name,
    login: info.acting.login,
  };
}

/** Tab `id`'s overview, its stack's with `stack`. */
function subjectOf(id: string, stack: boolean | undefined): OverviewTab {
  if (!stack) return tabOf(id);
  const tab = stacks.get(id);
  if (!tab) throw new IpcError('missing', 'That tab follows no stack’s overview.');
  return tab;
}

/** What's kept, from the database the first time anything asks for it. */
function keptIn(context: FeatureContext<typeof contract>): Kept {
  const blobs = kept?.blobs ?? new Blobs(context.database, { log });
  const stores =
    kept?.stores ??
    new Stores({
      github: (acting, request, priority) => readAs(context, acting, request, priority),
      kept: new KeptStores(context.database, { log }),
      waits: (bytes) => background.waits({ bytes }),
      log,
    });
  kept ??= {
    blobs,
    saved: new SavedRefs(context.database, { log }),
    stacked: new SavedRefs(context.database, { log, of: 'stack' }),
    stores,
    edits: new Edits({
      async write(login, repo, request, paused) {
        const poller = await context.use(github).poller(login);
        return poller.writeChanging([], (client) => request(client, poller.writeSpacing), {
          // The poller reads nothing of it.
          changes: [],
          whilePaused: paused,
          repo,
        });
      },
      read: (login, request) => readAs(context, { kind: 'account', login }, request, 'foreground'),
      make: (input) => background.edit(input),
      remove: (input) => background.remove(input),
      change: (input) => background.change(input),
      stores,
      log,
    }),
    layers: new LayerReads({
      blobs,
      github: (acting, request, priority) => readAs(context, acting, request, priority),
      log,
      onScreen: () => foreground,
    }),
    workflows: new Workflows({
      github: (acting, request) => readAs(context, acting, request),
      log,
    }),
  };
  return kept;
}

/** Stops following tab `id`'s overview, its stack's and its definitions. */
function unfollow(id: string): void {
  followed.get(id)?.close();
  followed.delete(id);
  stopStack(id);
  definitions.get(id)?.close();
  definitions.delete(id);
}

function stopStack(id: string): void {
  stacks.get(id)?.close();
  stacks.delete(id);
}

/**
 * Follows the overview of stack `stack` beside tab `id`'s own, as the window asks, or stops with
 * none. Read as the tab's is, on its cadence, and kept by the stack's id.
 */
function followStack(
  context: FeatureContext<typeof contract>,
  id: string,
  stack: number | null,
): void {
  const service = context.use(tabs);
  const info = service.pull(id);
  const now = stacks.get(id);
  if (stack === null || !followed.has(id) || !info) {
    stopStack(id);
    return;
  }
  if (now?.subject.kind === 'stack' && now.subject.id === stack) return;
  stopStack(id);
  const { blobs, stacked } = keptIn(context);
  const tab = new OverviewTab({
    id,
    subject: { kind: 'stack', id: stack },
    reads: {
      blobs,
      saved: stacked,
      github: (acting, request, priority) => readAs(context, acting, request, priority),
    },
    publish: (state) => context.publish('stackState', state),
    log: (line) => log(`${info.repository.owner}/${info.repository.name} stack ${stack}: ${line}`),
  });
  stacks.set(id, tab);
  tab.update(info, service.list().active === id, foreground);
}

/**
 * Follows pull request `id`'s tab: its overview made the first time, closed as the tab closes. A
 * view of a run of a stack's layers has none, and no markers: each layer's overview describes that
 * layer alone.
 */
function follow(context: FeatureContext<typeof contract>, id: string): void {
  const service = context.use(tabs);
  const info = service.pull(id);
  if (!switched.on() || !info || info.run) {
    unfollow(id);
    return;
  }
  let store = definitions.get(id);
  if (!store) {
    store = new TabStore({
      id,
      stores: keptIn(context).stores,
      publish: (state) => context.publish('store', state),
    });
    definitions.set(id, store);
  }
  // A fork's pull request reads its base repository's.
  store.update(
    info.acting,
    new RepoRef(info.repository.owner, info.repository.name),
    info.state === 'merged' ? { number: info.number, at: info.mergedAt } : undefined,
  );
  let tab = followed.get(id);
  if (!tab) {
    const { blobs, saved } = keptIn(context);
    const reading = store;
    tab = new OverviewTab({
      id,
      reads: {
        blobs,
        saved,
        github: (acting, request, priority) => readAs(context, acting, request, priority),
      },
      publish: (state) => context.publish('state', state),
      onRead: (priority, shown) => reading.read(priority, shown),
      onFailed: (problem) => reading.failed(problem),
      log: (line) =>
        log(`${info.repository.owner}/${info.repository.name}#${info.number}: ${line}`),
    });
    followed.set(id, tab);
  }
  const onScreen = service.list().active === id;
  tab.update(info, onScreen, foreground);
  stacks.get(id)?.update(info, onScreen, foreground);
  // After the overview's own read, which goes first.
  store.show(onScreen && foreground);
}

/** Turns overviews on or off, as the settings file says, through every tab. */
function turn(context: FeatureContext<typeof contract>, now: boolean): void {
  switched.turn(now, {
    followed: () => followed.keys(),
    open: () =>
      context
        .use(tabs)
        .list()
        .tabs.flatMap((tab) => (tab.kind === 'pull' ? [tab.id] : [])),
    follow: (id) => follow(context, id),
  });
  followGlossaries(context);
}

export default defineFeature(contract, {
  uses: [tabs, github, clearing, settings],
  provide: () => [
    provides(overviews, {
      on: () => switched.on(),
      onChange: (listener) => switched.onChange(listener),
    }),
  ],
  handlers: {
    current: ({ id }) => followed.get(id)?.state(),
    files({ id, commit, paths }) {
      // The pull request's own unless its stack's holds it.
      const stack = stacks.get(id);
      return (stack?.holds(commit) ? stack : tabOf(id)).files(commit, paths);
    },
    code({ id, stack, commit, files }, context) {
      const service = context.use(tabs);
      const info = service.pull(id);
      if (!info) throw new IpcError('missing', 'There’s no pull request’s tab with that id.');
      return subjectOf(id, stack).readCode(readKey(info.local, commit, files), (signal) =>
        codeReply(info.local, () => service.clone(id), commit, files, { signal, log }),
      );
    },
    texts({ id, stack, from, commit, path, base }, context) {
      const service = context.use(tabs);
      const info = service.pull(id);
      if (!info) throw new IpcError('missing', 'There’s no pull request’s tab with that id.');
      return subjectOf(id, stack).blocks.read(
        info.local,
        () => service.clone(id),
        commit,
        path,
        base,
        stack ? from : undefined,
      );
    },
    since({ id, commit, head }, context) {
      const service = context.use(tabs);
      const info = service.pull(id);
      if (!info) throw new IpcError('missing', 'There’s no pull request’s tab with that id.');
      return tabOf(id).since.count(info.local, () => service.clone(id), commit, head);
    },
    sinceFile({ id, commit, head, path }, context) {
      const service = context.use(tabs);
      const info = service.pull(id);
      if (!info) throw new IpcError('missing', 'There’s no pull request’s tab with that id.');
      return tabOf(id).since.file(info.local, () => service.clone(id), commit, head, path);
    },
    retry({ id, stack }) {
      return subjectOf(id, stack).retry();
    },
    load({ id, stack }) {
      subjectOf(id, stack).load();
    },
    followStack({ id, stack }, context) {
      followStack(context, id, stack);
    },
    currentStack: ({ id }) => stacks.get(id)?.state(),
    layerOverviews({ id, layers, found }, context) {
      const info = context.use(tabs).pull(id);
      if (!info || !followed.has(id)) {
        throw new IpcError('missing', 'There’s no pull request’s tab with that id.');
      }
      // Until the tab knows who it reads as, nothing is read.
      if (!info.acting) return layers.map(() => ({ kind: 'unread' as const }));
      const repo = new RepoRef(info.repository.owner, info.repository.name);
      return keptIn(context).layers.overviews(info.acting, repo, layers, found);
    },
    layerLines({ id, layers }, context) {
      const info = context.use(tabs).pull(id);
      if (!info || !followed.has(id)) {
        throw new IpcError('missing', 'There’s no pull request’s tab with that id.');
      }
      if (!info.acting) return layers.map(() => null);
      const repo = new RepoRef(info.repository.owner, info.repository.name);
      return keptIn(context).layers.lines(info.acting, repo, layers);
    },
    currentStore: ({ id }) => storeOf(id)?.state(),
    storeFile: ({ id, file }) => definitionsOf(id).file(file),
    retryStore({ id }) {
      return definitionsOf(id).retry();
    },
    workflow({ id }, context) {
      const { login, repository } = editorOf(context, id);
      return keptIn(context).workflows.of({ kind: 'account', login }, repository);
    },
    editTerm({ id, as, edit }, context) {
      const { login, repository } = editorOf(context, id, edit.waits?.pull);
      return context
        .use(tabs)
        .sending(id, as, () => keptIn(context).edits.edit(login, repository, edit));
    },
    changeTerm({ id, as, key, term, change }, context) {
      const { login, repository } = editorOf(context, id);
      return context
        .use(tabs)
        .sending(id, as, () => keptIn(context).edits.change(login, repository, key, term, change));
    },
    checkEdit({ id, commit }, context) {
      const { login, repository } = editorOf(context, id);
      return keptIn(context).edits.check(login, repository, commit);
    },
    deleteTerm({ id, as, key, term, base, waits }, context) {
      const { login, repository } = editorOf(context, id, waits);
      return context
        .use(tabs)
        .sending(id, as, () =>
          keptIn(context).edits.remove(login, repository, { key, term, base, waits }),
        );
    },
    showGlossary: ({ id }, context) => context.use(tabs).open(glossaryFor(context, id)),
    currentSkill: () => skillState(process.env),
    installSkill({ agents }, { publish }) {
      const results = installSkill(agents, process.env);
      publish('skill', skillState(process.env));
      return results;
    },
  },
  start(context) {
    const service = context.use(tabs);
    const { blobs, saved, stacked, stores, layers } = keptIn(context);
    glossaries = new GlossaryTabs({
      stores: () => keptIn(context).stores,
      publish: (state) => context.publish('store', state),
    });
    stops.push(
      watchPresence((presence) => setForeground(context, isOnScreen(presence))),
      service.onPull((id) => follow(context, id)),
      service.onTabs(() => {
        for (const id of followed.keys()) follow(context, id);
        followGlossaries(context);
      }),
      // The reader's refresh of a pull request's tab reads its overview again too, as Try again
      // does, ahead of GitHub's `x-poll-interval`: the reader asked.
      service.onRefresh((id) => followed.get(id)?.retry(), ['overview']),
      // And a glossary's tab reads its definitions again.
      service.onRefresh((id) => glossaries?.store(id)?.retry()),
      // What was read from GitHub goes with the rest of the cache.
      context.use(clearing).onClear(() => {
        blobs.clear();
        saved.clear();
        stacked.clear();
        stores.clear();
        layers.clear();
      }),
      // Once the file's read: each tab's overview, if they're on.
      context.use(settings).watch(overviewsOn, (value) => turn(context, value)),
    );
    // The window shows and changes them: main reads neither. The overview skill's hook reads
    // `overview.auto` from the file itself.
    context.use(settings).declare(auto);
    context.use(settings).declare(collapsed);
    context.use(settings).declare(ignored);
  },
  stop() {
    for (const stop of stops.splice(0)) stop();
    for (const id of [...followed.keys(), ...definitions.keys()]) unfollow(id);
    glossaries?.stop();
    glossaries = undefined;
    switched.reset();
  },
});
