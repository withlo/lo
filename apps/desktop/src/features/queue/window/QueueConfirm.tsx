// The merge queue's dialog, in the tab feature's `tab.dialogs` slot: the change `dd` or `J` asks for,
// under one title and one body from the moment it opens until it's done: the account, the queue,
// the entry and its place, and what else the change does. Only the line above the foot and the
// foot change. The main button is busy while main checks the change and while it's sent, and after
// a failure reads "Try again", or what the reason offers, with the failure above the foot and
// GitHub's own words behind Details; when GitHub's answer was lost it reads "Check again", which
// only looks. The foot is the shared dialog foot: Cancel stops the change until it's sent; once it's
// sent nothing leaves it until GitHub answers; Close leaves after a failure. The dialog closes once
// the change went, and a toast says so. A press made while main checks the change waits for the
// check, and goes if the entry, its place and what leaves with it are as they were shown.

import {
  Branch,
  Dialog,
  FactPerson,
  Facts,
  Problem,
  type DialogState,
  type FactItem,
} from '@lo/ui';
import type { ReactNode } from 'react';
import { useStore } from 'zustand';

import { loginImage } from '../../../window/images.ts';
import { withoutBidi } from '../../tab/window/shared.ts';
import type { ActPlan } from '../contract.ts';
import {
  acting,
  checkAgain,
  confirmAct,
  confirmLabel,
  confirmTitle,
  effectsOf,
  leaveAct,
  nextLabel,
  ordinal,
  reasonOf,
  tryAgain,
  workingWord,
  type Failure,
  type QueueDialog,
  type Sketch,
} from './acting.ts';

/** What the main button says while the change is checked, before it's sent. */
const CHECKING = 'Checking…';

/** What the dialog shows now, besides its title and its body, which stay. */
interface Shown {
  /** The line above the foot: what changed, why the question no longer stands, or what failed. */
  readonly line: ReactNode;
  /**
   * Its main button, if it has one now: busy while what it was pressed for runs, saying
   * `working`, and that's all that says so.
   */
  readonly primary:
    | {
        readonly label: string;
        readonly run: () => void;
        readonly busy: boolean;
        readonly working?: string;
      }
    | undefined;
  /**
   * Where it has got to, as the foot shows it: `ask` until the change is sent, when Cancel stops
   * it; `working` while it's sent, when nothing leaves it; `failed` once it didn't go, or isn't
   * known to have, or the question no longer stands, when Close leaves.
   */
  readonly state: DialogState;
}

/** What the change names, as facts: who, in which queue, and which entry, where it stands. */
function factsOf(
  named: Pick<Sketch, 'login' | 'branch' | 'number' | 'title' | 'position'>,
): FactItem[] {
  return [
    {
      label: 'As',
      value: <FactPerson login={named.login} image={loginImage(named.login, 'sm')} />,
    },
    { label: 'Queue', value: <Branch name={withoutBidi(named.branch)} base /> },
    {
      label: 'Pull request',
      value: (
        <span className="min-w-0 truncate">
          #{named.number} {withoutBidi(named.title)}
        </span>
      ),
    },
    ...(named.position > 0 ? [{ label: 'Place', value: ordinal(named.position) }] : []),
  ];
}

/** The plan the dialog shows, once main has made one. */
function planOf(dialog: QueueDialog): ActPlan | undefined {
  const { step } = dialog;
  return step.kind === 'planning' ? step.again : step.plan;
}

/** What else the change does, a line each: what leaves with the entry, once main has planned it. */
function effects(dialog: QueueDialog): string[] {
  return effectsOf({ kind: dialog.sketch.kind, above: planOf(dialog)?.above ?? [] });
}

/**
 * What the change will do: the same from the check to the end, so nothing in it moves as its
 * button is pressed. What leaves with an entry shows once main has planned it.
 */
function bodyOf(dialog: QueueDialog): ReactNode {
  return (
    <>
      <Facts items={factsOf(planOf(dialog) ?? dialog.sketch)} />
      {effects(dialog).map((line) => (
        <p key={line} className="m-0 text-fg text-small">
          {withoutBidi(line)}
        </p>
      ))}
    </>
  );
}

/** A line above the foot that needs no answer. */
function Line({ children }: { children: string }) {
  return (
    <p role="status" className="m-0 text-fg text-small">
      {withoutBidi(children)}
    </p>
  );
}

/** What went wrong, above the foot: what failed, why, and GitHub's own words behind Details. */
function FailureLine({ failure }: { failure: Failure }) {
  return (
    <Problem
      title={withoutBidi(failure.title)}
      reason={reasonOf(failure)}
      details={failure.details}
    />
  );
}

function shownOf(dialog: QueueDialog): Shown {
  const { sketch, step } = dialog;
  const label = confirmLabel(sketch.kind);
  switch (step.kind) {
    case 'planning':
      return {
        state: 'ask',
        primary: { label, run: () => undefined, busy: true, working: CHECKING },
        line: step.note !== undefined && <Line>{step.note}</Line>,
      };
    case 'ask':
      return {
        state: 'ask',
        primary: { label, run: confirmAct, busy: false, working: CHECKING },
        line: step.note !== undefined && <Line>{step.note}</Line>,
      };
    case 'checking':
      return {
        // Main checks it again before it's sent: Cancel still stops it.
        state: 'ask',
        primary: { label, run: () => undefined, busy: true, working: workingWord(sketch.kind) },
        line: undefined,
      };
    case 'sent':
      return {
        state: 'working',
        primary: { label, run: () => undefined, busy: true, working: workingWord(sketch.kind) },
        line: undefined,
      };
    case 'gone':
      return { state: 'failed', primary: undefined, line: <Line>{step.why}</Line> };
    case 'failed': {
      const again = nextLabel(step.failure.next);
      return {
        state: 'failed',
        primary: again === undefined ? undefined : { label: again, run: tryAgain, busy: false },
        line: <FailureLine failure={step.failure} />,
      };
    }
    case 'unknown':
      return {
        state: 'failed',
        primary: { label: 'Check again', run: checkAgain, busy: step.looking, working: CHECKING },
        line: <FailureLine failure={step.failure} />,
      };
    default:
      step satisfies never;
      throw new Error(`a step Lo doesn’t know: ${JSON.stringify(step)}`);
  }
}

/**
 * What a press sends, as the dialog says it, while it asks: as which account, in which queue, to
 * which entry, at which place, what else it does, and what changed since it was last asked.
 */
function asksOf(dialog: QueueDialog): string | undefined {
  const { sketch, step } = dialog;
  if (step.kind !== 'planning' && step.kind !== 'ask') return undefined;
  const plan = planOf(dialog);
  const { login, branch, number, position } = plan ?? sketch;
  return JSON.stringify([login, branch, number, position, effects(dialog), step.note]);
}

/** The dialog, open while the queue's store says. */
export function QueueConfirm() {
  const dialog = useStore(acting, (state) => state.dialog);
  const shown = dialog && shownOf(dialog);
  const working = dialog === undefined ? CHECKING : workingWord(dialog.sketch.kind);
  return (
    <Dialog
      open={dialog !== undefined}
      onOpenChange={(next) => {
        if (!next) leaveAct();
      }}
      title={dialog && withoutBidi(confirmTitle(dialog.sketch))}
      size="sm"
      state={shown?.state}
      action={
        shown && {
          label: shown.primary?.label ?? confirmLabel(dialog.sketch.kind),
          working: shown.primary?.working,
          onRun: () => shown.primary?.run(),
          busy: shown.primary?.busy === true,
          // An entry removed loses its place for good.
          tone: dialog.sketch.kind === 'remove' ? 'danger' : 'primary',
          asks: asksOf(dialog),
          pressed: working,
          // After a failure, what it does then, if anything: else Close alone.
          again: shown.state === 'failed' ? (shown.primary?.label ?? null) : undefined,
          // GitHub's answer was lost: Lo can't tell whether it went.
          unconfirmed: dialog.step.kind === 'unknown',
          // As wide while it works as at rest.
          widest: working.length > CHECKING.length ? working : CHECKING,
        }
      }
      container={document.getElementById('root')}
      testId="queue-confirm"
    >
      {dialog && bodyOf(dialog)}
      {shown?.line}
    </Dialog>
  );
}
