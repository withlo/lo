// The submit dialog, in the tab feature's `tab.dialogs` slot: it hangs from the header control that
// opens it, its verdict, summary and the pending comments that go with it under its buttons, there
// whole from its first frame. `⇥` is the next verdict, and the main button is named for the one
// chosen. Pressed, it closes, and the header says how the review stands. It opens again on one that
// didn't go, with why over its verdict, and "Submit it on GitHub" where that's what is left, or, once
// GitHub's answer was lost and Lo can't tell whether it was submitted, with "Check again", which only
// looks. One that waits for a comment in it is taken back by the button that leaves; a click outside
// leaves it waiting. What can't go dims the button, or the verdict, with why.

import { Button, Dialog, Problem, SegmentedControl } from '@lo/ui';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';

import { loginImage } from '../../../window/images.ts';
import { useAccounts } from '../../accounts/window/shared.ts';
import { useThreads } from '../../comments/window/shared.ts';
import { useYourVerdict } from '../../merge/window/shared.ts';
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
  showRevision,
  stepNow,
  stepVerdict,
  subjectOf,
  submitThere,
  TITLE,
  tried,
} from './actions.ts';
import {
  counted,
  draftLine,
  pausedUntil,
  pendingComments,
  pendingCount,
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

/** The other way on, where Lo can't read all that would go. */
const THERE = [{ label: SUBMIT_THERE, onClick: submitThere }];

/** The comments of your pending review that go with it, each with where it is and its opening. */
function Pending({ count, comments }: { count: number; comments: readonly PendingComment[] }) {
  if (count === 0) return null;
  return (
    <section aria-label="Pending comments" className="flex flex-col gap-6">
      <h3 className="m-0 text-small-medium text-fg-muted">{counted(count, 'pending comment')}</h3>
      {comments.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-4 p-0">
          {comments.map((comment) => (
            <li key={comment.id} className="flex min-w-0 items-baseline gap-8 text-small">
              <span className="flex-none code-small">
                {comment.line === undefined ? comment.file : `${comment.file} · ${comment.line}`}
              </span>
              <span className="min-w-0 truncate text-fg-muted">
                {comment.reply ? `Reply: ${comment.opening}` : comment.opening}
              </span>
            </li>
          ))}
        </ul>
      )}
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
  // verdict on GitHub, and the pull request, whose connection comes and goes.
  useTabState(submitting, view);
  useTabState(sents, view);
  useTabState(pendings, view);
  const comparison = useTabState(revisions, view);
  useYourVerdict(view);
  usePull(view);
  const threads = useThreads(view);
  usePauseEnd(useTabState(kepts, view)?.pausedUntil);
  const accounts = useAccounts();
  const editor = useRef<HTMLElement>(null);
  const label = (head: string) => revisionLabel(comparison, head);

  const step = stepNow();
  const subject = open && subjectOf(open.view);
  const on = subject?.on;
  useLayoutEffect(() => {
    if (view !== '' && on !== undefined) named(view, on);
  }, [view, on]);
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

  return (
    <Dialog
      open={open !== undefined}
      onOpenChange={(next, by) => {
        if (next) return;
        if (by === 'leave') leave();
        else closeDialog();
      }}
      title={TITLE}
      description={subject && open && subtitleOf(subject, open.number, label)}
      size="md"
      over={open?.over}
      onStep={stepVerdict}
      state={step?.problem ? 'failed' : 'ask'}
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
      problem={
        step?.problem && { ...step.problem, others: step.problem.onGithub ? THERE : undefined }
      }
      initialFocus={editor}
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
              disabled={isHeld(open.view)}
              keys={NEXT}
            />
            <p
              role="status"
              className={`m-0 text-small ${why === undefined ? 'text-fg-muted' : 'text-warning'}`}
            >
              {why === undefined ? verdictLine(subject, event, label) : `${why}.`}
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
            held={isHeld(open.view)}
            editor={editor}
          />
          {subject && (
            <Pending
              count={pendingCount(subject.pending)}
              comments={pendingCount(subject.pending) === 0 ? [] : pendingComments(threads, login)}
            />
          )}
        </>
      )}
    </Dialog>
  );
}
