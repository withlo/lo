// The window's tabs: the kinds of tab, what the window may ask main to do with them, and what main
// tells the window each time they change. Main keeps the tabs, so a link from another app opens one
// as surely as a key does, and they come back after Lo restarts.

import { parsePullLink } from '@lo/review';
import { z } from 'zod';

import { cause, details } from '../../ipc/cause.ts';
import { defineContract, reply } from '../../ipc/contract.ts';
import { gitTrouble } from '../../ipc/git.ts';
import { login } from '../accounts/contract.ts';

/** A pull request's state, as its tab shows it. */
export const pullState = z.enum(['open', 'draft', 'merged', 'closed']);
export type PullState = z.output<typeof pullState>;

/** The longest title Lo opens a tab with, in characters: past the 256 GitHub allows. */
export const TITLE_LIMIT = 1024;

/**
 * What a list said of a pull request as the reader opened it: its title and state, for its tab to
 * show until GitHub says them. They may be old, so nothing is decided by them.
 */
export const heading = z.strictObject({ title: z.string().max(TITLE_LIMIT), state: pullState });
export type Heading = z.output<typeof heading>;

/**
 * What a list's row says of its pull request that the pull request's tab shows until GitHub does: its
 * title and state, where the row has both, since one that came after the other would move it.
 */
export function headingIn({
  title,
  state,
}: {
  readonly title: string | null;
  readonly state: PullState | null;
}): Heading | undefined {
  if (title === null || title === '' || title.length > TITLE_LIMIT || state === null) {
    return undefined;
  }
  return { title, state };
}

/** A tab's id, which main gives it as it opens. */
export const tabId = z.string().min(1).max(64);

/**
 * A pull request on github.com, named as the link it was opened from names it: an owner and a
 * repository GitHub allows (they name a folder in Lo's cache, so nothing else gets through), and a
 * number GitHub can hold.
 */
const pullRequest = {
  owner: z.string().min(1).max(39),
  repo: z.string().min(1).max(100),
  number: z.number().int().min(1),
};

/** A pull request's number in its repository, as GitHub can hold one. */
export const pullNumber = z
  .number()
  .int()
  .min(1)
  .max(2 ** 31 - 1);

/** A commit's ID, as git and GitHub write it: 40 hex digits, or 64 in a SHA-256 repository. */
export const oid = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);

/**
 * A run of a stack's layers that a pull request's tab shows as one diff, in place of the layer on
 * screen: `layers`, bottom first, two or more, each sitting on the one before it; `start`, the
 * commit its diff starts from, where its bottom layer's own changes start; and `from`, the layer it
 * was chosen from, which leaving it shows again.
 */
export const run = z.strictObject({
  layers: z.array(pullNumber).min(2),
  start: oid,
  from: pullNumber,
});
export type Run = z.output<typeof run>;

/**
 * A stack, as a pull request's tab names it: its layers by number, in the order `]s` walks them,
 * bottom first, and the branch the bottom layer sits on.
 */
export const stack = z.strictObject({ layers: z.array(pullNumber).min(1), root: z.string() });
export type Stack = z.output<typeof stack>;

/**
 * Whether `name` is a branch's name as git allows one (`git check-ref-format --branch`): no control
 * characters, spaces, `~^:?*[\`, `..`, `//` or `@{`; no part that starts with `.` or ends with
 * `.lock`; not starting or ending with `/`, nor ending with `.`, and not empty or `@` alone.
 */
export function isBranchName(name: string): boolean {
  if (
    name === '' ||
    name === '@' ||
    name.startsWith('/') ||
    name.endsWith('/') ||
    name.endsWith('.')
  ) {
    return false;
  }
  // oxlint-disable-next-line no-control-regex -- control characters are among what it refuses.
  if (/[\u0000- \u007f~^:?*[\\]|\.\.|@\{|\/\//.test(name)) return false;
  return name.split('/').every((part) => !part.startsWith('.') && !part.endsWith('.lock'));
}

/** A branch's name, as git allows one, and short enough for a ref. */
export const branchName = z.string().min(1).max(255).refine(isBranchName, 'Not a branch name.');

/** Whether a pull request's owner, repository and number are as a link to it would read them. */
function isPullRequest({ owner, repo, number }: { owner: string; repo: string; number: number }) {
  try {
    const read = parsePullLink(`https://github.com/${owner}/${repo}/pull/${number}`);
    return read.owner === owner && read.repo === repo && read.number === number;
  } catch {
    return false;
  }
}

/** Whether a repository's owner and name are as a link to it would read them. */
function isRepository({ owner, repo }: { owner: string; repo: string }) {
  return isPullRequest({ owner, repo, number: 1 });
}

/**
 * A tab as the strip shows it. Its kind says what it holds:
 *
 * - `pull`, a pull request, or a whole stack, named by the pull request it opened on. It holds a
 *   view of each layer the reader has shown: `layer` is the one on screen when it isn't the tab's
 *   own, and `layers` every layer it has a view of, when that's more than its own. Its title and
 *   state are the layer on screen's, as the list it was opened from said ({@link heading}) until
 *   GitHub gives them, and `stack` the stack that layer is in, once that's known. The title and
 *   state are kept, so a tab that hasn't been shown since Lo started still says what it holds: they
 *   may be old, and only its view's header says how the pull request stands. `run` is a run of the
 *   stack's layers on screen as one diff, in a view of its own, in place of the layer on screen,
 *   which leaving it shows again; it isn't kept after Lo quits.
 * - `recent`, the pull requests opened recently. It stands in for an empty strip: it's there only
 *   while no other tab is, and it can't be closed.
 * - `settings`, Lo's settings, open in one tab at most.
 * - `queue`, a repository's merge queues as an account sees them, one branch's at a time: one tab
 *   for each repository and account, which keeps the branch it shows.
 * - `glossary`, a repository's glossary, every term its definitions hold, as an account reads and
 *   changes them: one tab for each repository and account.
 */
export const tab = z.discriminatedUnion('kind', [
  z.strictObject({
    id: tabId,
    kind: z.literal('pull'),
    ...pullRequest,
    title: z.string().optional(),
    state: pullState.optional(),
    layer: pullNumber.optional(),
    layers: z.array(pullNumber).optional(),
    stack: stack.optional(),
    run: run.optional(),
  }),
  z.strictObject({ id: tabId, kind: z.literal('recent') }),
  z.strictObject({ id: tabId, kind: z.literal('settings') }),
  z
    .strictObject({
      id: tabId,
      kind: z.literal('queue'),
      owner: pullRequest.owner,
      repo: pullRequest.repo,
      branch: branchName,
      login,
    })
    .refine(isRepository, 'Not a repo on github.com.'),
  z
    .strictObject({
      id: tabId,
      kind: z.literal('glossary'),
      owner: pullRequest.owner,
      repo: pullRequest.repo,
      login,
    })
    .refine(isRepository, 'Not a repo on github.com.'),
]);
export type Tab = z.output<typeof tab>;

/** A repository's merge queues' tab. */
export type QueueTab = Extract<Tab, { kind: 'queue' }>;

/** A repository's glossary's tab. */
export type GlossaryTab = Extract<Tab, { kind: 'glossary' }>;

/** Every kind of tab. */
export type Kind = Tab['kind'];

/**
 * What's kept of where the reader is in a view of a pull request's tab, so the tab comes back there
 * after Lo restarts:
 *
 * - `views`, the middle view on screen, and the last reading view and code view;
 * - `diff`, the line at the top of the diff, and its cursor's;
 * - `whole`, the file opened whole, and `wholeLine`, the line at the top of it, and its cursor's;
 * - `overview`, what's at the top of the overview, and `sections`, those opened and closed in it;
 * - `code`, how high the code on an overview's first screen was, so its room is there before it is;
 * - `timeline`, the row at the top of the timeline, and `timelineRow`, the one the keyboard is on;
 * - `revisions`, those its pushes were last split by, so its first rows are as tall as they stay;
 * - `file`, the one the file tree marks, `folders`, those opened and closed in it by hand, with its
 *   filter, and `treeRow`, the row at the top of it;
 * - `threads`, the threads panel's filter;
 * - `box`, the comment box open, and `writing`, the one the reader is writing in;
 * - `comparison`, the revisions compared.
 */
export const placePart = z.enum([
  'views',
  'diff',
  'whole',
  'wholeLine',
  'overview',
  'sections',
  'code',
  'timeline',
  'timelineRow',
  'revisions',
  'file',
  'folders',
  'treeRow',
  'threads',
  'box',
  'writing',
  'comparison',
]);
export type PlacePart = z.output<typeof placePart>;

/** The most one part of a view's place may hold, in characters. */
export const PLACE_LIMIT = 8192;

/**
 * One part of a view's place, as JSON whose shape is the feature's that keeps it: it reads it back as
 * carefully as any outside value, so what another version of Lo wrote is left out.
 */
const place = z.string().max(PLACE_LIMIT);

/** What's kept of each part of a view's place. */
export const viewPlace = z.partialRecord(placePart, place);
export type ViewPlace = z.output<typeof viewPlace>;

/**
 * What a view of a pull request's tab is drawn without, once the window has stopped on it more than
 * once: its posts' pictures and videos (`media`), or all of it (`all`).
 */
export const without = z.enum(['media', 'all']);
export type Without = z.output<typeof without>;

/**
 * The tabs in the strip's order, and the one on screen. There's always at least one. `closed` says
 * there's a closed one to reopen. `places` has where the reader was in each view of a pull request's
 * tab, by the view's id, for those anything is kept of: with the tabs, so a tab that's back shows its
 * place from its first frame. As they change, it has only those of the views that came since the
 * tabs were last sent. `without` has what a view is drawn without, by its id, with them too, so what
 * stopped the window isn't drawn.
 */
export const tabs = z.strictObject({
  tabs: z.array(tab).min(1),
  active: tabId,
  closed: z.literal(true).optional(),
  places: z.record(tabId, viewPlace).optional(),
  without: z.record(tabId, without).optional(),
});
export type Tabs = z.output<typeof tabs>;

/**
 * A panel in the window's layout: open or not, and its width in CSS pixels, unset while it's the
 * default.
 */
const panelLayout = z.strictObject({
  open: z.boolean(),
  width: z.number().min(0).max(100_000).optional(),
});

/**
 * The window's layout of a pull request's tab's row, one for every tab, which main keeps across
 * restarts: the left panel and the threads panel, each open or not and its width; whether the code
 * is beside a reading view; the reading view's share of the two views' room once its edge has been
 * dragged; the old side's share of a side-by-side diff's width, for every one, once the edge
 * between the sides has been, each share unset while it's the default; and whether a diff is side by
 * side where two sides are tight too, once the reader has asked for it there.
 */
export const windowLayout = z.strictObject({
  left: panelLayout,
  threads: panelLayout,
  beside: z.boolean(),
  reading: z.number().min(0).max(1).optional(),
  sides: z.number().min(0).max(1).optional(),
  tight: z.literal(true).optional(),
});
export type WindowLayout = z.output<typeof windowLayout>;

/**
 * The layout as it first is, and as Reset layout puts it back: the left panel open and the threads
 * panel closed, each at its default width, and one view.
 */
export const FIRST_LAYOUT: WindowLayout = {
  left: { open: true },
  threads: { open: false },
  beside: false,
};

/** What names a pull request's tab's views: its id, and the pull request it opened on. */
interface PullTabName {
  readonly id: string;
  readonly number: number;
}

/** The layer on screen in a pull request's tab: the pull request it opened on, unless another. */
export function layerOf(named: PullTabName & { readonly layer?: number | undefined }): number {
  return named.layer ?? named.number;
}

/** The layers a pull request's tab has a view of: the pull request it opened on, unless more. */
export function layersOf(
  named: PullTabName & { readonly layers?: readonly number[] | undefined },
): readonly number[] {
  return named.layers ?? [named.number];
}

/**
 * The id of a pull request's tab's view of `layer`: the tab's own id for the pull request it
 * opened on, and `<tab id>:<number>` for another layer. Main, the diff, the tree, revisions and the
 * overview key what they keep of a pull request's tab by its view, so each layer keeps its own.
 */
export function viewId(named: PullTabName, layer: number): string {
  return layer === named.number ? named.id : `${named.id}:${layer}`;
}

/**
 * The id of a pull request's tab's view of a run of `layers`, bottom first: `<tab id>:<bottom>-<top>`.
 * It's a view of the top layer, compared with where the bottom one's own changes start.
 */
export function runViewId(named: { readonly id: string }, layers: readonly number[]): string {
  return `${named.id}:${layers[0] ?? ''}-${layers.at(-1) ?? ''}`;
}

/** The top layer of a run, whose head its diff goes up to. */
export function topOf({ layers, from }: Pick<Run, 'layers' | 'from'>): number {
  return layers.at(-1) ?? from;
}

/**
 * The layer a pull request's tab shows the pull request of: a run's top layer, whose head its diff
 * ends at, else the layer on screen. It's the one the header and the strip name.
 */
export function shownLayerOf(
  named: PullTabName & { readonly layer?: number | undefined; readonly run?: Run | undefined },
): number {
  return named.run ? topOf(named.run) : layerOf(named);
}

/**
 * The id of every view of `open`: each tab's own, each other layer a pull request's tab has a view
 * of, and the run of layers it shows, if any. What a feature keeps for a view goes once its id is
 * no longer among them.
 */
export function viewIds(open: readonly Tab[]): string[] {
  return open.flatMap((each) =>
    each.kind === 'pull'
      ? [
          each.id,
          ...layersOf(each)
            .filter((layer) => layer !== each.number)
            .map((layer) => viewId(each, layer)),
          ...(each.run ? [runViewId(each, each.run.layers)] : []),
        ]
      : [each.id],
  );
}

/**
 * `shown` as features that follow the tab on screen see it: a pull request's tab as its view on
 * screen, by that view's id and its layer's number, without what only the strip shows. A run of
 * layers on screen is a view of its top layer that keeps `run`, so features can tell it from the
 * layer's own view. Any other tab, and a pull request's tab with one view, as it is.
 */
export function onScreen(shown: Tab): Tab {
  if (shown.kind !== 'pull') return shown;
  const { layer, layers, stack: held, ...view } = shown;
  if (view.run) return { ...view, id: runViewId(shown, view.run.layers), number: topOf(view.run) };
  if (layer === undefined && layers === undefined && held === undefined) return shown;
  return layer === undefined ? view : { ...view, id: viewId(shown, layer), number: layer };
}

/**
 * `listed` as features that follow the tab on screen see them: a pull request's tab as its view on
 * screen.
 */
export function viewsOnScreen({ tabs: listed, active }: Tabs): Tabs {
  const shown = listed.map(onScreen);
  const at = listed.findIndex((each) => each.id === active);
  return { tabs: shown, active: shown[at]?.id ?? active };
}

/** A pull request a tab opens on. */
export const pullOpening = z
  .strictObject({ kind: z.literal('pull'), ...pullRequest })
  .refine(isPullRequest, 'Not a pull request on github.com.');
export type PullOpening = z.output<typeof pullOpening>;

/** What a tab opens on: a pull request, or Settings. Recent opens by itself. */
export const opening = z.discriminatedUnion('kind', [
  pullOpening,
  z.strictObject({ kind: z.literal('settings') }),
]);
export type Opening = z.output<typeof opening>;

/**
 * What a repository's merge queues' tab opens on: the repository, the branch whose queue it shows,
 * and the account it reads as. Only main opens one, for the feature that shows queues, so the
 * account is one main chose, never the window.
 */
export const queueOpening = z
  .strictObject({
    kind: z.literal('queue'),
    owner: pullRequest.owner,
    repo: pullRequest.repo,
    branch: branchName,
    login,
  })
  .refine(isRepository, 'Not a repo on github.com.');
export type QueueOpening = z.output<typeof queueOpening>;

/**
 * What a repository's glossary's tab opens on: the repository, and the account it reads and
 * changes its definitions as. Only main opens one, for the overview, so the account is one main
 * chose, never the window.
 */
export const glossaryOpening = z
  .strictObject({
    kind: z.literal('glossary'),
    owner: pullRequest.owner,
    repo: pullRequest.repo,
    login,
  })
  .refine(isRepository, 'Not a repo on github.com.');
export type GlossaryOpening = z.output<typeof glossaryOpening>;

/**
 * The tabs the strip shows, in its order, while others are folded into its "N more" menu: the first
 * of the order, but the last, which may be one from further along. A step stays among them, and a
 * place among them is the tab drawn there.
 */
const strip = z.array(tabId).min(1).max(10_000).optional();

/**
 * Which tab to show: one by its id; by its place (from 1), as the strip shows the tabs, and past
 * those in their order; the last of the order; or the one after or before the tab on screen, round
 * the ends of the tabs the strip shows.
 */
export const choice = z.union([
  z.strictObject({ id: tabId }),
  z.strictObject({ position: z.number().int().min(1).max(1_000_000), strip }),
  z.strictObject({ last: z.literal(true) }),
  z.strictObject({ step: z.union([z.literal(1), z.literal(-1)]), strip }),
]);
export type Choice = z.output<typeof choice>;

/** A choice of tab by where it is, not by its id. */
export type PlaceChoice = Exclude<Choice, { readonly id: unknown }>;

/**
 * The tab `chosen` names among `tabs`, with `active` on screen, as {@link choice} says. Main shows
 * it, and the window asks whether there's one to show.
 */
export function chosenTab(
  { tabs: listed, active }: { readonly tabs: readonly Tab[]; readonly active: string | undefined },
  chosen: PlaceChoice,
): Tab | undefined {
  if ('last' in chosen) return listed.at(-1);
  const shown =
    chosen.strip?.flatMap((id) => listed.find((each) => each.id === id) ?? []) ?? listed;
  if ('position' in chosen) return shown[chosen.position - 1] ?? listed[chosen.position - 1];
  const at = shown.findIndex((each) => each.id === active);
  return at < 0
    ? shown.at(chosen.step > 0 ? 0 : -1)
    : shown[(at + chosen.step + shown.length) % shown.length];
}

/**
 * Where to move a tab among those the strip shows: to a place, from 0, counted without it; or one
 * place along, but not past their ends. Without an id, a step moves the tab on screen.
 */
export const move = z.union([
  z.strictObject({
    id: tabId,
    to: z.number().int().min(0).max(1_000_000),
    strip,
  }),
  z.strictObject({ id: tabId.optional(), step: z.union([z.literal(1), z.literal(-1)]), strip }),
]);
export type Move = z.output<typeof move>;

/** A tab asked to move, and its place in the strip now, from 0. */
export interface Moved {
  readonly id: string;
  readonly place: number;
}

/** A moment, in milliseconds since the Unix epoch. */
const time = z.number().int().nonnegative();

/** Who a tab acts as on GitHub: a signed-in account, or nobody, for a public repository. */
export const acting = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('account'), login }),
  z.strictObject({ kind: z.literal('anonymous') }),
]);
export type Acting = z.output<typeof acting>;

/**
 * What a pull request's header shows: its title and state, who opened it, and which branch it
 * wants to merge into which. The head's repository is named when it's a fork.
 */
export const header = z.strictObject({
  title: z.string(),
  state: pullState,
  /**
   * The author's login, or null for an account GitHub deleted. Nothing while it isn't known: a
   * poll's summary, which can come before GitHub's details, doesn't name the author.
   */
  author: z.string().nullable().optional(),
  head: z.strictObject({ branch: z.string(), fork: z.string().nullable() }),
  base: z.strictObject({ branch: z.string() }),
});
export type Header = z.output<typeof header>;

/**
 * How what a tab shows stands with GitHub, worst first: the account is signed out, the rate limit
 * is used up or GitHub asked Lo to slow down, GitHub gives no answer (`offline`, with its `cause`:
 * no connection at all, no answer in time, a proxy in the way, and so on), GitHub has answered each
 * check of the pull request with an error for a while (`failing`), so what's shown may be out of
 * date, or the rate limit is low, so Lo asks less often. `live` when none of these is so.
 */
export const connection = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('live') }),
  z.strictObject({ kind: z.literal('signedOut'), login }),
  z.strictObject({
    kind: z.literal('rateLimited'),
    login: login.nullable(),
    until: time,
    /** Whether GitHub asked Lo to slow down, rather than the limit being used up. */
    secondary: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal('offline'),
    retryAt: time.nullable(),
    cause,
    error: z.string(),
  }),
  z.strictObject({ kind: z.literal('failing'), cause, error: z.string() }),
  z.strictObject({ kind: z.literal('limitLow'), remaining: z.number().int(), reset: time }),
]);
export type Connection = z.output<typeof connection>;

/** GitHub's page for fixing a problem, such as authorizing single sign-on. */
export const helpLink = z.strictObject({ label: z.string(), url: z.string() });

/**
 * Why a tab can't show its pull request, each with its `cause` (`ipc/cause.ts`) and what GitHub
 * said, for Details: GitHub has no such pull request, or the account can't see it (`hidden`, or
 * `private` with nobody signed in or no account that can), or its number is an `issue`'s; an
 * organization blocks the account until it's authorized, with GitHub's links to fix that; several
 * accounts can see it, and none was chosen for it; or reading it failed, and Lo tries again at
 * `retryAt`, if it will.
 */
export const problem = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('notFound'),
    cause,
    details: details.optional(),
    issue: z.literal(true).optional(),
  }),
  z.strictObject({
    kind: z.literal('blocked'),
    cause,
    links: z.array(helpLink),
    details: details.optional(),
  }),
  z.strictObject({ kind: z.literal('ask'), logins: z.array(login) }),
  z.strictObject({
    kind: z.literal('failed'),
    cause,
    details: details.optional(),
    retryAt: time.nullable(),
  }),
]);
export type Problem = z.output<typeof problem>;

/**
 * A pull request's tab as main has it, sent each time it changes: who it acts as, its header, how
 * it stands with GitHub, why it can't be shown, the head on screen, a newer push on GitHub, once
 * there is one, and when GitHub last confirmed what's shown, while that may be out of date. The head
 * on screen is the one GitHub had when the tab opened, and stays until the newer push is loaded, so
 * nothing moves under the reader; so does where its diff starts, once its base branch changes:
 * `newStart` is where it would start now. `loading` while Lo is still finding out what to show, with
 * nothing to show yet.
 */
export const pull = z.strictObject({
  id: tabId,
  loading: z.boolean(),
  acting: acting.nullable(),
  /** While it shows what was read as the account its repository had before it was switched. */
  reading: z.literal(true).optional(),
  header: header.nullable(),
  connection,
  problem: problem.nullable(),
  shown: oid.nullable(),
  newer: oid.nullable(),
  newStart: oid.optional(),
  /**
   * While the diff on screen starts where Lo saved that it does, and GitHub has it start elsewhere:
   * the window takes that (`takeStart`) once the reader isn't in the middle of something there.
   */
  moved: z.literal(true).optional(),
  /**
   * When GitHub last confirmed what's shown, while what's shown may be out of date: offline, signed
   * out, the rate limit reached, its checks failing, or its last read failed. Nothing while it's
   * live, or before GitHub confirmed anything.
   */
  checked: time.optional(),
});
export type PullView = z.output<typeof pull>;

/**
 * How an account stands with a tab's repository, as its menu says it: it can be switched to
 * (`can`), or whether it can isn't known yet (`checking`); it can't, with why and GitHub's link to
 * fix it, if it has one (`cant`); or not while something is on its way as `login` (`sending`), the
 * review of pull request `review` where that waits for a comment before it goes.
 */
export const accountStanding = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('can') }),
  z.strictObject({ kind: z.literal('checking') }),
  z.strictObject({ kind: z.literal('sending'), login, review: pullNumber.optional() }),
  z.strictObject({ kind: z.literal('cant'), cause, link: helpLink.nullable() }),
]);
export type AccountStanding = z.output<typeof accountStanding>;

/**
 * The accounts tab `id`, or the tab of view `id`, may act as: each account Lo has, in their order,
 * and how it stands with the tab's repository; and `using`, the one the tab acts as, if any. Of two,
 * the one with the higher `order` is the newer.
 */
export const tabAccounts = z.strictObject({
  id: tabId,
  owner: pullRequest.owner,
  repo: pullRequest.repo,
  using: login.nullable(),
  order: z.number().int().nonnegative(),
  accounts: z.array(z.strictObject({ login, standing: accountStanding })),
});
export type TabAccounts = z.output<typeof tabAccounts>;

/**
 * What came of switching a tab's repository's account: its tabs act as `login` now; or they don't,
 * since something is on its way as `login` (`sending`), a review that waits where it says so, as for
 * {@link accountStanding}, or for `cause`, with GitHub's link to fix it and what it said, for Details
 * (`refused`).
 */
export const switched = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('switched'), login }),
  z.strictObject({ kind: z.literal('sending'), login, review: pullNumber.optional() }),
  z.strictObject({
    kind: z.literal('refused'),
    cause,
    link: helpLink.nullable(),
    details: details.optional(),
  }),
]);
export type Switched = z.output<typeof switched>;

/** Whether the account marked a changed file viewed, as GitHub says. */
export const viewed = z.enum(['viewed', 'unviewed', 'dismissed']);

/**
 * The files a pull request changes, as GitHub lists them, each with whether the account marked it
 * viewed, sent each time the list changes. GitHub lists no more than 3,000, so `total` can be more.
 */
export const files = z.strictObject({
  id: tabId,
  files: z.array(z.strictObject({ path: z.string(), viewed })),
  total: z.number().int().nonnegative(),
});
export type Files = z.output<typeof files>;

/**
 * Why fetching the local copy failed, in `@lo/git`'s words, or that the disk is full, or that a
 * copy that can't be trusted is held open, by the repository's tabs or its language servers, so
 * it can't be made again yet. `other` is a fetch from GitHub that failed for a reason Git didn't
 * name; `local`, a failure on this computer, such as Git's own or the file system's.
 */
export const fetchFailure = z.enum([
  'network',
  'auth',
  'tokenRefused',
  'rateLimited',
  'certificate',
  'repoNotFound',
  'refNotFound',
  'timedOut',
  'tooLarge',
  'unavailable',
  'diskFull',
  'heldByTabs',
  'heldByServers',
  'other',
  'local',
]);
export type FetchFailure = z.output<typeof fetchFailure>;

/**
 * The commit a stack's layer is compared from, as the local copy worked out where its changes start:
 * `missing` when the copy couldn't get it, as when GitHub no longer has it, so they start where the
 * head branched off its base branch, as GitHub's own diff of the pull request does.
 */
export const compared = z.strictObject({ commit: oid, missing: z.boolean() });
export type Compared = z.output<typeof compared>;

/**
 * A tab's local copy of its pull request, sent each time it changes:
 *
 * - `waiting` until Lo knows what to fetch and has git;
 * - `noGit` when Lo has no git it can run, with why, and how to get one;
 * - `fetching`, on the `attempt`th try, with how far git has got as it says it (`progress`),
 *   once it has said;
 * - `ready`, with the head on screen, the base branch's commit GitHub has it on (or, where the copy
 *   can't get that, the branch's tip it was fetched with), and where the pull request's changes
 *   start: where the two branched, or, for a stack's layer the stacks feature compares with another
 *   commit, `from`, where the head and that commit meet. It stays there while the head is on
 *   screen, as its diff does, though the base branch may change: `newStart` is where they'd start
 *   then, if elsewhere, until the reader asks for it;
 *   `offline` when GitHub couldn't be reached, so it's what was fetched before; and `folder`,
 *   where the clone is on this computer, as a person writes it, `~` for the home folder;
 * - `retrying` after a failure Lo tries again after by itself, at `retryAt`;
 * - `failed` after one it doesn't, until asked to try again.
 *
 * A failure carries what Git said, as it came, for Details.
 */
export const localState = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('waiting') }),
  z.strictObject({ kind: z.literal('noGit'), git: gitTrouble }),
  z.strictObject({
    kind: z.literal('fetching'),
    progress: z.string().nullable(),
    attempt: z.number().int().positive(),
  }),
  z.strictObject({
    kind: z.literal('ready'),
    head: oid,
    base: oid,
    mergeBase: oid.nullable(),
    newStart: oid.optional(),
    from: compared.optional(),
    offline: z.boolean(),
    folder: z.string().min(1).max(4096),
  }),
  z.strictObject({
    kind: z.literal('retrying'),
    failure: fetchFailure,
    details: details.optional(),
    attempt: z.number().int().positive(),
    retryAt: time,
  }),
  z.strictObject({
    kind: z.literal('failed'),
    failure: fetchFailure,
    details: details.optional(),
  }),
]);
export type LocalState = z.output<typeof localState>;

export const local = z.strictObject({ id: tabId, state: localState });
export type Local = z.output<typeof local>;

/** The most a copy may hold: 1 MiB of text, as UTF-8. */
export const COPY_LIMIT = 1024 * 1024;

/** Whether `text` fits in a copy. */
function fitsCopy(text: string): boolean {
  return text.length <= COPY_LIMIT && new TextEncoder().encode(text).length <= COPY_LIMIT;
}

/**
 * Whether `address` is a page on github.com over HTTPS, the only kind Lo opens in the browser: no
 * other host or port, no name or password in it.
 */
export function isGithubPage(address: string): boolean {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  // The address as the URL parser writes it back, with its host in lowercase: nothing with another
  // scheme, host, port, name or password starts this way.
  return url.href.startsWith('https://github.com/');
}

/**
 * A tab, by its id. What's asked of a pull request's tab is asked of one of its views, by the
 * view's id ({@link viewId}): the tab's own id is its view of the pull request it opened on.
 */
const byId = z.strictObject({ id: tabId });

/**
 * A middle view of a pull request's tab, by the feature that draws it, as a refresh reads what's
 * on screen first.
 */
export const frontView = z.enum(['overview', 'diff', 'timeline']);
export type FrontView = z.output<typeof frontView>;

export const contract = defineContract('tab', {
  requests: {
    list: { input: z.undefined(), reply: reply<Tabs>() },
    /**
     * Opens a tab and shows it, and replies with the id of the view that shows what was opened:
     * the tab's own, unless the pull request is another layer of a stack the tab holds. A pull
     * request already open, by any name it's known by, shows the tab it opened in, at its layer;
     * else one in the stack a tab holds shows that tab, at its layer. Settings when it's open shows
     * its tab.
     */
    open: { input: opening, reply: reply<string>() },
    /**
     * Closes tabs in one go, each as if after the one before it, or without `ids`, the one on screen.
     * Recent can't be closed.
     */
    close: {
      input: z.strictObject({ ids: z.array(tabId).min(1).optional() }),
      reply: reply<void>(),
    },
    /**
     * Opens the tab closed last again and shows it, at its place in the strip and the layer it was
     * at: nothing with none closed since Lo started that isn't open again.
     */
    reopen: { input: z.undefined(), reply: reply<void>() },
    select: { input: choice, reply: reply<void>() },
    /**
     * Shows a pull request's tab, named by its id or one of its views', at layer `number`: its view
     * of that pull request, made the first time, which lives until the tab closes. The pull request
     * the tab opened on is its own layer. A run of layers on screen is left for it. A layer nothing
     * has been said of yet shows `heading`, what its stack's row said, until GitHub says how it is.
     * Replies with the view's id: nothing when there's no such tab.
     */
    layer: {
      input: z.strictObject({ id: tabId, number: pullNumber, heading: heading.optional() }),
      reply: reply<string | undefined>(),
    },
    /**
     * Moves a tab to another place in the strip, or one place along it, and replies with where it
     * is now: nothing when there's no such tab. A step without an id moves the tab on screen as
     * main has it, so two quick presses move it two places.
     */
    move: { input: move, reply: reply<Moved | undefined>() },
    /**
     * What main has for a pull request's tab now, which `pull`, `files` and `local` then keep up
     * to date: nothing for a tab that isn't a pull request's.
     */
    state: {
      input: byId,
      reply: reply<{ pull: PullView; files: Files | undefined; local: Local } | undefined>(),
    },
    /**
     * Shows a pull request's tab's newer push, with the local copy at it, or, for the same push,
     * where its diff starts now that its base branch changed. With `head`, a push something else may
     * have heard of before the tab has, it shows only that or a later one, read first where the tab
     * hasn't heard of it. Answers the head on screen after it, or nothing once the tab has closed.
     */
    reload: { input: byId.extend({ head: oid.optional() }), reply: reply<string | undefined>() },
    /** Starts a pull request's tab's diff where GitHub has it start, where it has `moved`. */
    takeStart: { input: byId, reply: reply<void>() },
    /** Draws all of a view again that was drawn without some of it (`without`). */
    showWhole: { input: byId, reply: reply<void>() },
    /** Tries again now what failed on a pull request's tab: reading it, and its local copy. */
    retry: { input: byId, reply: reply<void>() },
    /**
     * Reads what tab `id` shows from GitHub again now, as the reader asks, whatever its interval: a
     * pull request's tab, by its view on screen, its pull request and all the tab shows of it, what
     * its middle views on screen show (`front`, left to right) first; and a merge queue's tab its
     * queue. Replies once that's all in, or can't be read now. Asked again while one is under way,
     * it waits on that one and asks nothing more.
     */
    refresh: {
      input: z.strictObject({ id: tabId, front: z.array(frontView).max(2).optional() }),
      reply: reply<void>(),
    },
    /**
     * Shows a pull request's tab's local copy in Finder, or in the system's file manager: its
     * clone's folder, as main has it. Refused while the copy isn't ready (`notReady`), and once its
     * folder is gone from the disk (`gone`).
     */
    showLocal: { input: byId, reply: reply<void>() },
    /**
     * Copies the whole path of a pull request's tab's local copy, as main has it, which the window
     * is given written shorter. Refused while the copy isn't ready (`notReady`).
     */
    copyLocal: { input: byId, reply: reply<void>() },
    /**
     * Opens a pull request's tab with one of the accounts that can see it, when several can, and
     * remembers it for the repository's owner.
     */
    choose: { input: z.strictObject({ id: tabId, login }), reply: reply<void>() },
    /**
     * Which accounts a pull request's tab, or a repository's merge queues' or glossary's, may act
     * as, which `accounts` then keeps up to date: nothing for a tab that acts as none. Which can see
     * the repository is asked of GitHub, unless it was in the last minute.
     */
    accountsFor: { input: byId, reply: reply<TabAccounts | undefined>() },
    /**
     * Has every open tab of a tab's repository act as `login`, and remembers it for the repository,
     * over its owner's: once GitHub has said again that the account can see it, and unless something
     * is on its way there.
     */
    switchAccount: { input: z.strictObject({ id: tabId, login }), reply: reply<Switched>() },
    /** Puts text on the clipboard: 1 MiB at most. */
    copy: {
      input: z.strictObject({ text: z.string().refine(fitsCopy, 'Too much to copy.') }),
      reply: reply<void>(),
    },
    /**
     * The window's layout, as main kept it: each width within its limits, and the first layout
     * where there's none, or what's kept won't read.
     */
    layout: { input: z.undefined(), reply: reply<WindowLayout>() },
    /** Keeps the window's layout, as it changes, for the next time Lo starts. */
    keepLayout: { input: windowLayout, reply: reply<void>() },
    /**
     * Keeps one part of where the reader is in a view of a pull request's tab, for the next time Lo
     * starts, or forgets it, with `null`. A run of layers' isn't kept, since the run isn't.
     */
    keepPlace: {
      input: z.strictObject({ id: tabId, part: placePart, place: place.nullable() }),
      reply: reply<void>(),
    },
    /** Opens a page on github.com in the browser. Nothing else opens. */
    openExternal: {
      input: z.strictObject({
        url: z.string().max(8192).refine(isGithubPage, 'Not a page on github.com.'),
      }),
      reply: reply<void>(),
    },
  },
  topics: {
    /** The tabs, each time they change. */
    tabs,
    /** The window crashed, and came back by itself with all it had. */
    crashed: z.literal(true),
    /** A view of a pull request's tab, each time what it shows changes. */
    pull,
    /** The accounts a tab may act as, each time they change, for the tab last asked about. */
    accounts: tabAccounts,
    /** The files a view's pull request changes, each time the list changes. */
    files,
    /** A view's local copy, each time it changes. */
    local,
  },
});
