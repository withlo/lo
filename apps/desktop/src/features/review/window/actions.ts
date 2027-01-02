// What the review's keys, the header's buttons, the status bar's item and the dialog do: open the
// dialog on the pull request on screen, with what the window already has of it, keep its summary as
// it's typed, with the files attached to it, and submit. Held keys and a second press while one is
// sent submit nothing more, and nothing goes while GitHub can't be reached, a file attached to the
// summary is on its way in or its text holds a placeholder whose upload isn't, or Lo waits to know
// whether a review whose answer was lost was submitted, which "Check again" only looks for. Pressed
// before Lo has read what goes with it, it goes, and main settles whether it can. While it waits for a
// comment in it that Lo looks for, the dialog, opened again, takes it back.
//
// Pressed, the dialog closes and the review goes, whatever happens to its tab: the header says how
// it stands from there, and a toast does wherever that header isn't on screen. What goes is what the
// dialog showed as it was pressed: main says what differs by then. A review that didn't go once the
// window that pressed it had closed is said in a toast as the next one opens.

import { sameLogin } from '@lo/github';
import type { Composer } from '@lo/ui/code';
import { z } from 'zod';

import { IpcError } from '../../../ipc/contract.ts';
import { Answers } from '../../../window/answers.ts';
import {
  announce,
  notify,
  refuse,
  remark,
  onceRoom,
  saidBy,
  sayInBar,
  type NoteMore,
} from '../../../window/commands/notices.tsx';
import { inputsSoFar } from '../../../window/inputs.ts';
import { savesIn } from '../../../window/saving.ts';
import {
  noteWriting,
  type TypedMeanwhile,
  writingBefore,
  type Written,
} from '../../../window/writing.ts';
import { SHOW_COMMENT } from '../../comments/contract.ts';
import {
  type Attachable,
  endUploads,
  isUploading,
  leaveUploads,
  leavingFrom,
  reviewNow,
  reviewUploading,
  type Saved,
  showing,
  takeUploads,
  typingIn,
  uploadsIn,
} from '../../comments/window/shared.ts';
import {
  saysApproval,
  shipIn,
  stopShip,
  yourVerdict,
  type Ship,
} from '../../merge/window/shared.ts';
import { headDrawn, showRevision as shows } from '../../revisions/window/shared.ts';
import {
  activeTab,
  namedIn,
  onActiveTab,
  onPullView,
  openPullOnGithub,
  pullOf,
  runOf,
  sendsOff,
  showTabOf,
  tabHolding,
  tabState,
  type PullTab,
} from '../../tab/window/shared.ts';
import {
  APPROVED,
  HAD_GONE,
  IN_A_LAYER,
  MAY_GO,
  refusedAtOnce,
  reviewEvent,
  SIGN_IN,
  SUBMIT_THERE,
  UPLOADING,
  type KeptReview,
  type ReviewEventRow,
  type ShownComments,
  type Submission,
  type SubmitOutcome,
  type SubmitRefusal,
  type Submitting,
} from '../contract.ts';
import { comments, main } from './main.ts';
import {
  cancelled,
  couldntCancel,
  couldntSubmit,
  headOnScreen,
  held,
  isGoing,
  nextVerdict,
  notConfirmedOn,
  NO_ANSWER,
  OWN,
  ownPull,
  pausedReason,
  pausedUntil,
  pendingComments,
  pendingCount,
  revisionLabel,
  stepOf,
  stillSaid,
  toastOf,
  verdictPast,
  whyOf,
  shipStep,
  type Step,
  type Subject,
} from './model.ts';
import {
  changeDialog,
  kepts,
  missingIn,
  pendings,
  reviewStore,
  revisions,
  reviewsListed,
  sents,
  setSent,
  setSubmitting,
  submitting,
  takeStanding,
  type Dialog,
  type Sent,
  type Wrote,
} from './store.ts';

/** What the dialog is titled: its command's name. */
export const TITLE = 'Submit review';

/** A pull request, as a tab names it. */
type Named = NonNullable<ReturnType<typeof namedIn>>;

function samePull(a: Named, b: Named): boolean {
  const names = ({ owner, repo }: Named) => `${owner}/${repo}`.toLowerCase();
  return a.number === b.number && names(a) === names(b);
}

/**
 * An account's summary on a pull request, as a comment box files are attached to. The pull request's
 * tabs have one between them, so each shows what was typed last, and none saves over another's. It
 * outlives the dialog, so a file still uploading as the dialog closes takes its place in the summary
 * as it stands then, as it does once the tabs have closed, or in the summary of the pull request's
 * next tab.
 */
class SummaryBox implements Attachable {
  readonly id: string;
  /** The view it's written from: the last whose dialog opened on it, while its tab is open. */
  view: string;
  /** The account it's written as: who its view acts as. */
  readonly login: string | undefined;
  readonly pull: Named | undefined;
  /** The summary's editor, while the dialog shows it. */
  composer: Composer | undefined;
  /** Its editor is taking the summary main keeps, which nobody typed. */
  taking = false;
  /** Main has said what it keeps, which is in it. */
  known = false;
  /**
   * The review sent with it whose answer was lost, while Lo looks for it: its verdict, where Lo
   * knows it. It outlives the tab too, so a toast says it once no header does. None where a window is
   * asked to say what Lo finds.
   */
  lost: { readonly event: ReviewEventRow | undefined } | undefined;
  #text = '';
  /** What main kept that went in before what was typed. */
  #given = '';

  constructor(view: string) {
    this.view = view;
    this.pull = namedIn(view);
    this.login = loginOf(view);
    this.id = `lo-summary-${view}`;
  }

  get state(): { readonly text: string } {
    return { text: this.composer?.text ?? this.#text };
  }

  /** What was typed of it, without what main kept. */
  get typed(): string {
    const { text } = this.state;
    return text.startsWith(this.#given) ? text.slice(this.#given.length) : text;
  }

  /** The summary's text, as it was typed, or gone with its review. */
  heard(text: string): void {
    this.#text = text;
  }

  /**
   * Takes `kept`, the summary main says it keeps, before what was typed by then, which it may hold
   * already, as main keeps that after it. The files still on their way into it are this one's now.
   */
  took(kept: string): void {
    this.known = true;
    if (kept === '') return;
    const typedSince = this.state.text;
    const after = `\n\n${typedSince}`;
    let before = `${kept}\n\n`;
    if (typedSince === '') before = kept;
    else if (kept === typedSince) before = '';
    else if (kept.endsWith(after)) before = kept.slice(0, -typedSince.length);
    this.#given = before;
    this.taking = true;
    this.composer?.replace(0, 0, before, false);
    this.taking = false;
    this.#text = before + typedSince;
    takeUploads(this);
  }

  rewrite(text: string): Promise<Saved> | undefined {
    this.#text = text;
    const { dialog } = reviewStore.getState();
    if (!dialog || summaries.get(dialog.view) !== this) return save(this.view, this.login, text);
    typed(text);
    return undefined;
  }

  missed(title: string, why: string, details: string | undefined): void {
    notify(this.pull ? `${title} on #${this.pull.number}` : title, why, { details });
  }
}

/** The login view `view` writes as, if it writes as anyone. */
function loginOf(view: string): string | undefined {
  const acting = pullOf(view)?.acting;
  return acting?.kind === 'account' ? acting.login : undefined;
}

/** Each view's summary. */
const summaries = new Map<string, SummaryBox>();

/**
 * Has view `view`'s summary know whether Lo looks for the review sent with it, which is said as its tab
 * closes unless it's `untold`: a window is asked to say what Lo finds.
 */
function remember(view: string, untold: boolean): void {
  const looks = submitting.get(view) === 'checking' && !untold;
  summaryBox(view).lost = looks ? { event: sents.get(view)?.event } : undefined;
}

/** View `view`'s summary, as a comment box files are attached to: each account has its own. */
export function summaryBox(view: string): SummaryBox {
  const login = loginOf(view);
  const box = summaries.get(view);
  // Signed out for now, the view's account still has its summary.
  if (box && (login === undefined || box.login === login)) return box;
  const left = letGo(view);
  if (left) endUploads(left);
  const pull = namedIn(view);
  const made =
    [...summaries.values()].find(
      (each) => each.login === login && each.pull && pull && samePull(each.pull, pull),
    ) ?? new SummaryBox(view);
  summaries.set(view, made);
  return made;
}

/** View `view` has its summary no longer: what's returned is one no other view has. */
function letGo(view: string): SummaryBox | undefined {
  const box = summaries.get(view);
  summaries.delete(view);
  const other = [...summaries].find(([, each]) => each === box)?.[0];
  if (!box || other === undefined) return box;
  if (box.view === view) box.view = other;
  return undefined;
}

/** Why view `view` can't submit a review at all, or `true`. */
export function canSubmit(view: string): true | string {
  if (pullOf(view)?.acting?.kind !== 'account') return SIGN_IN;
  if (runOf(view)) return IN_A_LAYER;
  return true;
}

/**
 * Why nothing is submitted for view `view` while GitHub gives it no answer, or it isn't read yet as
 * the account its repo was switched to, as {@link sendsOff} says it.
 */
export function offline(view: string): string | undefined {
  return sendsOff(pullOf(view));
}

/** The pull request's tab on screen, if a review can be submitted from it, or why not. */
export function pullOnScreen(): PullTab | string {
  const tab = activeTab();
  if (tab?.kind !== 'pull') return 'Open a pull request first';
  const can = canSubmit(tab.id);
  return can === true ? tab : can;
}

/** Where the pull request on screen can't be approved, why; else its tab. */
export function approvable(): PullTab | string {
  const tab = pullOnScreen();
  if (typeof tab === 'string') return tab;
  const header = pullOf(tab.id)?.header;
  if (header?.state === 'merged') return 'Already merged';
  if (header?.state === 'closed') return 'Already closed';
  return ownPull(header?.author, loginOf(tab.id)) ? OWN : tab;
}

function messageOf(error: unknown): string {
  return error instanceof IpcError || error instanceof Error ? error.message : String(error);
}

/** Marks the header's controls the dialog opens from, by the verdict each opens it on. */
export const OPENER = 'data-review-opens';

/** How many times the dialog has opened. */
let round = 0;

/** The header's control that opens the dialog on `event`, while it's drawn. */
function drawnFor(event: ReviewEventRow): Element | undefined {
  return [...document.querySelectorAll(`[${OPENER}="${event}"]`)].find((each) =>
    each.checkVisibility({ visibilityProperty: true }),
  );
}

/** The header's control that opens the dialog on `event`, or the one that opens it at all. */
function openerOf(event: ReviewEventRow): Element | null {
  return drawnFor(event) ?? drawnFor('COMMENT') ?? null;
}

/**
 * Opens the submit dialog on view `tab`, its verdict `event`: `A` and the header's "Approve…" on
 * Approve, and `⌘⏎`, "Submit review…" and the status item on Comment, so a comment typed in haste
 * never approves. It's there at once, with the summary as it stands, for the revision on screen, or
 * for `on`, the one a review was for that comes `back` as it didn't go, or that it was for as the window
 * went, where it opens `again`. On one that waits to go, or an approve and merge on its way, it shows
 * that.
 */
export function openDialog(
  tab: PullTab,
  event: ReviewEventRow,
  {
    on = shownOn(tab.id),
    back,
    again,
  }: { on?: string | undefined; back?: boolean; again?: boolean } = {},
): void {
  const view = tab.id;
  if (reviewStore.getState().dialog) return;
  const ship = shipOn({ view });
  const waits = submitting.get(view) === 'waiting' ? sents.get(view) : undefined;
  const box = summaryBox(view);
  box.view = view;
  reviewStore.setState({
    dialog: {
      view,
      number: tab.number,
      over: openerOf(event),
      round: (round += 1),
      as: box.login,
      on: ship?.head ?? waits?.on ?? on,
      event: ship ? 'APPROVE' : (waits?.event ?? event),
      text: box.state.text,
      tried: false,
      back,
      again,
      ship: ship?.key,
    },
  });
  readKept(view, true);
}

/** What {@link noteWriting} has the dialog's summary by. */
const SUMMARY = 'summary';

/** Which dialog is open, as the window's page tells the one after it. */
const writtenDialog = z.strictObject({
  view: z.string(),
  event: reviewEvent,
  on: z.string().optional(),
});

/** The dialog that was open as the window's last page went, until it's open again. */
let coming:
  { readonly at: z.output<typeof writtenDialog>; readonly typed: TypedMeanwhile } | undefined;

/**
 * Notes the dialog while it's open, for the window's page to open again if this one goes, as in a crash,
 * and has the one the last page had open again as its pull request is drawn. Returns a function that
 * stops noting it.
 */
export function followDialog(): () => void {
  coming = writingBefore(SUMMARY, writtenDialog);
  return reviewStore.subscribe(({ dialog }) => {
    const at = dialog && { view: dialog.view, event: dialog.event, on: dialog.on };
    noteWriting(SUMMARY, at, true);
  });
}

/** The tab {@link openAgain} opens the dialog on once main has said its summary. */
let waiting: PullTab | undefined;

/**
 * Tab `tab`'s header is drawn: the dialog the last page had open on it opens again, as it was, once main
 * has `said` its summary, for what's typed meanwhile to go after that.
 */
export function openAgain(tab: PullTab, said = summaryBox(tab.id).known): void {
  if (coming?.at.view !== tab.id) return;
  waiting = said ? undefined : tab;
  if (!said || canSubmit(tab.id) !== true) return;
  openDialog(tab, coming.at.event, { on: coming.at.on, again: true });
}

/**
 * The summary of the dialog on view `view` is drawn, as `composer`: it takes focus, with what was typed
 * while it was on its way back after a crash.
 */
export function writeIn(view: string, composer: Written): void {
  if (coming?.at.view === view) coming.typed.goesIn(composer);
  coming = undefined;
  composer.focus();
}

/**
 * The approve and merge the dialog on `view` shows, in place of what it would submit: one whose approval
 * is on its way, or of which something can still be stopped, as main says; and one it has shown, `ship`,
 * for as long as it goes, so that nothing changes under a reader about to cancel it but the button.
 */
export function shipOn({ view, ship }: Pick<Dialog, 'view' | 'ship'>): Ship | undefined {
  const now = shipIn(view);
  if (!now || now.at === 'over' || now.at === 'unapproved') return undefined;
  return now.at === 'approving' || now.stoppable || now.key === ship ? now : undefined;
}

/**
 * The dialog on view `view` shows the approve and merge `ship`, which it can hear of only once it's
 * open: it's about that from here on.
 */
export function showsShip(view: string, ship: string): void {
  if (reviewStore.getState().dialog?.ship !== ship) changeDialog(view, { ship });
}

/**
 * Whether the approve and merge the dialog showed is over. It closes then, on what it last said: the
 * header says how that ended.
 */
export function shipIsOver(): boolean {
  const { dialog } = reviewStore.getState();
  const now = dialog && shipIn(dialog.view);
  return now?.at === 'over' && now.key === dialog?.ship;
}

/**
 * The dialog on view `view` names revision `on`: it's what the review is of from here, and stays on
 * screen while it's read.
 */
export function named(view: string, on: string): void {
  if (reviewStore.getState().dialog?.on === undefined) changeDialog(view, { on });
  main()
    .names({ id: view, on })
    .catch((error: unknown) => {
      console.error("Lo couldn't keep the revision under review on screen:", error);
    });
}

/** What main keeps for the dialog on view `view` of `login`'s, as it last said, for its pull request. */
export function keptOn(view: string, login: string | undefined): KeptReview | undefined {
  const kept = kepts.get(view);
  return kept && login !== undefined && sameLogin(kept.login, login) ? kept : undefined;
}

/**
 * Reads what main keeps for the dialog on view `view`: as the view is first drawn, so the dialog
 * opens with the summary it keeps, and again each time it `opens`, for how submitting stands.
 */
export function readKept(view: string, opens = false): void {
  const stood = submitting.get(view);
  main()
    .dialog({ id: view, opens })
    .then((kept) => {
      // Its tab closed meanwhile.
      if (!tabHolding(view)) return;
      // What main said on its topic meanwhile is newer.
      if (submitting.get(view) === stood) {
        takeStanding(view, { ...kept, state: kept.submitting });
        remember(view, kept.untold);
      }
      // A file on its way into it since its last tab closed changes it: it's read as it opens.
      if (opens || !uploadsIn(kept.summary?.text ?? '')) takeKept(view, kept);
      if (waiting?.id === view) openAgain(waiting, true);
    })
    .catch((error: unknown) => {
      // Why this view can't submit at all: the reason alone, as its control would say it.
      if (error instanceof IpcError && error.code === 'refused') {
        if (reviewStore.getState().dialog?.view !== view) return;
        closeDialog();
        refuse(error.message);
        return;
      }
      console.error("Lo couldn't read the summary it keeps:", error);
    });
}

/**
 * Takes what main keeps for the dialog on view `view`. The summary goes in the first time main says
 * it, and from then on it's this window's to write.
 */
function takeKept(view: string, kept: KeptReview): void {
  kepts.set(view, kept);
  const box = summaryBox(view);
  // What was asked before the view's repo was switched to another account says nothing of this one's.
  if (box.known || box.login === undefined || !sameLogin(kept.login, box.login)) return;
  const typedSince = box.state.text !== '';
  box.took(kept.summary?.text ?? '');
  const { text } = box.state;
  if (typedSince) void box.rewrite(text);
  else if (reviewStore.getState().dialog?.view === view) changeDialog(view, { text });
}

/** The revision on screen in view `view`, the one its diff there draws, once it's known. */
function shownOn(view: string): string | undefined {
  const said = headOnScreen(revisions.get(view)) ?? pullOf(view)?.shown ?? undefined;
  return (headDrawn(view) ?? said)?.toLowerCase();
}

/**
 * What a review from view `view` is of, once its pull request is read: the revision its dialog
 * names, or the one on screen, and what goes with it as the window has it now.
 */
export function subjectOf(view: string): Subject | undefined {
  const pull = pullOf(view);
  const tab = tabHolding(view);
  const { dialog } = reviewStore.getState();
  const on = (dialog?.view === view ? dialog.on : undefined) ?? shownOn(view);
  if (!pull?.header || tab?.kind !== 'pull' || on === undefined) return undefined;
  return {
    repo: tab.repo,
    own: ownPull(pull.header.author, loginOf(view)),
    on,
    pending: pendings.get(view) ?? { kind: 'loading' },
  };
}

/** The summary waiting to be saved, and when it was first typed in since it was last saved. */
let saving:
  | {
      readonly view: string;
      readonly as: string | undefined;
      readonly since: number;
      readonly timer: ReturnType<typeof setTimeout>;
    }
  | undefined;

/** Saves the summary on view `view` of `as`, which wrote it, now. Answers whether main has it. */
async function save(view: string, as: string | undefined, text: string): Promise<Saved> {
  if (as === undefined) return 'failed';
  try {
    await main().draft({ id: view, as, text });
    return 'saved';
  } catch (error) {
    console.error("Lo couldn't save the review's summary:", error);
    return 'failed';
  }
}

/** The summary was typed in: it's saved in a moment ({@link savesIn}). */
export function typed(text: string): void {
  const { dialog } = reviewStore.getState();
  if (!dialog) return;
  const { view, as } = dialog;
  summaryBox(view).heard(text);
  changeDialog(view, { text, tried: false });
  const now = performance.now();
  const since = saving?.since ?? now;
  if (saving) clearTimeout(saving.timer);
  saving = {
    view,
    as,
    since,
    timer: setTimeout(saveNow, savesIn(since, now)),
  };
}

/** Saves the summary now, if it's waiting to be saved: as the dialog closes or the window goes. */
export function saveNow(): void {
  if (!saving) return;
  clearTimeout(saving.timer);
  const { view, as } = saving;
  saving = undefined;
  const { dialog } = reviewStore.getState();
  if (dialog?.view === view) void save(view, as, dialog.text);
}

/** Closes the dialog, at once, keeping its summary. */
export function closeDialog(): void {
  saveNow();
  reviewStore.setState({ dialog: undefined });
}

/**
 * The dialog's reader leaves it: the review it shows on its way, or waiting to be, is taken back, its
 * summary kept, and the status bar says so. One main hasn't been handed yet never is. The header says
 * how any other stands until main has it taken back, as its answer says ({@link send}), or it goes on:
 * once it had left, a toast says that. An approval a merge follows is taken back with that, or that
 * alone, for as long as main says something of it hasn't left, and what becomes of both is said there.
 */
export function leave(): void {
  const { dialog } = reviewStore.getState();
  const ship = dialog && shipOn(dialog);
  closeDialog();
  if (!dialog) return;
  const { view, number } = dialog;
  if (ship) {
    if (ship.stoppable) stopShip(view);
    return;
  }
  if (!isGoing(sents.get(view), submitting.get(view))) return;
  const event = sents.get(view)?.event;
  const unhanded = handing.get(view);
  if (unhanded) {
    unhanded.drop();
    sayInBar(cancelled(event));
    return;
  }
  main()
    .takeBack({ id: view })
    .then((inTime) => {
      if (inTime) sayInBar(cancelled(event));
      const sent = sents.get(view);
      // One that didn't go for something else says so itself.
      if (inTime || sent === undefined || sent.stage === 'failed') return;
      notify(couldntCancel(sent.event, `#${number}`), HAD_GONE, { tone: 'warning' });
    })
    .catch((error: unknown) =>
      notify(couldntCancel(event, `#${number}`), MAY_GO, { details: saidBy(error) }),
    );
}

/**
 * How many summaries `login`, view `view`'s account, wrote there and hasn't submitted, 1 or 0, as
 * main keeps it: one the dialog hasn't opened on since Lo started too.
 */
export async function summariesIn(view: string, login: string): Promise<number> {
  // What was typed last is saved first.
  saveNow();
  return (await main().kept({ id: view, as: login })) ? 1 : 0;
}

/** View `view`'s tab closed: its dialog closes, its summary kept. */
export function leaveDialog(view: string): void {
  if (reviewStore.getState().dialog?.view === view) closeDialog();
}

/**
 * View `view`'s repo is switched to another account: its dialog closes, its summary kept as a draft
 * of the account that wrote it, and what that account sent says nothing of the next one's review. One
 * Lo still looks for is said in a toast, since its header says nothing of it from here.
 */
export function leaveAccount(view: string): void {
  leaveDialog(view);
  setSent(view, undefined);
  const box = summaries.get(view);
  if (!box?.lost || !box.pull) return;
  // With no button to open it again: the dialog here is the next account's from now on.
  notify(notConfirmedOn(box.lost.event, `#${box.pull.number}`), NO_ANSWER, { tone: 'warning' });
  // Said once, for every tab of its pull request.
  box.lost = undefined;
}

/** Another tab came on screen, or another layer: a dialog open on the last one closes. */
export function leftScreen(now: { readonly id: string } | undefined): void {
  const { dialog } = reviewStore.getState();
  if (dialog && dialog.view !== now?.id) closeDialog();
}

/**
 * View `view`'s tab closed: its dialog closes too, and its summary's files go on into the draft. A
 * review Lo still looks for is said in a toast, since nobody hears how it settles, unless a window is
 * asked to say that.
 */
export function leaveSummary(view: string): void {
  leaveDialog(view);
  const box = letGo(view);
  if (!box) return;
  leaveUploads(box);
  const { lost, pull, login } = box;
  if (!lost || !pull || login === undefined) return;
  const { owner, repo, number } = pull;
  toldAway({ view, pull: { repo: `${owner}/${repo}`, number }, as: login }, lost.event, 'unknown');
}

/** Chooses verdict `event`. */
export function choose(event: ReviewEventRow): void {
  const { dialog } = reviewStore.getState();
  if (dialog) changeDialog(dialog.view, { event, tried: false });
}

/** Chooses the next verdict that can be, or with -1 the one before, as `⇥` and `⇧⇥` do. */
export function stepVerdict(by: 1 | -1): void {
  const { dialog } = reviewStore.getState();
  if (!dialog || isHeld(dialog)) return;
  const next = nextVerdict(subjectOf(dialog.view), dialog.event, by);
  if (next !== dialog.event) choose(next);
}

/** Whether what `dialog` holds stays as it is: it's on its way, or may be. */
export function isHeld(dialog: Pick<Dialog, 'view' | 'ship'>): boolean {
  const { view } = dialog;
  const goes = sents.get(view)?.stage === 'going' || held(submitting.get(view));
  return goes || shipOn(dialog) !== undefined;
}

/**
 * Why nothing can be sent from the dialog now, if it can't: the view can't submit, it's offline, a
 * file attached to the summary is on its way in, or GitHub asked Lo to hold off writing until a
 * time still to come.
 */
export function whyNot(now = Date.now()): string | undefined {
  const { dialog } = reviewStore.getState();
  if (!dialog) return undefined;
  const can = canSubmit(dialog.view);
  if (can !== true) return can;
  const away = offline(dialog.view);
  if (away !== undefined) return away;
  // A comment that waits for one goes with the review.
  if (isUploading(summaryBox(dialog.view)) || reviewUploading(dialog.view)) return UPLOADING;
  const until = pausedUntil(kepts.get(dialog.view)?.pausedUntil, now);
  return until === undefined ? undefined : pausedReason(until);
}

/**
 * What a press of the dialog's main button sends, as the dialog shows it: whose review, of which
 * revision, with which verdict, and what goes with it.
 */
interface Sends {
  readonly view: string;
  readonly as: string;
  readonly on: string;
  readonly event: ReviewEventRow;
  /** Your pending comments, as the dialog counts and lists them. */
  readonly shown: ShownComments;
  /** Whether the summary main keeps is in it. */
  readonly known: boolean;
}

/**
 * What the dialog's main button does, and what a press of it sends, once that's known; and the approve
 * and merge it shows on its way instead, if there's one.
 */
interface Primary extends Step {
  readonly sends: Sends | undefined;
  readonly ship?: Ship | undefined;
}

/** What the open dialog's main button does, as it shows it, or nothing while none is open. */
export function stepNow(now = Date.now()): Primary | undefined {
  const { dialog } = reviewStore.getState();
  if (!dialog) return undefined;
  const { view, event, text, as } = dialog;
  const ship = shipOn(dialog);
  if (ship) return { ...shipStep(ship.working), sends: undefined, ship };
  const subject = subjectOf(view);
  const { known } = summaryBox(view);
  const step = stepOf(
    {
      subject,
      event,
      text,
      kept: known,
      ...stillSaid(sents.get(view), submitting.get(view), yourVerdict(view)),
      checking: dialog.checking === true,
      blocked: whyNot(now),
      read: yourVerdict(view),
    },
    labelIn(view),
    now,
  );
  if (as === undefined || !subject) return { ...step, sends: undefined };
  const sends = { view, as, on: subject.on, event, shown: shownIn(view, as), known };
  return { ...step, sends };
}

/** How the revisions of view `view`'s pull request are named, by their heads. */
function labelIn(view: string): (head: string) => string {
  const comparison = revisions.get(view);
  return (head) => revisionLabel(comparison, head);
}

/**
 * What main says on `submitted` of the reviews each view submits, against its answers: main says a
 * review is on its way (`sending`), then how it stands, before it answers, but what it says can
 * come after the answer, and then changes nothing of what the answer said.
 */
const submits = tabState(() => new Answers());

/**
 * How submitting stands once main gave `outcome`, as main said with it: nothing for a refusal it
 * gave at once, before it said anything.
 */
function saidWith(outcome: SubmitOutcome): { state: Submitting | null } | undefined {
  switch (outcome.kind) {
    case 'submitted':
      return { state: null };
    case 'takenBack':
      return { state: null };
    case 'refused':
      return refusedAtOnce(outcome.refusal) ? undefined : { state: null };
    case 'lost':
      return { state: 'checking' };
    default:
      outcome satisfies never;
      return undefined;
  }
}

/** The review last pressed on each view in this window. */
const lastPressed = tabState<Sent | undefined>(() => undefined);

/** A review as it was pressed: what goes, whatever the window shows by then. */
interface Pressed {
  readonly view: string;
  /** Its pull request, for what's said of it once its tab may have closed. */
  readonly pull: { readonly repo: string; readonly number: number };
  readonly as: string;
  readonly text: string;
  /** Its verdict and revision. */
  readonly sent: Sent;
  /** The pending comments the dialog showed. */
  readonly shown: ShownComments;
  /** Whether it had the summary main keeps. */
  readonly known: boolean;
  /** When it was pressed. */
  readonly at: number;
  /** What the reader had done by then ({@link inputsSoFar}). */
  readonly asked: number;
  /** How its revision is named, as it was on screen. */
  readonly label: (head: string) => string;
}

/** A review pressed that waits for main to have a comment sent just before it. */
interface Handing {
  /** Settles once main has the review, or never will. */
  readonly handed: Promise<unknown>;
  /** Hands it over now. */
  readonly go: () => void;
  /** Has it never go: it's taken back. */
  readonly drop: () => void;
}

/** The view each is of, while it waits. */
const handing = new Map<string, Handing>();

/** What view `view`'s closing waits for, so a review pressed just before still goes. */
export function handingFrom(view: string): Promise<unknown> | undefined {
  return handing.get(view)?.handed;
}

/** The window goes: what waits to be saved is saved, and what was pressed goes, waiting no more. */
export function leaveWindow(): void {
  saveNow();
  for (const { go } of handing.values()) go();
}

/**
 * Submits the review the dialog showed as it was pressed, `drawn`, as its main button does: only
 * while that button submits and takes a press. The dialog closes, and the header says it from here.
 */
export function submit(drawn: Primary | undefined = stepNow()): void {
  const { dialog } = reviewStore.getState();
  const step = stepNow();
  if (!dialog || step?.does !== 'submit' || !step.takes || step.off !== undefined) return;
  const { view } = dialog;
  const sends = drawn?.sends;
  const tab = tabHolding(view);
  if (sends?.view !== view || tab?.kind !== 'pull') return;
  const { as, on, event, shown, known } = sends;
  const box = summaryBox(view);
  // All that was typed was typed before the press, drawn by then or not. The summary main keeps, in
  // it since, wasn't on screen.
  const text = known ? box.state.text : box.typed;
  // What waits to be saved goes with it: main keeps it as the summary until GitHub takes it.
  const unsaved = saving?.view === view;
  if (saving && unsaved) {
    clearTimeout(saving.timer);
    saving = undefined;
  }
  // Your pending review by the ID it has now, which GitHub may have given it since it was drawn.
  const now = pendings.get(view);
  const pending = now?.kind === 'pending' ? now.id : undefined;
  const wrote = wroteOf(view, as, event, text, shown.count);
  const had = yourVerdict(view)?.yours;
  const sent: Sent = { event, on, pending, stage: 'going', had, wrote };
  // Main says so too, as it has it: a comment in it that Lo looks for holds it from the press.
  if (reviewNow(view).checked.size > 0) setSubmitting(view, 'waiting');
  setSent(view, sent);
  lastPressed.set(view, sent);
  reviewStore.setState({ dialog: undefined });
  const pull = { repo: `${tab.owner}/${tab.repo}`, number: dialog.number };
  const asked = inputsSoFar();
  const label = labelIn(view);
  const at = Date.now();
  const pressed: Pressed = { view, pull, as, text, sent, shown, known, at, asked, label };
  const before = leavingFrom(view);
  if (!before) {
    void send(pressed);
    return;
  }
  // The comment sent just before it goes first, so a pending one goes with it.
  let gone = false;
  const takes = (does: () => void) => () => {
    if (gone) return;
    gone = true;
    handing.delete(view);
    does();
  };
  const go = takes(() => void send(pressed));
  const drop = takes(() => {
    setSent(view, undefined);
    setSubmitting(view, null);
    if (unsaved) void save(view, as, box.state.text);
  });
  handing.set(view, { handed: Promise.allSettled([before]).then(go), go, drop });
}

/**
 * What the review of `as`'s pressed on view `view` says, with `count` comments, as the timeline
 * draws it. Nothing where GitHub's timeline won't list it: with no verdict, no summary and only
 * replies.
 */
function wroteOf(
  view: string,
  as: string,
  event: ReviewEventRow,
  text: string,
  count: number,
): Wrote | undefined {
  const starts = reviewNow(view).threads.some((row) =>
    pendingComments([row], as).some(({ reply }) => !reply),
  );
  if (event === 'COMMENT' && text.trim() === '' && !starts) return undefined;
  return { text, comments: count, wentAt: Date.now(), listed: reviewsListed(view) };
}

/** The pending comments of `as`'s the dialog on view `view` shows, as it counts and lists them. */
function shownIn(view: string, as: string): ShownComments {
  const count = pendingCount(pendings.get(view) ?? { kind: 'loading' });
  const listed = count === 0 ? [] : pendingComments(reviewNow(view).threads, as);
  return { count, ids: listed.map(({ id }) => id) };
}

/** Hands main the review `pressed`, at once, and takes what comes of it. */
async function send(pressed: Pressed): Promise<void> {
  const { view, pull, as, text, sent, shown, known, at } = pressed;
  const answers = submits.get(view);
  const asked = answers.ask(view);
  const { event, on } = sent;
  let outcome: SubmitOutcome;
  try {
    outcome = await main().submit({ id: view, as, on, event, body: text, shown, known, at });
  } catch (error) {
    answers.answered(asked, false);
    // It waited as far as the window knew.
    if (submitting.get(view) === 'waiting') setSubmitting(view, null);
    outcome = { kind: 'refused', refusal: { kind: 'github', message: messageOf(error) } };
    failed(pressed, outcome.refusal);
    return;
  }
  // What main said of it before its answer, coming after, changes nothing: from the answer on, it
  // stands as main said with it, which may come later.
  const said = saidWith(outcome);
  const open = tabHolding(view) !== undefined;
  const late = answers.answered(asked, said !== undefined) || submitting.get(view) === 'waiting';
  // Main said how it went by then, where the header says how another one stands, pressed since.
  const now = sents.get(view);
  const isPast = now?.followed === true || lastPressed.get(view) !== sent;
  if (now?.stage === 'going' && isPast) return;
  if (late && open) {
    setSubmitting(view, said?.state ?? null);
    remember(view, false);
  }
  switch (outcome.kind) {
    case 'submitted':
      if (open) landed(view, pull, { event, on, id: outcome.id });
      else announce(toastOf(event, pull.number));
      break;
    case 'refused':
      failed(pressed, outcome.refusal);
      break;
    case 'takenBack':
      if (open) setSent(view, undefined);
      break;
    case 'lost':
      if (open) stands(view, { ...sent, stage: 'lost' });
      // With its tab closed, nobody hears how it settles.
      else toldAway(pressed, event, 'unknown');
      break;
    default:
      outcome satisfies never;
  }
}

/** Whether pull request `pull` is on screen, whose header says how your review stands. */
function onScreen({ repo, number }: Pressed['pull']): boolean {
  const tab = activeTab();
  return (
    tab?.kind === 'pull' &&
    tab.number === number &&
    `${tab.owner}/${tab.repo}`.toLowerCase() === repo.toLowerCase()
  );
}

/** Whether the header on screen says the review just sent from `view`: not a comment beside your verdict. */
function saysIt(view: string, pull: Pressed['pull']): boolean {
  return onScreen(pull) && !verdictPast(shownOn(view), sents.get(view), yourVerdict(view));
}

/** View `view`'s review stands as `sent` says, while its tab is open. */
function stands(view: string, sent: Sent): void {
  if (tabHolding(view)) setSent(view, sent);
}

/** Opens the pull request the dialog is on on github.com, where its review can go, if not from here. */
export function submitThere(): void {
  const { dialog } = reviewStore.getState();
  const tab = dialog && tabHolding(dialog.view);
  if (dialog && tab?.kind === 'pull') {
    openPullOnGithub(`${tab.owner}/${tab.repo}`, dialog.number);
  }
}

/**
 * The approval `pressed` didn't go, since the one before it stands: its header goes on saying that one.
 * The dialog comes back to say why, for a summary to be written, or, where the reader has gone on to
 * something else since, a line does.
 */
function approvedBefore({ view, pull, sent: { event, on }, asked }: Pressed): void {
  if (tabHolding(view)) {
    setSent(view, { event, on, pending: undefined, stage: 'done', at: Date.now() });
    // Main found nothing in it that's new.
    pendings.set(view, { kind: 'none' });
  }
  const tab = onScreen(pull) ? pullOnScreen() : undefined;
  if (tab === undefined) remark(`You already approved #${pull.number}`);
  else if (typeof tab === 'string' || inputsSoFar() !== asked || typingIn(view)) refuse(APPROVED);
  else {
    openDialog(tab, event, { on, back: true });
    tried();
  }
}

/**
 * The review `pressed` didn't go, for `refusal`: its header says so, or a toast, away from it. Where
 * that's what the dialog couldn't show yet ({@link unread}), the dialog comes back with it, for
 * another press, unless the reader has gone on to something else since. A toast says it of a comment
 * in it then too, with the way to that, as the comment says nothing itself, but not over the dialog
 * opened again meanwhile, which says it.
 */
function failed(pressed: Pressed, refusal: SubmitRefusal): void {
  if (refusal.kind === 'approved') {
    approvedBefore(pressed);
    return;
  }
  const { view, pull, sent, label, asked } = pressed;
  stands(view, { ...sent, stage: 'failed', refusal });
  const review = 'review' in refusal ? refusal.review : undefined;
  if (review && tabHolding(view)) pendings.set(view, { kind: 'pending', ...review });
  const still = tabHolding(view) !== undefined;
  const missing = still ? missingIn(refusal) : undefined;
  if (still && onScreen(pull)) {
    if (reviewStore.getState().dialog?.view === view) return;
    const tab = pullOnScreen();
    const there = typeof tab !== 'string' && tab.id === view && unread(refusal);
    if (there && inputsSoFar() === asked && !typingIn(view)) {
      openDialog(tab, sent.event, { on: sent.on, back: true });
      return;
    }
    if (!missing) return;
  }
  const title = couldntSubmit(sent.event, `#${pull.number}`);
  const { why, more } = toastOn(refusal, label, pull);
  const away = leftIn(pressed);
  const onClick = () => {
    // Sent again since, or discarded, it keeps the review no longer.
    const show = showing(view, missing ?? []) ?? (() => openReview(away, sent.event));
    show();
  };
  const action = missing ? { label: SHOW_COMMENT, onClick } : more.action;
  tell(away, sent.event, title, why, { ...more, action });
}

/**
 * The dialog's "Show comment": closes it, and shows the first of `ids`, the comments its review didn't
 * go for, for the reader to send again. Nothing while there's none left to show.
 */
export function showsMissing(view: string, ids: readonly string[]): (() => void) | undefined {
  const show = showing(view, ids);
  if (!show) return undefined;
  return () => {
    closeDialog();
    show();
  };
}

/**
 * Says each review that didn't go, or that Lo can't tell of, that no window has said, in a toast,
 * once that sends no other away: as this one opens, and as main says there's one once the page that
 * pressed it had gone.
 */
export function sayUnsaid(): void {
  onceRoom(sayNext)
    .then((said) => {
      if (said) sayUnsaid();
    })
    .catch((error: unknown) => console.error("Lo couldn't ask which reviews didn't go:", error));
}

/** Says the next of them, and says whether there was one. */
async function sayNext(): Promise<boolean> {
  const next = await main().unsaid();
  if (next === null) return false;
  const { pull, as, review, refusal } = next;
  const { event } = review;
  const { number } = pull;
  const repo = `${pull.owner}/${pull.repo}`;
  // Its tab may never have been open here, so its repo is said too.
  const name = `${repo}#${number}`;
  const away: Away = { as, open: () => main().openAgain({ pull, as }) };
  if (refusal === null) {
    tell(away, event, notConfirmedOn(event, name), NO_ANSWER, { tone: 'warning' });
  } else {
    const at = { repo, number };
    const { why, more } = toastOn(refusal, (head) => revisionLabel(undefined, head), at);
    tell(away, event, couldntSubmit(event, name), why, more);
  }
  return true;
}

/**
 * Whether a review didn't go for what its dialog hadn't got yet: more comments of your pending
 * review, that Lo can't list them all, or that one it listed isn't in it, unless that's the reader's
 * own doing, a summary kept, or that there was nothing to send.
 */
function unread(refusal: SubmitRefusal): boolean {
  const { kind } = refusal;
  return (
    kind === 'pendingUnseen' ||
    kind === 'pendingUnread' ||
    (kind === 'comments' && refusal.why !== 'deleted' && refusal.why !== 'changed') ||
    kind === 'summaryUnseen' ||
    kind === 'nothingToSubmit'
  );
}

/** Says how a review whose answer was lost stands, away from the header that does. */
function toldAway(
  review: Pick<Pressed, 'view' | 'pull' | 'as'>,
  event: ReviewEventRow | undefined,
  state: 'notSubmitted' | 'unknown',
): void {
  const { number } = review.pull;
  const away = leftIn(review);
  if (state === 'unknown') {
    tell(away, event, notConfirmedOn(event, `#${number}`), NO_ANSWER, { tone: 'warning' });
  } else {
    tell(away, event, couldntSubmit(event, `#${number}`), NO_ANSWER);
  }
}

/** A review its header doesn't say: whose it is, and what shows its tab, by the view it says. */
interface Away {
  readonly as: string;
  readonly open: () => Promise<string>;
}

/** The review sent from `view`, whose tab comes on screen, or is opened again where it closed. */
function leftIn({ view, as }: Pick<Pressed, 'view' | 'as'>): Away {
  const open = () =>
    tabHolding(view) ? showTabOf(view).then(() => view) : comments().openAgain({ id: view, as });
  return { as, open };
}

/**
 * Why a review of `pull` didn't go, for `refusal`, as a toast says it, its revisions as `label` says
 * them, and what else is on the toast: where only github.com can submit it, a button opens it there.
 */
function toastOn(
  refusal: SubmitRefusal,
  label: (head: string) => string,
  { repo, number }: Pressed['pull'],
): { readonly why: string; readonly more: NoteMore } {
  const { reason, details, onGithub } = whyOf(refusal, label);
  const onClick = () => openPullOnGithub(repo, number);
  const action = onGithub && { label: SUBMIT_THERE, onClick };
  return { why: reason ?? '', more: { details, action } };
}

/**
 * Says in a toast that a review didn't go, or may not have, with a button that opens it again, unless
 * `more` has what's to do instead.
 */
function tell(
  away: Away,
  event: ReviewEventRow | undefined,
  title: string,
  body: string,
  more: NoteMore = {},
): void {
  const onClick = () => openReview(away, event ?? 'COMMENT');
  notify(title, body, { ...more, action: more.action ?? { label: 'Open review', onClick } });
}

/**
 * Opens the review again, on `event`: its tab comes on screen first, and the dialog once its header is
 * there to open it from, unless the reader has gone on to something else by then, or the tab acts as
 * another account than `as` now.
 */
function openReview({ as, open }: Away, event: ReviewEventRow): void {
  const asked = inputsSoFar();
  open().then(
    (id) => {
      let frame = 0;
      const stops = [onActiveTab(() => look()), onPullView(id, () => look())];
      const stop = () => {
        cancelAnimationFrame(frame);
        for (const each of stops) each();
      };
      const look = () => {
        cancelAnimationFrame(frame);
        // The header draws what main just said by the next frame.
        frame = requestAnimationFrame(() => {
          if (inputsSoFar() !== asked) {
            stop();
            return;
          }
          const tab = pullOnScreen();
          if (typeof tab === 'string' || tab.id !== id || !subjectOf(id)) return;
          stop();
          const now = loginOf(id);
          if (now !== undefined && sameLogin(now, as)) openDialog(tab, event);
        });
      };
      look();
    },
    (error: unknown) => notify('Couldn’t open the review', '', { details: saidBy(error) }),
  );
}

/**
 * Looks again whether the review sent from the dialog, whose answer was lost, was submitted, as
 * its "Check again" does once Lo couldn't tell: nothing is sent, and the button is at work until
 * main says what the look found.
 */
export function checkAgain(): void {
  const { dialog } = reviewStore.getState();
  if (!dialog || submitting.get(dialog.view) !== 'unknown') return;
  const { view } = dialog;
  changeDialog(view, { checking: true });
  // Main looks only while it can't tell. One it makes it says on `submitted`, which can come after
  // its answer, so the button is at work until main says what the look found; with none, the
  // button is its own again.
  const stop = () => changeDialog(view, { checking: false });
  main()
    .check({ id: view })
    .then(
      (looks) => {
        if (!looks) stop();
      },
      (error: unknown) => {
        console.error("Lo couldn't ask to look for a review again:", error);
        stop();
      },
    );
}

/**
 * Does what the dialog's main button said, `asked`, as a click or `⌘⏎` was made: what it has come to
 * do since waits for another press, and where it can't go any more, the dialog says why.
 */
export function runPrimary(asked: Primary | undefined = stepNow()): void {
  const step = stepNow();
  // Pressed already: a held or second `⌘⏎` does nothing more.
  if (step === undefined || !step.takes) return;
  if (step.does !== asked?.does || step.label !== asked.label) return;
  if (step.does === 'check') checkAgain();
  else if (step.off === undefined) submit(asked);
  else tried();
}

/** The main button was pressed while it can't go: the dialog says why, where a tooltip would. */
export function tried(): void {
  const { dialog } = reviewStore.getState();
  if (dialog) changeDialog(dialog.view, { tried: true });
}

/**
 * GitHub took a review of `pull`, from view `view` or another of the same pull request: its header
 * says so, and the dialog closes where it shows that review on its way, with nothing to follow it. A toast says it wherever the
 * header isn't on screen, once.
 */
function landed(
  view: string,
  pull: Pressed['pull'],
  { event, on, id }: NonNullable<Submission['submitted']>,
): void {
  const sent = sents.get(view);
  // Its answer said it already, or main did.
  if (sent?.stage === 'done' && sent.event === event && sent.on === on) return;
  // The summary went with it, and its files.
  const box = summaryBox(view);
  endUploads(box);
  box.heard('');
  const { dialog } = reviewStore.getState();
  // On an approve and merge, it stays for the rest of that, and closes once it's over.
  const follows = dialog?.ship !== undefined && shipOn(dialog) !== undefined;
  if (dialog?.view === view && !follows) reviewStore.setState({ dialog: undefined });
  const known = { event: event ?? sent?.event, on: on ?? sent?.on };
  // One sent from another tab says nothing of what was pressed here.
  const here = sent?.stage === 'going' || sent?.stage === 'lost';
  setSent(
    view,
    known.event === undefined || known.on === undefined
      ? undefined
      : {
          event: known.event,
          on: known.on,
          pending: sent?.pending,
          stage: 'done',
          at: Date.now(),
          wrote: here ? sent.wrote : undefined,
          id: id ?? undefined,
          followed: sent?.followed,
        },
  );
  // What approves and merges says so once, with what came of the merge.
  if (saysIt(view, pull) || saysApproval(pull.repo, pull.number, on ?? undefined)) return;
  announce(toastOf(event, pull.number));
}

/**
 * Takes what main says of submitting from a view: how it stands, which its header and its dialog
 * say, or a review submitted. One whose answer was lost, and that isn't on GitHub or can't be told
 * of, is said in a toast where its header isn't on screen, unless a window is asked to say it.
 */
export function heard(submission: Submission): void {
  const { id, state, submitted, repo, number } = submission;
  const pull = { repo, number };
  // What main said before its answer to a review submitted from here, coming after the answer,
  // changes nothing.
  const older = submits.get(id).take(() => state === 'sending' || state === 'waiting');
  if (older.has(id)) return;
  const was = submitting.get(id);
  if (submitted) {
    // First, so it's never drawn as one that didn't go meanwhile.
    landed(id, pull, submitted);
    setSubmitting(id, state);
  } else {
    takeStanding(id, submission);
  }
  remember(id, submission.untold);
  if (state !== 'checking') changeDialog(id, { checking: false });
  // Its page has gone: a toast says it where the header isn't on screen (`sayUnsaid`).
  if (submitted || submission.untold) return;
  if (was !== 'checking' || (state !== 'notSubmitted' && state !== 'unknown')) return;
  const sent = sents.get(id);
  if (sent && state === 'notSubmitted') setSent(id, { ...sent, stage: 'failed' });
  const as = loginOf(id);
  if (as === undefined || onScreen(pull) || saysApproval(repo, number, sent?.on)) return;
  toldAway({ view: id, pull, as }, sent?.event, state);
}

/**
 * Shows revision `head` of view `view`'s pull request, as "Show r3" does, or the newest where there's
 * been another push since. The dialog stays on its own until one is on screen, then names that, and
 * says so if it can't be shown. One opened again meanwhile didn't ask, and goes on as it is.
 */
export function showRevision(view: string, head: string): void {
  changeDialog(view, { unshown: undefined });
  const asked = reviewStore.getState().dialog?.round;
  const answer = (change: Partial<Dialog>) => {
    if (reviewStore.getState().dialog?.round === asked) changeDialog(view, change);
  };
  shows(view, head).then(
    (on) => {
      if (on !== undefined) answer({ on });
    },
    (error: unknown) => answer({ unshown: { head, details: messageOf(error) } }),
  );
}
