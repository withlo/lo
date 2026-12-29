// Where the mouse submits a review, beside the merge status: the header's "Approve…", on a pull
// request that takes your approval, whose place your verdict takes from the press, "You approved r5",
// with a ring while GitHub takes a while to answer, or what went wrong, with why in its tooltip, and
// "You approved r5. r6 is new" once a newer revision is on screen, and which holds only its room until
// Lo knows whether you gave one; and "Submit review…", always there, and dimmed with why while the view
// can't submit. And the status bar's item for your pending review, "3 pending comments", while it holds
// comments, whose tooltip names the command and its key. Each runs its command, as its key does.

import {
  Button,
  Icon,
  Key,
  keyAria,
  LOADING_DELAY_MS,
  Spinner,
  StatusItem,
  type IconName,
} from '@lo/ui';
import { controlOf, heldRegistry, runControl } from '@lo/ui/commands';
import { useEffect, useId, useState, useSyncExternalStore } from 'react';

import { useReadsVerdict, useYourVerdict } from '../../merge/window/shared.ts';
import { useHeadDrawn } from '../../revisions/window/shared.ts';
import { usePull, useRun, useTabState, type PullTab } from '../../tab/window/shared.ts';
import type { ReviewEventRow } from '../contract.ts';
import { approvable, openAgain, openDialog, OPENER, pullOnScreen, readKept } from './actions.ts';
import {
  cameAfter,
  counted,
  headOnScreen,
  ownPull,
  pendingCount,
  revisionLabel,
  SAYS_COMMENTED,
  standingOf,
  stillSaid,
  type Standing,
} from './model.ts';
import { catchUp, pendings, revisions, sents, submitting } from './store.ts';

/** The command that opens the dialog, and the one that opens it on Approve. */
const SUBMIT = 'review.submit';
const APPROVE = 'review.approve';

/** How many times the keys have changed, which draws each control again. */
let changes = 0;

const subscribe = (listener: () => void): (() => void) =>
  heldRegistry()?.subscribe(() => {
    changes += 1;
    listener();
  }) ?? (() => undefined);

/** Draws again as the keymap changes, so a control never shows a key that has moved. */
function useKeymap(): void {
  useSyncExternalStore(
    subscribe,
    () => changes,
    () => 0,
  );
}

/** The attribute that says a control opens the dialog, on `event`. */
function opens(event: ReviewEventRow): Record<string, string> {
  return { [OPENER]: event };
}

/** Whether `since` is `ms` ago or more, drawing again as it comes to be. */
function usePast(since: number | undefined, ms: number): boolean {
  // As it was last drawn for this, which may be long before `since`.
  const [now, setNow] = useState(() => Date.now());
  const ends = since === undefined ? undefined : since + ms;
  const isPast = ends !== undefined && now >= ends;
  useEffect(() => {
    if (ends === undefined || isPast) return undefined;
    const timer = setTimeout(() => setNow(ends), ends - Date.now());
    return () => clearTimeout(timer);
  }, [ends, isPast]);
  return isPast;
}

/** How your review of what's on screen in view `view` stands, if you gave one, or it's on its way. */
function useStanding(view: string): Standing | undefined {
  const sent = useTabState(sents, view);
  const state = useTabState(submitting, view);
  const comparison = useTabState(revisions, view);
  const pull = usePull(view);
  const read = useYourVerdict(view);
  const said = usePast(
    sent?.event === 'COMMENT' && sent.stage === 'done' ? sent.at : undefined,
    SAYS_COMMENTED,
  );
  const drawn = useHeadDrawn(view);
  const on = (drawn ?? headOnScreen(comparison) ?? pull?.shown ?? undefined)?.toLowerCase();
  return standingOf(
    {
      ...stillSaid(said ? undefined : sent, state, read),
      on,
      newer: sent !== undefined && on !== undefined && cameAfter(comparison, on, sent.on),
      read,
    },
    (head) => revisionLabel(comparison, head),
  );
}

/** The mark before what the header says of your review, by its verdict or by what went wrong. */
function markOf({ kind, event }: Standing): { icon: IconName; tone: string } {
  if (kind === 'failed') return { icon: 'triangle-exclamation-point', tone: 'text-danger' };
  if (kind === 'unknown') return { icon: 'triangle-exclamation-point', tone: 'text-warning' };
  if (kind === 'waiting') return { icon: 'clock', tone: '' };
  switch (event) {
    case 'APPROVE':
      return { icon: 'circle-check', tone: 'text-success' };
    case 'REQUEST_CHANGES':
      return { icon: 'message-square-x', tone: 'text-danger' };
    case 'COMMENT':
    case undefined:
      return { icon: 'message-square', tone: '' };
    default:
      event satisfies never;
      return { icon: 'message-square', tone: '' };
  }
}

/** What the header says of your review: its mark, or a ring once GitHub takes a while, and words. */
function Said({ standing }: { standing: Standing }) {
  const [since] = useState(() => Date.now());
  const slow = usePast(standing.going ? since : undefined, LOADING_DELAY_MS);
  const { icon, tone } = markOf(standing);
  return (
    <>
      {slow ? (
        <Spinner />
      ) : (
        <span className={`flex flex-none ${tone}`}>
          <Icon name={icon} size={12} />
        </span>
      )}
      <span data-gives="title" className="flex-none">
        {standing.text}
      </span>
    </>
  );
}

/**
 * The header's buttons, after the merge status: "Approve…", or your verdict in its place, and
 * "Submit review…", dimmed, with why, while the view can't submit.
 */
export function ReviewButtons({ tab }: { tab: PullTab }) {
  // Read for their changes: the account the view acts as, and whether it shows a run of layers.
  const pull = usePull(tab.id);
  const run = useRun(tab.id);
  const login = pull?.acting?.kind === 'account' ? pull.acting.login : undefined;
  useKeymap();
  const standing = useStanding(tab.id);
  const reads = useReadsVerdict(tab.id);
  // What the dialog opens with is there before it's asked for, and one open as the window crashed is
  // open again.
  useEffect(() => {
    if (login === undefined || run) return;
    readKept(tab.id);
    openAgain(tab);
  }, [tab, login, run]);
  const header = pull?.header;
  const open = header?.state === 'open' || header?.state === 'draft';
  const takes = open && login !== undefined && !run && !ownPull(header.author, login);
  return (
    <>
      {/* One button from "Approve…" to your verdict, so focus that came back to it stays. */}
      {(takes || standing) && (
        <Opener
          command={APPROVE}
          event="APPROVE"
          standing={standing}
          unknown={reads && standing === undefined}
          onOpen={() => {
            const at = pullOnScreen();
            // One that didn't go, may not have, or waits to, opens as it was sent.
            if (standing && standing.kind !== 'yours' && typeof at !== 'string') {
              openDialog(at, standing.event ?? 'COMMENT');
            } else if (typeof approvable() !== 'string') {
              runControl(APPROVE);
            }
          }}
        />
      )}
      <Opener command={SUBMIT} event="COMMENT" onOpen={() => runControl(SUBMIT)} />
    </>
  );
}

/**
 * One of the header's buttons: its command's words and key, or what it says in their place, or, while
 * that's `unknown`, only the room of its words.
 */
function Opener({
  command,
  event,
  standing,
  unknown = false,
  onOpen,
}: {
  command: string;
  event: ReviewEventRow;
  standing?: Standing | undefined;
  unknown?: boolean;
  onOpen: () => void;
}) {
  const why = useId();
  const control = controlOf(command);
  if (!control) return null;
  const off = standing === undefined && control.off !== undefined;
  const reason = off ? control.off : standing?.why;
  return (
    <span className={unknown ? 'invisible contents' : 'contents'}>
      <Button
        variant={standing ? 'ghost' : 'secondary'}
        aria-disabled={off || undefined}
        aria-describedby={reason === undefined ? undefined : why}
        hint={reason ?? (standing ? control.label : null)}
        hintKeys={standing && reason === undefined ? control.keys : undefined}
        hintShortcut={standing ? control.shortcut : undefined}
        {...(standing ? {} : keyAria(control.keys, control.shortcut))}
        {...opens(event)}
        onClick={() => {
          if (!off) onOpen();
        }}
      >
        {standing ? (
          <Said key={`${standing.kind} ${standing.going}`} standing={standing} />
        ) : (
          <>
            {control.label}
            {control.keys && <Key keys={control.keys} decorative />}
          </>
        )}
      </Button>
      {reason !== undefined && (
        <span id={why} className="sr-only">
          {reason}
        </span>
      )}
      {event === 'APPROVE' && (
        <span role="status" className="sr-only">
          {standing?.why === undefined ? standing?.text : `${standing.text}. ${standing.why}.`}
        </span>
      )}
    </span>
  );
}

/** The status bar's item: how many comments your pending review holds, which opens the dialog. */
export function PendingItem({ tab }: { tab: PullTab }) {
  const pending = useTabState(pendings, tab.id);
  const pull = usePull(tab.id);
  const run = useRun(tab.id);
  useKeymap();
  // A view drawn before main said anything of its pending review asks once.
  useEffect(() => {
    if (pending === undefined) catchUp(tab.id);
  }, [pending, tab.id]);
  if (pull?.acting?.kind !== 'account' || run || !pending) return null;
  const count = pendingCount(pending);
  if (count === 0) return null;
  const control = controlOf(SUBMIT);
  return (
    <StatusItem
      onClick={() => runControl(SUBMIT)}
      hint={control?.label}
      hintKeys={control?.keys}
      hintShortcut={control?.shortcut}
    >
      {counted(count, 'pending comment')}
    </StatusItem>
  );
}
