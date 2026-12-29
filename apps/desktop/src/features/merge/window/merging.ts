// What merging does in the window: `⌘⏎` in the merge panel, or a click on its main button, asks main
// to send what's on screen, by the key main offered it under, and the panel closes once it's on its
// way; if something it named had changed, nothing went, and the panel says what, for the reader to
// press again. Pressed while Lo is still reading what it takes, main holds it, with all the panel said,
// and the panel stays until it goes; `Esc` takes it back, and leaving the panel any other way doesn't.
// `a` turns auto-merge on or off at once, and the panel stays, since it takes that back too. `⌘⇧⏎` turns
// the panel to approving first, whose rest goes the same way. Main says how each merge goes on `jobs`:
// the pull request's header says it while it's on screen, and a toast while it isn't. The window never
// sends a merge itself. How a merge pressed before Lo last quit ended is said the same way as Lo starts.

import {
  announce,
  NOTICE_TIME,
  notify,
  refuse,
  withdraw,
} from '../../../window/commands/notices.tsx';
import { client } from '../../../window/ipc.ts';
import { pendingIn, reviewNow, reviewUploading } from '../../comments/window/shared.ts';
import { changesIn, howComments, SUBMIT_THERE, UPLOADING } from '../../review/contract.ts';
import {
  headLoading,
  headOnScreen,
  revisionLabel,
  revisionsOf,
  showRevision,
} from '../../revisions/window/shared.ts';
import { contract as tabContract } from '../../tab/contract.ts';
import {
  activeTab,
  onActiveTab,
  openPullOnGithub,
  pullOf,
  sendsOff,
  withoutBidi,
  type PullTab,
} from '../../tab/window/shared.ts';
import type { Confirmed, JobView, MergeState, Refusal } from '../contract.ts';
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
import {
  askedOf,
  CHECKING,
  goesNow,
  isTrying,
  litOf,
  pressShown,
  titleOf,
  type Lit,
  type PanelNow,
  type Press,
  type PressShown,
  type TitleOf,
} from './lit.ts';
import { main } from './main.ts';
import { headerSays, noteEnd, seen, sentOf } from './sent.ts';
import { approving } from './standing.ts';
import { jobOf, merging, panels, placementIn, pullKey, statuses } from './store.ts';
import { cancel } from './takeback.ts';
import {
  APPROVING,
  cantAutoMerge,
  detailsOf,
  doneLine,
  offerIn,
  OUT_OF_DATE,
  outcomeDetail,
  outcomeTitle,
  refusalText,
  silentTitle,
  takenBack,
} from './words.ts';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Why the revision on screen in `tab` can't merge, a newer one being on GitHub: "Showing r3. r5 is newest". */
export function oldWhy(tab: PullTab, state: MergeState): string | undefined {
  const newer = newerThan(tab.id, state);
  if (newer === undefined) return undefined;
  const label = (head: string | undefined) =>
    head === undefined ? undefined : revisionLabel(revisionsOf(tab.id), head);
  const newest = label(newer.to);
  return `Showing ${label(newer.from) ?? 'an older revision'}. ${newest === undefined ? 'A newer one is on GitHub' : `${newest} is newest`}`;
}

/** Why an approval from view `view` can't go now, for a comment that goes with it. */
function heldIn(view: string): string | undefined {
  if (reviewUploading(view)) return UPLOADING;
  const { checked } = reviewNow(view);
  return checked.size === 0
    ? undefined
    : howComments('checking', checked.size, changesIn(checked.values()));
}

/** What `tab`'s merge panel shows of `state`, for its main button and `a`. */
function nowIn(tab: PullTab, state: MergeState): PanelNow {
  const sent = sentOf(tab);
  const pull = pullOf(tab.id);
  return {
    state,
    number: tab.number,
    who: whoOf(tab),
    head: headOnScreen(tab.id) ?? '',
    panel: panels.get(tab.id),
    sent,
    checking: sent !== undefined && checking(sent.job.key),
    off: sendsOff(pull),
    held: heldIn(tab.id),
    old: oldWhy(tab, state),
  };
}

/** The main button of `tab`'s merge panel, whose status it shows as `state`, and what its title is of. */
export function litIn(tab: PullTab, state: MergeState): { lit: Lit | undefined; titled: TitleOf } {
  const now = nowIn(tab, state);
  const lit = litOf(now);
  return { lit, titled: titleOf(now, lit) };
}

/**
 * What the panel's main button does, pressed in `tab`: sends what it says, checks a merge again, or
 * reads what the merge takes again.
 */
export function pressLit(tab: PullTab, lit: Lit): void {
  if (lit.press) {
    void send(tab, lit.press, true);
    return;
  }
  if (lit.does === 'tryAgain') {
    tryAgain(tab);
    return;
  }
  const job = lit.does === 'check' ? jobOf(tab) : undefined;
  if (job) void askAgain(job.key);
}

/**
 * Has main read what the merge of `tab`'s pull request takes again, once it couldn't: nothing is sent,
 * so a press before this one, which never went for that, has had its say. It's under way until the
 * status says how the next try went.
 */
function tryAgain(tab: PullTab): void {
  const { id } = tab;
  const view = statuses.getState().views.get(id);
  const place = placementIn(view);
  if (view?.kind !== 'known' || place?.kind !== 'unread') return;
  if (isTrying(view.state, panels.get(id))) return;
  const { tries } = place;
  const sent = sentOf(tab);
  if (sent?.needs && sent.job.state.kind === 'notSent') seen(sent.job.key);
  panels.update(id, (now) => ({ ...now, trying: tries, note: undefined, trouble: undefined }));
  const over = () =>
    panels.update(id, (now) => (now.trying === tries ? { ...now, trying: undefined } : now));
  main()
    .tryAgain({ id })
    .then((tried) => {
      if (!tried) over();
    })
    .catch((error: unknown) => {
      console.error('Lo couldn’t read the stack again:', error);
      over();
    });
}

/** What failed, for a merge write main refused as it was pressed. */
function failedTitle({ kind, approval }: PressShown, number: number): string {
  if (approval) return `Couldn’t approve #${number}`;
  switch (kind) {
    case 'merge':
    case 'override':
      return `Couldn’t merge #${number}`;
    case 'enqueue':
      return `Couldn’t add #${number} to the merge queue`;
    case 'autoMerge':
    case 'whenReady':
      return 'Couldn’t turn on auto-merge';
    default:
      kind satisfies never;
      return `Couldn’t merge #${number}`;
  }
}

/** The views whose panel was left by `Esc` while its press was with main, which may be holding it. */
const leaving = new Set<string>();

/** Has main let go of the press it holds under `key`: nothing, once that's sent. */
function letGo(key: string): void {
  main()
    .letGo({ key })
    .catch((error: unknown) => console.error('Lo couldn’t take the merge back:', error));
}

/**
 * Takes back what was pressed in `tab`'s merge panel, as `Esc` and Cancel do, while it's held until Lo
 * has read what it takes, or, for one that approves first, while main has it to answer ({@link cancel}).
 * Any other that's sent is too late to take back, and the header says it's merging.
 */
export function takeBack(tab: PullTab): void {
  const sent = sentOf(tab);
  if (sent?.held) letGo(sent.job.key);
  else if (panels.get(tab.id).sending !== undefined) leaving.add(tab.id);
}

/** Whether main has sent the press `job` it held, rather than still holding it, or not sending it. */
function went(job: JobView | undefined): boolean {
  if (!job) return false;
  const { kind } = job.state;
  return kind !== 'checking' && kind !== 'notSent' && kind !== 'refused';
}

/** Asks main to send `press`, made in view `id`, or to hold it while Lo still reads what it takes. */
function ask(id: string, { asked, key, shown, typed }: Press): Promise<Confirmed> {
  const { title, message } = panels.get(id);
  // What goes with the approval, as it was on screen.
  const pending = shown.approval && pendingIn(id, shown.login);
  if (key !== undefined) {
    const { method } = shown;
    return main().confirm({ key, method, title, message, typed, pending });
  }
  const { kind } = shown;
  // Never offered without its rules, which its number is typed under.
  if (kind === 'override') throw new Error(`Nothing to confirm for ${asked}.`);
  return main().hold({ id, shown: { ...shown, kind }, title, message, pending });
}

/**
 * Asks main to send `press`, all that `tab`'s panel said of it, with the squash text typed. Main answers
 * at once, before GitHub does: once it's on its way the panel `closes`, and where it isn't, it says why,
 * or what had changed. One main holds, until Lo has read what it takes, leaves the panel as it is, and
 * `jobs` says what comes of it.
 */
async function send(tab: PullTab, press: Press, closes: boolean): Promise<void> {
  const { id, number } = tab;
  if (panels.get(id).sending !== undefined) return;
  const failed = (reason: string, details: string | undefined) => {
    const title = failedTitle(press.shown, number);
    panelTrouble(id, number, { title, reason: reason || undefined, details });
  };
  const changed = (note: string) => {
    if (press.asked === 'ship') startShip(id, number);
    else if (!panels.get(id).open) openPanel(id, number);
    // Asked again, a merge past the rules has its number typed again.
    panels.update(id, (now) => ({
      ...now,
      note,
      bypass: now.bypass && { ...now.bypass, typed: '' },
    }));
  };
  leaving.delete(id);
  // Main holds it while anything it takes is still being read, whose commits those are too.
  const holds = press.key === undefined || press.shown.commits === 'reading';
  panels.update(id, (now) => ({
    ...now,
    sending: holds ? 'hold' : 'confirm',
    note: undefined,
    trouble: undefined,
  }));
  try {
    const answer = await ask(id, press);
    switch (answer.kind) {
      case 'sent': {
        const { key, shown } = press;
        if (leaving.delete(id) && key !== undefined && shown.approval) {
          cancel({ key, kind: shown.kind, number, already: shown.approval.alone });
        }
        if (closes) closePanel(id);
        return;
      }
      case 'held': {
        const { key } = answer;
        if (leaving.delete(id)) letGo(key);
        if (closes) panels.update(id, (now) => (now.open ? { ...now, held: key } : now));
        // `jobs` says it's held, or gone already, which can come after the answer.
        await untilSaid(() => jobsByKey(key) !== undefined).heard;
        if (closes && went(jobsByKey(key))) closePanel(id);
        return;
      }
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
  } catch (error) {
    failed('', messageOf(error));
  } finally {
    // Last, so a panel that closes leaves as it was pressed.
    panels.update(id, (now) => ({ ...now, sending: undefined }));
  }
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
  // What auto-merge waits for isn't on screen: the field past the rules, or your approval, has the panel.
  const asked = askedOf(state, panels.get(tab.id));
  if (asked === 'override') return 'Leave “Bypass rules” first';
  if (asked === 'ship' && state.autoMerge === null) return 'Leave “Approve and merge” first';
  const why = cantAutoMerge(state, tab.number, whoOf(tab)) ?? sendsOff(pullOf(tab.id));
  if (why !== undefined) return withoutBidi(why);
  const sent = sentOf(tab);
  if (sent?.held) return CHECKING;
  if (sent?.going) return workingOf(sent.job);
  if (turningOff(tab)) return 'Turning off…';
  if (state.auto.kind === 'off') return true;
  const now = goesNow(nowIn(tab, state), 'autoMerge');
  if (now.kind === 'ready') return true;
  return now.kind === 'busy' ? now.working : withoutBidi(now.why);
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
  const { state } = open;
  if (state.auto.kind === 'off') {
    void turnOffAutoMerge(tab);
    return;
  }
  const { who, head, panel } = nowIn(tab, state);
  const shown = pressShown(state, 'autoMerge', { who, head, chosen: panel.method });
  const key = offerIn(state.offers.autoMerge)?.key;
  void send(tab, { asked: 'autoMerge', key, shown, typed: undefined }, false);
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
  if (sent?.held) return CHECKING;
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
export function openPull(job: Pick<JobView, 'owner' | 'repo'>, number: number): void {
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

/**
 * Why the merge write `job` of view `id`'s pull request needs the reader, as its header and its merge
 * panel both say it: that its revision is out of date, once Lo knows of a newer push, whatever GitHub
 * said, and else {@link outcomeDetail}.
 */
export function endedWhy(id: string, job: JobView): string {
  const { state } = job;
  if (state.kind === 'refused' && newerOf(id, state.refusal, job.head)) return OUT_OF_DATE;
  return outcomeDetail(job);
}

/**
 * The newer push than view `id`'s head on screen, as its merge `state` or its tab has it, if any. A
 * status read of another head isn't one: it may be from before the one on screen, and is read again.
 */
export function newerThan(id: string, state: MergeState): Newer | undefined {
  // Main knows it of any revision on screen, as one compared with another.
  const { merge } = state.offers;
  if (merge.kind === 'old') return { from: merge.shown, to: merge.newest };
  // One the reader loaded, while the diff on screen still draws the one before, among them.
  const newest = pullOf(id)?.newer ?? headLoading(id);
  const on = headOnScreen(id);
  return on && newest && newest !== on ? { from: on, to: newest } : undefined;
}

/** "Show r6", or "Show latest" while Lo can't name the newer revision. */
export function newerLabel(id: string, newer: Newer): string {
  const to = newer.to === undefined ? undefined : revisionLabel(revisionsOf(id), newer.to);
  return to === undefined ? 'Show latest' : `Show ${to}`;
}

/**
 * Shows the newer push in view `id`, as its tab's own banner does, so it's what merges next. Its button
 * waits, busy, until Lo has read the newer push, and does nothing before.
 */
export function seeNewer(id: string, { to }: Newer): void {
  if (to !== undefined) seeRevision(id, to);
}

/**
 * `⌘R` with view `id`'s merge panel open on a revision that's out of date shows the newer one, as the
 * panel's own button does. Says whether it did: anything else is the tab's to refresh.
 */
export function refreshed(id: string): boolean {
  const view = statuses.getState().views.get(id);
  if (view?.kind !== 'known' || !panels.get(id).open) return false;
  const newer = newerThan(id, view.state);
  if (newer?.to === undefined) return false;
  seeNewer(id, newer);
  return true;
}

/** Shows what the push `newer` changed in view `id`, of the revision the reader approved. */
export function seeChanges(id: string, { from, to }: Newer): void {
  if (to !== undefined) seeRevision(id, to, from);
}

/** Shows revision `head` in view `id`, against `from` if it's given, in place of its merge panel. */
function seeRevision(id: string, head: string, from?: string): void {
  closePanel(id);
  showRevision(id, head, from).catch((error: unknown) =>
    console.error('Lo couldn’t show the newer revision:', error),
  );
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
  const tab = activeTab();
  // The panel it was pressed in closes as it's sent, as any press's does.
  if (tab && panels.get(tab.id).held === job.key && went(job)) closePanel(tab.id);
  // The reader knows: the header says so for as long as a toast would.
  if (takenBack(job)) setTimeout(() => seen(job.key), NOTICE_TIME);
  const line = doneLine(job) ?? outcomeTitle(job) ?? silentTitle(job);
  // Under way again, as once it's checked again, how it ends then is said too.
  if (line === undefined) said.delete(job.key);
  else if (quiet) said.set(job.key, line);
  else if (said.get(job.key) !== line) say(job, line);
}

/**
 * "Submit it on GitHub", which opens `job`'s pull request there, where the approval it starts with
 * can only go from there: your pending review holds a comment Lo can't read.
 */
export function submitThere({
  owner,
  repo,
  number,
  state,
}: JobView): { label: string; onClick: () => void } | undefined {
  if (state.kind !== 'refused' || state.refusal.kind !== 'pendingUnread') return undefined;
  return { label: SUBMIT_THERE, onClick: () => openPullOnGithub(`${owner}/${repo}`, number) };
}

/**
 * Says how `job` ended, `line`: its pull request's header does while that's on screen; where it
 * isn't, as with another tab, or a run of layers, a toast does, with a button that opens it for one
 * that needs the reader, or that submits its approval on GitHub ({@link submitThere}). The
 * auto-merge watch's banner says what it did.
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
    headerSays(tab.id) &&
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
    action: submitThere(job) ?? {
      label: `Open #${job.number}`,
      onClick: () => {
        withdraw(title, why);
        openPull(job, job.number);
      },
    },
  });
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
