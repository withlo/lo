// What the merge panel's main button does now, by what's on screen: merge, straight in or into the
// merge queue; turn on auto-merge, while waits are all that's in the way; merge past the rules, once
// the reader asked to; or check how a merge went that Lo can't tell of. It's the one thing `⌘⏎` does.
// It can be pressed; or it's busy, while Lo reads what a press takes, or as it's pressed; or it's dimmed,
// and says why. A press names all the panel said, so one made while Lo is reading goes only for that.
// Nothing here draws or reads a store.

import type { Asked, MergeState, Method, PlanKind, Shown } from '../contract.ts';
import { listOf, typedUnder } from './bypass.ts';
import { merges, type Sent } from './standing.ts';
import type { Panel } from './store.ts';
import {
  cantAutoMerge,
  cantMerge,
  cantOverride,
  confirmLabel,
  confirmWorking,
  offerIn,
  panelLabel,
  shownMethod,
  type Who,
} from './words.ts';

/** What a press of the main button sends: all the panel says of it. */
export interface Press {
  readonly asked: Asked;
  /** Main's key for it, or nothing while Lo is still reading what it takes. */
  readonly key: string | undefined;
  readonly shown: PressShown;
  /** The pull request's number as typed under the rules listed, for a merge past them. */
  readonly typed: string | undefined;
}

/** All the panel says of what a press sends, as {@link Shown} has it, or of a merge past the rules. */
export type PressShown = Omit<Shown, 'kind'> & { readonly kind: PlanKind };

/**
 * Whether the main button can be pressed, or is busy, saying `working`, or can't be, for `why`: while
 * it's busy, that's why a press meanwhile isn't kept, where it isn't.
 */
export type LitNow =
  | { readonly kind: 'ready' }
  | { readonly kind: 'busy'; readonly working: string; readonly why?: string | undefined }
  | { readonly kind: 'off'; readonly why: string };

/** The panel's main button. */
export interface Lit {
  /** What it does: one of what the panel offers, or `check`, which only looks at GitHub. */
  readonly does: Asked | 'check';
  readonly label: string;
  readonly now: LitNow;
  /** What a press made now sends, if anything: not one made again before the first has gone. */
  readonly press: Press | undefined;
}

/** What the panel shows, for {@link litOf}. */
export interface PanelNow {
  /** The merge status, as the panel shows it. */
  readonly state: MergeState;
  readonly number: number;
  readonly who: Who;
  /** The head on screen, which is all that merges. */
  readonly head: string;
  readonly panel: Pick<Panel, 'method' | 'bypass' | 'sending'>;
  /** The last merge write Lo sent of it. */
  readonly sent: Sent | undefined;
  /** GitHub is being asked again how that one went. */
  readonly checking: boolean;
  /** Why nothing is sent from the view now, whatever its status says. */
  readonly off: string | undefined;
  /** Why this revision can't merge: "Showing r3. r5 is newest". */
  readonly old: string | undefined;
}

/** What the button says while Lo is still finding out what would merge, or how a merge went. */
export const CHECKING = 'Checking…';

/** What checks how a merge went that Lo can't tell of. */
export const CHECK_AGAIN = 'Check again';

/** Why nothing goes where main says the status has the reason, and it has none Lo knows. */
const NOT_KNOWN = 'Merge status isn’t known';

/** What the panel asks of main now: past the rules once the reader asked to, and else what goes. */
export function askedOf(state: MergeState, bypass: unknown): Asked {
  if (bypass !== undefined && state.override.kind === 'override') return 'override';
  return state.auto.kind === 'on' ? 'autoMerge' : 'merge';
}

/** How what's `asked` goes, as far as the status says, where main hasn't said yet. */
function kindOf(state: MergeState, asked: Asked): PlanKind {
  const queued = state.queue.required;
  switch (asked) {
    case 'merge':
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

/**
 * All the panel says of what's `asked` of it, with the method `chosen` in it, as `who`: what main offers,
 * or, while Lo is still reading, what the status alone says of the revision on screen, `head`.
 */
export function pressShown(
  state: MergeState,
  asked: Asked,
  { who, head, chosen }: { who: Who; head: string; chosen: Method | undefined },
): PressShown {
  const method = shownMethod(state, chosen, asked) ?? null;
  const offer = offerIn(state.offers[asked]);
  if (offer) {
    const { login, kind, base, named, together, commits } = offer;
    return { login, kind, method, base, head: offer.head, named, together, commits };
  }
  const { blockers, unchecked, partial, afterPush, queue, commits } = state;
  return {
    login: who.login,
    kind: kindOf(state, asked),
    method,
    base: state.base,
    head,
    named: asked === 'merge' ? null : { blockers, unchecked, partial, afterPush, queue },
    together: null,
    commits,
  };
}

/** Whether what's `asked` can go now, or is still being read, or why not. */
export function goesNow({ state, number, who, off, old, panel }: PanelNow, asked: Asked): LitNow {
  const cant = { merge: cantMerge, autoMerge: cantAutoMerge, override: cantOverride }[asked];
  const why = cant(state, number, who) ?? off ?? old;
  if (why !== undefined) return { kind: 'off', why };
  const offering = state.offers[asked];
  switch (offering.kind) {
    case 'goes': {
      const typed = panel.bypass && typedUnder(panel.bypass, listOf(offering.offer));
      return asked === 'override' && typed !== String(number)
        ? { kind: 'off', why: `Type ${number} first` }
        : { kind: 'ready' };
    }
    case 'reading':
      // Its number counts only under a list that's whole.
      return asked === 'override'
        ? { kind: 'busy', working: CHECKING, why: 'Rules are still being checked' }
        : { kind: 'busy', working: CHECKING };
    case 'no':
      return { kind: 'off', why: offering.why };
    case 'old':
      return { kind: 'off', why: 'A newer revision is on GitHub' };
    case 'status':
      return { kind: 'off', why: NOT_KNOWN };
    default:
      offering satisfies never;
      return { kind: 'off', why: NOT_KNOWN };
  }
}

/**
 * The panel's main button, or none where there's nothing to send: it's on its way, in the merge queue,
 * or auto-merge is on, and GitHub does the rest. As it's pressed it stays, busy, until the panel goes,
 * or, held, until Lo has read what it takes.
 */
export function litOf(now: PanelNow): Lit | undefined {
  const { state, number, who, head, panel, sent, checking } = now;
  if (sent?.needs && sent.job.state.kind === 'unknown' && sent.job.state.shows !== 'open') {
    return {
      does: 'check',
      label: CHECK_AGAIN,
      now: checking ? { kind: 'busy', working: CHECKING } : { kind: 'ready' },
      press: undefined,
    };
  }
  if (panel.sending === undefined && sent?.going && merges(sent.job)) return undefined;
  const asked = askedOf(state, panel.bypass);
  if (asked === 'merge' && state.verdict !== 'ready') {
    if (state.verdict === 'queued' || state.autoMerge !== null) return undefined;
  }
  const offer = offerIn(state.offers[asked]);
  const shown = pressShown(state, asked, { who, head, chosen: panel.method });
  const label =
    offer || asked !== 'merge'
      ? confirmLabel({ ...shown, number })
      : panelLabel(state.place ?? undefined, shown.kind === 'enqueue', number);
  const held = sent?.held === true || panel.sending === 'hold';
  if (held || panel.sending !== undefined) {
    const working = held ? CHECKING : confirmWorking(shown);
    return { does: asked, label, now: { kind: 'busy', working }, press: undefined };
  }
  const typed =
    asked === 'override' && panel.bypass ? typedUnder(panel.bypass, listOf(offer)) : undefined;
  return {
    does: asked,
    label,
    now: goesNow(now, asked),
    press:
      offer === undefined && asked === 'override'
        ? undefined
        : { asked, key: offer?.key, shown, typed },
  };
}
