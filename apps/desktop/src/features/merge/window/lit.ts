// What the merge panel's main button does now, by what's on screen: merge, straight in or into the
// merge queue; turn on auto-merge, while waits are all that's in the way; approve first and then do
// what GitHub allows, or merge past the rules, once the reader asked to; or check how one went that Lo
// can't tell of. It's the one thing `⌘⏎` does.
// Dimmed, it says why, and while Lo is still finding out what a press would send, it's busy, and a
// press made then goes if that's what it finds. Nothing here draws or reads a store.

import type { Asked, MergeState, PlanKind } from '../contract.ts';
import { approving, merges, type Sent } from './standing.ts';
import { placing, type Panel } from './store.ts';
import {
  APPROVING,
  cantAutoMerge,
  cantMerge,
  cantOverride,
  cantShip,
  confirmLabel,
  confirmWorking,
  nothingToApprove,
  panelLabel,
  placedWhy,
  shipLabel,
  shownMethod,
  type Who,
} from './words.ts';

/** The panel's main button. */
export interface Lit {
  /** What it does: one of what the panel offers, or `check`, which only looks at GitHub. */
  readonly does: Asked | 'check';
  readonly label: string;
  /** What it says while it's busy. */
  readonly working: string;
  readonly busy: boolean;
  /** What it says once it's pressed while Lo is still finding out: "Merging…". */
  readonly pressed: string;
  /** Why it can't be pressed now. */
  readonly off: string | undefined;
  /** What a press sends, as the panel says it, so one made while it's busy goes only for that. */
  readonly asks: string | undefined;
}

/** What the panel shows, for {@link litOf}. */
export interface PanelNow {
  /** The merge status, as the panel shows it. */
  readonly state: MergeState;
  readonly number: number;
  readonly who: Who;
  readonly panel: Pick<Panel, 'method' | 'bypass' | 'ship' | 'sending'>;
  /** The last merge write Lo sent of it. */
  readonly sent: Sent | undefined;
  /** GitHub is being asked again how that one went. */
  readonly checking: boolean;
  /** Why nothing is sent from the view now, whatever its status says. */
  readonly off: string | undefined;
  /** Why this revision can't merge: "r5 is out of date". */
  readonly old: string | undefined;
}

/** What the button says while Lo is still finding out what would merge, or how a merge went. */
export const CHECKING = 'Checking…';

/** What checks how a merge went that Lo can't tell of. */
export const CHECK_AGAIN = 'Check again';

/**
 * What the panel asks of main now: past the rules, or your approval first, once the reader asked to,
 * and else what goes, as where there's nothing of yours to approve.
 */
export function askedOf(
  state: MergeState,
  { bypass, ship }: Pick<Panel, 'bypass' | 'ship'>,
): Asked {
  if (bypass !== undefined && state.override.kind === 'override') return 'override';
  if (ship && !nothingToApprove(state)) return 'ship';
  return state.auto.kind === 'on' ? 'autoMerge' : 'merge';
}

/** How what's `asked` goes, as far as the status says, where main hasn't said yet. */
function kindOf(state: MergeState, asked: Asked): PlanKind {
  const queued = state.queue.required;
  switch (asked) {
    case 'merge':
    case 'ship':
      return queued ? 'enqueue' : 'merge';
    case 'autoMerge':
      return queued ? 'whenReady' : 'autoMerge';
    case 'override':
      return 'override';
    default:
      asked satisfies never;
      return 'merge';
  }
}

/** Why what's `asked` can't go now, if it can't. */
function whyNot({ state, number, who, off, old, panel }: PanelNow, asked: Asked) {
  const cant = {
    merge: cantMerge,
    autoMerge: cantAutoMerge,
    override: cantOverride,
    ship: cantShip,
  }[asked];
  const why = cant(state, number, who) ?? off ?? old;
  if (why !== undefined) return why;
  if (asked === 'merge')
    return placing(state.place ?? undefined) ? undefined : placedWhy(state.place ?? undefined);
  if (asked === 'override' && panel.bypass !== String(number)) return `Type ${number} first`;
  return undefined;
}

/**
 * The panel's main button, or none where there's nothing to send: it's in the merge queue, or
 * auto-merge is on, and GitHub does the rest.
 */
export function litOf(now: PanelNow): Lit | undefined {
  const { state, number, who, panel, sent, checking } = now;
  if (sent?.needs && sent.job.state.kind === 'unknown' && sent.job.state.shows !== 'open') {
    const look = { does: 'check', label: CHECK_AGAIN, off: undefined, asks: undefined } as const;
    return { ...look, busy: checking, working: CHECKING, pressed: CHECKING };
  }
  if (sent?.going && (merges(sent.job) || approving(sent.job))) {
    const approves = approving(sent.job);
    const working = approves ? APPROVING : confirmWorking({ kind: 'merge' });
    const label = approves
      ? shipLabel(undefined)
      : panelLabel(state.place ?? undefined, false, number);
    return {
      does: 'merge',
      label,
      off: undefined,
      asks: undefined,
      busy: true,
      working,
      pressed: working,
    };
  }
  const asked = askedOf(state, panel);
  if (asked === 'merge' && state.verdict !== 'ready') {
    if (state.verdict === 'queued' || state.autoMerge !== null) return undefined;
  }
  const offer = state.offers[asked];
  const kind = offer?.kind ?? kindOf(state, asked);
  const pressed = asked === 'ship' ? APPROVING : confirmWorking({ kind });
  const label =
    asked === 'ship'
      ? shipLabel(offer?.approval)
      : offer || asked !== 'merge'
        ? confirmLabel({ kind, number, together: offer?.together ?? null })
        : panelLabel(state.place ?? undefined, kind === 'enqueue', number);
  const off = whyNot(now, asked);
  const busy = panel.sending || (off === undefined && !offer);
  return {
    does: asked,
    label,
    off,
    busy,
    working: panel.sending ? pressed : CHECKING,
    pressed,
    asks: panel.sending
      ? undefined
      : JSON.stringify([
          asked,
          kind,
          offer?.login ?? who.login,
          shownMethod(state, panel.method, asked) ?? null,
          offer?.base ?? state.base,
          offer?.head ?? state.head,
          offer?.together ?? null,
          offer?.named ?? null,
          offer?.approval ?? null,
        ]),
  };
}
