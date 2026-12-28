// Approve and ship's dialog, in the tab feature's `tab.dialogs` slot: its two steps, the approval
// then what follows it, under one title and over the revision it approves, from the moment it opens
// until it's done. Only the steps' marks, the foot `Dialog` draws and the line above it change: the
// main button is busy while Lo checks and while each step runs, saying which, and nothing leaves the
// dialog from the press until it has run; a stop is a problem above the foot, with "Try again" or
// what its reason asks, and once it's done the line above the foot says so, with "Done" the one
// button, beside the mark's kiss where it merged. Only a press made once the plan shows confirms it.

import { Callout, Dialog, LogoMotion, Problem, Steps, type DialogState } from '@lo/ui';
import { useEffect, useRef, type ReactNode } from 'react';
import { useStore } from 'zustand';

import { SUBMIT_THERE } from '../../review/contract.ts';
import { usePull, withoutBidi } from '../../tab/window/shared.ts';
import type { ShipPlan } from '../contract.ts';
import { withBranch } from './chips.tsx';
import { askAgain, checking, jobsByKey, newerLabel, newerOf } from './merging.ts';
import {
  checkApproval,
  confirmShip,
  labelsOf,
  leaveShip,
  panelFromShip,
  seeShipNewer,
  shipAgain,
  stillFinding,
  submitFromShip,
} from './shipping.ts';
import {
  newerEnd,
  plannedSteps,
  revision,
  runningOf,
  shipLabel,
  shipTitle,
  shipWarning,
  type Again,
  type End,
  type StepWords,
} from './shipWords.ts';
import { merging, placeIn, shipping, statuses, type ShipDialog as Dialogue } from './store.ts';
import { confirmLabel, detailsOf, refusalText } from './words.ts';

/** The dialog's main button, as it is now. */
interface Primary {
  readonly label: string;
  readonly run: () => void;
  readonly busy: boolean;
  /** What it says while busy: "Approving…". */
  readonly working?: string | undefined;
  /** Whether it looks for an approval or a merge Lo can't tell went: "Check again". */
  readonly unconfirmed?: boolean | undefined;
}

/** What went wrong, above the foot. */
interface Trouble {
  readonly title: string;
  readonly reason?: string | undefined;
  readonly details?: string | undefined;
}

/** What the dialog shows now. */
interface Shown {
  /** The steps, the same from the question until it's done, but for their marks. */
  readonly body: ReactNode;
  /** A line under them, above the foot: what changed since the last plan, or how far a check is. */
  readonly line?: ReactNode;
  /** What went wrong, above the foot. */
  readonly problem?: Trouble | undefined;
  /** What it did, once it's done, above the foot, and whether it merged: the kiss marks that. */
  readonly done?: { readonly line: string; readonly landed: boolean } | undefined;
  /** Where it has got to, which the foot follows: nothing leaves it while it's `working`. */
  readonly state: DialogState;
  /** Its main button: busy while it works, "Done" once it has. */
  readonly primary: Primary;
}

/** What the main button says while main checks the plan, before and as it's confirmed. */
const CHECKING = 'Checking…';

/**
 * The steps, as a list, and what it warns of a push after your approval. The branch it merges into
 * is drawn as a branch wherever a step names it.
 */
function StepList({ steps, plan }: { steps: readonly StepWords[]; plan: ShipPlan }) {
  const warning = shipWarning(plan);
  return (
    <>
      <Steps
        label="Steps"
        steps={steps.map((step) => ({
          ...step,
          title: withBranch(step.title, plan.base),
          detail: step.detail === undefined ? undefined : withBranch(step.detail, plan.base),
        }))}
      />
      {warning !== undefined && (
        <Callout tone="warning" role="status">
          {withoutBidi(warning)}
        </Callout>
      )}
    </>
  );
}

/** What changed since the last plan, under the steps. */
function noteLine(note: string | undefined): ReactNode {
  return note === undefined ? undefined : (
    <p role="status" className="m-0 text-fg text-small">
      {withoutBidi(note)}
    </p>
  );
}

/**
 * The main button where it stopped, as `again` says, for view `id`'s pull request `number`;
 * `looking` while "Check again" looks for an approval whose answer was lost.
 */
function againOf(again: Again, id: string, number: number, looking: boolean): Primary {
  switch (again.kind) {
    case 'try':
      return { label: 'Try again', run: shipAgain, busy: false };
    case 'look':
      return {
        label: 'Check again',
        run: checkApproval,
        busy: looking,
        working: CHECKING,
        unconfirmed: true,
      };
    case 'panel':
      return { label: 'Merge panel', run: () => panelFromShip(id, number), busy: false };
    case 'onGithub':
      return { label: SUBMIT_THERE, run: () => submitFromShip(again.repo, number), busy: false };
    case 'check': {
      const { key } = again.job;
      return {
        label: 'Check again',
        run: () => void askAgain(key),
        busy: checking(key),
        working: CHECKING,
        unconfirmed: true,
      };
    }
    case 'newer': {
      const newer = newerOf(id, again.refusal, again.head);
      if (newer === undefined) return { label: 'Try again', run: shipAgain, busy: false };
      return {
        label: newerLabel(id, newer),
        run: () => seeShipNewer(id, again.refusal, again.head),
        // Busy until Lo has read the newer revision.
        busy: newer.to === undefined,
      };
    }
    default:
      again satisfies never;
      return { label: 'Try again', run: shipAgain, busy: false };
  }
}

/**
 * The foot and the line above it for how a run stands, `end`; `merged` once what it sent merged,
 * which the kiss marks, and `looking` while "Check again" looks for a lost approval.
 */
function endShown(
  end: End,
  id: string,
  number: number,
  label: string,
  merged = false,
  looking = false,
): Pick<Shown, 'primary' | 'state' | 'problem' | 'done'> {
  switch (end.kind) {
    case 'running':
      return {
        state: 'working',
        primary: { label, run: () => undefined, busy: true, working: end.working },
      };
    case 'done':
      return {
        state: 'done',
        primary: { label: 'Done', run: leaveShip, busy: false },
        done: { line: end.line, landed: merged },
      };
    case 'failed':
      return {
        state: 'failed',
        primary: againOf(end.again, id, number, looking),
        problem: { title: end.title, reason: end.reason, details: end.details },
      };
    default:
      end satisfies never;
      return { state: 'done', primary: { label: 'Done', run: leaveShip, busy: false } };
  }
}

function shownOf(dialog: Dialogue): Shown {
  switch (dialog.kind) {
    case 'planning':
      return {
        state: 'ask',
        primary: { label: shipLabel(), run: () => undefined, busy: true, working: CHECKING },
        body: undefined,
      };
    case 'confirm': {
      const { plan } = dialog;
      return {
        // Pressed, main checks it again before anything is sent, and runs it: nothing leaves it.
        state: dialog.sending ? 'working' : 'ask',
        primary: {
          label: shipLabel(plan),
          run: confirmShip,
          busy: dialog.sending,
          working: CHECKING,
        },
        body: <StepList steps={plannedSteps(plan)} plan={plan} />,
        line: noteLine(dialog.note),
      };
    }
    case 'refused': {
      const { plan, refusal } = dialog;
      const body = plan && <StepList steps={plannedSteps(plan)} plan={plan} />;
      const head = plan?.head ?? refusal.newer?.from;
      const details = detailsOf(refusal);
      const said = refusalText(refusal);
      // Lo is still finding out where its merge would go: that's progress, not a failure, and the
      // dialog asks again as it goes.
      if (stillFinding(dialog)) {
        return {
          state: 'ask',
          primary: { label: shipLabel(), run: () => undefined, busy: true, working: CHECKING },
          body,
          line: said === '' ? undefined : noteLine(said),
        };
      }
      if (refusal.newer !== null && head !== undefined) {
        const end = newerEnd(dialog.number, refusal, head);
        return {
          body,
          ...endShown(
            end.kind === 'failed' ? { ...end, details } : end,
            dialog.id,
            dialog.number,
            shipLabel(plan),
          ),
        };
      }
      return {
        body,
        state: 'failed',
        primary: { label: 'Try again', run: shipAgain, busy: false },
        problem: {
          // Asked before anything was sent: main couldn't plan it, or checking it again stopped it.
          title: plan ? `Couldn’t approve #${dialog.number}` : `Couldn’t check #${dialog.number}`,
          reason: said === '' ? undefined : said,
          details,
        },
      };
    }
    case 'running': {
      const { plan } = dialog;
      const view = shipping.getState().runs.get(plan.key);
      const phase = view?.phase;
      const job = phase?.kind === 'sending' ? jobsByKey(phase.job) : undefined;
      const shown = runningOf(plan, view, job);
      return {
        body: <StepList steps={shown.steps} plan={plan} />,
        ...endShown(
          shown.end,
          plan.id,
          plan.number,
          shipLabel(plan),
          job?.state.kind === 'merged',
          dialog.looking === true,
        ),
      };
    }
    default:
      dialog satisfies never;
      throw new Error(`a dialog Lo doesn’t know: ${JSON.stringify(dialog)}`);
  }
}

/** The longest of `words`, which a button holds the room of from its first draw. */
function widestOf(words: readonly (string | undefined)[]): string {
  return words.reduce<string>(
    (wide, word) => (word && word.length > wide.length ? word : wide),
    '',
  );
}

/** What the main button may say, so it keeps one width from checking to done. */
const WORDS = [
  shipLabel(),
  // On your own pull request, what follows the approval it skips.
  confirmLabel({ kind: 'enqueue', number: 0 }),
  confirmLabel({ kind: 'autoMerge', number: 0 }),
  CHECKING,
  'Approving…',
  'Merging…',
  'Adding…',
  'Turning on…',
  'Try again',
  'Check again',
  'Merge panel',
];

/** What's done, beside the mark's kiss where it merged, which plays once. */
function DoneRow({ line, landed }: { line: string; landed: boolean }) {
  return (
    <div className="flex items-center gap-12">
      {landed && <LogoMotion play="kiss" className="size-40" decorative />}
      <p role="status" className="m-0 text-fg text-ui">
        {withoutBidi(line)}
      </p>
    </div>
  );
}

/** The view a dialog is about, and its pull request's number. */
function aboutOf(dialog: Dialogue | undefined): { id: string; number: number } {
  if (!dialog) return { id: '', number: 0 };
  return dialog.kind === 'planning' || dialog.kind === 'refused'
    ? { id: dialog.id, number: dialog.number }
    : { id: dialog.plan.id, number: dialog.plan.number };
}

/** The revision it approves, once the plan names it, else the head the merge status last read. */
function headOf(dialog: Dialogue | undefined, id: string): string | undefined {
  if (dialog && dialog.kind !== 'planning' && dialog.plan) return dialog.plan.head;
  const view = statuses.getState().views.get(id);
  return view?.kind === 'known' && view.state.head !== '' ? view.state.head : undefined;
}

/** The dialog, open while the store says. */
export function ShipDialog() {
  const dialog = useStore(shipping, (state) => state.dialog);
  // Read for their changes: the run, the merge it sent, what's being checked again, and a newer
  // push read since.
  useStore(shipping, (state) => state.runs);
  useStore(merging, (state) => state.jobs);
  useStore(merging, (state) => state.checking);
  useStore(statuses);
  const { id, number } = aboutOf(dialog);
  const pull = usePull(id);
  useReplan(dialog, id);
  const shown = dialog && shownOf(dialog);
  const open = dialog !== undefined;
  const head = headOf(dialog, id);
  const plan = dialog && dialog.kind !== 'planning' ? dialog.plan : undefined;
  // "Add a CLI flag · r3", the same in every state.
  const description = [pull?.header?.title ?? '', head ? revision(labelsOf(id), head) : '']
    .filter((part) => part !== '')
    .join(' · ');
  const primary = shown?.primary;
  const failed = shown?.state === 'failed';
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) leaveShip();
      }}
      title={open ? shipTitle(number, plan) : shipLabel()}
      description={description === '' ? undefined : withoutBidi(description)}
      size="md"
      state={shown?.state}
      action={{
        label: failed ? shipLabel(plan) : (primary?.label ?? shipLabel(plan)),
        again: failed ? (primary?.label ?? null) : undefined,
        unconfirmed: failed && primary?.unconfirmed === true,
        onRun: () => primary?.run(),
        busy: primary?.busy === true,
        working: primary?.working,
        widest: widestOf([...WORDS, primary?.label]),
      }}
      container={document.getElementById('root')}
      testId="ship-confirm"
    >
      {shown?.body}
      {shown?.line}
      {shown?.problem && (
        <Problem
          layout="inline"
          title={withoutBidi(shown.problem.title)}
          reason={
            shown.problem.reason === undefined ? undefined : withoutBidi(shown.problem.reason)
          }
          details={shown.problem.details}
        />
      )}
      {shown?.done !== undefined && <DoneRow line={shown.done.line} landed={shown.done.landed} />}
    </Dialog>
  );
}

/** How long the dialog waits before it asks main again for a plan it's still finding out. */
const REPLAN_AFTER = 30_000;

/**
 * While main is still finding out where the merge after approving in `dialog` would go, as while
 * it looks up a stack's branches, asks it again whenever view `id`'s status says that anew, and
 * after a while if it doesn't.
 */
function useReplan(dialog: Dialogue | undefined, id: string): void {
  const waiting = stillFinding(dialog);
  const place = useStore(statuses, (all) => placeIn(id, all));
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(shipAgain, REPLAN_AFTER);
    return () => clearTimeout(timer);
  }, [waiting, dialog]);
  const last = useRef(place);
  useEffect(() => {
    if (waiting && last.current !== place) shipAgain();
    last.current = place;
  }, [waiting, place]);
}
