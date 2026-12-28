// The window's tabs as main keeps them: opened, closed, shown and moved, in the strip's order, the
// layers each pull request's tab has views of, and the run of layers it shows as one diff, if any.
// Each change is written to `tab_tabs` before anyone hears of it, so the tabs come back as they were
// after Lo restarts, each at the layer it showed and where the reader was in it (`places.ts`): a run
// isn't kept, so a tab that showed one comes back at the layer it was chosen from. One closed can be
// opened again the same way, until Lo quits. Nothing here calls Electron.

import { randomUUID } from 'node:crypto';

import { RepoRef, sameLogin } from '@lo/github';

import type { Database, Row } from '../../../main/database.ts';
import { login as accountLogin } from '../../accounts/contract.ts';
import {
  chosenTab,
  layerOf,
  layersOf,
  opening as openingSchema,
  pullNumber,
  runViewId,
  tab as tabSchema,
  viewId,
  viewIds,
  type Choice,
  type GlossaryOpening,
  type GlossaryTab,
  type Heading,
  type Moved,
  type Opening,
  type PlacePart,
  type QueueOpening,
  type QueueTab,
  type Run,
  type Stack,
  type Tab,
  type Tabs,
} from '../contract.ts';
import { createTabPlaces } from './places.ts';
import { findLayer, findTab, shows, tabKey, type TabKey } from './pulls.ts';

/** Recent pull requests: the tab that stands in for an empty strip. */
export const RECENT: Tab = { id: 'recent', kind: 'recent' };

/**
 * A tab main keeps: a pull request's, Settings', or a repository's merge queues' or glossary's. A
 * pull request's also keeps the account it acts as and its repository's name as GitHub last gave
 * it, which the window isn't sent. Of its layers, only the one on screen is written: its views of
 * the others, and its stack, last while Lo runs.
 */
type Kept =
  | (Extract<Tab, { kind: 'pull' }> & {
      login?: string | undefined;
      repository?: string | undefined;
    })
  | Extract<Tab, { kind: 'settings' }>
  | QueueTab
  | GlossaryTab;
type PullTab = Extract<Kept, { kind: 'pull' }>;

/** A pull request's tab, and its place in the strip. */
interface Placed {
  readonly index: number;
  readonly tab: PullTab;
}

/** What's kept with a pull request's tab beyond what the strip shows. */
export interface PullKept {
  readonly login?: string | undefined;
  readonly repository?: string | undefined;
}

/** The tabs main keeps, in order, and the one on screen: one of them, or none when there are none. */
interface State {
  readonly kept: readonly Kept[];
  readonly active: string | undefined;
}

/** A tab that was closed, and its place in the strip then. */
interface Closed {
  readonly tab: Kept;
  readonly place: number;
}

/** How many closed tabs there are to reopen, at most. */
const CLOSED_LIMIT = 25;

export interface TabList {
  /** The tabs in the strip's order, and the one on screen: Recent alone while nothing is open. */
  list(): Tabs;
  /**
   * The tabs, for a window that has none of them yet, with where the reader was in each view
   * anything is kept of. What `changed` hears after it has that only of the views new since.
   */
  whole(): Tabs;
  /**
   * Opens a tab at the end of the strip and shows it, and returns the id of the view that shows
   * what was opened. A pull request already open, by any name it's known by, shows the tab it
   * opened in, at its layer; else one a tab's stack holds shows the first such tab, at that layer.
   * Settings when it's open shows its tab. A new pull request's tab keeps `as.login` as its
   * account, when given. A repository's merge queues open for an account shows their tab, at the
   * branch asked for, and its glossary its tab. A pull request's view made now shows `heading`, what
   * the list it was opened from said of it, until GitHub says how it is.
   */
  open(
    opening: Opening | QueueOpening | GlossaryOpening,
    as?: { login: string },
    heading?: Heading,
  ): string;
  /**
   * Closes `ids`, or with none the tab on screen, with every view they have. Closing the tab on
   * screen shows the one shown last before it that's still open, as Settings closed goes back to the
   * pull request it was opened over; with none shown since Lo started, the one after it, or the one
   * before it at the end of the strip; or Recent once nothing is open. Recent stays. Several close
   * in one change, each as if after the one before it, so reopened one by one they're back in place.
   */
  close(...ids: string[]): void;
  /**
   * Opens the tab closed last again and shows it, at its place in the strip, as it would be after a
   * restart: at the layer it showed and where the reader was in it, but acting as the account its
   * repository's open tabs do now. Where another tab has that layer, in its stack, it's shown there
   * instead, as a link to it is.
   * One that's open again already is passed over, and so is one whose layer is on screen. With none,
   * nothing.
   */
  reopen(): void;
  /** Shows a tab. A choice of no tab, such as a place past the last, changes nothing. */
  select(choice: Choice): void;
  /**
   * Shows pull request's tab `id`, or the tab of view `id`, at layer `number`, and returns the id
   * of its view of it, which is made the first time and lives until the tab closes. Nothing for a
   * tab that isn't a pull request's. A layer nothing has been said of yet shows `heading`, what its
   * stack's row said, until GitHub says how it is.
   */
  layer(id: string, number: number, heading?: Heading): string | undefined;
  /**
   * Shows a run of `run.layers` as one diff in pull request's tab `id`, or the tab of view `id`, in
   * place of the layer on screen, chosen from the layer view `id` shows: its view of that layer is
   * made if it has none, and showing any layer leaves the run. Returns the run's view's id. Nothing
   * for a tab that isn't a pull request's. The run isn't written, so the tab comes back at the
   * layer after a restart.
   */
  openRun(id: string, run: { layers: readonly number[]; start: string }): string | undefined;
  /**
   * Keeps the stack pull request's tab `id`, or the tab of view `id`, holds, or that it holds none:
   * a link to any of its layers shows the tab, and the window's title says where in it the layer on
   * screen is. It isn't written, since the stack is found again once Lo starts.
   */
  setLayers(id: string, stack: Stack | undefined): void;
  /**
   * Moves a tab to place `to` among `strip`, the tabs the strip shows, or among all of them without
   * it, from 0, counted without the tab, or to the end when `to` is past it, and says where it is.
   * The strip's last tab may be one from further along, shown there: it keeps its own place unless
   * it's the one moved, or the one moved goes past it. Nothing for a tab that isn't there.
   */
  move(id: string, to: number, strip?: readonly string[]): Moved | undefined;
  /**
   * Moves `id`, or the tab on screen, one place along `strip`, as `move` does, but not past its
   * ends, and says where it is now. Nothing while only Recent is open.
   */
  step(id: string | undefined, by: 1 | -1, strip?: readonly string[]): Moved | undefined;
  /**
   * Keeps what GitHub said of view `id`'s pull request, so its tab shows it while that layer is on
   * screen. What Lo only `saved`, with GitHub yet to answer, takes the place of nothing the tab says
   * already: a list the pull request was opened from may have it newer.
   */
  describe(id: string, details: Heading & { saved?: boolean | undefined }): void;
  /** What's kept with a pull request's tab, or a view's: its account and repository, if known. */
  kept(id: string): PullKept;
  /**
   * Keeps a pull request's tab's account, or forgets it with `null`, and its repository's name,
   * from the tab or any of its views, which share them. The window hears nothing of it.
   */
  remember(
    id: string,
    kept: { login?: string | null | undefined; repository?: string | undefined },
  ): void;
  /**
   * Part `part` of where the reader was in view `id` of a pull request's tab, if it's kept: never for
   * a run of layers, or for a view that's gone.
   */
  place(id: string, part: PlacePart): string | undefined;
  /**
   * Keeps `place` as part `part` of where the reader is in view `id`, or forgets it with nothing,
   * until its tab is closed and can't be reopened, or its account is removed
   * ({@link TabList.forgetAccount}).
   */
  keepPlace(id: string, part: PlacePart, place: string | undefined): void;
  /**
   * Account `login` was removed: forgets the closed tabs that acted as it, titles and all, so none
   * comes back, and where the reader was in the pull requests' tabs that act as it, and keeps nothing
   * more of one until it acts as an account again.
   */
  forgetAccount(login: string): void;
  /**
   * Every name the repository of tab `id`, or of the tab of view `id`, is known by among the open
   * tabs, and by `also`: as each was opened, and as GitHub last named it. None for a tab that isn't
   * a repository's.
   */
  names(id: string, also?: readonly RepoRef[]): RepoRef[];
  /** The accounts the open tabs of `repo` act as, as {@link TabService.acting} gives them. */
  acting(repo: RepoRef): string[];
  /**
   * Has the tabs of the repository known by `names` act as `login`, which the reader switched it to:
   * its pull requests' keep it as their account, and its merge queues' and its glossary's are
   * `login`'s from now on. Where the account has a tab of those already, the two become one: the one
   * on screen, else the first. Throws, and changes nothing, where they can't be written.
   */
  actAs(login: string, names: readonly RepoRef[]): void;
}

export interface TabListOptions {
  readonly database: Database;
  /**
   * Hears the tabs each time they change, once the change is written, with where the reader was in
   * the views it hasn't heard of.
   */
  readonly changed: (tabs: Tabs) => void;
  /** Makes a new tab's id. */
  readonly newId?: () => string;
  /** Hears of a kept tab that can't be read back, which is left out. */
  readonly log?: (message: string) => void;
}

/** The tabs `tab_tabs` holds, read now, with every change written back as it's made. */
export function createTabs(options: TabListOptions): TabList {
  const { database, changed, newId = randomUUID } = options;
  const log = options.log ?? ((message: string) => console.error(message));
  let state = load(database, log);
  const places = createTabPlaces(database);
  /** The tabs that were on screen before the one that is, the last first, while they're open. */
  let before: readonly string[] = [];
  /**
   * What GitHub last said of each view's pull request, or the list it was opened from, by the view's
   * id, while its tab is open.
   */
  const described = new Map<string, Heading>();
  /** Takes what a tab that opens or comes back says of its pull request as what GitHub said. */
  const recall = (tab: Kept): void => {
    if (tab.kind !== 'pull' || tab.title === undefined || tab.state === undefined) return;
    described.set(viewId(tab, layerOf(tab)), { title: tab.title, state: tab.state });
  };
  for (const tab of state.kept) recall(tab);
  /** The tabs closed since Lo started, the last first. */
  let closed: readonly Closed[] = [];

  const list = (): Tabs => {
    const [first] = state.kept;
    const more = nextClosed() === undefined ? {} : { closed: true as const };
    if (!first) return { tabs: [RECENT], active: RECENT.id, ...more };
    return { tabs: state.kept.map(shown), active: state.active ?? first.id, ...more };
  };

  /** The views of the tabs last given out, whose places went with them. */
  let given: ReadonlySet<string> = new Set();

  /** The tabs, to give out, with where the reader was in those of their views not in `had`. */
  const give = (had: ReadonlySet<string>): Tabs => {
    const now = list();
    const views = viewIds(now.tabs);
    given = new Set(views);
    const fresh = new Set(views.filter((view) => !had.has(view)));
    if (fresh.size === 0) return now;
    const were = places.of(
      state.kept.filter((tab) => tab.kind === 'pull'),
      fresh,
    );
    return Object.keys(were).length === 0 ? now : { ...now, places: were };
  };

  /** The tabs whose account was removed, until they act as another. */
  const orphans = new Set<string>();

  /** Forgets where the reader was in tabs that can't come back, or whose account was removed. */
  const forgetPlaces = (): void => {
    const back = [...state.kept, ...closed.map(({ tab }) => tab)];
    try {
      places.only(new Set(back.map((tab) => tab.id).filter((id) => !orphans.has(id))));
    } catch (error) {
      log(`Lo couldn't forget where the reader was in a tab: ${String(error)}`);
    }
  };
  forgetPlaces();

  /**
   * Writes `next`, then makes it the tabs, with `left` closed, and says so. A write that fails
   * changes nothing.
   */
  const commit = (next: State, left: readonly Closed[] = closed): void => {
    save(database, next);
    closed = left;
    const { active } = state;
    if (active !== undefined && active !== next.active) {
      before = [active, ...before.filter((id) => id !== active)];
    }
    before = before.filter((id) => id !== next.active && next.kept.some((tab) => tab.id === id));
    state = next;
    forgetPlaces();
    changed(give(given));
  };

  /** Writes `next` and makes it the tabs, without a word to the window, which sees no change. */
  const quietly = (next: State): void => {
    save(database, next);
    state = next;
  };

  /** Makes `next` the tabs and says so, without writing them: it changed nothing that's kept. */
  const tell = (next: State): void => {
    state = next;
    changed(give(given));
  };

  /** Shows `id`, a kept tab, unless it's on screen already, with `left` closed. */
  const show = (id: string, left = closed): void => {
    if (state.active !== id) commit({ ...state, active: id }, left);
  };

  /** Adds `tab` at `place` in the strip, or at its end, and shows it, with `left` closed. */
  const add = (tab: Kept, place = state.kept.length, left = closed): string => {
    commit({ kept: state.kept.toSpliced(place, 0, tab), active: tab.id }, left);
    return tab.id;
  };

  /**
   * The pull request's tab `id` names, by its own id or a view's, and that view's layer: for its view
   * of a run of layers, `run`, and the layer the run was chosen from.
   */
  const viewOf = (
    id: string,
  ): { index: number; tab: PullTab; layer: number; run: boolean } | undefined => {
    for (const [index, tab] of state.kept.entries()) {
      if (tab.kind !== 'pull') continue;
      if (tab.run && runViewId(tab, tab.run.layers) === id) {
        return { index, tab, layer: tab.run.from, run: true };
      }
      const layer = layersOf(tab).find((each) => viewId(tab, each) === id);
      if (layer !== undefined || tab.id === id) {
        return { index, tab, layer: layer ?? tab.number, run: false };
      }
    }
    return undefined;
  };

  /** The id of the tab `id` names: itself, or the pull request's tab one of whose views it is. */
  const tabOf = (id: string): string => viewOf(id)?.tab.id ?? id;

  /**
   * Shows `tab`, the kept pull request's tab at `index`, at `layer`, making its view of it if it
   * has none, and leaving the run of layers it shows, if any, and returns that view's id. A layer
   * that comes on screen with nothing said of it yet shows `heading`, if a list said it. `left` are
   * the tabs closed then.
   */
  const showAt = (
    { index, tab }: Placed,
    layer: number,
    { left = closed, heading }: { left?: readonly Closed[]; heading?: Heading | undefined } = {},
  ): string => {
    const id = viewId(tab, layer);
    const same = layerOf(tab) === layer;
    if (same && tab.run === undefined) {
      show(tab.id, left);
      return id;
    }
    if (heading && !same && !described.has(id)) described.set(id, heading);
    // Leaving a run for the layer it was chosen from, the strip shows what it showed.
    const kept =
      same && tab.title !== undefined && tab.state !== undefined
        ? { title: tab.title, state: tab.state }
        : undefined;
    commit(
      {
        kept: state.kept.with(index, atLayer(tab, layer, described.get(id) ?? kept)),
        active: tab.id,
      },
      left,
    );
    return id;
  };

  /** Every name the repository known by `start` is known by among the open tabs, by its key. */
  const namesLeading = (start: readonly RepoRef[]): Map<string, RepoRef> => {
    const known = new Map(start.map((name) => [name.key, name]));
    // One tab's two names may lead to another's.
    for (let size = 0; size !== known.size;) {
      size = known.size;
      for (const tab of state.kept) {
        const names = namesOf(tab);
        if (!names.some(({ key }) => known.has(key))) continue;
        for (const name of names) if (!known.has(name.key)) known.set(name.key, name);
      }
    }
    return known;
  };

  /** The accounts the open tabs of the repository known by `start` act as, the one on screen's first. */
  const actingIn = (start: readonly RepoRef[]): string[] => {
    const names = namesLeading(start);
    const acting = state.kept.flatMap((tab) =>
      tab.kind !== 'settings' &&
      tab.login !== undefined &&
      namesOf(tab).some(({ key }) => names.has(key))
        ? [{ login: tab.login, first: tab.id === state.active }]
        : [],
    );
    const ordered = [
      ...acting.filter(({ first }) => first),
      ...acting.filter(({ first }) => !first),
    ];
    const logins = new Map<string, string>();
    for (const { login } of ordered) {
      const key = login.toLowerCase();
      if (!logins.has(key)) logins.set(key, login);
    }
    return [...logins.values()];
  };

  /** A closed `tab` as it would come back now, acting as its repository's open tabs do. */
  const asNow = (tab: Kept): Kept => {
    if (tab.kind === 'settings') return tab;
    const [login = tab.login] = actingIn(namesOf(tab));
    return login === undefined ? tab : { ...tab, login };
  };

  /** The pull requests' tabs, and each one's place in the strip. */
  const pullTabs = (): Placed[] =>
    state.kept.flatMap((tab, index) => (tab.kind === 'pull' ? [{ tab, index }] : []));

  /**
   * The tab that has pull request `number` of the repository known by `names`: the one opened on it,
   * else the first whose stack holds it.
   */
  const holderOf = (number: number, names: readonly RepoRef[]): Placed | undefined => {
    const pulls = pullTabs();
    const keys = pulls.map(({ tab }) => keyOf(tab));
    for (const find of [findTab, findLayer]) {
      for (const { owner, name: repo } of names) {
        const at = find(keys, { owner, repo, number });
        if (at !== undefined) return pulls[at];
      }
    }
    return undefined;
  };

  /**
   * The closed tab that comes back next, by its place among them, as it comes back; and the tab open
   * that has the layer it showed, if one does, which shows it instead. The last closed, but for one
   * whose like is open, or whose layer is on screen.
   */
  const nextClosed = ():
    (Closed & { readonly at: number; readonly holder: Placed | undefined }) | undefined => {
    for (const [at, { tab: was, place }] of closed.entries()) {
      const tab = asNow(was);
      if (state.kept.some((open) => isSameTab(open, tab))) continue;
      if (tab.kind !== 'pull') return { at, tab, place, holder: undefined };
      const names = namesOf(tab);
      const own = holderOf(tab.number, names)?.tab;
      if (own?.number === tab.number) continue;
      const holder = holderOf(layerOf(tab), names);
      const onScreen =
        holder !== undefined &&
        holder.tab.id === state.active &&
        holder.tab.run === undefined &&
        layerOf(holder.tab) === layerOf(tab);
      if (!onScreen) return { at, tab, place, holder };
    }
    return undefined;
  };

  /** The tabs of `strip` that are open, or all of them without it. */
  const openIn = (strip: readonly string[] | undefined): readonly string[] => {
    const open = state.kept.map((tab) => tab.id);
    return strip ? strip.filter((id) => open.includes(id)) : open;
  };

  const moveTo = (id: string, to: number, strip: readonly string[]): Moved | undefined => {
    if (!strip.includes(id)) return undefined;
    const kept = arranged(state.kept, strip, id, to);
    if (kept.some((tab, index) => tab !== state.kept[index])) commit({ ...state, kept });
    return { id, place: kept.findIndex((tab) => tab.id === id) };
  };

  return {
    list,

    whole: () => give(new Set()),

    open(opening, as, heading) {
      switch (opening.kind) {
        case 'pull': {
          const { owner, repo, number } = opening;
          const holder = holderOf(number, [new RepoRef(owner, repo)]);
          if (holder) return showAt(holder, number, { heading });
          const tab: Kept = {
            id: newId(),
            kind: 'pull',
            owner,
            repo,
            number,
            login: as?.login,
            ...heading,
          };
          recall(tab);
          return add(tab);
        }
        case 'settings': {
          const found = state.kept.find((tab) => tab.kind === 'settings');
          if (found) {
            show(found.id);
            return found.id;
          }
          return add({ id: newId(), kind: 'settings' });
        }
        case 'queue': {
          const { owner, repo, branch, login } = opening;
          const index = state.kept.findIndex((tab) => isSameTab(tab, { id: '', ...opening }));
          const found = state.kept[index];
          if (found?.kind !== 'queue') {
            return add({ id: newId(), kind: 'queue', owner, repo, branch, login });
          }
          if (found.branch === branch) show(found.id);
          else commit({ kept: state.kept.with(index, { ...found, branch }), active: found.id });
          return found.id;
        }
        case 'glossary': {
          const { owner, repo, login } = opening;
          const found = state.kept.find((tab) => isSameTab(tab, { id: '', ...opening }));
          if (found) {
            show(found.id);
            return found.id;
          }
          return add({ id: newId(), kind: 'glossary', owner, repo, login });
        }
        default:
          opening satisfies never;
          throw new Error(`There’s no kind of tab for ${JSON.stringify(opening)}.`);
      }
    },

    close(...ids) {
      let { kept, active } = state;
      const gone: Closed[] = [];
      for (const id of ids.length === 0 ? [active] : ids.map(tabOf)) {
        const place = kept.findIndex((tab) => tab.id === id);
        const tab = kept[place];
        if (!tab) continue;
        kept = kept.toSpliced(place, 1);
        gone.unshift({ tab, place });
        if (id !== active) continue;
        const last = before.find((each) => kept.some((open) => open.id === each));
        active = last ?? (kept[place] ?? kept[place - 1])?.id;
      }
      if (gone.length === 0) return;
      commit({ kept, active }, [...gone, ...closed].slice(0, CLOSED_LIMIT));
      for (const view of viewIds(gone.map(({ tab }) => tab))) described.delete(view);
    },

    reopen() {
      const next = nextClosed();
      if (!next) return;
      const { at, tab, place, holder } = next;
      const left = closed.slice(at + 1);
      if (holder && tab.kind === 'pull') {
        places.move(tab.id, holder.tab.id);
        showAt(holder, layerOf(tab), { left });
        return;
      }
      const back = comeBack(tab, newId());
      recall(back);
      places.move(tab.id, back.id);
      add(back, place, left);
    },

    select(choice) {
      const listed = list();
      let chosen: Tab | undefined;
      if ('id' in choice) {
        const id = tabOf(choice.id);
        chosen = listed.tabs.find((tab) => tab.id === id);
      } else chosen = chosenTab(listed, choice);
      // Recent is on screen only while it's the only tab.
      if (chosen && chosen.kind !== 'recent') show(chosen.id);
    },

    layer(id, number, heading) {
      const found = viewOf(id);
      return found && showAt(found, number, { heading });
    },

    openRun(id, { layers, start }) {
      const found = viewOf(id);
      if (!found) return undefined;
      const { index, tab, layer } = found;
      const view = runViewId(tab, layers);
      const run = { layers: [...layers], start, from: layer };
      if (sameRun(tab.run, run)) {
        show(tab.id);
        return view;
      }
      const at =
        layerOf(tab) === layer ? tab : atLayer(tab, layer, described.get(viewId(tab, layer)));
      commit({ kept: state.kept.with(index, { ...at, run }), active: tab.id });
      return view;
    },

    setLayers(id, stack) {
      const found = viewOf(id);
      if (!found || sameStack(found.tab.stack, stack)) return;
      const { stack: _held, ...rest } = found.tab;
      const next: PullTab =
        stack === undefined
          ? rest
          : { ...rest, stack: { layers: [...stack.layers], root: stack.root } };
      tell({ ...state, kept: state.kept.with(found.index, next) });
    },

    move: (id, to, strip) => moveTo(tabOf(id), to, openIn(strip)),

    step(id, by, strip) {
      const moving = id === undefined ? list().active : tabOf(id);
      const among = openIn(strip);
      return moveTo(moving, Math.max(0, among.indexOf(moving) + by), among);
    },

    describe(id, { title, state: pullState, saved = false }) {
      const found = viewOf(id);
      // A run of layers is a view of its top layer, which the strip doesn't show.
      if (!found || found.run) return;
      const { index, tab, layer } = found;
      const view = viewId(tab, layer);
      if (saved && described.has(view)) return;
      described.set(view, { title, state: pullState });
      // The strip shows the layer on screen's.
      if (layer !== layerOf(tab) || (tab.title === title && tab.state === pullState)) return;
      commit({ ...state, kept: state.kept.with(index, { ...tab, title, state: pullState }) });
    },

    kept(id) {
      const tab = viewOf(id)?.tab;
      if (!tab) return {};
      return { login: tab.login, repository: tab.repository };
    },

    remember(id, { login, repository }) {
      const found = viewOf(id);
      if (!found) return;
      const { index, tab } = found;
      if (typeof login === 'string') orphans.delete(tab.id);
      const next: PullTab = {
        ...tab,
        login: login === undefined ? tab.login : (login ?? undefined),
        repository: repository ?? tab.repository,
      };
      if (next.login === tab.login && next.repository === tab.repository) return;
      quietly({ ...state, kept: state.kept.with(index, next) });
    },

    place(id, part) {
      const found = viewOf(id);
      return found && !found.run ? places.get(found.tab.id, found.layer, part) : undefined;
    },

    keepPlace(id, part, place) {
      const found = viewOf(id);
      if (!found || found.run || orphans.has(found.tab.id)) return;
      places.keep(found.tab.id, found.layer, part, place);
    },

    forgetAccount(login) {
      const theirs = (tab: Kept): boolean =>
        tab.kind !== 'settings' && tab.login !== undefined && sameLogin(tab.login, login);
      const had = nextClosed() !== undefined;
      closed = closed.filter(({ tab }) => !theirs(tab));
      for (const tab of state.kept) if (tab.kind === 'pull' && theirs(tab)) orphans.add(tab.id);
      forgetPlaces();
      // The strip only hears whether there's one to reopen.
      if (had && nextClosed() === undefined) changed(list());
    },

    names(id, also = []) {
      const asked = state.kept.find((tab) => tab.id === tabOf(id));
      const start = asked ? namesOf(asked) : [];
      return start.length === 0 ? [] : [...namesLeading([...start, ...also]).values()];
    },

    acting: (repo) => actingIn([repo]),

    actAs(login, names) {
      const keys = new Set(names.map(({ key }) => key));
      let changes = false;
      const moved = state.kept.map((tab): Kept => {
        if (tab.kind === 'settings' || !namesOf(tab).some(({ key }) => keys.has(key))) return tab;
        if (tab.login !== undefined && sameLogin(tab.login, login)) return tab;
        changes = true;
        orphans.delete(tab.id);
        return { ...tab, login };
      });
      if (!changes) return;
      const onScreen = moved.find((tab) => tab.id === state.active);
      // The one on screen stays, wherever it is among those it's the same as.
      const kept = moved.filter((tab, at) => {
        if (tab === onScreen) return true;
        if (tab.kind !== 'queue' && tab.kind !== 'glossary') return true;
        if (onScreen && isSameTab(onScreen, tab)) return false;
        return !moved.slice(0, at).some((each) => isSameTab(each, tab));
      });
      commit({ ...state, kept });
    },
  };
}

/**
 * A closed `tab` as it comes back, named `id`: at the layer it showed, with a view of that one alone,
 * and no stack or run, which are found again.
 */
function comeBack(tab: Kept, id: string): Kept {
  if (tab.kind !== 'pull') return { ...tab, id };
  const { layers: _views, stack: _held, run: _run, ...rest } = tab;
  return { ...rest, id, ...(rest.layer === undefined ? {} : { layers: [rest.layer] }) };
}

/** The names a tab's repository is known by: as the tab was opened, and as GitHub last named it. */
function namesOf(tab: Kept): RepoRef[] {
  switch (tab.kind) {
    case 'pull': {
      const named = tab.repository === undefined ? undefined : RepoRef.parse(tab.repository);
      return [new RepoRef(tab.owner, tab.repo), ...(named ? [named] : [])];
    }
    case 'queue':
    case 'glossary':
      return [new RepoRef(tab.owner, tab.repo)];
    case 'settings':
      return [];
    default:
      tab satisfies never;
      throw new Error(`A tab of an unknown kind: ${JSON.stringify(tab)}.`);
  }
}

/**
 * `tab` at `layer`, which isn't the layer on screen, or with a run of layers on screen: with a view
 * of it, and the title and state it was last `said` to have, until GitHub says them again, and no
 * run.
 */
function atLayer(tab: PullTab, layer: number, said: Heading | undefined): PullTab {
  const { layer: _shown, layers: _views, title: _title, state: _state, run: _run, ...rest } = tab;
  const views = layersOf(tab);
  return {
    ...rest,
    ...said,
    ...(layer === tab.number ? {} : { layer }),
    layers: views.includes(layer) ? [...views] : [...views, layer],
  };
}

/** Whether `a` and `b` are the same run, from the same start, or both none. */
function sameRun(a: Run | undefined, b: Run | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return (
    a.start === b.start &&
    a.from === b.from &&
    a.layers.length === b.layers.length &&
    a.layers.every((layer, at) => layer === b.layers[at])
  );
}

/** Whether `a` and `b` are the same stack, or both none. */
function sameStack(a: Stack | undefined, b: Stack | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return (
    a.root === b.root &&
    a.layers.length === b.layers.length &&
    a.layers.every((layer, at) => layer === b.layers[at])
  );
}

/**
 * `kept` with tab `id` at place `to` among `strip`, the tabs the strip shows: those as they're then
 * on screen, and after them the rest, as they were. Its last tab, when it's one from further along,
 * stays where it is among `kept` while it's still last there. A tab already there moves nothing.
 */
function arranged(
  kept: readonly Kept[],
  strip: readonly string[],
  id: string,
  to: number,
): readonly Kept[] {
  if (strip.indexOf(id) === Math.min(to, strip.length - 1)) return kept;
  const last = strip.at(-1);
  const next = strip.filter((each) => each !== id).toSpliced(to, 0, id);
  const stays = last !== id && next.at(-1) === last && kept[strip.length - 1]?.id !== last;
  const front = stays ? next.slice(0, -1) : next;
  return [
    ...front.flatMap((each) => kept.find((tab) => tab.id === each) ?? []),
    ...kept.filter((tab) => !front.includes(tab.id)),
  ];
}

/** A kept tab as the strip shows it: without what main keeps for itself. */
function shown(tab: Kept): Tab {
  if (tab.kind !== 'pull') return tab;
  const { login: _login, repository: _repository, ...rest } = tab;
  return rest;
}

/**
 * The kept tabs, in order, and the one on screen. A row that can't be read is left out, and so is
 * one for a tab already read, Settings or the same pull request, since each opens in one tab: the
 * first stays, on screen if either was.
 */
function load(database: Database, log: (message: string) => void): State {
  const rows = database
    .prepare(
      'SELECT id, kind, owner, repo, number, title, state, active, login, repository, layer, branch FROM tab_tabs ORDER BY position, id',
    )
    .all();
  const kept: Kept[] = [];
  let active: string | undefined;
  for (const row of rows) {
    const tab = readRow(row);
    if (!tab) {
      log(`Lo left out a tab it couldn't read back (${String(row.id)}).`);
      continue;
    }
    const same = kept.find((other) => isSameTab(other, tab));
    if (same) log(`Lo left out a second tab for what ${same.id} shows (${tab.id}).`);
    else kept.push(tab);
    if (row.active === 1) active = (same ?? tab).id;
  }
  return { kept, active: active ?? kept[0]?.id };
}

/**
 * A pull request's tab's key: the link it was opened by, and its repository's name as GitHub last
 * gave it, so a link by either name finds it after a rename or a transfer; and its layers, those of
 * its stack and those it has views of, so a link to any of them finds it too.
 */
function keyOf(tab: PullTab): TabKey {
  const { owner, repo, number, repository } = tab;
  const key = {
    ...tabKey({ owner, repo, number }),
    layers: [...(tab.stack?.layers ?? []), ...layersOf(tab)],
  };
  const [canonicalOwner, canonicalRepo] = repository?.split('/') ?? [];
  if (canonicalOwner === undefined || canonicalRepo === undefined) return key;
  return { ...key, canonical: { owner: canonicalOwner, repo: canonicalRepo } };
}

/** Whether `one` and `other` are the same name on GitHub, which ignores case in names. */
function sameName(one: string, other: string): boolean {
  return one.toLowerCase() === other.toLowerCase();
}

/**
 * Whether `a` and `b` hold the same thing: both Settings, the same pull request, or the same
 * repository's merge queues, or glossary, as the same account.
 */
function isSameTab(a: Kept, b: Kept): boolean {
  if (
    (a.kind === 'queue' && b.kind === 'queue') ||
    (a.kind === 'glossary' && b.kind === 'glossary')
  ) {
    return sameName(a.owner, b.owner) && sameName(a.repo, b.repo) && sameName(a.login, b.login);
  }
  if (a.kind !== 'pull' || b.kind !== 'pull') return a.kind === b.kind;
  const { owner, repo, number } = a;
  return shows(tabKey({ owner, repo, number }), b);
}

/**
 * A row as a kept tab, if it's one: what Lo saved is read as carefully as any outside value. A
 * layer that can't be read back leaves the tab at its own. Only the view of the layer on screen is
 * made at first.
 */
function readRow(row: Row): Kept | undefined {
  const { id, kind, owner, repo, number, title, state, login, repository, layer, branch } = row;
  if (kind === 'queue') {
    const read = tabSchema.safeParse({ id, kind, owner, repo, branch, login });
    return read.success && read.data.kind === 'queue' ? read.data : undefined;
  }
  if (kind === 'glossary') {
    const read = tabSchema.safeParse({ id, kind, owner, repo, login });
    return read.success && read.data.kind === 'glossary' ? read.data : undefined;
  }
  if (kind === 'pull' && !openingSchema.safeParse({ kind, owner, repo, number }).success) {
    return undefined;
  }
  const read = tabSchema.safeParse(
    kind === 'pull'
      ? {
          id,
          kind,
          owner,
          repo,
          number,
          ...(title === null ? {} : { title }),
          ...(state === null ? {} : { state }),
        }
      : { id, kind },
  );
  if (!read.success || read.data.kind === 'recent') return undefined;
  if (read.data.kind !== 'pull') return read.data;
  const shownLayer = pullNumber.safeParse(layer);
  const restored =
    shownLayer.success && shownLayer.data !== read.data.number
      ? { layer: shownLayer.data, layers: [shownLayer.data] }
      : {};
  return {
    ...read.data,
    ...restored,
    login: typeof login === 'string' && accountLogin.safeParse(login).success ? login : undefined,
    repository:
      typeof repository === 'string' && /^[^/\s]+\/[^/\s]+$/.test(repository)
        ? repository
        : undefined,
  };
}

/** Writes `state` over what `tab_tabs` held, in one transaction. */
function save(database: Database, { kept, active }: State): void {
  database.transaction(() => {
    database.prepare('DELETE FROM tab_tabs').run();
    const insert = database.prepare(
      'INSERT INTO tab_tabs (id, position, kind, owner, repo, number, title, state, active, login, repository, layer, branch) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    kept.forEach((tab, position) => {
      const onScreen = tab.id === active ? 1 : 0;
      switch (tab.kind) {
        case 'pull': {
          const { id, owner, repo, number, title, state, login, repository, layer } = tab;
          insert.run(
            id,
            position,
            'pull',
            owner,
            repo,
            number,
            title ?? null,
            state ?? null,
            onScreen,
            login ?? null,
            repository ?? null,
            layer ?? null,
            null,
          );
          return;
        }
        case 'queue': {
          const { id, owner, repo, login, branch } = tab;
          insert.run(
            id,
            position,
            'queue',
            owner,
            repo,
            null,
            null,
            null,
            onScreen,
            login,
            null,
            null,
            branch,
          );
          return;
        }
        case 'glossary': {
          const { id, owner, repo, login } = tab;
          insert.run(
            id,
            position,
            'glossary',
            owner,
            repo,
            null,
            null,
            null,
            onScreen,
            login,
            null,
            null,
            null,
          );
          return;
        }
        case 'settings':
          insert.run(
            tab.id,
            position,
            tab.kind,
            null,
            null,
            null,
            null,
            null,
            onScreen,
            null,
            null,
            null,
            null,
          );
          return;
        default:
          tab satisfies never;
          throw new Error(`A tab of an unknown kind: ${JSON.stringify(tab)}.`);
      }
    });
  });
}
