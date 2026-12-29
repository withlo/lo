import type { Repo } from '@lo/git';
import { PullRef, sameLogin, type PullRequest, type Remembered, type RepoRef } from '@lo/github';

import { defineService } from '../../main/services.ts';
import type { GithubAccess, OpenedPull } from '../accounts/service.ts';
import type {
  Acting,
  FrontView,
  Heading,
  LocalState,
  Opening,
  PlacePart,
  PullState,
  QueueOpening,
  GlossaryOpening,
  Stack,
  Tabs,
} from './contract.ts';

/**
 * A view of a pull request's tab, as features in main that show what's in it follow it: the tab's
 * view of the pull request it opened on, by the tab's id, or of another layer of a stack it holds,
 * by `<tab id>:<number>`. Each keeps its own place, comparison and overview.
 */
export interface PullTabInfo {
  readonly id: string;
  /** Its repository, by the name GitHub gives it now, once known; else as the tab was opened. */
  readonly repository: { readonly owner: string; readonly name: string };
  readonly number: number;
  /** Who it acts as on GitHub, once that's worked out. */
  readonly acting: Acting | undefined;
  /**
   * The accounts it acted as before this one, while it's been open, as before it was switched to it:
   * what was typed as one of them may still come to be kept.
   */
  readonly acted?: readonly string[] | undefined;
  /**
   * Where the pull request's head is, once GitHub has said: `fork` names the fork it's in, or is
   * `null` when it's in the pull request's own repository, or in a fork GitHub no longer has;
   * `forked` says whether it's in a fork, one GitHub no longer has included.
   */
  readonly head:
    | {
        readonly fork: { readonly owner: string; readonly name: string } | null;
        readonly forked: boolean;
      }
    | undefined;
  /** Whether the pull request is open, a draft, merged or closed, once GitHub has said. */
  readonly state: PullState | undefined;
  /** When it merged, by GitHub's clock, once GitHub's REST view of it has said. */
  readonly mergedAt?: number | undefined;
  /**
   * How many layers the GitHub stack it's in has, as GitHub answered when it opened: none for one
   * in no GitHub stack, and until GitHub has answered since the tab opened.
   */
  readonly stackSize?: number | undefined;
  /**
   * The head on screen, once the tab has been shown and GitHub has said: the head it opened at,
   * until the newer push is loaded.
   */
  readonly shown: string | undefined;
  /**
   * Whether Lo has nothing of it to show yet, having looked, as the first time it's opened: which
   * head it's at is what GitHub has been asked. Nothing once GitHub has said.
   */
  readonly fresh?: boolean | undefined;
  /** GitHub's newest head, as far as the tab knows: the head on screen, or a newer push. */
  readonly latest: string | undefined;
  /** The base branch's commit GitHub compares that head with, once it has said since Lo started. */
  readonly base?: string | undefined;
  /**
   * Whether the head on screen is the one Lo saved, shown until GitHub says which head the pull
   * request is at now, which replaces it.
   */
  readonly provisional: boolean;
  /**
   * Whether {@link PullTabInfo.latest} is only what Lo had before the tab was shown, as it is until
   * GitHub answers: a push may have passed it.
   */
  readonly saved?: boolean | undefined;
  /** Its local copy. */
  readonly local: LocalState;
  /**
   * The commit its diff starts from, for a stack's layer compared with the layer below it
   * ({@link TabService.compareFrom}); nothing while it's compared with its base branch, as GitHub
   * compares a pull request. The local copy says where the head meets it, once it's worked out.
   */
  readonly compareFrom: string | undefined;
  /**
   * While its diff starts where Lo saved it did, or had it from a poll before the tab was shown, how
   * that stands. `saved`: GitHub has yet to answer, or gave a newer head, and it goes on starting
   * there. `again`: GitHub has said at `at`, in milliseconds since the Unix epoch, that the head on
   * screen is on `base`, a branch, and the diff starts anew once, for that and for where its stack
   * has it start together: once {@link TabService.compareFrom} has said that.
   */
  readonly start?:
    | { readonly kind: 'saved' }
    | { readonly kind: 'again'; readonly base: string; readonly at: number }
    | undefined;
  /**
   * Whether its diff has been drawn at the head on screen since it was last told where to start:
   * from then on, a new start would move what the reader is reading.
   */
  readonly drawn: boolean;
  /**
   * For a run of a stack's layers shown as one diff, its layers, bottom first: the view is of the
   * top one, compared with where the bottom one's own changes start. It has no viewed marks,
   * revisions or overview of its own. Nothing for a view of a pull request.
   */
  readonly run: readonly number[] | undefined;
}

/** A run of a stack's layers, to show as one diff. */
export interface RunOpening {
  /** Its layers, bottom first, two or more, each sitting on the one before it. */
  readonly layers: readonly number[];
  /** The commit its diff starts from: where its bottom layer's own changes start. */
  readonly start: string;
}

/**
 * The window's tabs, for features that open them from main, as links from other apps do, and for
 * features that show what's in a pull request's tab. A pull request's tab holds a view of each
 * layer of a stack the reader has shown, and these name it by its view on screen, so a feature
 * that follows the tabs follows the layers too.
 */
export interface TabService {
  /**
   * The tabs in the strip's order, and the one on screen: a pull request's tab by its view on
   * screen, that view's id and its layer's number.
   */
  list(): Tabs;
  /**
   * Opens a tab and shows it, and returns the id of the view that shows what was opened. A pull
   * request already open, by any name it's known by, shows the tab it opened in, at its layer; else
   * one a tab's stack holds ({@link TabService.setLayers}) shows the first such tab, at that layer.
   * Settings when it's open shows its tab. A new pull request's tab acts as `as.login` when given,
   * and otherwise works out its account itself; either way it asks GitHub for another when it turns
   * out that one can't see the pull request ({@link accountToOpen}). A repository's merge queues
   * open in one tab for each repository and account, which shows the branch asked for: the tab open
   * for them shows it, else a new one does. A repository's glossary opens the same way, one tab for
   * each repository and account. A pull request's tab shows `heading`, what the list it was opened
   * from said of it, until GitHub says how it is.
   */
  open(
    opening: Opening | QueueOpening | GlossaryOpening,
    as?: { login: string },
    heading?: Heading,
  ): string;
  /**
   * The accounts the open tabs of `repo` act as, by any name they know it by: its pull requests', its
   * merge queues' and its glossary's, the tab's on screen first.
   */
  readonly acting: (repo: RepoRef) => string[];
  /**
   * Keeps the stack the pull request's tab of view `id` holds, `undefined` once it holds none, so a
   * link to any of its layers shows that tab, at that layer, and the window's title says where in
   * the stack the layer on screen is. Two tabs that turn out to hold one stack stay two.
   */
  setLayers(id: string, stack: Stack | undefined): void;
  /**
   * Shows a run of a stack's layers as one diff in the pull request's tab of view `id`, in place of
   * the layer on screen, chosen from the layer view `id` shows: a view of its own, of the top layer
   * compared with `run.start`, so it goes from there to the top layer's head. The layer's own view
   * keeps its place, and showing any layer leaves the run. It isn't kept after Lo quits. Returns
   * the run's view's id, or nothing for no such view.
   */
  openRun(id: string, run: RunOpening): string | undefined;
  /** What main has of a view of a pull request's tab now, or nothing for no such view. */
  pull(id: string): PullTabInfo | undefined;
  /**
   * What was typed as `login` in view `id` is a draft of: {@link writtenIn} the view, or the view as
   * it was once its tab has closed, since what was typed last can come as the tab goes.
   */
  written(id: string, login: string): Written | undefined;
  /**
   * Compares view `id`'s pull request with `commit`, where a stack's layer's own changes start, or
   * with its base branch for nothing: its local copy's merge base becomes where the head meets the
   * commit, fetched by its ID if the copy lacks it, so its diff, tree, whole files and overview
   * start there. Its diff starts again, so call it before the view is drawn, or when the reader
   * asks. Nothing for no such view, or for a run of layers, which starts where it was made to.
   */
  compareFrom(id: string, commit: string | undefined): void;
  /**
   * Says where the own changes of view `id`'s pull request, a stack's layer, start: `commit`, or at
   * its base branch for nothing. While its diff starts there, the reader isn't offered another start
   * as its base branch changes, such as once the layer below is squashed into the branch below that.
   */
  ownStart(id: string, commit: string | undefined): void;
  /**
   * Calls `listener` with a view's id each time what {@link TabService.pull} says of it may have
   * changed, and once it's closed, with its tab. Returns a function that stops it.
   */
  onPull(listener: (id: string) => void): () => void;
  /**
   * Calls `listener` with the tabs, as {@link TabService.list} names them, each time they change:
   * one opened, closed, moved or shown, or another layer shown. Returns a function that stops it.
   */
  onTabs(listener: (tabs: Tabs) => void): () => void;
  /**
   * A view's local copy, opened, to read what's been fetched into it: nothing until the view first
   * fetches. The tab closes it as the tab closes, so a reader never does.
   */
  clone(id: string): Promise<Repo> | undefined;
  /**
   * Says a view's diff is drawn at `head`: the head on screen, or an earlier revision, which what's
   * compared ends at. The head on screen stays there from now on, until the reader loads a newer
   * one: a head taken from what Lo saved, which GitHub's first answer would otherwise replace, is no
   * longer replaced, and a newer head from GitHub is offered as a newer push instead, so the diff
   * never moves under the reader.
   */
  drawn(id: string, head: string): void;
  /**
   * Says a view's reader has `head` in front of them, as a review box names it: if that's the head
   * on screen, it stays there, as one its diff is drawn at does ({@link TabService.drawn}).
   */
  stay(id: string, head: string): void;
  /**
   * Starts view `id`'s diff where GitHub has it start, where it was held where Lo saved it did: the
   * reader is done with what they were writing there. Nothing where it starts there already.
   */
  takeStart(id: string): void;
  /**
   * Part `part` of where the reader was in view `id`, as it was last kept, by a feature here or in
   * the window: nothing for a run of layers, for a view that's gone, or where none was.
   */
  place(id: string, part: PlacePart): string | undefined;
  /**
   * Keeps `place`, JSON the feature that keeps it reads back, as part `part` of where the reader is
   * in view `id`, or forgets it with nothing, for as long as its tab is open, after a restart too.
   */
  keepPlace(id: string, part: PlacePart, place: string | undefined): void;
  /**
   * Begins sending something as `login` from tab `id`, or view `id`, or a run of several: it's under
   * way until the function returned is called, and the tab's repository's account can't be switched
   * meanwhile. Throws, and nothing may be sent, unless the tab acts as `login` now: what's asked to
   * be sent names the account the window showed as it was asked.
   */
  begin(id: string, login: string): () => void;
  /**
   * Runs `send`, which sends as `login` from tab `id`, or view `id`, as {@link TabService.begin} does.
   * `waits` gives the number of the pull request whose review it is while that waits for a comment
   * before it goes: what keeps the account from being switched says so.
   */
  sending<T>(
    id: string,
    login: string,
    send: () => T | Promise<T>,
    waits?: () => number | undefined,
  ): Promise<T>;
  /**
   * Calls `refresher` each time the reader asks to read what a tab shows from GitHub again, with
   * the tab's id, or a pull request's tab's view on screen's, and the middle views on screen, until
   * the returned function is called. A feature that shows a part of a tab reads its part again,
   * and the refresh lasts until what `refresher` returns settles. One that draws a middle view
   * names it in `shows`, so it reads before the rest while that view is on screen.
   */
  onRefresh(
    refresher: (id: string, front: readonly FrontView[]) => Promise<unknown> | undefined,
    shows?: readonly FrontView[],
  ): () => void;
}

/** Whose a draft is, and the pull request it's on: what it's kept by. */
export interface Written {
  readonly login: string;
  readonly pull: PullRef;
}

/**
 * What a draft typed as `login` in the view `info` is of is kept by: its pull request, and the
 * account, which the view acts as, or did before its repository's account was switched. Nothing for
 * an account it never acted as, nor for a run of a stack's layers, which takes no comments.
 */
export function writtenIn(
  { repository, number, acting, acted = [], run }: PullTabInfo,
  login: string,
): Written | undefined {
  if (run) return undefined;
  const accounts = acting?.kind === 'account' ? [...acted, acting.login] : acted;
  const as = accounts.find((each) => sameLogin(each, login));
  if (as === undefined) return undefined;
  return { login: as, pull: new PullRef(repository.owner, repository.name, number) };
}

/**
 * Opens `pull` in a tab again as `login`, who wrote something there, unless its repository's open
 * tabs act as another account by now, which this one then does too. The view that shows it.
 */
export function openAgain(
  tabs: Pick<TabService, 'acting' | 'open'>,
  { login, pull }: Written,
): string {
  const { owner, name } = pull.repo;
  const acting = tabs.acting(pull.repo);
  const theirs = acting.length === 0 || acting.some((each) => sameLogin(each, login));
  return tabs.open(
    { kind: 'pull', owner, repo: name, number: pull.number },
    theirs ? { login } : undefined,
  );
}

/**
 * The account a new tab of `repo` acts as because its open tabs do, so that all of them act as one:
 * of those they act as now ({@link TabService.acting}), the first that can see it, as GitHub said in
 * `found`, with the name it gives it; or that they've come to act as since `before`, when GitHub was
 * asked, as a switch may have come meanwhile. Nothing when there's none, such as once the one they
 * act as was signed out: whichever account can see the repository opens it then.
 */
export function accountOfTabs(
  acting: TabService['acting'],
  repo: RepoRef,
  before: readonly string[],
  found: { readonly repo: RepoRef; readonly visible: readonly string[] },
): string | undefined {
  const sees = (login: string) => found.visible.some((each) => sameLogin(each, login));
  const did = (login: string) => before.some((each) => sameLogin(each, login));
  return acting(repo).find((login) => sees(login) || !did(login)) ?? acting(found.repo).find(sees);
}

/** What Lo keeps that says who a pull request opens as. */
export interface KeptAccounts {
  /** The accounts signed in, oldest first. */
  readonly signedIn: readonly string[];
  /** The ones remembered for its repository, by the name its link gives it. */
  readonly remembered: Remembered;
  /** The one that opened it last. */
  readonly last: string | undefined;
}

/** Reads {@link KeptAccounts} for `pull`, asking GitHub nothing. */
export async function keptAccounts(
  github: Pick<GithubAccess, 'accounts' | 'remembered' | 'recent'>,
  pull: PullRef,
): Promise<KeptAccounts> {
  const [signedIn, remembered] = await Promise.all([
    signedInto(github),
    github.remembered(pull.repo),
  ]);
  return {
    signedIn,
    remembered,
    last: github.recent().find((each) => each.pull.equals(pull))?.login,
  };
}

/** The accounts signed in, oldest first. */
async function signedInto(github: Pick<GithubAccess, 'accounts'>): Promise<string[]> {
  const accounts = await github.accounts();
  return accounts.flatMap(({ account, signedOut }) =>
    signedOut === undefined ? [account.login] : [],
  );
}

/**
 * Whom each of `opened`, pull requests opened lately, opens as now ({@link accountToOpen}), asking
 * GitHub nothing.
 */
export async function accountsToOpen(
  opened: readonly OpenedPull[],
  github: Pick<GithubAccess, 'accounts' | 'remembered'>,
  acting: TabService['acting'],
): Promise<(string | undefined)[]> {
  const repos = new Map(opened.map(({ pull: { repo } }) => [repo.key, repo]));
  const [signedIn, kept] = await Promise.all([
    signedInto(github),
    Promise.all(
      [...repos].map(async ([key, repo]) => [key, await github.remembered(repo)] as const),
    ),
  ]);
  const remembered = new Map(kept);
  // One repository's all open as its tabs act.
  const theirs = new Map([...repos].map(([key, repo]) => [key, acting(repo)]));
  return opened.map(({ pull: { repo }, login }) =>
    accountToOpen(theirs.get(repo.key) ?? [], {
      signedIn,
      remembered: remembered.get(repo.key) ?? {},
      last: login,
    }),
  );
}

/**
 * The account a pull request opens as before GitHub is asked, so its tab waits on nothing: the
 * account its repository's open tabs act as (`acting`, {@link TabService.acting}); else the one the
 * reader just `chose`; else the one remembered for its repository alone, the one that opened it
 * last, the one remembered for its owner, or the only one there is. One signed out doesn't count,
 * except that one remembered is never swapped for another. Nothing when Lo can't tell, as for the
 * first pull request of an owner's with several accounts: GitHub is asked then.
 */
export function accountToOpen(
  acting: readonly string[],
  { signedIn, remembered, last }: KeptAccounts,
  chose?: string,
): string | undefined {
  const as = (login: string | undefined) =>
    login === undefined ? undefined : signedIn.find((each) => sameLogin(each, login));
  const theirs = acting.map(as).find((login) => login !== undefined) ?? as(chose);
  if (theirs !== undefined) return theirs;
  if (remembered.repo !== undefined) return as(remembered.repo);
  const before = as(last);
  if (before !== undefined) return before;
  if (remembered.owner !== undefined) return as(remembered.owner);
  return signedIn.length === 1 ? signedIn[0] : undefined;
}

/** A pull request's state, as its GraphQL details say it. */
export function detailsState(details: Pick<PullRequest, 'state' | 'isDraft'>): PullState {
  switch (details.state) {
    case 'MERGED':
      return 'merged';
    case 'CLOSED':
      return 'closed';
    case 'OPEN':
      return details.isDraft ? 'draft' : 'open';
    default:
      // A state GitHub adds later reads as open, as its pull request still is to Lo.
      details.state satisfies never;
      return details.isDraft ? 'draft' : 'open';
  }
}

export const tabs = defineService<TabService>('tab.tabs');
