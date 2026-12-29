// The stacks pull requests' tabs show, as main follows them: for each repository a tab is in, the
// stacks among the open pull requests around its tabs', worked out again when its account's poller
// lists them anew, reads its rulesets, or reads the merged pull requests below layers GitHub moved;
// each tab's stack in it, and where its layer's diff starts; the runs of layers one diff shows; and
// the state of the layers of the stack on screen, which only its tab reads, and which of the
// repository's pull requests have an overview, read once for the repository. A tab whose layer
// merged or closed, or sat on one that did, also reads what GitHub keeps of its stack, which is
// kept for the stack's other layers. Each repository's stacks are offered to the features that
// merge, with how fresh and whole their list is. Nothing here calls Electron.

import {
  isAround,
  isListOld,
  openPullRequest,
  overviewRefNumbers,
  PUSH_HISTORY,
  STACK_LAYERS,
  type Cached,
  type OpenPullRequestList,
  type OverviewRefNumbers,
  type Poller,
  type PullRef,
  type ReadKind,
  type RecordedPull,
  type RepoRef,
  type StackLayerList,
  type TrunkRuleList,
} from '@lo/github';
import {
  isTrunk,
  layerOf,
  NO_TRUNKS,
  planConversion,
  readStackRecord,
  recordedLinks,
  STACK_RECORD,
  stackOf,
  stackPullRequests,
  stacksOf,
  trunksAmong,
  trunksOf,
  type Layer,
  type LayerStart,
  type PullRequest,
  type StackRecord,
  type Stacks,
  type Trunks,
} from '@lo/stacks';

import type { PullState } from '../../tab/contract.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import type { Note, Offer, StackState, StackView } from '../contract.ts';
import type { CommitsKnown, Forest as SharedForest, LayerAt } from '../service.ts';
import type { Found } from './conversion.ts';
import type { Dismissible } from './dismissed.ts';
import { runOf, type Run } from './runs.ts';
import { ownStart, planStart } from './starts.ts';
import { viewOf, type Landed, type Shown, type ViewInput } from './view.ts';
import { calloutText, CHECKING_STACK, reasonsText, type CalloutKind } from './words.ts';

/** A pull request's tab, as the finder follows it. */
export interface FinderTab {
  readonly id: string;
  /** Its pull request, as its account's poller watches it. */
  readonly pull: PullRef;
  /** Its repository's name, by the name GitHub gives it now, as the notes name it. */
  readonly repository: string;
  /** The account it acts as, or nothing while that isn't known, or when it acts as nobody. */
  readonly login: string | undefined;
  /** Its pull request's state, as the tab has it. */
  readonly state: PullState | undefined;
  /** How many layers the GitHub stack it's in has, when GitHub said so as the tab opened. */
  readonly stackSize?: number | undefined;
  /** Whether it's the tab on screen. */
  readonly onScreen: boolean;
  /** The head on screen, once known. */
  readonly head: string | undefined;
  /** The commit its diff starts from now, unless it starts at its base branch. */
  readonly compareFrom: string | undefined;
  /** Whether its diff has been drawn since it was last told where to start. */
  readonly drawn: boolean;
  /** Whether its local copy couldn't get `compareFrom`, so its diff starts at its base branch. */
  readonly missing: boolean;
  /** How its diff's start stands while it's where Lo saved it was. */
  readonly start?: PullTabInfo['start'];
  /**
   * Whether it's a run of layers shown as one diff, of its top layer: it starts where the run was
   * made to, so nothing sets or offers it a start.
   */
  readonly run: boolean;
}

/** What the finder uses of an account's poller. */
export type FinderPoller = Pick<
  Poller,
  | 'login'
  | 'openPullRequests'
  | 'trunkRules'
  | 'stackLayers'
  | 'readCached'
  | 'cachedRead'
  | 'readRetryAt'
  | 'status'
  | 'readAfresh'
  | 'readStackLayersAgain'
  | 'forgetStackLayers'
  | 'forgetRead'
  | 'listSchedule'
  | 'listAgain'
  | 'onChange'
>;

/**
 * The pull requests in a repository that have an overview, from one read of every overview's ref
 * there, which the poller keeps with its ETag for the pull request on screen: read once its stack
 * shows, and again on the 5-minute refresh, when an unchanged answer costs nothing. Nothing in the
 * pull request's check says when it's out of date.
 */
export const OVERVIEW_REFS: ReadKind<OverviewRefNumbers> = { name: 'OverviewRefs', watched: [] };

/**
 * How long a read of a repository's overviews serves every layer shown, as the poller's 5-minute
 * refresh keeps the read of the layer it was made for: a layer shown since reads them only after.
 */
export const OVERVIEW_REFRESH = 5 * 60_000;

export interface FinderOptions {
  /** An account's poller. Throws for an account Lo doesn't have. */
  poller(login: string): Promise<FinderPoller>;
  /** Sends a tab's stack to the window. */
  publish(state: StackState): void;
  /**
   * Has tab `id`'s diff start from `commit`, or its base branch for nothing, and start again: before
   * it's drawn, or when the reader asks.
   */
  compareFrom(id: string, commit: string | undefined): void;
  /** Hears the commit tab `id`'s layer's own changes start at, or nothing for its base branch. */
  ownStart?: ((id: string, commit: string | undefined) => void) | undefined;
  /**
   * Whether `notice` is offered for pull requests `numbers` of a repository (by `RepoRef.key`):
   * not once it's dismissed for one of them, or turned off. Always, without this. Say
   * {@link StackFinder.noticesChanged} when it changes.
   */
  offers?: ((notice: Dismissible, repo: string, numbers: readonly number[]) => boolean) | undefined;
  log(line: string): void;
  /** The time, in milliseconds since the Unix epoch, as the pollers' reads say when they were made. */
  now?: (() => number) | undefined;
  /**
   * Whether there are overviews, so the finder reads which layers have one: always, without this.
   * Say {@link StackFinder.overviewsChanged} when it changes.
   */
  overviews?: (() => boolean) | undefined;
}

/** A tab the finder follows, and what it showed and asked for. */
interface Followed {
  tab: FinderTab;
  /** What was last sent for it, as JSON. */
  sent: string | undefined;
  state: StackState | undefined;
  /** What its stack was last worked out from with all of it known, by the account it acts as. */
  known: Known | undefined;
  /** The stack it showed last. */
  shown: Shown | undefined;
  /** The layers whose state it asked its poller for, while it still reads them. */
  asked: Asked | undefined;
  /** The layers at newer heads than their state, as `<number>:<head>`, read again for. */
  newer: ReadonlySet<string>;
  /** The poller it asked to read its repository's overviews with, once it has, for its layer. */
  overviews: FinderPoller | undefined;
  /** What it asked of what GitHub keeps of its stack. */
  recorded: Recorded;
  /** Whether its stack was shown while it was on screen. */
  seen: boolean;
  /** The start it set last, which names the layer the diff was compared with. */
  start: LayerStart | undefined;
  /** Where its layer's own changes start, as last said, unless at its base branch. */
  own: string | undefined;
  /** When GitHub said what it last had the open pull requests listed again for. */
  listedFor: number | undefined;
  /** The start its banner offers, if any, and the start the stack says it is. */
  offered: { readonly offer: Offer; readonly start: LayerStart | undefined } | undefined;
  /** Which offer its stack's tree makes, or will once its layers are read, dismissed or not. */
  callout: CalloutKind | undefined;
  /**
   * The stack it showed as another account, which its tab acted as before, until this one's is
   * read: without that account's viewed counts, and offering nothing.
   */
  carried: ShownStack | undefined;
}

/** A stack a tab shows. */
type ShownStack = Extract<StackView, { kind: 'stack' }>;

/** `view` without what was the account's own that read it, and offering nothing. */
function withoutYours(view: ShownStack): ShownStack {
  const rows = view.rows.map((row) => ({
    ...row,
    viewed: row.viewed?.source === 'layers' ? null : row.viewed,
  }));
  return { ...view, rows, offered: false, callout: null };
}

/** The layers a tab asked a poller to read the state of. */
interface Asked {
  readonly poller: FinderPoller;
  /** Their node IDs, one a line. */
  readonly ids: string;
  /** Whether to ask again before it reads them, since the tab left the screen after asking. */
  again: boolean;
}

/** What a tab asked of what GitHub keeps of its stack. */
interface Recorded {
  /** The poller it reads it with, once it's been asked. */
  poller: FinderPoller | undefined;
  /** Whether a feature asked for it, whatever its pull request's state. */
  looked: boolean;
  /** The layers that left the open pull requests, or were pushed to, that it was last read again for. */
  changed: string;
}

/** What's been read of what GitHub keeps of a repository's stacks. */
interface Records {
  /** Each pull request's, as it was read last. */
  readonly reads: Map<number, Cached<StackRecord>>;
  /** What they hold together for each pull request, worked out for `trunks`, until one is read. */
  readonly landed: Map<number, { readonly trunks: Trunks; readonly value: Landed }>;
}

/** A repository's stacks, and what they were worked out from. */
interface Forest {
  readonly list: OpenPullRequestList;
  readonly rules: TrunkRuleList;
  readonly more: readonly StackLayerList[];
  readonly stacks: Stacks;
  /** The pull requests they were found among, as `@lo/stacks` takes them. */
  readonly prs: readonly PullRequest[];
  /** The trunks among the branches those pull requests use. */
  readonly trunks: readonly string[];
  /** What decides the repository's trunks. */
  readonly decides: Trunks;
}

/** The open pull requests around a tab's, as listed, and the stacks found among them. */
interface Known {
  readonly listed: Cached<OpenPullRequestList> | undefined;
  readonly forest: Forest | undefined;
}

/** An account's poller, once it's been got, or that it couldn't be. */
type PollerEntry =
  | { kind: 'loading' }
  | { kind: 'ready'; poller: FinderPoller; unsubscribe: () => void }
  | { kind: 'failed' };

export class StackFinder {
  readonly #options: FinderOptions;
  readonly #followed = new Map<string, Followed>();
  /** Each account's poller, by lowercased login. */
  readonly #pollers = new Map<string, PollerEntry>();
  /** Each repository's stacks, by lowercased login and repository. */
  readonly #forests = new Map<string, Forest>();
  /**
   * The newest read of each repository's overviews, by lowercased login and repository, whichever
   * of its tabs' layers it was read for, so a layer shown for the first time has them at once.
   */
  readonly #overviews = new Map<string, Cached<OverviewRefNumbers>>();
  /** When each repository's overviews were last asked to be read, by the same key. */
  readonly #overviewsAsked = new Map<string, number>();
  /**
   * What GitHub keeps of each repository's stacks, by the same key, as its tabs read it: each read
   * has every layer of its stack, so a layer shown for the first time has its tree at once.
   */
  readonly #records = new Map<string, Records>();
  /** The accounts whose poller couldn't be got, by lowercased login, so each is logged once. */
  readonly #unavailable = new Set<string>();
  #scheduled = false;
  #stopped = false;

  constructor(options: FinderOptions) {
    this.#options = options;
  }

  /**
   * Follows the pull requests' tabs as they are now: a tab that's new is followed, one that's gone
   * stops reading its layers and which have an overview, and the tab on screen reads its stack's.
   */
  follow(tabs: readonly FinderTab[]): void {
    if (this.#stopped) return;
    const open = new Set(tabs.map((tab) => tab.id));
    for (const [id, followed] of this.#followed) {
      if (open.has(id)) continue;
      this.#forget(followed);
      this.#followed.delete(id);
    }
    for (const tab of tabs) {
      const followed = this.#followed.get(tab.id);
      if (!followed) {
        this.#followed.set(tab.id, {
          tab,
          sent: undefined,
          state: undefined,
          known: undefined,
          shown: undefined,
          asked: undefined,
          newer: new Set(),
          overviews: undefined,
          recorded: { poller: undefined, looked: false, changed: '' },
          seen: false,
          start: undefined,
          own: undefined,
          listedFor: undefined,
          offered: undefined,
          callout: undefined,
          carried: undefined,
        });
        continue;
      }
      if (!sameLogin(followed.tab.login ?? '', tab.login)) {
        const before = followed.tab;
        const switched = before.login !== undefined && tab.login !== undefined;
        const shown = followed.state?.stack;
        followed.carried =
          switched && before.pull.equals(tab.pull) && shown?.kind === 'stack'
            ? withoutYours(shown)
            : undefined;
        followed.known = undefined;
      }
      // Another account reads it now.
      const reader = followed.asked?.poller ?? followed.recorded.poller ?? followed.overviews;
      if (reader && !sameLogin(reader.login, tab.login)) this.#forget(followed);
      followed.tab = tab;
    }
    // An account whose poller couldn't be got is asked again.
    for (const [login, entry] of this.#pollers) {
      if (entry.kind === 'failed') this.#pollers.delete(login);
    }
    this.#refresh();
  }

  /** What tab `id` shows now, or nothing for a tab that isn't a pull request's. */
  state(id: string): StackState | undefined {
    return this.#followed.get(id)?.state;
  }

  /**
   * Which offer tab `id`'s stack's tree makes now, or will once its layers are read, dismissed or
   * not, if any.
   */
  callout(id: string): CalloutKind | undefined {
    return this.#followed.get(id)?.callout;
  }

  /**
   * Has tab `id`'s layer compared with `commit`, `null` for its base branch, as its banner offers.
   * Returns false, and does nothing, when that's no longer what's offered.
   */
  useStart(id: string, commit: string | null): boolean {
    const followed = this.#followed.get(id);
    const offered = followed?.offered;
    if (!followed || offered?.offer.commit !== commit) return false;
    followed.offered = undefined;
    followed.start = commit === null ? undefined : offered.start;
    // The tab changes, and the stacks are worked out again.
    this.#options.compareFrom(id, commit ?? undefined);
    return true;
  }

  /**
   * What tab `id`'s stack is worked out from now, for making it a GitHub stack: its repository's
   * stacks, the open pull requests they were found among, and its layers' state as last read.
   * Nothing until they're known, and for a tab that acts as nobody.
   */
  found(id: string): Found | undefined {
    const tab = this.#followed.get(id)?.tab;
    if (tab?.login === undefined) return undefined;
    const entry = this.#pollers.get(tab.login.toLowerCase());
    if (entry?.kind !== 'ready') return undefined;
    const { poller } = entry;
    const forest = this.#forestOf(poller, tab.pull);
    if (!forest) return undefined;
    const layers = poller.cachedRead(tab.pull, STACK_LAYERS)?.value;
    return { login: poller.login, forest: forest.stacks, list: forest.list, layers };
  }

  /**
   * The stacks in `repo` of `login`'s tabs, as its poller lists the open pull requests around them
   * now, with when that list was last confirmed, the time between lists and which pull requests it's
   * whole for. Nothing until the list and the rulesets have been read, or before the account's poller
   * has been got for a tab that acts as it.
   */
  forest(repo: RepoRef, login: string): SharedForest | undefined {
    const entry = this.#pollers.get(login.toLowerCase());
    if (entry?.kind !== 'ready') return undefined;
    const { poller } = entry;
    const listed = poller.openPullRequests(repo);
    const found = this.#forest(poller, repo);
    if (!listed || !found) return undefined;
    const { list, stacks, trunks } = found;
    const { every: listEvery, listing } = poller.listSchedule();
    // Named as GitHub names it now, as the tabs in it have it.
    const repository =
      [...this.#followed.values()].find(
        ({ tab }) => sameLogin(login, tab.login) && tab.pull.repo.equals(repo),
      )?.tab.repository ?? repo.name;
    return {
      stacks,
      trunks,
      defaultBranch: list.defaultBranch,
      listedAt: listed.fetchedAt,
      listEvery,
      listing,
      whole: !list.truncated,
      covers: (number) => isAround(list, number),
      commits: (pull, below = []) =>
        isAround(list, pull.number) && [pull, ...below].every((each) => isListedAt(list, each))
          ? commitsKnown(list, chainTo(stacks, pull.number))
          : 'reading',
      conversion(number, facts) {
        const conversion = planConversion(stacks, number, facts);
        if (conversion.kind === 'plan') {
          return { ...conversion, offer: calloutText(conversion.plan) };
        }
        const words = reasonsText(conversion.reasons, { number, repository, forest: stacks, list });
        return { ...conversion, words };
      },
    };
  }

  /**
   * The run of layers from `a` to `b` of tab `id`'s stack, as one diff shows it, from its
   * repository's stacks as they're known now, or why there's none.
   */
  run(id: string, a: number, b: number): Run | { readonly why: string } {
    const known = this.#known(id);
    if (!known) return { why: 'Checking stack…' };
    const { forest, pulls, view } = known;
    // While some of it is still being found, a layer may start above where it's known to.
    const found = forest ? !forest.list.partial : view?.kind === 'stack';
    if (!found) return { why: 'Checking stack…' };
    const paths = view?.kind === 'stack' ? view.rows.map((row) => row.path) : [];
    return runOf({ forest, pulls, paths }, a, b);
  }

  /**
   * The layer of the stack tab `id` last showed whose head is `commit`, as the stacks were last
   * worked out: none when no layer's is, or they aren't known. Another pull request at the same
   * head, outside the stack, isn't one.
   */
  layerAt(id: string, commit: string): number | undefined {
    const known = this.#known(id);
    const view = known?.view;
    if (!known || (view?.kind !== 'stack' && view?.kind !== 'none')) return undefined;
    const rows = view.kind === 'stack' ? view.rows : [view.lone?.row ?? []].flat();
    const layers = new Set(rows.map((row) => row.number));
    const at = commit.toLowerCase();
    // As listed while it's open, and as it was read once it landed.
    const heads = [...(known.forest?.prs ?? []), ...known.pulls];
    return heads.find((pr) => layers.has(pr.number) && pr.headOid.toLowerCase() === at)?.number;
  }

  /**
   * Reads what GitHub keeps of tab `id`'s stack, whatever its pull request's state, and, with
   * `again`, reads it and the state of its layers again.
   */
  look(id: string, again: boolean): void {
    const followed = this.#followed.get(id);
    if (!followed) return;
    followed.recorded.looked = true;
    if (again) {
      const { poller } = followed.recorded;
      poller?.readAfresh(followed.tab.pull, STACK_RECORD);
      followed.asked?.poller.readStackLayersAgain(followed.tab.pull);
    }
    this.#refresh();
  }

  /** What's known of tab `id`'s stack: nothing until its account's poller has been got. */
  #known(
    id: string,
  ):
    | { forest: Forest | undefined; pulls: readonly RecordedPull[]; view: StackView | undefined }
    | undefined {
    const followed = this.#followed.get(id);
    const tab = followed?.tab;
    const entry = tab?.login === undefined ? undefined : this.#pollers.get(tab.login.toLowerCase());
    if (!tab || entry?.kind !== 'ready') return undefined;
    const forest = this.#forestOf(entry.poller, tab.pull);
    return {
      forest,
      pulls: this.#landed(entry.poller, tab.pull, forest)?.pulls ?? [],
      view: followed?.state?.stack,
    };
  }

  /** Forgets what was kept for an account that was removed, whose poller stopped. */
  forgetAccount(login: string): void {
    const lower = login.toLowerCase();
    const entry = this.#pollers.get(lower);
    if (entry?.kind === 'ready') entry.unsubscribe();
    this.#pollers.delete(lower);
    for (const kept of [this.#forests, this.#overviews, this.#overviewsAsked, this.#records]) {
      for (const key of kept.keys()) if (key.startsWith(`${lower}\n`)) kept.delete(key);
    }
    for (const followed of this.#followed.values()) {
      if (followed.recorded.poller && sameLogin(followed.recorded.poller.login, login)) {
        followed.recorded.poller = undefined;
      }
      if (followed.asked && sameLogin(followed.asked.poller.login, login)) {
        followed.asked = undefined;
      }
      if (followed.overviews && sameLogin(followed.overviews.login, login)) {
        followed.overviews = undefined;
      }
    }
    this.#refresh();
  }

  /**
   * Says an offer was dismissed, or turned off or on: each tab's stack is worked out again, and
   * sent again where that changes what it offers.
   */
  noticesChanged(): void {
    this.#refresh();
  }

  /**
   * `view` and `offer`, as tab `tab` offers them: the offer of a GitHub stack, which its stack's
   * tree makes (`callout`) and its merge panel too, unless the one the tree makes, or would, is
   * dismissed for one of the stack's layers or turned off, and the start offered, unless it's
   * dismissed for its layer or turned off.
   */
  #offered(
    tab: FinderTab,
    view: StackView,
    callout: CalloutKind | undefined,
    offer: Offer | null,
  ): { view: StackView; offer: Offer | null } {
    const offers = this.#options.offers;
    if (!offers) return { view, offer };
    const repo = tab.pull.repo.key;
    const convert =
      view.kind === 'stack' &&
      !offers(
        callout ?? 'convert',
        repo,
        view.rows.map((row) => row.number),
      )
        ? { ...view, offered: false, callout: null }
        : view;
    const start = offer !== null && !offers('start', repo, [tab.pull.number]) ? null : offer;
    return { view: convert, offer: start };
  }

  /** Stops following, as Lo quits. */
  stop(): void {
    this.#stopped = true;
    for (const entry of this.#pollers.values()) if (entry.kind === 'ready') entry.unsubscribe();
    this.#pollers.clear();
    this.#followed.clear();
    this.#forests.clear();
    this.#overviews.clear();
    this.#overviewsAsked.clear();
    this.#records.clear();
  }

  /** Works every tab's stack out again soon, once for everything that changes meanwhile. */
  #schedule(): void {
    if (this.#scheduled || this.#stopped) return;
    this.#scheduled = true;
    queueMicrotask(() => {
      this.#scheduled = false;
      this.#refresh();
    });
  }

  /**
   * Says overviews turned off or on: off, what was read of which layers have one goes, and the
   * poller stops reading it; on, each tab's repository's are read again. Each tab's stack is sent
   * again.
   */
  overviewsChanged(): void {
    if (this.#stopped) return;
    if (!this.#overviewsOn()) {
      this.#overviews.clear();
      this.#overviewsAsked.clear();
      for (const followed of this.#followed.values()) this.#forgetOverviews(followed);
    }
    this.#refresh();
  }

  #overviewsOn(): boolean {
    return this.#options.overviews?.() ?? true;
  }

  /**
   * Works every tab's stack out again, sends those that changed, and reads the one on screen's.
   * Where each tab's layer starts is set once every stack is worked out: setting it changes the
   * tab, which works them out again.
   */
  #refresh(): void {
    if (this.#stopped) return;
    const overviewsOn = this.#overviewsOn();
    const used = new Set<string>();
    const pollers = new Map<Followed, FinderPoller | undefined>();
    const starts: [id: string, commit: string | undefined][] = [];
    const owns: [id: string, commit: string | undefined][] = [];
    for (const followed of this.#followed.values()) {
      const { tab } = followed;
      const poller = tab.login === undefined ? undefined : this.#poller(tab.login);
      pollers.set(followed, poller);
      if (!poller) continue;
      const key = forestKey(poller, tab.pull.repo);
      used.add(key);
      const record = poller.cachedRead(tab.pull, STACK_RECORD);
      if (record) this.#keepRecord(key, tab.pull.number, record);
      if (!overviewsOn) continue;
      const read = poller.cachedRead(tab.pull, OVERVIEW_REFS);
      const kept = this.#overviews.get(key);
      if (read && (!kept || read.fetchedAt >= kept.fetchedAt)) this.#overviews.set(key, read);
    }
    for (const followed of this.#followed.values()) {
      const { tab } = followed;
      const poller = pollers.get(followed);
      const repo = tab.pull.repo;
      const { listed, forest } = this.#knownOf(followed, poller);
      const list = listed?.value;
      const stated = poller?.cachedRead(tab.pull, STACK_LAYERS);
      const layers = stated?.value;
      const landed = poller && this.#landed(poller, tab.pull, forest);
      const wanted = poller !== undefined && this.#wantsRecord(followed, poller, forest);
      const out = viewOf({
        number: tab.pull.number,
        run: tab.run,
        repository: tab.repository,
        forest: forest?.stacks,
        prs: forest?.prs,
        list,
        listedAt: listed?.fetchedAt,
        layers,
        overviews:
          overviewsOn && poller
            ? this.#overviews.get(forestKey(poller, repo))?.value.numbers
            : undefined,
        state: tab.state,
        shown: followed.shown,
        landed,
        record: poller && this.#recordOf(followed, poller, wanted, listed?.fetchedAt),
        stackSize: poller && tab.stackSize,
      });
      followed.shown = out.shown;
      if (tab.onScreen && out.view.kind === 'stack') followed.seen = true;
      // A run of layers starts where its bottom layer does, as it was made: nothing is set or
      // offered.
      const { number } = tab.pull;
      const known = forest &&
        listed && {
          ...forest,
          listedAt: listed.fetchedAt,
          commits: commitsKnown(forest.list, [number]),
        };
      const plan = tab.run ? undefined : planStart({ ...tab, number }, known, followed.start);
      if (plan?.stale && tab.start?.kind === 'again' && followed.listedFor !== tab.start.at) {
        followed.listedFor = tab.start.at;
        poller?.listAgain(repo);
      }
      if (plan?.set !== undefined) {
        followed.start = plan.set === null ? undefined : plan.start;
        starts.push([tab.id, plan.set ?? undefined]);
      }
      followed.offered = plan?.offer && { offer: plan.offer, start: plan.start };
      const own = tab.run ? undefined : ownStart({ ...tab, number }, known, followed.own);
      if (own !== followed.own) {
        followed.own = own;
        owns.push([tab.id, own]);
      }
      const again = tab.onScreen && poller && listed && this.#isReadAgain(poller, listed);
      const more: Note[] = [
        ...(again ? [{ kind: 'checking' as const, text: CHECKING_STACK }] : []),
        ...(plan?.note ? [plan.note] : []),
      ];
      const view =
        more.length > 0 && out.view.kind === 'stack'
          ? { ...out.view, notes: [...out.view.notes, ...more] }
          : out.view;
      followed.callout = out.callout;
      const offered = this.#offered(tab, view, out.callout, plan?.offer ?? null);
      // Switched to another account, its stack stays until that account's is read, its layers' state
      // and those that landed too.
      const whole = layers !== undefined || out.ids.length === 0;
      if (forest && whole && !(wanted && this.#unread(poller, tab.pull, landed))) {
        followed.carried = undefined;
      }
      const state: StackState = followed.carried
        ? { id: tab.id, stack: followed.carried, offer: null }
        : { id: tab.id, stack: offered.view, offer: offered.offer };
      const sent = JSON.stringify(state);
      followed.state = state;
      if (sent !== followed.sent) {
        followed.sent = sent;
        this.#options.publish(state);
      }
      this.#readRecord(followed, poller, wanted, forest, [...out.left.map(String), ...out.pushed]);
      this.#read(
        followed,
        poller,
        out.ids,
        out.view.kind === 'stack',
        list,
        layers,
        listed?.fetchedAt,
        stated?.fetchedAt,
        overviewsOn,
      );
    }
    for (const kept of [this.#forests, this.#overviews, this.#overviewsAsked, this.#records]) {
      for (const key of kept.keys()) if (!used.has(key)) kept.delete(key);
    }
    for (const [id, commit] of owns) this.#options.ownStart?.(id, commit);
    for (const [id, commit] of starts) this.#options.compareFrom(id, commit);
  }

  /**
   * Whether `listed` is too old for a merge to go by, as when its tab is shown again after a while, so
   * `poller` reads it again now.
   */
  #isReadAgain(
    poller: FinderPoller,
    { fetchedAt: listedAt }: Cached<OpenPullRequestList>,
  ): boolean {
    const { every: listEvery, listing } = poller.listSchedule();
    if (!listing || poller.status().offline) return false;
    return isListOld({ listedAt, listEvery }, this.#now());
  }

  /**
   * What tab `followed`'s stack is worked out from: the open pull requests around it as `poller` last
   * listed them. Until they're read, as for a tab just opened, it isn't known. While they're read
   * again what it had stands, and while GitHub is asked who holds its layers' commits too, unless all
   * it had is there already: they may be what links the rest.
   */
  #knownOf(followed: Followed, poller: FinderPoller | undefined): Known {
    if (!poller) return { listed: undefined, forest: undefined };
    const { pull } = followed.tab;
    const { number } = pull;
    const read = poller.openPullRequests(pull.repo);
    const forest = this.#forestOf(poller, pull);
    const now = { listed: read && isAround(read.value, number) ? read : undefined, forest };
    const { known } = followed;
    const layersIn = (found: Forest | undefined) =>
      (found && stackOf(found.stacks, number)?.layers) ?? [number];
    const layers = layersIn(forest);
    const reading = forest?.list.commits.reading.some((each) => layers.includes(each)) ?? true;
    if (now.listed && !reading) followed.known = now;
    else if (read && known?.listed && isAround(known.listed.value, number)) {
      const lost = layersIn(known.forest).some((layer) => !layers.includes(layer));
      if (!now.listed || lost || layers.length < 2) return known;
    }
    return now;
  }

  /**
   * Has tab `followed`'s poller read the state of the layers whose node IDs are `ids` while it's on
   * screen, and again when a list fetched after it, at `listedAt`, shows a layer at another head
   * than the state, read at `readAt`, and, while it shows a stack (`shows`) and there are overviews
   * (`overviewsOn`), which pull requests in its repository have one, unless that was read for another
   * layer lately. A tab whose pull request is no longer in a stack stops reading which have one, and
   * one whose layers all landed has no state to read.
   */
  #read(
    followed: Followed,
    poller: FinderPoller | undefined,
    ids: readonly string[],
    shows: boolean,
    list: OpenPullRequestList | undefined,
    layers: StackLayerList | undefined,
    listedAt: number | undefined,
    readAt: number | undefined,
    overviewsOn: boolean,
  ): void {
    const { tab } = followed;
    if (ids.length === 0) this.#forgetLayers(followed);
    if (!shows) {
      this.#forgetOverviews(followed);
      return;
    }
    if (!tab.onScreen || !poller) {
      // Off screen, only a change to the pull request reads them; coming back asks again, to start
      // from a newer read.
      if (followed.asked) followed.asked.again = true;
      return;
    }
    // Another poller reads it now: the one before stops, before this one asks.
    if (followed.asked && followed.asked.poller !== poller) {
      this.#forgetLayers(followed);
      this.#forgetOverviews(followed);
    }
    const repo = tab.pull.repo;
    const repoKey = forestKey(poller, repo);
    if (overviewsOn && followed.overviews !== poller && this.#overviewsDue(repoKey)) {
      followed.overviews = poller;
      this.#overviewsAsked.set(repoKey, this.#now());
      poller
        .readCached(
          tab.pull,
          OVERVIEW_REFS,
          (client, known) =>
            // With the repository's newest read, whichever layer it was made for, so a layer that
            // reads them for the first time asks GitHub only whether they changed.
            overviewRefNumbers(client, repo, known ?? this.#overviews.get(repoKey)?.value),
          // A tree of layers that landed is on screen before the open pull requests are listed.
          list ? 'background' : 'next',
        )
        .catch((error: unknown) => {
          this.#options.log(`reading ${repo.toString()}'s overviews: ${String(error)}`);
        });
    }
    if (ids.length === 0) return;
    const key = ids.join('\n');
    const asked = followed.asked;
    if (!asked || asked.ids !== key || asked.again) {
      followed.asked = { poller, ids: key, again: false };
      poller.stackLayers(tab.pull, ids).catch((error: unknown) => {
        this.#options.log(`reading ${tab.pull.toString()}'s layers: ${String(error)}`);
      });
    }
    if (!list || !layers || listedAt === undefined || readAt === undefined) return;
    // A list from before the state may show a head the state has moved on from.
    if (listedAt <= readAt) return;
    const newer = new Set<string>();
    for (const layer of layers.layers) {
      const pr = openPullRequest(list, layer.number);
      if (pr && ids.includes(pr.id) && pr.headRefOid !== layer.headRefOid) {
        newer.add(`${layer.number}:${pr.headRefOid}`);
      }
    }
    if ([...newer].some((mark) => !followed.newer.has(mark))) {
      poller.readStackLayersAgain(tab.pull);
    }
    followed.newer = newer;
  }

  /**
   * Whether a layer on screen should read the overviews of the repository kept under `key`: unless
   * they were read, or asked for, within {@link OVERVIEW_REFRESH}, for a layer whose own read the
   * poller refreshes.
   */
  #overviewsDue(key: string): boolean {
    const read = this.#overviews.get(key)?.fetchedAt;
    const asked = this.#overviewsAsked.get(key);
    const last = Math.max(read ?? -Infinity, asked ?? -Infinity);
    return this.#now() - last >= OVERVIEW_REFRESH;
  }

  #now(): number {
    return (this.#options.now ?? Date.now)();
  }

  /**
   * Stops tab `followed`'s poller reading its layers' state, what GitHub keeps of its stack, and which
   * of its repository's pull requests have an overview, as for a tab that closed or left its stack.
   */
  #forget(followed: Followed): void {
    this.#forgetLayers(followed);
    this.#forgetOverviews(followed);
    const { poller } = followed.recorded;
    followed.recorded.poller = undefined;
    followed.recorded.changed = '';
    if (poller && !this.#reads(followed.tab.pull, (each) => each.recorded.poller === poller)) {
      poller.forgetRead(followed.tab.pull, STACK_RECORD);
    }
  }

  /**
   * Whether a tab asked for a read of `pull` as `asked` says, as another view of it does, so the
   * poller goes on reading it.
   */
  #reads(pull: PullRef, asked: (followed: Followed) => boolean): boolean {
    return [...this.#followed.values()].some(
      (each) => each.tab.pull.key === pull.key && asked(each),
    );
  }

  /** Stops tab `followed`'s poller reading its layers' state. */
  #forgetLayers(followed: Followed): void {
    const { pull } = followed.tab;
    const poller = followed.asked?.poller;
    followed.asked = undefined;
    followed.newer = new Set();
    if (poller && !this.#reads(pull, (each) => each.asked?.poller === poller)) {
      poller.forgetStackLayers(pull);
    }
  }

  /** Keeps `record`, read for pull request `number` of the repository kept under `key`. */
  #keepRecord(key: string, number: number, record: Cached<StackRecord>): void {
    const records: Records = this.#records.get(key) ?? { reads: new Map(), landed: new Map() };
    this.#records.set(key, records);
    if (records.reads.get(number)?.value === record.value) return;
    records.reads.set(number, record);
    records.landed.clear();
  }

  /**
   * What GitHub keeps of the stacks of `pull`'s repository, as its tabs read it, worked out again as
   * one is read. A read of `pull`'s stack that has every layer goes over the older reads it shares a
   * layer with, so one that's no longer in the stack is gone.
   */
  #landed(poller: FinderPoller, pull: PullRef, forest: Forest | undefined): Landed | undefined {
    const records = this.#records.get(forestKey(poller, pull.repo));
    if (!records) return undefined;
    const trunks = forest?.decides ?? trunksIn(records);
    const kept = records.landed.get(pull.number);
    if (kept && (kept.trunks === trunks || !forest)) return kept.value;
    const reads = [...records.reads.values()];
    const whole = reads.filter(
      (read) => read.value.failed === null && !read.value.limited && has(read, pull.number),
    );
    const newest = new Map<number, { pull: RecordedPull; at: number }>();
    for (const read of reads) {
      const over = whole.filter(
        (each) =>
          each.fetchedAt > read.fetchedAt &&
          read.value.pulls.some(({ number }) => has(each, number)),
      );
      for (const each of read.value.pulls) {
        if (over.some((newer) => !has(newer, each.number))) continue;
        const held = newest.get(each.number);
        if (!held || read.fetchedAt > held.at) {
          newest.set(each.number, { pull: each, at: read.fetchedAt });
        }
      }
    }
    const pulls = [...newest.values()].map((each) => each.pull);
    const readAt = new Map([...newest].map(([number, { at }]) => [number, at]));
    const value = { pulls, links: recordedLinks(pulls, trunks), readAt };
    records.landed.set(pull.number, { trunks, value });
    return value;
  }

  /**
   * Whether tab `followed` needs what GitHub keeps of its stack: its pull request merged or closed,
   * or is in a GitHub stack the open pull requests don't have all of, or a layer of its stack sits on
   * one that landed, or it was on the branch of one; or a feature asked.
   */
  #wantsRecord(followed: Followed, poller: FinderPoller, forest: Forest | undefined): boolean {
    const { tab, recorded, shown } = followed;
    if (tab.state === 'merged' || tab.state === 'closed' || recorded.looked) return true;
    if (!forest) return false;
    const { stacks } = forest;
    const own = layerOf(stacks, tab.pull.number);
    if (!own) return tab.state !== undefined && tab.stackSize !== undefined;
    if (shown?.rows.some(({ row }) => layerOf(stacks, row.number) === undefined)) return true;
    if (own.nativeStack) {
      const { stack } = own.nativeStack;
      const open = Object.values(stacks.layers).flatMap(({ nativeStack }) =>
        nativeStack?.stack === stack ? [nativeStack.position] : [],
      );
      if (Math.max(...open, tab.stackSize ?? 0) > open.length) return true;
    }
    const layers = stackOf(stacks, tab.pull.number)?.layers ?? [tab.pull.number];
    if (layers.some((number) => onLanded(forest, number))) return true;
    const moves = poller.cachedRead(tab.pull, PUSH_HISTORY)?.value.retargets ?? [];
    if (moves.length === 0) return false;
    // Off a branch its stack still has, its root or the branch of one still open, nothing landed.
    const there = new Set([
      stackOf(stacks, tab.pull.number)?.root,
      ...forest.list.pullRequests.map(({ headRefName }) => headRefName),
    ]);
    return moves.some(({ from }) => !there.has(from) && !isTrunk(forest.decides, from));
  }

  /** Whether `poller` hasn't read what GitHub keeps of `pull`'s stack, `landed`, nor failed to. */
  #unread(poller: FinderPoller, pull: PullRef, landed: Landed | undefined): boolean {
    return (
      landed?.pulls.some(({ number }) => number === pull.number) !== true &&
      poller.cachedRead(pull, STACK_RECORD) === undefined &&
      poller.readRetryAt(pull, STACK_RECORD) === undefined
    );
  }

  /** What was read of tab `followed`'s stack, which it needs as `wanted` says, for its view. */
  #recordOf(
    followed: Followed,
    poller: FinderPoller,
    wanted: boolean,
    listedAt: number | undefined,
  ): ViewInput['record'] {
    const { pull } = followed.tab;
    const reads = this.#records.get(forestKey(poller, pull.repo))?.reads;
    const own = reads?.get(pull.number);
    // Another layer's read has the whole stack too.
    const read =
      own ??
      [...(reads?.values() ?? [])].find(({ value }) =>
        value.pulls.some(({ number }) => number === pull.number),
      );
    if (read) {
      const fresh = listedAt === undefined || read.fetchedAt >= listedAt;
      return { limited: read.value.limited, failed: read.value.failed, fresh };
    }
    if (!wanted) return undefined;
    if (poller.readRetryAt(pull, STACK_RECORD) !== undefined) return 'failed';
    // A tree that's been on screen stays while it's read, and one of open layers that isn't on screen
    // shows without it: it's only read there.
    const { state, onScreen } = followed.tab;
    const over = state === 'merged' || state === 'closed';
    if (followed.seen || (!over && !onScreen)) return undefined;
    const { offline, rateLimit, signedOut } = poller.status();
    return offline || signedOut || rateLimit.kind === 'paused' ? 'waiting' : 'reading';
  }

  /**
   * Has tab `followed`'s poller read what GitHub keeps of its stack, when it needs it (`wanted`) and
   * is on screen, and again once a layer `changed`: it left the open pull requests, which says how it
   * ended, or was pushed to. A stack is found by the trunks `forest` knows.
   */
  #readRecord(
    followed: Followed,
    poller: FinderPoller | undefined,
    wanted: boolean,
    forest: Forest | undefined,
    changed: readonly string[],
  ): void {
    const { tab, recorded } = followed;
    if (!poller || !tab.onScreen) return;
    if (wanted && recorded.poller !== poller) {
      recorded.poller = poller;
      const { repo, number } = tab.pull;
      const key = forestKey(poller, repo);
      // The first request has a GitHub stack's every layer. The rest follow branches, and can be many.
      let following = false;
      poller
        .readCached(
          tab.pull,
          STACK_RECORD,
          (client) => {
            following = false;
            const trunks = this.#forests.get(key)?.decides ?? NO_TRUNKS;
            return readStackRecord(client, repo, number, trunks, () => (following = true));
          },
          // The section holds its place, or an overview names the stack. One that isn't known to be
          // in a stack waits for what its tab shows.
          () => {
            if (following) return 'background';
            return followed.tab.stackSize !== undefined || recorded.looked ? 'foreground' : 'next';
          },
        )
        .catch((error: unknown) => {
          this.#options.log(`reading ${tab.pull.toString()}'s stack: ${String(error)}`);
        });
    }
    const key = changed.join('\n');
    if (key === recorded.changed) return;
    recorded.changed = key;
    if (changed.length > 0 && poller.cachedRead(tab.pull, STACK_RECORD)) {
      poller.readAfresh(tab.pull, STACK_RECORD);
    }
  }

  /**
   * Stops tab `followed`'s poller reading which pull requests in its repository have an overview.
   */
  #forgetOverviews(followed: Followed): void {
    const { pull } = followed.tab;
    const poller = followed.overviews;
    followed.overviews = undefined;
    if (poller && !this.#reads(pull, (each) => each.overviews === poller)) {
      poller.forgetRead(pull, OVERVIEW_REFS);
    }
  }

  /** `login`'s poller, once it's been got: until then, it's asked for, and the tabs wait. */
  #poller(login: string): FinderPoller | undefined {
    const lower = login.toLowerCase();
    const entry = this.#pollers.get(lower);
    if (entry) return entry.kind === 'ready' ? entry.poller : undefined;
    this.#pollers.set(lower, { kind: 'loading' });
    this.#options.poller(login).then(
      (poller) => {
        if (this.#stopped || this.#pollers.get(lower)?.kind !== 'loading') return;
        const unsubscribe = poller.onChange(() => this.#schedule());
        this.#pollers.set(lower, { kind: 'ready', poller, unsubscribe });
        this.#unavailable.delete(lower);
        this.#schedule();
      },
      (error: unknown) => {
        if (this.#pollers.get(lower)?.kind !== 'loading') return;
        this.#pollers.set(lower, { kind: 'failed' });
        if (this.#unavailable.has(lower)) return;
        this.#unavailable.add(lower);
        this.#options.log(`no poller for ${login}: ${String(error)}`);
      },
    );
    return undefined;
  }

  /** The stacks around `pull`, once its repository's are known and were read around it. */
  #forestOf(poller: FinderPoller, pull: PullRef): Forest | undefined {
    const forest = this.#forest(poller, pull.repo);
    return forest && isAround(forest.list, pull.number) ? forest : undefined;
  }

  /**
   * `repo`'s stacks as `poller` lists its pull requests, with the merged ones below the layers
   * GitHub moved that its tabs' reads of their layers found: worked out again only when any of them
   * changes, and nothing until its rulesets have been read once.
   */
  #forest(poller: FinderPoller, repo: RepoRef): Forest | undefined {
    const list = poller.openPullRequests(repo)?.value;
    const rules = poller.trunkRules(repo)?.value;
    if (!list || !rules) return undefined;
    const more: StackLayerList[] = [];
    for (const { tab } of this.#followed.values()) {
      if (!sameLogin(poller.login, tab.login) || !tab.pull.repo.equals(repo)) continue;
      const read = poller.cachedRead(tab.pull, STACK_LAYERS)?.value;
      if (read && !more.includes(read)) more.push(read);
    }
    const key = forestKey(poller, repo);
    const kept = this.#forests.get(key);
    if (
      kept?.list === list &&
      kept.rules === rules &&
      kept.more.length === more.length &&
      kept.more.every((read, index) => read === more[index])
    ) {
      return kept;
    }
    const merged = more.flatMap((read) => read.merged);
    const prs = stackPullRequests(list, merged);
    const decides = trunksOf(list, rules);
    const forest = {
      list,
      rules,
      more,
      stacks: stacksOf(list, rules, merged),
      prs,
      trunks: trunksAmong(decides, prs),
      decides,
    };
    this.#forests.set(key, forest);
    return forest;
  }
}

/**
 * Whether open layer `number` sits where it does through one that merged: it's linked to one below
 * it, and sits on a branch, or by its base branch on one from another.
 */
function onLanded({ stacks, prs }: Forest, number: number): boolean {
  const layer = layerOf(stacks, number);
  if (layer?.rule === undefined) return false;
  if (layer.parent.kind === 'branch') return true;
  const { number: below } = layer.parent;
  return (
    layer.rule === 'baseBranch' && prs.find((pr) => pr.number === below)?.headRef !== layer.baseRef
  );
}

/** Whether `list` has pull request `number` open at commit `head`, and not as it was before a push. */
function isListedAt(list: OpenPullRequestList, { number, head }: LayerAt): boolean {
  return openPullRequest(list, number)?.headRefOid === head;
}

/** Layer `number` and those it sits on, down to its stack's bottom, whose commits its merge takes. */
function chainTo(stacks: Stacks, number: number): number[] {
  const taken = new Set<number>();
  for (let at: number | undefined = number; at !== undefined && !taken.has(at);) {
    taken.add(at);
    const parent: Layer['parent'] | undefined = layerOf(stacks, at)?.parent;
    at = parent?.kind === 'pr' ? parent.number : undefined;
  }
  return [...taken];
}

/** Whether `list` has every pull request that shares commits with `numbers`, as far as GitHub said. */
function commitsKnown({ commits }: OpenPullRequestList, numbers: readonly number[]): CommitsKnown {
  // What GitHub gave no answer of stays unknown, whatever of the rest is still to come.
  if (numbers.some((number) => commits.unread.includes(number))) return 'unread';
  return numbers.some((number) => commits.reading.includes(number)) ? 'reading' : 'read';
}

/** Whether `read` has pull request `number`. */
function has({ value }: Cached<StackRecord>, number: number): boolean {
  return value.pulls.some((each) => each.number === number);
}

/** The trunks as far as `records` say: the default branch. */
function trunksIn({ reads }: Records): Trunks {
  const [first] = reads.values();
  return { ...NO_TRUNKS, defaultBranch: first?.value.defaultBranch ?? undefined };
}

/** The key a repository's stacks are kept under, for the account whose poller lists them. */
function forestKey(poller: FinderPoller, repo: RepoRef): string {
  return `${poller.login.toLowerCase()}\n${repo.key}`;
}

function sameLogin(a: string, b: string | undefined): boolean {
  return b !== undefined && a.toLowerCase() === b.toLowerCase();
}
