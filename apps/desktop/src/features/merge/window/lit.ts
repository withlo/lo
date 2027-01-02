// What the merge panel's main button does now, by what's on screen: merge, straight in or into the
// merge queue; turn on auto-merge, while waits are all that's in the way; approve first and then do
// what GitHub allows, or merge past the rules, once the reader asked to; check how one went that Lo
// can't tell of; or read again what the merge takes, where Lo couldn't. It's the one thing `⌘⏎` does.
// What the panel's title says goes with it, so the two never say different things.
// It can be pressed; or it's busy, while Lo reads what a press takes, or as it's pressed; or it's dimmed,
// and says why. A press names all the panel said, so one made while Lo is reading goes only for that.
// Nothing here draws or reads a store.

import type { Asked, MergeState, Method, Offering, PlanKind, Shown } from '../contract.ts';
import { listOf, typedUnder } from './bypass.ts';
import { isDoing, type Sent } from './standing.ts';
import type { Panel } from './store.ts';
import {
  APPROVING,
  canCheck,
  cantAutoMerge,
  cantMerge,
  cantOverride,
  cantShip,
  confirmLabel,
  confirmWorking,
  knownIn,
  nothingToApprove,
  offerIn,
  panelLabel,
  shipLabel,
  shownMethod,
  STACK_UNREAD,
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
  /** What it does: one of what the panel offers, or `check` and `tryAgain`, which only read. */
  readonly does: Asked | 'check' | 'tryAgain';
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
  readonly panel: Pick<Panel, 'method' | 'bypass' | 'ship' | 'sending' | 'trying'>;
  /** The last merge write Lo sent of it. */
  readonly sent: Sent | undefined;
  /** GitHub is being asked again how that one went. */
  readonly checking: boolean;
  /** Why nothing is sent from the view now, whatever its status says. */
  readonly off: string | undefined;
  /**
   * Why your approval can't go now, for a comment that goes with it: it waits for a file to upload, or
   * Lo looks whether it was sent.
   */
  readonly held: string | undefined;
  /** Why this revision can't merge: "Showing r3. r5 is newest". */
  readonly old: string | undefined;
}

/** What the button says while Lo is still finding out what would merge, or how a merge went. */
export const CHECKING = 'Checking…';

/** What checks how a merge went that Lo can't tell of. */
export const CHECK_AGAIN = 'Check again';

/** What reads again what the merge takes. */
export const TRY_AGAIN = 'Try again';

/** Why nothing goes where main says the status has the reason, and it has none Lo knows. */
const NOT_KNOWN = 'Merge status isn’t known';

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
  const known = knownIn(state.offers[asked]);
  if (known) {
    const { login, kind, base, named, together, approval, commits } = known;
    return { login, kind, method, base, head: known.head, named, together, approval, commits };
  }
  const { blockers, unchecked, partial, afterPush, queue, commits } = state;
  // What's left to wait for once you've approved isn't the status's to say.
  const plain = asked === 'merge' || asked === 'ship';
  return {
    login: who.login,
    kind: kindOf(state, asked),
    method,
    base: state.base,
    head,
    named: plain ? null : { blockers, unchecked, partial, afterPush, queue },
    together: null,
    commits,
  };
}

/** Why a press for what's `asked` isn't kept while Lo reads what `offering` takes, where it isn't. */
function cantHold(offering: Offering, asked: Asked): string | undefined {
  // Its number counts only under a list that's whole.
  if (asked === 'override') return 'Rules are still being checked';
  // Nothing is approved before the panel has said what.
  return asked === 'ship' && !knownIn(offering)
    ? 'What you’d approve is still being checked'
    : undefined;
}

/** Why what's `asked` can't go now, whatever main offers. */
function cantGo(
  { state, number, who, off, held, old }: PanelNow,
  asked: Asked,
): string | undefined {
  const cant = {
    merge: cantMerge,
    autoMerge: cantAutoMerge,
    override: cantOverride,
    ship: cantShip,
  }[asked];
  const why = cant(state, number, who) ?? off ?? old;
  return why ?? (asked === 'ship' ? held : undefined);
}

/** Whether what's `asked` can go now, or is still being read, or why not. */
export function goesNow(now: PanelNow, asked: Asked): LitNow {
  const { state, number, panel } = now;
  const why = cantGo(now, asked);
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
      return { kind: 'busy', working: CHECKING, why: cantHold(offering, asked) };
    case 'unread':
      return { kind: 'off', why: STACK_UNREAD };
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

/** Whether what the merge takes is being read again, as the reader asked. */
export function isTrying({ place }: MergeState, { trying }: Pick<Panel, 'trying'>): boolean {
  return place?.kind === 'unread' && place.tries === trying;
}

/**
 * The panel's main button, or none where there's nothing to send: it's on its way, in the merge queue,
 * or auto-merge is on, and GitHub does the rest. As it's pressed it stays, busy, until the panel goes,
 * or, held, until Lo has read what it takes.
 */
export function litOf(now: PanelNow): Lit | undefined {
  const { state, number, who, head, panel, sent, checking } = now;
  if (sent?.needs && canCheck(sent.job.state) && sent.job.state.shows !== 'open') {
    return {
      does: 'check',
      label: CHECK_AGAIN,
      now: checking ? { kind: 'busy', working: CHECKING } : { kind: 'ready' },
      press: undefined,
    };
  }
  const going = sent?.going === true && isDoing(sent.job);
  if (panel.sending === undefined && going) return undefined;
  const asked = askedOf(state, panel);
  if (asked === 'merge' && state.verdict !== 'ready') {
    if (state.verdict === 'queued' || state.autoMerge !== null) return undefined;
  }
  const offer = offerIn(state.offers[asked]);
  const shown = pressShown(state, asked, { who, head, chosen: panel.method });
  const label =
    asked === 'ship'
      ? shipLabel(shown.approval)
      : offer || asked !== 'merge'
        ? confirmLabel({ ...shown, number })
        : panelLabel(state.place ?? undefined, shown.kind === 'enqueue', number);
  const held = sent?.held === true || panel.sending === 'hold';
  if (held || panel.sending !== undefined) {
    const sending = asked === 'ship' ? APPROVING : confirmWorking(shown);
    const working = held ? CHECKING : sending;
    return { does: asked, label, now: { kind: 'busy', working }, press: undefined };
  }
  if (state.offers[asked].kind === 'unread' && cantGo(now, asked) === undefined) {
    const lit: LitNow = isTrying(state, panel)
      ? { kind: 'busy', working: CHECKING }
      : { kind: 'ready' };
    return { does: 'tryAgain', label: TRY_AGAIN, now: lit, press: undefined };
  }
  const typed =
    asked === 'override' && panel.bypass ? typedUnder(panel.bypass, listOf(offer)) : undefined;
  return {
    does: asked,
    label,
    now: goesNow(now, asked),
    press:
      offer || cantHold(state.offers[asked], asked) === undefined
        ? { asked, key: offer?.key, shown, typed }
        : undefined,
  };
}

/**
 * What the panel's title is of, while nothing is merging: `pressed`, what the main button is doing as
 * it's pressed; `reading`, that Lo is still reading what a press would take; `unread`, that it
 * couldn't; `ended`, how the last press ended, which the reader hasn't seen; `refused`, that it
 * doesn't merge from here; `yours`, that it only needs your approval, which a press gives first; or
 * `status`, how GitHub has it.
 */
export type TitleOf = 'pressed' | 'reading' | 'unread' | 'ended' | 'refused' | 'yours' | 'status';

/**
 * Whether your approval is all that's in the way, as far as Lo can tell: what main offers after it is
 * the merge itself, or its entry in the queue, not auto-merge, which waits for more.
 */
function needsYours({ press }: Lit): boolean {
  const { approval, kind } = press?.shown ?? {};
  return approval?.alone === false && (kind === 'merge' || kind === 'enqueue');
}

/** What the panel's title is of, over the main button `lit`. */
export function titleOf({ state, panel, sent }: PanelNow, lit: Lit | undefined): TitleOf {
  if (panel.sending !== undefined) return 'pressed';
  if (lit?.does === 'tryAgain') return lit.now.kind === 'busy' ? 'reading' : 'unread';
  if (sent?.needs) return 'ended';
  // What waits, or is in the way, is so whatever else Lo reads.
  if (state.verdict !== 'ready') return lit && needsYours(lit) ? 'yours' : 'status';
  if (lit?.now.kind === 'busy') return 'reading';
  return lit?.does === 'merge' && state.offers.merge.kind === 'no' ? 'refused' : 'status';
}
