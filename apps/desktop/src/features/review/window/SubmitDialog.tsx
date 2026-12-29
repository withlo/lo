// The submit dialog, in the tab feature's `tab.dialogs` slot: it hangs from the header control that
// opens it, its verdict, summary and the pending comments that go with it under its buttons, there
// whole from its first frame. `⇥` is the next verdict, and the main button is named for the one
// chosen. Pressed, it closes, and the header says how the review stands. It opens again on one that
// didn't go, with why over its verdict, and "Submit it on GitHub" where that's what is left, or, once
// GitHub's answer was lost and Lo can't tell whether it was submitted, with "Check again", which only
// looks, or, where a comment in it wasn't sent, with the way to that. One that waits for a comment in
// it is taken back by the button that leaves; a click outside leaves it waiting. The dialog says so
// before the press too, and what's left out. What can't go dims the button, or the verdict, with why.
// `⇧⇥` goes from the summary to the button of what's wrong, and `⇥` back. Opened on an approve and merge
// on its way, it says what that does, and stays while it goes: the button that leaves says Cancel, and
// stops it, for as long as main says something of it can still be stopped, and then Close.

import { Button, Dialog, Problem, SegmentedControl } from '@lo/ui';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';

import { loginImage } from '../../../window/images.ts';
import { useAccounts } from '../../accounts/window/shared.ts';
import { SHOW_COMMENT } from '../../comments/contract.ts';
import { type ReviewNow, useReviewNow, useThreadRefs } from '../../comments/window/shared.ts';
import { useMergesPast, useShip, useYourVerdict } from '../../merge/window/shared.ts';
import { usePull, useTabState } from '../../tab/window/shared.ts';
import { SUBMIT_THERE, type ReviewEventRow } from '../contract.ts';
import {
  choose,
  closeDialog,
  isHeld,
  keptOn,
  leave,
  named,
  runPrimary,
  shipIsOver,
  showsShip,
  showRevision,
  showsMissing,
  stepNow,
  stepVerdict,
  subjectOf,
  submitThere,
  TITLE,
  tried,
} from './actions.ts';
import {
  CHECKED,
  counted,
  draftLine,
  pausedUntil,
  pendingComments,
  pendingCount,
  pendingLines,
  revisionLabel,
  showFor,
  subtitleOf,
  verdictLine,
  verdictsOf,
  type PendingComment,
} from './model.ts';
import { kepts, pendings, reviewStore, revisions, sents, submitting } from './store.ts';
import { Summary } from './Summary.tsx';

/** `⇥`, which chooses the next verdict, as every system shows it. */
const NEXT = ['⇥'];

/**
 * The comments of your pending review that go with it, each with where it is and its opening, and
 * whether the review waits for it, as `now` has it; and under them what it waits for, and what's
 * left out.
 */
function Pending({
  count,
  comments,
  now,
}: {
  count: number;
  comments: readonly PendingComment[];
  now: ReviewNow;
}) {
  const lines = pendingLines(now);
  if (count === 0 && lines.length === 0) return null;
  return (
    <section aria-label="Pending comments" className="flex flex-col gap-6">
      {count > 0 && (
        <h3 className="m-0 text-small-medium text-fg-muted">{counted(count, 'pending comment')}</h3>
      )}
      {comments.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-4 p-0">
          {comments.map((comment) => (
            <li key={comment.id} className="flex min-w-0 items-baseline gap-8 text-small">
              <span className="flex-none code-small">
                {comment.line === undefined ? comment.file : `${comment.file} · ${comment.line}`}
              </span>
              <span className="min-w-0 flex-1 truncate text-fg-muted">
                {comment.reply ? `Reply: ${comment.opening}` : comment.opening}
              </span>
              {now.checked.has(comment.id) && (
                <span className="flex-none text-fg-muted">{CHECKED}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {/* There before it says anything, and with no gap over it until it does. */}
      <div role="status" className="-mt-6">
        {lines.map((line) => (
          <p key={line} className="m-0 mt-6 text-warning text-small">
            {line}
          </p>
        ))}
      </div>
    </section>
  );
}

/** Draws the dialog again as GitHub's pause on writes ends, so its button lights then. */
function usePauseEnd(paused: number | null | undefined): void {
  const [now, setNow] = useState(() => Date.now());
  const until = pausedUntil(paused, now);
  useEffect(() => {
    if (until === undefined) return undefined;
    const timer = setTimeout(() => setNow(Date.now()), until - now);
    return () => clearTimeout(timer);
  }, [until, now]);
}

/** The dialog, open while the store says. */
export function SubmitDialog() {
  const open = useStore(reviewStore, (state) => state.dialog);
  const view = open?.view ?? '';
  // Read for their changes: how submitting stands, what goes with it, the revisions' labels, your
  // verdict on GitHub, the pull request, whose connection comes and goes, and an approve and merge.
  useShip(view);
  useTabState(submitting, view);
  useTabState(sents, view);
  useTabState(pendings, view);
  const comparison = useTabState(revisions, view);
  useYourVerdict(view);
  const past = useMergesPast(view);
  usePull(view);
  const now = useReviewNow(view);
  const refs = useThreadRefs(view);
  // Once the approve and merge it showed is over it isn't drawn again, so it fades as it was.
  const over = shipIsOver();
  useEffect(() => {
    if (over) closeDialog();
  }, [over]);
  usePauseEnd(useTabState(kepts, view)?.pausedUntil);
  const accounts = useAccounts();
  const editor = useRef<HTMLElement>(null);
  // The button of what's wrong, if it has one.
  const way = useRef<HTMLButtonElement>(null);
  // One that opened by itself, for a comment in it, starts on the way to that.
  const [first] = useState(() => ({
    get current(): HTMLElement | null {
      const { back } = reviewStore.getState().dialog ?? {};
      return (back === true ? way.current : null) ?? editor.current;
    },
  }));
  const onStep = (by: 1 | -1) => {
    const { activeElement: at } = document;
    if (by === 1 && at !== null && at === way.current) editor.current?.focus();
    else if (by === -1 && way.current && editor.current?.contains(at) === true) way.current.focus();
    else stepVerdict(by);
  };
  const label = (head: string) => revisionLabel(comparison, head);

  const step = stepNow();
  const ship = step?.ship;
  const subject = open && subjectOf(open.view);
  const on = subject?.on;
  useLayoutEffect(() => {
    if (view !== '' && on !== undefined) named(view, on);
  }, [view, on]);
  const shows = ship?.key;
  useLayoutEffect(() => {
    if (shows !== undefined) showsShip(view, shows);
  }, [view, shows]);
  const event: ReviewEventRow = open?.event ?? 'COMMENT';
  const login = open?.as;
  // Who it's from is worth saying only where it could be someone else.
  const account =
    login === undefined || (accounts?.length ?? 0) < 2
      ? undefined
      : { login, image: loginImage(login, 'sm') };
  const kept = open && keptOn(open.view, login)?.summary;
  const show = subject && showFor(subject);
  const off = step?.off;
  const why = open?.tried === true ? off : undefined;
  const line =
    why === undefined ? verdictLine(subject, event, label, past) : { says: `${why}.`, warns: true };
  const problem = step?.problem;
  // The other way on, where Lo can't read all that would go.
  const there = [{ label: SUBMIT_THERE, onClick: submitThere, ref: way }];
  const missing = open && problem?.missing && showsMissing(open.view, problem.missing);
  const comment = missing && [{ label: SHOW_COMMENT, onClick: missing, ref: way }];

  return (
    <Dialog
      open={open !== undefined && !over}
      onOpenChange={(next, by) => {
        if (next) return;
        if (by === 'leave') leave();
        else closeDialog();
      }}
      title={TITLE}
      description={subject && open && subtitleOf(subject, open.number, label)}
      size="md"
      over={open?.over}
      onStep={onStep}
      unasked={open?.back === true || open?.again === true}
      state={problem ? 'failed' : 'ask'}
      leaves={ship && (ship.stoppable ? 'Cancel' : 'Close')}
      action={
        step && {
          label: step.label,
          working: step.working,
          onRun: () => runPrimary(step),
          disabled: off,
          onRefused: tried,
          // A press while Lo reads what goes with the review goes too, and main says what stops it.
          keeps: true,
          // What goes with it, drawn anew as Lo reads more.
          asks: JSON.stringify(step.sends),
          again: step.label,
          // Its answer was lost, so Lo can't tell whether the review was submitted.
          unconfirmed: step.does === 'check',
          busy: step.busy,
          // As wide for every verdict, and for what it says of each.
          widest: 'Request changes',
        }
      }
      problem={problem && { ...problem, others: problem.onGithub ? there : comment }}
      initialFocus={first}
      container={document.getElementById('root')}
      testId="submit-review"
    >
      {open && (
        <>
          <div className="flex flex-col gap-8">
            <SegmentedControl<ReviewEventRow>
              label="Verdict"
              kind="choice"
              items={verdictsOf(subject, label)}
              value={event}
              onChange={choose}
              disabled={isHeld(open)}
              keys={NEXT}
            />
            <p
              role="status"
              className={`m-0 text-small ${line.warns ? 'text-warning' : 'text-fg-muted'}`}
            >
              {ship?.says ?? line.says}
            </p>
            {show !== undefined && (
              <div>
                <Button size="sm" onClick={() => showRevision(open.view, show)}>
                  Show {label(show)}
                </Button>
              </div>
            )}
            {open.unshown !== undefined && (
              <Problem
                layout="inline"
                title={`Couldn’t show ${label(open.unshown.head)}`}
                details={open.unshown.details}
              />
            )}
          </div>
          <Summary
            key={open.round}
            view={open.view}
            number={open.number}
            initial={open.text}
            line={
              // Until it's typed in.
              kept?.restored && kept.text === open.text
                ? draftLine(kept.savedAt, Date.now())
                : undefined
            }
            account={account}
            held={isHeld(open)}
            editor={editor}
          />
          {subject && (
            <Pending
              count={pendingCount(subject.pending)}
              comments={
                pendingCount(subject.pending) === 0 ? [] : pendingComments(now.threads, login, refs)
              }
              now={now}
            />
          )}
        </>
      )}
    </Dialog>
  );
}
