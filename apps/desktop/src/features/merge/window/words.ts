// How the window words a pull request's merge status: the header's one line, a merge Lo sent among
// it, and the merge panel's head, reasons and what a press of its main button does, a GitHub stack's
// layers and a chain's base branch moves among it, from what main decided; and how a merge went.
// Text from GitHub, such as logins, branches and check names, is drawn as text without the characters
// that turn text around, which the components take out, or `MergePanel` where it draws the text
// itself. Nothing here draws.

import { about, ago, type MergeKind } from '@lo/ui';

import { explain, offlineLabel, type Cause } from '../../../window/explain.ts';
import type {
  Action,
  Approval,
  Asked,
  Blocker,
  Check,
  InQueue,
  JobState,
  JobView,
  MergePlan,
  MergeState,
  MergeView,
  Method,
  Moved,
  Named,
  Off,
  Offer,
  Offering,
  Placement,
  PlanKind,
  Refusal,
  Reviewer,
  StackLayer,
  Together,
  Unchecked,
  WriteKind,
} from '../contract.ts';

/** The header's merge status: a dot, a verdict and the reasons or method after it. */
export interface HeaderLine {
  readonly kind: MergeKind;
  readonly verdict: string;
  readonly detail: string | undefined;
  /** Whether it opens the merge panel: not once the pull request has merged or closed. */
  readonly opens: boolean;
  /** It says what was just asked for, which GitHub hasn't answered yet. */
  readonly busy?: boolean | undefined;
}

/** A link a reason offers, to a page main may open. */
export interface RowLink {
  readonly label: string;
  readonly url: string;
}

/** A check under a reason, with its run's page. */
export interface RowSub {
  readonly key: string;
  readonly name: string;
  readonly note: string | undefined;
  readonly tone: 'fail' | 'quiet';
  readonly link: RowLink | undefined;
}

/** One row of the merge panel's reasons, as the checklist draws it. */
export interface Row {
  readonly key: string;
  readonly kind: 'fail' | 'wait' | 'ok' | 'todo' | 'info';
  readonly glyph:
    | 'ok'
    | 'review'
    | 'failed'
    | 'running'
    | 'pending'
    | 'conversation'
    | 'behind'
    | 'conflict'
    | 'draft'
    | 'rule'
    | 'unknown';
  readonly title: string;
  readonly detail: string | undefined;
  readonly link: RowLink | undefined;
  readonly subs: readonly RowSub[];
  /** Whether it offers the next unresolved thread, `]t`. */
  readonly nextThread: boolean;
  /** Whether it's a reason the pull request can't merge, rather than something to know. */
  readonly inTheWay: boolean;
}

/**
 * The merge panel's head: the verdict, then one line of facts, with the base branch in it as code:
 * `before` it, the branch, then `after` it. A line without the branch has only `after`.
 */
export interface PanelHead {
  readonly kind: MergeKind;
  readonly verdict: string;
  readonly before: string | undefined;
  readonly branch: string | undefined;
  readonly after: string | undefined;
}

/**
 * Who a merge acts as, and where, for the words that name them: the account's login, and the repo
 * as owner/repo.
 */
export interface Who {
  readonly login: string;
  readonly repo: string;
}

/** Who, when the window can't say. */
const SOMEONE: Who = { login: 'This account', repo: 'This repo' };

const ON_GITHUB = 'Open on GitHub';
const IN_BROWSER = 'Open in browser';

/** `count` and `word`, with an s for any count but one: "2 checks". */
export function counted(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/** `text` with its first letter capitalized. */
function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Names joined as a sentence says them: "a", "a and b", "a, b and c". */
export function listed(names: readonly string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`;
}

/** Pull requests' numbers as a sentence names them: "#45", "#45 and #46", "#45, #46 and #47". */
export function numbers(prs: readonly number[]): string {
  return listed(prs.map((pr) => `#${pr}`));
}

/** How many layers a merge with `together` merges, its pull request among them: 1 for one alone. */
function layersOf(together: Together | null): number {
  return together?.kind === 'stack' ? together.below.length + 1 : 1;
}

/** A place in a queue: "1st", "2nd", "3rd", "11th". */
export function ordinal(place: number): string {
  const tens = place % 100;
  if (tens >= 11 && tens <= 13) return `${place}th`;
  switch (place % 10) {
    case 1:
      return `${place}st`;
    case 2:
      return `${place}nd`;
    case 3:
      return `${place}rd`;
    default:
      return `${place}th`;
  }
}

/** A method as a word, as the merge panel's control names it: "Squash". */
export function methodLabel(method: Method): string {
  switch (method) {
    case 'SQUASH':
      return 'Squash';
    case 'MERGE':
      return 'Merge commit';
    case 'REBASE':
      return 'Rebase';
    default:
      method satisfies never;
      return String(method);
  }
}

/** What a button that merges says, whatever the method: "Merge #264". */
export function mergeLabel(number: number): string {
  return `Merge #${number}`;
}

/** A reviewer as the panel names them: "@jun-park", "@fieldwork/api-platform". */
function reviewerName(reviewer: Reviewer): string {
  return reviewer.kind === 'user' ? `@${reviewer.login}` : `@${reviewer.slug}`;
}

/** The checks of `blockers` of one kind and state, in their order. */
type CheckGroup = 'failed' | 'notReported' | 'awaiting' | 'running' | 'yet';

/** Which group a check's blocker goes in. */
function groupOf(blocker: Extract<Blocker, { kind: 'check' | 'notReported' }>): CheckGroup {
  if (blocker.kind === 'notReported') return 'notReported';
  switch (blocker.check.state) {
    case 'failed':
      return 'failed';
    case 'awaitingApproval':
      return 'awaiting';
    case 'missing':
      return 'yet';
    case 'running':
    case 'passed':
      return 'running';
    default:
      blocker.check.state satisfies never;
      return 'running';
  }
}

/** A short name for each kind of reason, for the header's one line. */
function shortOf(blocker: Blocker, checks: ReadonlyMap<CheckGroup, readonly Check[]>): string {
  switch (blocker.kind) {
    case 'merged':
      return 'merged';
    case 'closed':
      return 'closed';
    case 'draft':
      return 'draft';
    case 'conflicts':
      return 'conflicts';
    case 'outOfDate':
      return 'branch out of date';
    case 'changesRequested':
      return 'changes requested';
    case 'approvals':
      return 'review required';
    case 'check':
    case 'notReported': {
      const group = groupOf(blocker);
      const count = checks.get(group)?.length ?? 0;
      switch (group) {
        case 'failed':
          return `${counted(count, 'check')} failed`;
        case 'notReported':
          return `${counted(count, 'check')} not started`;
        case 'awaiting':
          return `${counted(count, 'check')} waiting for approval`;
        case 'running':
          return `${counted(count, 'check')} running`;
        case 'yet':
          return `${counted(count, 'check')} yet to report`;
        default:
          group satisfies never;
          return 'checks';
      }
    }
    case 'conversations':
      return `${blocker.unresolved}${blocker.cutShort ? '+' : ''} unresolved`;
    case 'rule':
      return blocker.description;
    case 'checkingMergeability':
      return 'checking for conflicts';
    case 'unexplained':
      return 'blocked by GitHub';
    default:
      blocker satisfies never;
      return 'blocked';
  }
}

/** The checks among `blockers`, by group, in their order. */
function checksOf(blockers: readonly Blocker[]): Map<CheckGroup, Check[]> {
  const groups = new Map<CheckGroup, Check[]>();
  for (const blocker of blockers) {
    if (blocker.kind !== 'check' && blocker.kind !== 'notReported') continue;
    const group = groupOf(blocker);
    groups.set(group, [...(groups.get(group) ?? []), blocker.check]);
  }
  return groups;
}

/** The kind of reason `blocker` is, so a group of checks is one. */
function reasonKey(blocker: Blocker): string {
  return blocker.kind === 'check' || blocker.kind === 'notReported'
    ? `checks-${groupOf(blocker)}`
    : blocker.kind === 'rule'
      ? `rule-${blocker.description}`
      : blocker.kind;
}

/** Each kind of reason once, in the order the first of it comes: a group of checks is one. */
function reasons(blockers: readonly Blocker[]): Blocker[] {
  const seen = new Set<string>();
  return blockers.filter((blocker) => {
    const key = reasonKey(blocker);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** What the header says after the verdict for what's in the way: "Review required · 2 checks running". */
function inTheWay(blockers: readonly Blocker[]): string {
  const checks = checksOf(blockers);
  return capitalized(
    reasons(blockers)
      .map((blocker) => shortOf(blocker, checks))
      .join(' · '),
  );
}

/** What the header says in place of the method when the read may be missing something. */
function caveat(state: MergeState): string | undefined {
  if (state.incomplete === 'checksCutShort') return 'Over 1,000 checks';
  if (state.incomplete === 'readAgain') return 'Checking…';
  if (state.partial) return 'Some rules aren’t shown';
  return undefined;
}

/** How the merge method reads after "Ready to merge": "Squash into main". */
function readyDetail(action: Action, base: string): string {
  switch (action.kind) {
    case 'merge':
      return `${methodLabel(action.method)} into ${base}`;
    case 'enqueue':
      return `Merge queue for ${base}`;
    case 'notPossible':
      return `into ${base}`;
    default:
      action satisfies never;
      return `into ${base}`;
  }
}

/**
 * How long a status goes unread before it says how old it is: twice the five minutes the poller
 * lets a read stand, while nothing it watches changes, before it reads it again.
 */
export const STALE_AFTER = 10 * 60_000;

/**
 * Why the first read of a view's merge status failed: why the poller can't read now, by its cause,
 * or else what main said.
 */
export function failedWhy(view: Extract<MergeView, { kind: 'failed' }>): string {
  return view.stall === undefined ? view.why : (explain(view.stall) ?? '');
}

/**
 * Whether `state` may be out of date at `now`, and why: Lo couldn't read it again (`why`), or it's
 * gone unread past {@link STALE_AFTER}. Nothing while it's current, or once it merged.
 */
export function staleness(
  state: MergeState,
  now: number,
): { readonly ago: string; readonly why: string | undefined } | undefined {
  if (state.verdict === 'merged') return undefined;
  const { stall, stale } = state;
  if (stall === null && stale === null && now - state.readAt < STALE_AFTER) return undefined;
  return {
    ago: ago(state.readAt, now),
    why: stall === null ? (stale ?? undefined) : explain(stall),
  };
}

/** The verdict of a status that couldn't be read. */
export const CANT_CHECK = 'Can’t check merge status';

/** What the merge panel is titled where your approval, which its press gives first, is all it needs. */
export const NEEDS_YOURS = 'Needs your approval';

/** What the merge panel is titled, once Lo couldn't read what the merge takes with it. */
export const STACK_UNREAD = 'Couldn’t check the stack';

/**
 * The header's merge status for `view`, with its place in the merge queue as `queue` last read it,
 * or nothing while there's nothing to show: before main says anything, and for a view that reads
 * none. It's a verdict and one detail: when the status was checked is the panel's to say, and the
 * header chip's while the tab can't hear from GitHub.
 */
export function headerLine(view: MergeView | undefined, queue?: InQueue): HeaderLine | undefined {
  if (view === undefined) return undefined;
  switch (view.kind) {
    case 'none':
      return undefined;
    case 'loading':
      // The panel opens on it, saying the same.
      return { kind: 'waiting', verdict: 'Checking…', detail: undefined, opens: true };
    case 'failed':
      // The panel has the reason.
      return { kind: 'waiting', verdict: CANT_CHECK, detail: undefined, opens: true };
    case 'known':
      return queuedLine(knownLine(view.state), view.state, queue);
    default:
      view satisfies never;
      return undefined;
  }
}

function knownLine(state: MergeState): HeaderLine {
  switch (state.verdict) {
    case 'merged':
      return { kind: 'merged', verdict: 'Merged', detail: `into ${state.base}`, opens: false };
    case 'closed':
      return { kind: 'closed', verdict: 'Closed', detail: undefined, opens: false };
    case 'queued':
      return {
        kind: 'queued',
        verdict: state.position === null ? 'Queued' : `Queued, ${ordinal(state.position)}`,
        // They don't take it out of the queue.
        detail: changesIn(state),
        opens: true,
      };
    case 'ready': {
      // A read that may be missing something never looks clean at a glance.
      const unsure = caveat(state);
      return {
        kind: unsure === undefined ? 'ready' : 'waiting',
        verdict: state.action.kind === 'enqueue' ? 'Ready for merge queue' : 'Ready to merge',
        detail: unsure ?? readyDetail(state.action, state.base),
        opens: true,
      };
    }
    case 'waiting':
      if (state.autoMerge) {
        return {
          kind: 'auto',
          verdict: 'Auto-merge is on',
          // The verdict says the rest, but where it joins a merge queue first.
          detail: state.queue.required ? 'waiting to join' : undefined,
          opens: true,
        };
      }
      return {
        kind: 'waiting',
        verdict: 'Can’t merge yet',
        detail: inTheWay(state.blockers),
        opens: true,
      };
    case 'blocked': {
      const changes = state.autoMerge && onlyChanges(state) ? changesIn(state) : undefined;
      if (changes !== undefined) {
        const verdict = capitalized(changes);
        return { kind: 'auto', verdict, detail: 'auto-merge is on', opens: true };
      }
      return {
        kind: 'blocked',
        verdict: 'Can’t merge',
        detail: `${inTheWay(state.blockers)}${state.autoMerge ? ' · auto-merge is on' : ''}`,
        opens: true,
      };
    }
    default:
      state.verdict satisfies never;
      return { kind: 'blocked', verdict: 'Can’t merge', detail: undefined, opens: true };
  }
}

/** "changes requested", where they are. */
function changesIn({ blockers }: MergeState): string | undefined {
  const changes = blockers.find(({ kind }) => kind === 'changesRequested');
  return changes && shortOf(changes, checksOf(blockers));
}

/**
 * Whether GitHub merges `state`'s pull request past any changes requested, once what waiting clears
 * has: nothing else is in the way.
 */
function onlyChanges(state: MergeState): boolean {
  const others = state.blockers.filter(({ kind }) => kind !== 'changesRequested');
  return (
    state.pastChanges && rowsOf({ ...state, blockers: others }).every(({ kind }) => kind !== 'fail')
  );
}

/**
 * `line`, from GitHub's read of a queued pull request, with what Lo last read of its entry in the
 * queue: its place, which that read has fresher, and when it should merge; once it failed there,
 * that it's leaving, and which checks failed; and once the queue no longer lists it, that it left,
 * never the place it had, until a read of the pull request says how.
 */
function queuedLine(line: HeaderLine, state: MergeState, queue: InQueue | undefined): HeaderLine {
  const place = queue?.place;
  if (state.verdict !== 'queued' || !place) return line;
  if (place.kind === 'unlisted') {
    // Partly read, the queue may list it where Lo can't see: GitHub's place stands.
    if (place.partial) return line;
    return { ...line, kind: 'waiting', verdict: 'Left merge queue', detail: 'Checking…' };
  }
  if (place.state === 'UNMERGEABLE') {
    const names = place.failed.map((check) => check.name);
    return {
      ...line,
      kind: 'blocked',
      verdict: 'Leaving merge queue',
      detail: names.length > 0 ? `${listed(names)} failed` : undefined,
    };
  }
  const merges =
    place.timeToMerge === null ? undefined : `merges in ${about(place.timeToMerge * 1000)}`;
  const said = [line.detail, merges].filter((part) => part !== undefined);
  return {
    ...line,
    verdict: `Queued, ${ordinal(place.position)}`,
    detail: said.length > 0 ? said.join(' · ') : undefined,
  };
}

/** What a merge takes to its branch, and whose it is: the revision, and the account's login. */
export interface Goes {
  readonly revision?: string | undefined;
  readonly login?: string | undefined;
}

/** What goes where, and as whom, round its branch: "r5 into" and "as mira-chen". */
export function goesInto({ revision, login }: Goes): Pick<PanelHead, 'before' | 'after'> {
  return {
    before: revision === undefined ? 'Into' : `${revision} into`,
    after: login === undefined ? undefined : `as ${login}`,
  };
}

/** A press that's held, for what it does once Lo has checked it. */
export interface HeldPress {
  readonly kind: WriteKind;
  readonly base: string;
  /** Whether it approves first, and whether that's all it does. */
  readonly approves: 'first' | 'alone' | undefined;
}

/** What `press` does once Lo has checked it, round its branch, as {@link goesInto} says. */
export function thenGoes(
  { kind, base, approves }: HeldPress,
  { revision, login }: Goes,
): Pick<PanelHead, 'before' | 'branch' | 'after'> {
  const what = revision ?? 'it';
  const after = login === undefined ? undefined : `as ${login}`;
  if (approves === 'alone') return { before: `Then approves ${what}`, branch: undefined, after };
  const then = approves === 'first' ? 'Then approves and' : 'Then';
  switch (kind) {
    case 'merge':
    case 'override':
      return { before: `${then} merges ${what} into`, branch: base, after };
    case 'enqueue':
      return { before: `${then} adds ${what} to the merge queue for`, branch: base, after };
    case 'autoMerge':
    case 'whenReady':
      return { before: `${then} turns on auto-merge into`, branch: base, after };
    case 'autoMergeOff':
      return { before: `${then} turns off auto-merge into`, branch: base, after };
    default:
      kind satisfies never;
      return { before: undefined, branch: base, after };
  }
}

/** The merge panel's head for `state`, whose merge takes what `goes` says. */
export function panelHead(state: MergeState, goes: Goes = {}): PanelHead {
  const line = knownLine(state);
  const head = { kind: line.kind, verdict: line.verdict };
  if (state.verdict === 'queued') {
    return { ...head, before: 'In the merge queue for', branch: state.base, after: undefined };
  }
  if (line.kind === 'auto' && state.autoMerge) {
    const { method, by } = state.autoMerge;
    // "Squash · turned on by rozed-bot", after "auto-merge is on" where the verdict doesn't say that.
    const said = [
      state.verdict === 'blocked' ? line.detail : undefined,
      method === null ? undefined : methodLabel(method).toLowerCase(),
      by === null ? undefined : `turned on by ${by}`,
    ].filter((part) => part !== undefined);
    const after = said.length > 0 ? capitalized(said.join(' · ')) : undefined;
    return { ...head, before: undefined, branch: undefined, after };
  }
  return { ...head, ...goesInto(goes), branch: state.base };
}

/** What a pull request that's ready has behind it: "Approved by jun-park · 5 checks passed". */
export function passedLine(state: MergeState): string | undefined {
  if (state.verdict !== 'ready') return undefined;
  const said = [
    state.approvedBy.length > 0 ? `approved by ${listed(state.approvedBy)}` : undefined,
    state.checks.total > 0 ? `${counted(state.checks.passed, 'check')} passed` : undefined,
  ].filter((part) => part !== undefined);
  return said.length > 0 ? capitalized(said.join(' · ')) : undefined;
}

/** A check under a reason, with its run linked when it has one. */
function subOf(check: Check, index: number, failed: boolean): RowSub {
  return {
    key: `${index}`,
    name: check.name,
    note: failed ? 'failed' : undefined,
    tone: failed ? 'fail' : 'quiet',
    link: check.url === null ? undefined : { label: IN_BROWSER, url: check.url },
  };
}

/**
 * What the review a pull request still needs says: "1 more approval, and 1 from a code owner: @a."
 * With no code owner asked, `base`'s rule is named: GitHub asks nobody when the only code owner is
 * the pull request's author, and drops its request once a code owner approved.
 */
function approvalsDetail(
  { more, codeOwners, codeOwnerRule }: Extract<Blocker, { kind: 'approvals' }>,
  base: string,
): string | undefined {
  const names = listed(codeOwners.map(reviewerName));
  if (more > 0 && codeOwners.length > 0) {
    return `${counted(more, 'more approval')}, and 1 from a code owner: ${names}.`;
  }
  if (codeOwners.length > 0) return `1 approval from a code owner: ${names}.`;
  const rule = `${base} requires a code owner’s approval.`;
  if (more > 0) {
    return codeOwnerRule
      ? `${counted(more, 'more approval')}. ${rule}`
      : `${counted(more, 'more approval')}.`;
  }
  return codeOwnerRule ? rule : undefined;
}

/** "1 required check", "2 required checks". */
function required(count: number): string {
  return `${count} required ${count === 1 ? 'check' : 'checks'}`;
}

/** The row for a group of checks. */
function checksRow(group: CheckGroup, checks: readonly Check[]): Row {
  const count = checks.length;
  const failed = group === 'failed';
  const subs = checks.map((check, index) => subOf(check, index, failed));
  const base = {
    key: `checks-${group}`,
    subs,
    link: undefined,
    detail: undefined,
    nextThread: false,
    inTheWay: true,
  };
  switch (group) {
    case 'failed':
      return { ...base, kind: 'fail', glyph: 'failed', title: `${required(count)} failed` };
    case 'notReported':
      return {
        ...base,
        kind: 'fail',
        glyph: 'pending',
        title: `${required(count)} ${count === 1 ? 'hasn’t' : 'haven’t'} started`,
      };
    case 'awaiting':
      return {
        ...base,
        kind: 'wait',
        glyph: 'pending',
        title: `${counted(count, 'check')} waiting for deployment approval`,
      };
    case 'running':
      return {
        ...base,
        kind: 'wait',
        glyph: 'running',
        title: `${counted(count, 'check')} running`,
      };
    case 'yet':
      return {
        ...base,
        kind: 'wait',
        glyph: 'pending',
        title: `${counted(count, 'check')} yet to report`,
      };
    default:
      group satisfies never;
      return { ...base, kind: 'wait', glyph: 'pending', title: 'Checks' };
  }
}

/** "2 unresolved threads", or "100+ unresolved threads" for a count cut short. */
function threads(blocker: Extract<Blocker, { kind: 'conversations' }>): string {
  const { unresolved, cutShort } = blocker;
  return `${unresolved}${cutShort ? '+' : ''} unresolved ${unresolved === 1 && !cutShort ? 'thread' : 'threads'}`;
}

/** The row for a reason that isn't a check. */
function reasonRow(
  blocker: Exclude<Blocker, { kind: 'check' | 'notReported' }>,
  base: string,
): Row {
  const row = {
    key: reasonKey(blocker),
    subs: [],
    link: undefined,
    detail: undefined,
    nextThread: false,
    inTheWay: true,
  };
  switch (blocker.kind) {
    case 'merged':
      return { ...row, kind: 'info', glyph: 'ok', title: 'Already merged' };
    case 'closed':
      return { ...row, kind: 'info', glyph: 'failed', title: 'Closed' };
    case 'draft':
      return { ...row, kind: 'fail', glyph: 'draft', title: 'Draft pull request' };
    case 'conflicts':
      return { ...row, kind: 'fail', glyph: 'conflict', title: `Conflicts with ${base}` };
    case 'outOfDate':
      return { ...row, kind: 'fail', glyph: 'behind', title: `Out of date with ${base}` };
    case 'changesRequested':
      return {
        ...row,
        kind: 'fail',
        glyph: 'review',
        title: 'Changes requested',
        detail: blocker.by.length > 0 ? `By ${listed(blocker.by)}.` : undefined,
      };
    case 'approvals':
      return {
        ...row,
        kind: 'wait',
        glyph: 'review',
        title: 'Review required',
        detail: approvalsDetail(blocker, base),
      };
    case 'conversations':
      return {
        ...row,
        kind: 'fail',
        glyph: 'conversation',
        title: threads(blocker),
        nextThread: true,
      };
    case 'rule':
      return {
        ...row,
        kind: blocker.waiting ? 'wait' : 'fail',
        glyph: 'rule',
        title: blocker.description,
        link: blocker.url === null ? undefined : { label: ON_GITHUB, url: blocker.url },
      };
    case 'checkingMergeability':
      return { ...row, kind: 'wait', glyph: 'running', title: 'Checking for conflicts…' };
    case 'unexplained':
      return {
        ...row,
        kind: 'fail',
        glyph: 'unknown',
        title: 'Blocked by GitHub',
        link: { label: ON_GITHUB, url: blocker.url },
      };
    default:
      blocker satisfies never;
      return { ...row, kind: 'fail', glyph: 'unknown', title: 'Blocked' };
  }
}

/** What a rule Lo doesn't check on `base` requires, in a few words. */
function uncheckedTitle(rule: Unchecked, base: string): string {
  switch (rule.kind) {
    case 'signatures':
      return 'Commits must be signed';
    case 'deployments':
      return 'Deployments must succeed';
    case 'locked':
      return `${base} is locked`;
    case 'codeScanning':
      return 'Code scanning must report';
    case 'workflows':
      return 'Workflows must pass';
    case 'reviewersByFile':
      return 'Some files need reviewers of their own';
    case 'copilotApproval':
      return 'Copilot’s changes need 1 more approval';
    case 'other':
      return `Another rule on ${base}`;
    default:
      rule satisfies never;
      return `Another rule on ${base}`;
  }
}

/** A row of the panel's that says something to know, not a reason it can't merge. */
function infoRow(row: Pick<Row, 'key' | 'title' | 'detail' | 'link'>): Row {
  return {
    ...row,
    kind: 'info',
    glyph: 'unknown',
    subs: [],
    nextThread: false,
    inTheWay: false,
  };
}

/** Whether a pull request that sits at `place` merges from here, with the commits it holds. */
function takesCommits(place: Placement | null): boolean {
  switch (place?.kind) {
    case undefined:
    case 'convert':
    case 'refused':
    case 'unread':
      return false;
    case 'alone':
    case 'stack':
    case 'chain':
      return true;
    default:
      place satisfies never;
      return false;
  }
}

/**
 * The merge panel's rows for `state`: a row for each reason it can't merge, in `blockers`' order,
 * the checks of a state together, each a sub-row with its run; then what may be missing, as rules
 * Lo doesn't check, a read GitHub left part of out, a block not all of whose rules are shown, or
 * another pull request whose commits it may take;
 * and, at `now`, when it was read when it may be out of date. `who` names the account and repo.
 */
export function rowsOf(state: MergeState, now: number = Date.now(), who: Who = SOMEONE): Row[] {
  const rows: Row[] = [];
  if (state.verdict === 'merged' || state.verdict === 'closed') return rows;
  const checks = checksOf(state.blockers);
  for (const blocker of reasons(state.blockers)) {
    if (blocker.kind === 'check' || blocker.kind === 'notReported') {
      const group = groupOf(blocker);
      rows.push(checksRow(group, checks.get(group) ?? []));
    } else {
      rows.push(reasonRow(blocker, state.base));
    }
  }
  if (state.verdict === 'ready' && state.action.kind === 'notPossible') {
    const { reason } = state.action;
    const rule = {
      kind: 'fail',
      glyph: 'rule',
      link: undefined,
      subs: [],
      nextThread: false,
      inTheWay: true,
    } as const;
    if (reason === 'noPermission') {
      rows.push({
        ...rule,
        key: 'noPermission',
        title: `${who.login} can’t merge into ${state.base}`,
        detail: 'Merging requires write access.',
      });
    } else if (reason === 'noMethod') {
      rows.push({
        ...rule,
        key: 'noMethod',
        title: `${who.repo} allows no merge method`,
        detail: undefined,
      });
    }
  }
  // Rules Lo doesn't check may be why GitHub says no; once it says yes, they're met.
  if (state.verdict !== 'ready' && state.verdict !== 'queued') {
    for (const [index, rule] of state.unchecked.entries()) {
      rows.push({
        ...infoRow({
          key: `unchecked-${index}`,
          title: uncheckedTitle(rule, state.base),
          detail: 'Not checked.',
          link: undefined,
        }),
        glyph: 'rule',
      });
    }
  }
  if (state.incomplete === 'checksCutShort') {
    rows.push(
      infoRow({
        key: 'incomplete',
        title: 'Over 1,000 checks',
        detail: 'The first 1,000 are shown.',
        link: { label: ON_GITHUB, url: state.url },
      }),
    );
  } else if (state.incomplete === 'readAgain') {
    // It's read again.
    rows.push(
      infoRow({ key: 'incomplete', title: 'Checking…', detail: undefined, link: undefined }),
    );
  } else if (state.partial) {
    rows.push(
      infoRow({
        key: 'partial',
        title: 'Some rules aren’t shown',
        detail: undefined,
        link: { label: ON_GITHUB, url: state.url },
      }),
    );
  }
  if (state.commits === 'unread' && takesCommits(state.place)) {
    rows.push(
      infoRow({
        key: 'commits',
        title: 'May include commits from other open pull requests Lo couldn’t read',
        detail: undefined,
        link: undefined,
      }),
    );
  }
  const old = staleness(state, now);
  if (old) {
    rows.push(
      infoRow({ key: 'stale', title: `Checked ${old.ago}`, detail: old.why, link: undefined }),
    );
  }
  return rows;
}

/** The page a row opens with `gx`: its own link, else its first check's run. */
export function rowPage(row: Row): string | undefined {
  return row.link?.url ?? row.subs.find((sub) => sub.link !== undefined)?.link?.url;
}

/** What the method control's note says of the methods the repository doesn't allow, if any. */
export function methodNote(state: MergeState): string | undefined {
  const { methods, signedCommits } = state;
  const off = [
    methods.merge ? undefined : 'Merge commit',
    methods.squash ? undefined : 'Squash',
    methods.rebase ? undefined : 'Rebase',
  ].filter((name) => name !== undefined);
  const said: string[] = [];
  if (off.length > 0)
    said.push(`${listed(off)} ${off.length === 1 ? 'is' : 'are'} off in this repo.`);
  if (methods.rebase && signedCommits) {
    said.push(`${state.base} requires signed commits, so Rebase is off.`);
  }
  return said.length > 0 ? said.join(' ') : undefined;
}

/**
 * The methods to choose from for what's `asked` of the panel, in GitHub's order: none where a merge
 * queue's settings choose, or it can't go, or nothing follows its approval from Lo.
 */
export function methodsOf(state: MergeState, asked: Asked): readonly Method[] {
  const { action, methods, offers } = state;
  if (asked === 'merge') return action.kind === 'merge' ? action.methods : [];
  if (asked !== 'override' && state.queue.required) return [];
  if (asked === 'ship' && knownIn(offers.ship)?.approval?.alone !== false) return [];
  const allowed: [Method, boolean][] = [
    ['MERGE', methods.merge],
    ['SQUASH', methods.squash],
    ['REBASE', methods.rebase && !state.signedCommits],
  ];
  return allowed.filter(([, on]) => on).map(([method]) => method);
}

/**
 * The method the panel shows for what's `asked` of it: the one chosen there, if still allowed, else
 * the one picked first. Into a merge queue, the queue's own, which merges it whatever was picked, or
 * none when the account may not read it.
 */
export function shownMethod(
  state: MergeState,
  chosen: Method | undefined,
  asked: Asked,
): Method | undefined {
  if (chosen !== undefined && methodsOf(state, asked).includes(chosen)) return chosen;
  const { action } = state;
  if (asked === 'merge' && action.kind !== 'notPossible') return action.method ?? undefined;
  if (asked !== 'override' && state.queue.required) return state.queue.method ?? undefined;
  return knownIn(state.offers[asked])?.method ?? state.picked ?? undefined;
}

/** The plan `offering` has to confirm, if it has one. */
export function offerIn(offering: Offering): Offer | undefined {
  return offering.kind === 'goes' ? offering.offer : undefined;
}

/** What `offering` names: its plan, or what's known of it while Lo still reads the rest it takes. */
export function knownIn(offering: Offering): Omit<Offer, 'key'> | undefined {
  return offering.kind === 'reading' ? offering.alone : offerIn(offering);
}

/**
 * Whether a squash's title and message, as the reader types them, go with what's `asked` of the panel,
 * with the method `chosen` there: only straight in. Auto-merge takes GitHub's own text, and a stack's
 * layers each keep theirs.
 */
export function takesText(state: MergeState, chosen: Method | undefined, asked: Asked): boolean {
  const offer = knownIn(state.offers[asked]);
  if (asked === 'autoMerge' || (asked === 'ship' && offer?.kind !== 'merge')) return false;
  if (offer?.together?.kind === 'stack' || methodsOf(state, asked).length === 0) return false;
  return shownMethod(state, chosen, asked) === 'SQUASH';
}

/** The method `step` places on from the one shown, among those to choose from, round. */
export function steppedMethod(
  state: MergeState,
  chosen: Method | undefined,
  asked: Asked,
  step: 1 | -1,
): Method | undefined {
  const methods = methodsOf(state, asked);
  if (methods.length === 0) return undefined;
  const shown = shownMethod(state, chosen, asked);
  const at = shown === undefined ? 0 : methods.indexOf(shown);
  return methods[(at + step + methods.length) % methods.length];
}

/** A number of minutes or hours, as a clock writes it: "05". */
function twoDigits(value: number): string {
  return String(value).padStart(2, '0');
}

/** A clock time as the interface writes it: "14:05". */
function clock(at: number): string {
  const time = new Date(at);
  return `${twoDigits(time.getHours())}:${twoDigits(time.getMinutes())}`;
}

/** Why Lo merges nothing now, whatever the pull request's state, as a dimmed control's reason. */
export function offWords(off: Off, who: Who = SOMEONE): string {
  switch (off.kind) {
    case 'offline':
      return offlineLabel(off.cause);
    case 'paused':
      return `GitHub’s rate limit resets at ${clock(off.until)}`;
    case 'signedOut':
      return `${who.login} is signed out`;
    default:
      off satisfies never;
      return 'Offline';
  }
}

/**
 * What a refusal says: GitHub giving no answer, by its `cause`, as {@link offWords} says it, else
 * main's `text`.
 */
export function refusalText(refusal: {
  readonly text: string;
  readonly cause?: Cause | undefined;
}): string {
  return refusal.cause === undefined
    ? refusal.text
    : offWords({ kind: 'offline', cause: refusal.cause });
}

/** The titles of the reasons in `rows` that `keep` keeps, a line each, as a dimmed control's reason. */
function titlesOf(rows: readonly Row[], keep: (row: Row) => boolean): string {
  return rows
    .filter((row) => row.inTheWay && keep(row))
    .map((row) => row.title)
    .join('\n');
}

/** Why nothing goes from `state` now, whatever it says: Lo is cut off, or GitHub cut its answer short. */
function offOf(state: MergeState, number: number, who: Who): string | undefined {
  if (state.incomplete === 'checksCutShort') return `#${number} has over 1,000 checks`;
  return state.off === null ? undefined : offWords(state.off, who);
}

/**
 * Why the panel can't merge now, or nothing when it can: a dimmed control's reason, in a few words.
 * Blocked, it's the reasons' titles, a line each, which the panel lists.
 */
export function cantMerge(
  state: MergeState,
  number: number,
  who: Who = SOMEONE,
): string | undefined {
  const { action } = state;
  if (action.kind === 'notPossible') {
    switch (action.reason) {
      case 'merged':
        return `#${number} is already merged`;
      case 'closed':
        return `#${number} is closed`;
      case 'queued':
        return `#${number} is already in the merge queue`;
      case 'blocked':
        return titlesOf(rowsOf(state, undefined, who), () => true) || 'Blocked by GitHub';
      case 'noPermission':
        return `${who.login} can’t merge into ${state.base}`;
      case 'noMethod':
        return `${who.repo} allows no merge method`;
      default:
        action.reason satisfies never;
        return 'Blocked by GitHub';
    }
  }
  return offOf(state, number, who);
}

/**
 * What the button that sends a merge says, the same whatever the method: "Merge #264", or "Merge 3
 * layers" for a stack, which join a merge queue together too.
 */
export function confirmLabel({
  kind,
  number,
  together = null,
}: Pick<MergePlan, 'kind' | 'number'> & { readonly together?: Together | null }): string {
  const layers = layersOf(together);
  switch (kind) {
    case 'merge':
      return layers > 1 ? `Merge ${layers} layers` : mergeLabel(number);
    case 'enqueue':
      return layers > 1 ? `Add ${layers} layers to merge queue` : 'Add to merge queue';
    case 'autoMerge':
    case 'whenReady':
      return 'Turn on auto-merge';
    case 'override':
      return 'Bypass rules and merge';
    default:
      kind satisfies never;
      return mergeLabel(number);
  }
}

/**
 * What that button says while what it was pressed for runs: the verb of {@link confirmLabel}, as a
 * progress label.
 */
export function confirmWorking(plan: Pick<MergePlan, 'kind'>): string {
  switch (plan.kind) {
    case 'merge':
    case 'override':
      return 'Merging…';
    case 'enqueue':
      return 'Adding…';
    case 'autoMerge':
    case 'whenReady':
      return 'Turning on…';
    default:
      plan.kind satisfies never;
      return 'Merging…';
  }
}

/** What auto-merge or a merge past the rules names, and the branch it merges into. */
export type Said = Named & { readonly base: string };

/** What `offer` names beyond the merge itself, as main read it, if it's either of those. */
export function saidOf(offer: Pick<Offer, 'named' | 'base'>): Said | undefined {
  return offer.named === null ? undefined : { ...offer.named, base: offer.base };
}

/**
 * What auto-merge waits on, from `state`'s reasons: "it’s approved and e2e (chromium) and
 * typecheck pass". A block not all of whose rules are shown waits on the base branch's rules. With
 * your approval counted (`yours`), it's others' it waits on: "it has 1 more approval".
 */
function waitsFor(state: Said, yours = false): string {
  const parts: string[] = [];
  for (const blocker of state.blockers) {
    if (blocker.kind !== 'approvals') continue;
    const more = Math.max(blocker.more, 1);
    parts.push(yours ? `it has ${counted(more, 'more approval')}` : 'it’s approved');
  }
  const checks = [
    ...new Set(
      state.blockers.flatMap((blocker) =>
        (blocker.kind === 'check' || blocker.kind === 'notReported') &&
        blocker.check.state !== 'failed'
          ? [blocker.check.name]
          : [],
      ),
    ),
  ];
  if (checks.length > 0) parts.push(`${listed(checks)} ${checks.length === 1 ? 'passes' : 'pass'}`);
  if (state.blockers.some((blocker) => blocker.kind === 'checkingMergeability')) {
    parts.push('it has no conflicts');
  }
  if (
    state.partial ||
    state.blockers.some((blocker) => blocker.kind === 'rule' || blocker.kind === 'unexplained')
  ) {
    parts.push(`the other rules for ${state.base} are met`);
  }
  return parts.length > 0 ? listed(parts) : 'nothing blocks it';
}

/**
 * What turning auto-merge on for pull request `number` does: "GitHub merges #4821 into main once e2e
 * (chromium) and typecheck pass.", or on a branch with a merge queue, "#4821 joins the merge queue
 * for main once ci passes."
 */
export function onceLine(plan: Pick<Offer, 'kind' | 'named' | 'base'>, number: number): string {
  const said = saidOf(plan);
  const once = said === undefined ? 'nothing blocks it' : waitsFor(said);
  return plan.kind === 'whenReady'
    ? `#${number} joins the merge queue for ${plan.base} once ${once}.`
    : `GitHub merges #${number} into ${plan.base} once ${once}.`;
}

/**
 * What turning auto-merge on warns of a commit pushed before it merges, if anything. Where you approved
 * the head it goes at (`yours`), it turns off when one comes, while Lo is open, and this says so.
 */
export function pushWarning(
  { afterPush }: Pick<Said, 'afterPush'>,
  yours: boolean,
): string | undefined {
  const off = yours
    ? ' While Lo is open, auto-merge turns off if a commit is pushed after your approval.'
    : '';
  switch (afterPush) {
    case 'keepsApprovals':
      return `A commit pushed before it merges will merge with the same approvals.${off}`;
    case 'noReview':
      return `A commit pushed before it merges will merge without review.${off}`;
    case 'newApproval':
      return undefined;
    default:
      afterPush satisfies never;
      return undefined;
  }
}

/**
 * What a merge past the rules bypasses, a line each: "1 required check failed: test (node 20)".
 * It merges straight in, so past a merge queue too.
 */
export function skipsOf(state: Said): string[] {
  const lines: string[] = [];
  if (state.queue.required) lines.push(`The merge queue for ${state.base}`);
  const checks = checksOf(state.blockers);
  for (const blocker of reasons(state.blockers)) {
    switch (blocker.kind) {
      case 'check':
      case 'notReported': {
        const group = groupOf(blocker);
        const names = listed((checks.get(group) ?? []).map((check) => check.name));
        lines.push(`${checksRow(group, checks.get(group) ?? []).title}: ${names}`);
        break;
      }
      case 'approvals': {
        const owners = listed(blocker.codeOwners.map(reviewerName));
        if (blocker.more > 0 && blocker.codeOwners.length > 0) {
          lines.push(
            `${counted(blocker.more, 'more approval')}, and 1 from a code owner: ${owners}`,
          );
        } else if (blocker.more > 0) {
          lines.push(counted(blocker.more, 'more approval'));
        } else if (blocker.codeOwners.length > 0) {
          lines.push(`1 approval from a code owner: ${owners}`);
        } else {
          lines.push('Review required');
        }
        break;
      }
      case 'changesRequested':
        lines.push(
          blocker.by.length > 0
            ? `Changes requested by ${listed(blocker.by)}`
            : 'Changes requested',
        );
        break;
      case 'conversations':
        lines.push(threads(blocker));
        break;
      case 'outOfDate':
        lines.push(`Out of date with ${state.base}`);
        break;
      case 'rule':
        lines.push(blocker.description);
        break;
      case 'unexplained':
        lines.push('Blocked by GitHub');
        break;
      // Not rules: GitHub still checks these, and bypasses no rule for them.
      case 'merged':
      case 'closed':
      case 'draft':
      case 'conflicts':
      case 'checkingMergeability':
        break;
      default:
        blocker satisfies never;
    }
  }
  for (const rule of state.unchecked) lines.push(uncheckedTitle(rule, state.base));
  if (state.partial) lines.push('Some rules aren’t shown');
  return lines;
}

/** Why `a` in the panel can't turn auto-merge on or off now, or nothing when it can. */
export function cantAutoMerge(
  state: MergeState,
  number: number,
  who: Who = SOMEONE,
): string | undefined {
  const { auto } = state;
  if (auto.kind === 'where') return auto.why;
  if (auto.kind === 'notPossible') {
    switch (auto.reason) {
      case 'merged':
        return `#${number} is already merged`;
      case 'closed':
        return `#${number} is closed`;
      case 'queued':
        return `#${number} is already in the merge queue`;
      case 'ready':
        return `#${number} can merge now`;
      case 'blocked':
        // What waiting won't clear.
        return (
          titlesOf(rowsOf(state, undefined, who), (row) => row.kind === 'fail') ||
          'Blocked by GitHub'
        );
      case 'noPermission':
        return `${who.login} can’t add to the merge queue`;
      case 'notAllowed':
        return `${who.repo} doesn’t allow auto-merge, or ${who.login} can’t merge`;
      case 'cantTurnOff':
        return `${who.login} can’t turn off auto-merge`;
      case 'noMethod':
        return `${who.repo} allows no merge method`;
      default:
        auto.reason satisfies never;
        return 'Blocked by GitHub';
    }
  }
  // Turning it off takes no checks.
  if (auto.kind === 'off') return state.off === null ? undefined : offWords(state.off, who);
  return offOf(state, number, who);
}

/** Why the panel can't merge past the rules now, or nothing when it can. */
export function cantOverride(
  state: MergeState,
  number: number,
  who: Who = SOMEONE,
): string | undefined {
  const { override } = state;
  if (override.kind === 'where') return override.why;
  if (override.kind === 'notPossible') {
    switch (override.reason) {
      case 'merged':
        return `#${number} is already merged`;
      case 'closed':
        return `#${number} is closed`;
      case 'queued':
        return `#${number} is already in the merge queue`;
      case 'nothingToSkip':
        return `No rule blocks #${number}`;
      case 'noPermission':
        return `${who.login} can’t bypass rules for ${state.base}`;
      case 'draft':
        return 'Draft pull requests can’t merge';
      case 'conflicts':
        return `#${number} conflicts with ${state.base}`;
      case 'stackLayer':
        return 'Only a GitHub stack’s bottom layer can bypass rules';
      case 'noMethod':
        return `${who.repo} allows no merge method`;
      default:
        override.reason satisfies never;
        return 'Blocked by GitHub';
    }
  }
  return offOf(state, number, who);
}

/**
 * Whether there's nothing of yours to approve in `state`: it's your own pull request, or you've
 * approved the revision on screen. Merging it is all that's left.
 */
export function nothingToApprove({ ship }: MergeState): boolean {
  return ship.kind === 'notPossible' && (ship.reason === 'own' || ship.reason === 'approved');
}

/** Whether you've approved `head`, as far as Lo knows. */
export function youApproved({ yours }: Pick<MergeState, 'yours'>, head: string): boolean {
  return yours?.event === 'APPROVE' && yours.on === head;
}

/** Whether your approval is what `state` is missing, and approving would let a merge follow. */
export function wantsYours({ ship, blockers }: MergeState): boolean {
  return (
    ship.kind === 'ship' &&
    blockers.some(({ kind }) => kind === 'approvals' || kind === 'changesRequested')
  );
}

/** Why the panel can't approve and merge now, or nothing when it can, or Lo is still finding out. */
export function cantShip(
  state: MergeState,
  number: number,
  who: Who = SOMEONE,
): string | undefined {
  const { ship } = state;
  if (ship.kind === 'where') return ship.why;
  if (ship.kind === 'notPossible') {
    switch (ship.reason) {
      case 'merged':
        return `#${number} is already merged`;
      case 'closed':
        return `#${number} is closed`;
      case 'draft':
        return 'Draft pull requests can’t merge';
      case 'own':
        return 'Authors can’t approve their own pull request';
      case 'approved':
        return `${who.login} already approved #${number}`;
      case 'cantApprove':
        return `${who.login} can’t approve #${number}`;
      case 'elsewhere':
        return 'Your pending review is on another revision';
      case 'unread':
        // It's read again, unless reading again can't help.
        if (state.incomplete === 'checksCutShort') return `#${number} has over 1,000 checks`;
        break;
      case 'blocked':
        // What neither your approval nor waiting clears.
        return (
          titlesOf(rowsOf(state, undefined, who), (row) => row.kind === 'fail') ||
          'Blocked by GitHub'
        );
      case 'noAutoMerge':
        return `${who.repo} doesn’t allow auto-merge, or ${who.login} can’t merge`;
      case 'noPermission':
        return `${who.login} can’t merge into ${state.base}`;
      case 'noMethod':
        return `${who.repo} allows no merge method`;
      default:
        ship.reason satisfies never;
        return 'Blocked by GitHub';
    }
  }
  return state.off === null ? undefined : offWords(state.off, who);
}

/** What the panel and the header say while GitHub takes your approval. */
export const APPROVING = 'Approving…';

/** What the button that approves first says: "Approve and merge", or only "Approve" where that's all it does. */
export function shipLabel(approval: Approval | undefined): string {
  return approval?.alone === true ? 'Approve' : 'Approve and merge';
}

/**
 * What the merge panel's main button says of a pull request that sits as `placement` says, while it
 * can't merge or Lo is still finding out what would merge with it, as {@link confirmLabel} says it.
 */
export function panelLabel(
  placement: Placement | undefined,
  queued: boolean,
  number: number,
): string {
  const layers = placement?.kind === 'stack' ? placement.below.length + 1 : 1;
  if (queued) return layers > 1 ? `Add ${layers} layers to merge queue` : 'Add to merge queue';
  return layers > 1 ? `Merge ${layers} layers` : mergeLabel(number);
}

/** A step of a merge that takes more than one, in words. */
export interface MergeStep {
  readonly key: string;
  readonly title: string;
  /** The branch the title names, which it draws as a branch. */
  readonly branch: string;
  readonly detail: string | undefined;
}

/**
 * What a chain's merge says of its base branch moves, each a step: "Move #4818 onto main.",
 * then the merge, then "Move #4819 onto main.", each layer on it marked "Needs a rebase." when the
 * merge leaves its commits out of the base, as a squash or a rebase does; nothing where the method
 * isn't known, as into a merge queue whose method Lo can't read. After a merge commit, which lands
 * them, the layers on it it doesn't move aren't listed.
 */
export function chainSteps(
  plan: Pick<MergePlan, 'number' | 'base' | 'method'>,
  together: Extract<Together, { kind: 'chain' }>,
): MergeStep[] {
  const steps: MergeStep[] = [];
  const known = plan.method !== null;
  const needsRebase = plan.method === 'MERGE' ? [] : together.needsRebase;
  if (together.before) {
    steps.push({
      key: 'before',
      title: `Move #${together.before.pr} onto ${together.before.to}.`,
      branch: together.before.to,
      detail: `From ${together.before.from}.`,
    });
  }
  steps.push({
    key: 'merge',
    title: `Merge #${plan.number} into ${plan.base}.`,
    branch: plan.base,
    detail: undefined,
  });
  for (const move of together.after) {
    const rebased = known && needsRebase.includes(move.pr);
    steps.push({
      key: `after-${move.pr}`,
      title: `Move #${move.pr} onto ${move.to}.`,
      branch: move.to,
      detail: rebased ? `From ${move.from}. Needs a rebase.` : `From ${move.from}.`,
    });
  }
  for (const pr of needsRebase) {
    if (together.after.some((move) => move.pr === pr)) continue;
    steps.push({
      key: `rebase-${pr}`,
      title: `#${pr} stays on ${plan.base}.`,
      branch: plan.base,
      detail: known ? 'Needs a rebase.' : undefined,
    });
  }
  return steps;
}

/** What goes with your approval: "Your summary and 2 pending comments go with it." */
function withApproval({ comments, summary }: Approval): string | undefined {
  const pending = comments === null || comments === 0 ? 0 : comments;
  if (pending === 0) return summary ? 'Your summary goes with it.' : undefined;
  const said = counted(pending, 'pending comment');
  if (summary) return `Your summary and ${said} go with it.`;
  return `${said} ${pending === 1 ? 'goes' : 'go'} with it.`;
}

/** What approves first, as a step: "Approve r5." */
export function approveTitle(revision: string, again = false): string {
  return `Approve ${revision}${again ? ' again' : ''}.`;
}

/** What follows an approval, as a step, but what it waits for: "Merge #4821 into main". */
function followTitle(kind: PlanKind, number: number, base: string): string {
  return kind === 'enqueue' || kind === 'whenReady'
    ? `Add #${number} to the merge queue for ${base}`
    : `Merge #${number} into ${base}`;
}

/** What follows an approval, as a step: "Merge #4821 into main." */
export function followStep(kind: PlanKind, number: number, base: string): MergeStep {
  return {
    key: 'merge',
    title: `${followTitle(kind, number, base)}.`,
    branch: base,
    detail: undefined,
  };
}

/**
 * What `offer`, which approves first, does with pull request `number`, a step each: "Approve r5.",
 * with what goes with that, then what follows, "Merge #4821 into main once ci passes.", or a chain's
 * moves around its merge. Where nothing follows from Lo, the next step is GitHub's, and says why.
 */
export function shipSteps(
  offer: Pick<Offer, 'kind' | 'method' | 'base' | 'named' | 'together' | 'approval'>,
  number: number,
  revision: string,
): MergeStep[] {
  const { kind, method, base, together, approval } = offer;
  const steps: MergeStep[] = [];
  if (approval) {
    steps.push({
      key: 'approve',
      title: approveTitle(revision, approval.again),
      branch: '',
      detail: withApproval(approval),
    });
  }
  if (together?.kind === 'chain')
    return [...steps, ...chainSteps({ number, base, method }, together)];
  const said = saidOf(offer);
  const once = said === undefined ? undefined : waitsFor(said, true);
  const follows = followStep(kind, number, base);
  if (approval?.alone) {
    const waits = said !== undefined && said.blockers.length > 0;
    return [
      ...steps,
      {
        ...follows,
        ...(waits && { title: `${followTitle(kind, number, base)} once ${once}.` }),
        // In the queue already, it's merged from there.
        ...(kind === 'enqueue' && { title: followStep('merge', number, base).title }),
        detail: kind === 'enqueue' ? 'It’s in the merge queue.' : 'Auto-merge is on.',
      },
    ];
  }
  if (once === undefined) return [...steps, follows];
  return [...steps, { ...follows, title: `${followTitle(kind, number, base)} once ${once}.` }];
}

/** What approving and merging `offer` warns of a commit pushed before it merges, if anything. */
export function shipWarning(offer: Pick<Offer, 'named' | 'base' | 'approval'>): string | undefined {
  const said = saidOf(offer);
  return said && offer.approval?.alone === false ? pushWarning(said, true) : undefined;
}

/**
 * Where a GitHub stack's layer stands, as it merges: "Approved · checks passed". Nothing
 * before the stack's layers were read.
 */
export function layerLine(layer: Pick<StackLayer, 'review' | 'checks'>): string | undefined {
  const said: string[] = [];
  switch (layer.review) {
    case 'approved':
      said.push('Approved');
      break;
    case 'changesRequested':
      said.push('Changes requested');
      break;
    case 'youRequestedChanges':
      said.push('You requested changes');
      break;
    case 'reviewRequired':
      said.push('Review required');
      break;
    case null:
      break;
    default:
      layer.review satisfies never;
  }
  switch (layer.checks) {
    case 'passing':
      said.push('checks passed');
      break;
    case 'running':
      said.push('checks running');
      break;
    case 'failing':
      said.push('checks failed');
      break;
    case null:
      break;
    default:
      layer.checks satisfies never;
  }
  const [first, ...rest] = said;
  if (first === undefined) return undefined;
  return [first.charAt(0).toUpperCase() + first.slice(1), ...rest].join(' · ');
}

/** What stands where the method control would for a merge queue: its settings choose it. */
export function queueLine(method: Method | null): string {
  return method === null
    ? 'Method set by the merge queue'
    : `${methodLabel(method)}, set by the merge queue`;
}

/**
 * What a merge's result says once it's done, in a toast: "Merged #4821", "Merged 3 layers", "Added
 * #4821 to merge queue", or with your approval first, "Approved and merged #4821". For a chain, once
 * it has moved the layers on it, and where they moved for those the reader had moved after: "Moved
 * #4822 onto main". Nothing before then.
 */
export function doneLine(job: JobView): string | undefined {
  const { together, number, already } = job;
  const approved = job.approval === 'done';
  const merged = approved ? 'Approved and merged' : 'Merged';
  if (together?.kind === 'chain') {
    return together.phase === 'done' ? (together.text ?? `${merged} #${number}`) : undefined;
  }
  const what = together?.kind === 'stack' ? `${together.layers.length} layers` : `#${number}`;
  switch (job.state.kind) {
    case 'merged':
      return `${merged} ${what}`;
    case 'enqueued':
      if (approved) return `Approved #${number}${already ? '' : ' and added it to merge queue'}`;
      return `Added ${what} to merge queue`;
    case 'autoMergeOn':
      if (approved) return `Approved #${number}${already ? '' : ' and turned on auto-merge'}`;
      return `Turned on auto-merge for #${number}`;
    case 'autoMergeOff':
      return `Turned off auto-merge for #${job.number}`;
    case 'checking':
    case 'notSent':
    case 'sending':
    case 'pending':
    case 'refused':
    case 'unknown':
      return undefined;
    default:
      job.state satisfies never;
      return undefined;
  }
}

/** The layers that `job`, a chain's merge that landed, stopped without moving onto its base branch. */
export function leftLayers(job: JobView) {
  const { state, together } = job;
  if (state.kind !== 'merged' || together?.kind !== 'chain' || together.phase !== 'stopped') {
    return [];
  }
  return together.moves.filter(
    ({ before, status }) => !before && status !== 'done' && status !== 'unchanged',
  );
}

/** The pull request above the one `job` merged, if it merged and has one: what's next. */
export function nextOf({ state, together }: JobView): number | undefined {
  if (state.kind !== 'merged') return undefined;
  switch (together?.kind) {
    case undefined:
      return undefined;
    case 'stack':
      return together.above[0];
    case 'chain':
      return together.moves.find(({ before }) => !before)?.move.pr ?? together.needsRebase[0];
    default:
      together satisfies never;
      return undefined;
  }
}

/** The button that moves the layers `job` left where they were: "Move #4822", "Move 2 layers". */
export function moveLabel(job: JobView): string {
  const left = leftLayers(job);
  return left.length === 1 ? `Move #${left[0]?.move.pr}` : `Move ${left.length} layers`;
}

/** Whether what `job` approves first was refused, so nothing of it went. */
export function approvalFailed({ approval, state }: Pick<JobView, 'approval' | 'state'>): boolean {
  return approval === 'failed' || (approval === 'waits' && state.kind === 'refused');
}

/**
 * What a merge that needs the reader says, as the title of what went wrong: it was refused, or its
 * end isn't confirmed. Nothing for one that doesn't.
 */
export function outcomeTitle(job: JobView): string | undefined {
  const { together, number } = job;
  if (approvalFailed(job)) return `Couldn’t approve #${number}`;
  if (job.approval === 'unknown') return 'Approval not confirmed';
  if (together?.kind === 'chain' && together.phase === 'stopped') {
    if (job.state.kind === 'merged' || job.state.kind === 'enqueued') {
      const left = leftLayers(job);
      const [first] = left;
      // Never sent, as Lo quit before it could be.
      return first && left.every((move) => move.status === 'skipped')
        ? `${numbers(left.map(({ move }) => move.pr))} ${left.length === 1 ? 'wasn’t' : 'weren’t'} moved onto ${first.move.to}`
        : `Couldn’t move the layers above #${job.number}`;
    }
  }
  if (together?.kind === 'stack' && job.state.kind === 'refused' && job.kind === 'merge') {
    const { landed } = together;
    if (landed === null) return 'Merge not confirmed';
    return landed.length > 0
      ? `Merged ${numbers(landed)} only`
      : `Couldn’t merge ${together.layers.length} layers`;
  }
  const auto = job.kind === 'autoMerge' || job.kind === 'whenReady';
  switch (job.state.kind) {
    case 'refused':
      if (job.approval === 'done') return approvedOnly(job);
      if (auto) return 'Couldn’t turn on auto-merge';
      if (job.kind === 'autoMergeOff') return 'Couldn’t turn off auto-merge';
      return job.kind === 'enqueue'
        ? `Couldn’t add #${job.number} to the merge queue`
        : `Couldn’t merge #${job.number}`;
    case 'unknown':
      return auto || job.kind === 'autoMergeOff'
        ? 'Auto-merge not confirmed'
        : 'Merge not confirmed';
    case 'notSent':
      // Taken back, it's what the reader asked for.
      if (job.state.why === '') return undefined;
      return job.approval === 'done' ? approvedOnly(job) : notSentTitle(job);
    case 'checking':
    case 'sending':
    case 'pending':
    case 'merged':
    case 'enqueued':
    case 'autoMergeOn':
    case 'autoMergeOff':
      return undefined;
    default:
      job.state satisfies never;
      return undefined;
  }
}

/** What's said of a press whose approval GitHub took, and what follows it didn't go: "Approved #138, but couldn’t merge it". */
function approvedOnly({ kind, number }: Pick<JobView, 'kind' | 'number'>): string {
  const auto = kind === 'autoMerge' || kind === 'whenReady';
  const rest = kind === 'enqueue' ? 'add it to the merge queue' : 'merge it';
  return `Approved #${number}, but couldn’t ${auto ? 'turn on auto-merge' : rest}`;
}

/** What a press that never went didn't do: "#138 not merged", or first of all "#138 not approved". */
export function notSentTitle({
  kind,
  number,
  approval,
}: Pick<JobView, 'kind' | 'number' | 'approval'>): string {
  if (approval === 'waits') return `#${number} not approved`;
  switch (kind) {
    case 'merge':
    case 'override':
      return `#${number} not merged`;
    case 'enqueue':
      return `#${number} not added to merge queue`;
    case 'autoMerge':
    case 'whenReady':
      return 'Auto-merge not turned on';
    case 'autoMergeOff':
      return 'Auto-merge not turned off';
    default:
      kind satisfies never;
      return `#${number} not merged`;
  }
}

/** What a press is known by once the reader cancelled it. */
type Cancelled = Pick<JobView, 'kind' | 'number' | 'already'>;

/**
 * What a press the reader cancelled was to do, as a title names it: what follows your approval, or
 * that alone where the merge queue or auto-merge has the pull request already.
 */
function cancelledOf({ kind, number, already }: Cancelled): string {
  if (already) return `the approval of #${number}`;
  switch (kind) {
    case 'merge':
    case 'override':
      return `the merge of #${number}`;
    case 'enqueue':
      return `adding #${number} to the merge queue`;
    case 'autoMerge':
    case 'whenReady':
      return `turning on auto-merge for #${number}`;
    case 'autoMergeOff':
      return `turning off auto-merge for #${number}`;
    default:
      kind satisfies never;
      return `the merge of #${number}`;
  }
}

/** What's said of `press`, cancelled before it merged anything: what hadn't left never goes. */
export function cancelledMerge(press: Cancelled): string {
  const { kind, number, already } = press;
  const on = kind === 'autoMerge' || kind === 'whenReady';
  // "Cancelled auto-merge" would say that it had been on.
  return on && !already
    ? `Didn’t turn on auto-merge for #${number}`
    : `Cancelled ${cancelledOf(press)}`;
}

/** Why {@link cancelledMerge} wasn't all of it. */
export const HAD_APPROVED = 'Your approval had already gone.';

/** What stays of a press the reader cancelled: the base branch it had moved `pr` onto, or may have. */
export function stays({ pr, to, sure }: Moved): string {
  return sure ? `#${pr}’s base branch is now ${to}.` : `#${pr}’s base branch move isn’t confirmed.`;
}

/** What's said of `press`, cancelled once all of it had left. */
export function couldntCancel(press: Cancelled): string {
  return `Couldn’t cancel ${cancelledOf(press)}`;
}

/**
 * Whether Lo can look again how a merge went that ended as `state`: nobody can tell of it, and the
 * account that sent it is still there to ask as.
 */
export function canCheck(state: JobState): state is Extract<JobState, { kind: 'unknown' }> {
  return state.kind === 'unknown' && state.why !== 'removed';
}

/** Whether `job` is a press the reader took back before it went. */
export function takenBack({ state }: Pick<JobView, 'state'>): boolean {
  return state.kind === 'notSent' && state.why === '';
}

/**
 * What's said of a merge confirmed before Lo last quit, which GitHub took, while GitHub doesn't
 * answer how it went, as offline; its tab's header says it's still merging.
 */
export function silentTitle(job: JobView): string | undefined {
  const { state } = job;
  return job.earlier === true && state.kind === 'pending' && state.trouble !== null
    ? 'Merge not confirmed'
    : undefined;
}

/** What a chain whose merge isn't confirmed does while Lo is open, as it reads the merge. */
const CHAIN_CHECKS = 'Still checking. The layers above move once it merges.';

/**
 * The reason under {@link outcomeTitle} or {@link silentTitle}, in the core's words, and what GitHub
 * showed since.
 */
export function outcomeDetail(job: JobView): string {
  const said: string[] = [];
  if (job.state.kind === 'pending' && job.state.trouble !== null) said.push(troubleLine());
  if (job.state.kind === 'notSent') said.push(job.state.why);
  if (job.state.kind === 'refused') said.push(refusalText(job.state.refusal));
  if (job.state.kind === 'unknown') {
    said.push(job.state.text);
    if (job.state.shows === 'open') said.push(`#${job.number} is still open.`);
  }
  const { together } = job;
  if (together?.kind === 'chain' && together.text !== null && together.phase === 'stopped') {
    if (!said.includes(together.text)) said.push(together.text);
  }
  if (together?.kind === 'chain' && together.phase === 'waiting' && job.state.kind === 'unknown') {
    said.push(CHAIN_CHECKS);
  }
  return said.filter((part) => part !== '').join(' ');
}

/** Why a merge of a revision that's no longer the pull request's head didn't go. */
export const OUT_OF_DATE = 'This revision is out of date.';

/** What a refusal has behind Details: GitHub's own text, or the rules it named, a line each. */
export function detailsOf(refusal: Refusal): string | undefined {
  if (refusal.details !== undefined && refusal.details !== '') return refusal.details;
  return refusal.rules.length > 0 ? refusal.rules.join('\n') : undefined;
}

/** The reason a merge still at work says when Lo's last question about it got no answer. */
export function troubleLine(): string {
  return 'GitHub didn’t respond.';
}
