// What merging does in the window: `⌘⏎` in the merge panel, or a click on its main button, asks main
// to send what's on screen, by the key main offered it under, and the panel closes once it's on its
// way; if something it named had changed, nothing went, and the panel says what, for the reader to
// press again. `a` turns auto-merge on or off at once, and the panel stays, since it takes that back
// too. `⌘⇧⏎` turns the panel to approving first, whose rest goes the same way. Main says how each
// merge goes on `jobs`: the header says it on the pull request's own tab,
// and a toast where another is on screen. The window never sends a merge itself. How a merge pressed
// before Lo last quit ended is said the same way as Lo starts.

import { announce, notify, refuse, withdraw } from '../../../window/commands/notices.tsx';
import { client } from '../../../window/ipc.ts';
import { contract as revisionsContract } from '../../revisions/contract.ts';
import { revisionLabel, revisionsOf } from '../../revisions/window/shared.ts';
import { contract as tabContract } from '../../tab/contract.ts';
import {
  activeTab,
  onActiveTab,
  pullOf,
  sendsOff,
  withoutBidi,
  type PullTab,
} from '../../tab/window/shared.ts';
import type { Asked, JobView, MergeState, Refusal } from '../contract.ts';
import {
  canOpen,
  closePanel,
  openPanel,
  opened,
  PANEL_FIRST,
  panelTrouble,
  startShip,
  whoOf,
} from './actions.ts';
import { litOf, type Lit } from './lit.ts';
import { main } from './main.ts';
import { noteEnd, seen, sentOf } from './sent.ts';
import { approving } from './standing.ts';
import { jobOf, merging, panels, pullKey, statuses } from './store.ts';
import {
  APPROVING,
  cantAutoMerge,
  detailsOf,
  doneLine,
  outcomeDetail,
  outcomeTitle,
  refusalText,
  shownMethod,
  silentTitle,
} from './words.ts';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Why the revision on screen in `tab` can't merge: a newer push is on GitHub. */
export function oldWhy(tab: PullTab, state: MergeState): string | undefined {
  const newer = newerThan(tab.id, state);
  if (newer === undefined) return undefined;
  const label = revisionLabel(revisionsOf(tab.id), newer.from);
  return `${label ?? 'This revision'} is out of date`;
}

/** The main button of `tab`'s merge panel, whose status it shows as `state`. */
export function litIn(tab: PullTab, state: MergeState): Lit | undefined {
  const sent = sentOf(tab);
  return litOf({
    state,
    number: tab.number,
    who: whoOf(tab),
    panel: panels.get(tab.id),
    sent,
    checking: sent !== undefined && checking(sent.job.key),
    off: sendsOff(pullOf(tab.id)),
    old: oldWhy(tab, state),
  });
}

/** What the panel's main button does, pressed in `tab`: sends what it says, or checks a merge again. */
export function pressLit(tab: PullTab, lit: Lit): void {
  if (lit.does !== 'check') {
    send(tab, lit.does, true);
    return;
  }
  const job = jobOf(tab);
  if (job) void askAgain(job.key);
}

/** What failed, for a merge write main refused as it was pressed. */
function failedTitle(asked: Asked, state: MergeState, number: number): string {
  if (asked === 'autoMerge') return 'Couldn’t turn on auto-merge';
  if (asked === 'ship') return `Couldn’t approve #${number}`;
  return asked === 'merge' && state.action.kind === 'enqueue'
    ? `Couldn’t add #${number} to the merge queue`
    : `Couldn’t merge #${number}`;
}

/** The view each merge write went from, by its key, whose squash text it takes with it. */
const from = new Map<string, string>();

/**
 * Asks main to send what `tab`'s panel offers as `asked`, with the method it shows, the squash text
 * typed and, past the rules, the number typed. Main answers at once, before GitHub does: once it's
 * on its way the panel `closes`, and where it isn't, it says why, or what had changed.
 */
function send(tab: PullTab, asked: Asked, closes: boolean): void {
  const { id, number } = tab;
  const open = opened();
  const offer = open?.id === id ? open.state.offers[asked] : undefined;
  const panel = panels.get(id);
  if (!open || !offer || panel.sending) return;
  const { state } = open;
  const failed = (reason: string, details: string | undefined) => {
    const title = failedTitle(asked, state, number);
    panelTrouble(id, number, { title, reason: reason || undefined, details });
  };
  const changed = (note: string) => {
    if (asked === 'ship') startShip(id, number);
    else if (!panels.get(id).open) openPanel(id, number);
    // Asked again, a merge past the rules has its number typed again.
    panels.update(id, (now) => ({
      ...now,
      note,
      bypass: now.bypass === undefined ? undefined : '',
    }));
  };
  panels.update(id, (now) => ({ ...now, sending: true, note: undefined, trouble: undefined }));
  from.set(offer.key, id);
  main()
    .confirm({
      key: offer.key,
      method: shownMethod(state, panel.method, asked) ?? null,
      title: panel.title,
      message: panel.message,
      ...(asked === 'override' && { typed: panel.bypass ?? '' }),
    })
    .finally(() => panels.update(id, (now) => ({ ...now, sending: false })))
    .then((answer) => {
      if (answer.kind !== 'sent') from.delete(offer.key);
      switch (answer.kind) {
        case 'sent':
          if (closes) closePanel(id);
          return;
        case 'again':
          changed(withoutBidi(answer.why));
          return;
        case 'refused': {
          const { refusal } = answer;
          // Main has offered something else since.
          if (refusal.kind === 'gone') changed('The merge status has changed.');
          else failed(withoutBidi(refusalText(refusal)), detailsOf(refusal));
          return;
        }
        default:
          answer satisfies never;
      }
    })
    .catch((error: unknown) => {
      from.delete(offer.key);
      failed('', messageOf(error));
    });
}

/**
 * Whether `a` in the open panel can turn auto-merge on, or off, or why not: not while a merge write
 * of the pull request Lo sent is on its way, one at a time.
 */
export function canAutoMerge(): true | string {
  const open = opened();
  const tab = activeTab();
  if (!open || tab?.kind !== 'pull') return PANEL_FIRST;
  const { state } = open;
  const why = cantAutoMerge(state, tab.number, whoOf(tab)) ?? sendsOff(pullOf(tab.id));
  if (why !== undefined) return withoutBidi(why);
  const sent = sentOf(tab);
  if (sent?.going) return workingOf(sent.job);
  if (turningOff(tab)) return 'Turning off…';
  if (state.auto.kind === 'off') return true;
  return oldWhy(tab, state) ?? (state.offers.autoMerge ? true : 'Checking…');
}

/** What a merge Lo sent is doing while it's at work, as the reason the controls it holds are dimmed. */
function workingOf(job: JobView): string {
  if (approving(job)) return APPROVING;
  switch (job.kind) {
    case 'merge':
    case 'override':
      return 'Merging…';
    case 'enqueue':
      return 'Adding…';
    case 'autoMerge':
    case 'whenReady':
      return 'Turning on…';
    case 'autoMergeOff':
      return 'Turning off…';
    default:
      job.kind satisfies never;
      return 'Merging…';
  }
}

/**
 * Whether auto-merge is being turned off for `tab`'s pull request now, as asked or as main says, and
 * once main says it's off, until the tab's status does.
 */
export function turningOff(tab: { id: string; owner: string; repo: string; number: number }) {
  if (merging.getState().turningOff.has(tab.id)) return true;
  const sent = sentOf(tab);
  return sent?.job.kind === 'autoMergeOff' && sent.going;
}

/** `a` in the open panel: turns auto-merge on, or off when it's on, at once. The panel stays. */
export function autoMergeFromPanel(): void {
  const open = opened();
  const tab = activeTab();
  if (!open || tab?.kind !== 'pull' || canAutoMerge() !== true) return;
  if (open.state.auto.kind === 'off') void turnOffAutoMerge(tab);
  else send(tab, 'autoMerge', false);
}

/**
 * Whether `⌘⇧⏎` can open the merge panel on approving first, or why not: whether it can approve, the
 * panel says.
 */
export function canShip(): true | string {
  const can = canOpen();
  const tab = activeTab();
  if (can !== true || tab?.kind !== 'pull') return can;
  const sent = sentOf(tab);
  return sent?.going ? workingOf(sent.job) : true;
}

/** `⌘⇧⏎`: the merge panel of the pull request on screen, on approving first. */
export function ship(): void {
  const tab = activeTab();
  if (tab?.kind === 'pull' && canShip() === true) startShip(tab.id, tab.number);
}

/**
 * Waits for main's word on the merges it sends, from now, until `said` holds of them: main says on
 * `jobs` how a merge write it sends stands as it answers, but that can come after the answer.
 * `heard` resolves once it holds, at once if it holds now, or once `stop` ends the wait.
 */
function untilSaid(said: (jobs: ReadonlyMap<string, JobView>) => boolean): {
  readonly heard: Promise<void>;
  readonly stop: () => void;
} {
  const { promise, resolve } = Promise.withResolvers<void>();
  const stop = () => {
    unsubscribe();
    resolve();
  };
  const unsubscribe = merging.subscribe((state) => {
    if (said(state.jobs)) stop();
  });
  if (said(merging.getState().jobs)) stop();
  return { heard: promise, stop };
}

/**
 * Turns off auto-merge for `tab`'s pull request at once, asking nothing, since that merges nothing:
 * busy until main answers, and once it's sent, until main says so on `jobs`, which can come after
 * the answer. What went wrong shows in its merge panel, which opens to say it. Resolves to whether
 * main sent it.
 */
export async function turnOffAutoMerge(tab: {
  id: string;
  owner: string;
  repo: string;
  number: number;
}): Promise<boolean> {
  const { id } = tab;
  if (turningOff(tab)) return false;
  const pull = pullKey(tab.owner, tab.repo, tab.number);
  // Sent, it's a merge write of its own, under a key of its own.
  const before = merging.getState().jobs.get(pull)?.key;
  const sent = untilSaid((jobs) => {
    const job = jobs.get(pull);
    return job !== undefined && job.key !== before;
  });
  const asking = (on: boolean) =>
    merging.setState(({ turningOff: was }) => {
      const next = new Set(was);
      if (on) next.add(id);
      else next.delete(id);
      return { turningOff: next };
    });
  const failed = (reason: string | undefined, details: string | undefined) => {
    panelTrouble(id, tab.number, { title: 'Couldn’t turn off auto-merge', reason, details });
    return false;
  };
  const acting = pullOf(id)?.acting;
  const off = acting?.kind === 'account' ? sendsOff(pullOf(id)) : 'Sign in to merge';
  if (acting?.kind !== 'account' || off !== undefined) {
    sent.stop();
    return failed(off, undefined);
  }
  asking(true);
  panels.update(id, (panel) => ({ ...panel, trouble: undefined }));
  try {
    const done = await main().autoMergeOff({ id, as: acting.login });
    if (done.kind !== 'refused') {
      await sent.heard;
      return true;
    }
    const { refusal } = done;
    const said = refusalText(refusal);
    return failed(said === '' ? undefined : withoutBidi(said), detailsOf(refusal));
  } catch (error) {
    return failed(undefined, messageOf(error));
  } finally {
    sent.stop();
    asking(false);
  }
}

/** Opens pull request `number` of `job`'s repository in its tab, as "Open #4824" does. */
function openPull(job: Pick<JobView, 'owner' | 'repo'>, number: number): void {
  client(tabContract)
    .open({ kind: 'pull', owner: job.owner, repo: job.repo, number })
    .catch((error: unknown) => console.error(`Lo couldn’t open #${number}:`, error));
}

/** The merge from the plan named `key`, as main last said. */
export function jobsByKey(key: string): JobView | undefined {
  return [...merging.getState().jobs.values()].find((job) => job.key === key);
}

/**
 * View `view`'s repo is switched to another account: its panel closes, since what it would have
 * merged was the other account's to merge. How a merge that went ended, the header says.
 */
export function leaveMerging(view: string): void {
  closePanel(view);
}

/** Whether GitHub is being asked again how the merge named `key` went. */
export function checking(key: string): boolean {
  return merging.getState().checking.has(key);
}

/** Marks the merge named `key` as being looked for again, or not. */
function markChecking(key: string, on: boolean): void {
  merging.setState(({ checking: was }) => {
    const next = new Set(was);
    if (on) next.add(key);
    else next.delete(key);
    return { checking: next };
  });
}

/**
 * "Check again": asks GitHub again how the merge named `key` went, a read, nothing sent again. Its
 * button is busy until main answers, and while main asks about the merge itself, until main says
 * on `jobs` that it's pending again, which can come after the answer; how the merge stands then
 * says the rest.
 */
export function askAgain(key: string): Promise<void> {
  if (checking(key)) return Promise.resolve();
  markChecking(key, true);
  const before = jobsByKey(key);
  const pending = untilSaid(() => jobsByKey(key) !== before);
  return main()
    .askAgain({ key })
    .then((asks) => (asks ? pending.heard : undefined))
    .catch((error: unknown) => console.error('Lo couldn’t ask GitHub again:', error))
    .finally(() => {
      pending.stop();
      markChecking(key, false);
    });
}

/**
 * "Move #4822": moves the layers `job` left where they were onto its base branch, as the account view
 * `id` acts as, which must be the one that merged it. How it goes shows as the merge's does; why it
 * can't is said at once.
 */
export function moveLayers(id: string, job: JobView): void {
  const acting = pullOf(id)?.acting;
  if (acting?.kind !== 'account') {
    refuse('Sign in to merge');
    return;
  }
  main()
    .moveLayers({ key: job.key, as: acting.login })
    .then((answer) => {
      if (answer.kind !== 'refused') return;
      const why = withoutBidi(refusalText(answer.refusal));
      refuse(why === '' ? `Couldn’t move the layers above #${job.number}` : why);
    })
    .catch((error: unknown) => console.error('Lo couldn’t move the layers:', error));
}

/** A newer push than the one a merge was confirmed at: from that head, to the newer one if known. */
export interface Newer {
  readonly from: string;
  readonly to: string | undefined;
}

/**
 * The newer push to offer after `refusal` of a merge of `head`: the one the refusal names, with the
 * newer head as GitHub said, else as Lo read it since (`latest`). A refusal that names none, such
 * as GitHub's "not mergeable" just after a push, offers the newer push Lo read since, if any.
 */
export function newerFrom(
  refusal: Refusal,
  head: string,
  latest: string | undefined,
): Newer | undefined {
  const { newer } = refusal;
  const since = latest !== undefined && latest !== (newer?.from ?? head) ? latest : undefined;
  if (newer === null) return since === undefined ? undefined : { from: head, to: since };
  return { from: newer.from, to: newer.to ?? since };
}

/** The newer push to offer in view `id` after `refusal` of a merge of `head`, as {@link newerFrom}. */
export function newerOf(id: string, refusal: Refusal, head: string): Newer | undefined {
  const status = statuses.getState().views.get(id);
  const read = status?.kind === 'known' ? status.state.head : '';
  const latest = read !== '' && read !== head ? read : (pullOf(id)?.newer ?? undefined);
  return newerFrom(refusal, head, latest);
}

/** The newer push than view `id`'s head on screen, as its merge `state` or its tab has it, if any. */
export function newerThan(id: string, state: MergeState): Newer | undefined {
  const pull = pullOf(id);
  const shown = pull?.shown;
  if (!shown) return undefined;
  const to = state.head !== '' && state.head !== shown ? state.head : pull.newer;
  return to === null || to === shown ? undefined : { from: shown, to };
}

/** "Show r6", or "Show latest" while Lo can't name the newer revision. */
export function newerLabel(id: string, newer: Newer): string {
  const to = newer.to === undefined ? undefined : revisionLabel(revisionsOf(id), newer.to);
  return to === undefined ? 'Show latest' : `Show ${to}`;
}

/**
 * Shows what the newer push changed in view `id`: from the head on screen to the newer one. Its
 * button waits, busy, until Lo has read the newer push, and does nothing before.
 */
export function seeNewer(id: string, newer: Newer): void {
  const { to } = newer;
  if (to === undefined) return;
  closePanel(id);
  client(revisionsContract)
    .compare({ id, from: newer.from, to })
    .catch((error: unknown) => console.error('Lo couldn’t show the newer revision:', error));
}

/** What was said of how each merge ended, by its key, in the header or a toast. */
const said = new Map<string, string>();

/** Takes a merge as main says it, and says how it ended where the header doesn't. */
export function heardJob(job: JobView, quiet = false): void {
  const jobs = new Map(merging.getState().jobs);
  const pull = pullKey(job.owner, job.repo, job.number);
  noteEnd(job, jobs.get(pull));
  jobs.set(pull, job);
  merging.setState({ jobs });
  if (job.state.kind === 'merged') forgetTyped(job.key);
  const line = doneLine(job) ?? outcomeTitle(job) ?? silentTitle(job);
  // Under way again, as once it's checked again, how it ends then is said too.
  if (line === undefined) said.delete(job.key);
  else if (quiet) said.set(job.key, line);
  else if (said.get(job.key) !== line) say(job, line);
}

/**
 * Says how `job` ended, `line`: on its pull request's tab the header does; where another is on
 * screen, a toast does, with a button that opens it for one that needs the reader. The auto-merge
 * watch's banner says what it did.
 */
function say(job: JobView, line: string): void {
  const done = doneLine(job) !== undefined;
  if (job.watch === true) {
    said.set(job.key, line);
    return;
  }
  const tab = activeTab();
  if (!tab) {
    // Main says which tab is first, as Lo starts.
    const stop = onActiveTab(() => {
      stop();
      const now = jobsByKey(job.key);
      if (now) heardJob(now);
    });
    return;
  }
  said.set(job.key, line);
  const here =
    tab.kind === 'pull' &&
    pullKey(tab.owner, tab.repo, tab.number) === pullKey(job.owner, job.repo, job.number);
  if (done) {
    if (!here) announce(withoutBidi(line));
    // Said now: nothing more is kept of it.
    if (job.earlier === true) seen(job.key);
    return;
  }
  if (here) return;
  const title = withoutBidi(line);
  const why = withoutBidi(outcomeDetail(job));
  const { state } = job;
  notify(title, why, {
    tone: state.kind === 'refused' ? 'danger' : 'warning',
    details: state.kind === 'refused' ? detailsOf(state.refusal) : undefined,
    action: {
      label: `Open #${job.number}`,
      onClick: () => {
        withdraw(title, why);
        openPull(job, job.number);
      },
    },
  });
}

/** Forgets the squash text typed for the merge named `key`, which went with it. */
function forgetTyped(key: string): void {
  const id = from.get(key);
  if (id === undefined) return;
  from.delete(key);
  panels.update(id, (panel) => ({ ...panel, title: '', message: '' }));
}

/**
 * Catches up on the merges main follows, as after the window loads again: no toasts but for those
 * confirmed before Lo last quit.
 */
export function catchUpJobs(): void {
  main()
    .sent({})
    .then((jobs) => {
      for (const job of jobs) {
        if (!merging.getState().jobs.has(pullKey(job.owner, job.repo, job.number))) {
          heardJob(job, job.earlier !== true);
        }
      }
    })
    .catch((error: unknown) => console.error('Lo couldn’t ask how its merges go:', error));
}
