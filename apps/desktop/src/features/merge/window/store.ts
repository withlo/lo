// What the window knows of each view's merge status, as main last said, and of its merge panel:
// whether it's open, the reason the keyboard is on, the method chosen, the squash commit's text as
// GitHub would start it and as the reader typed it, which main keeps too. And of merging: each merge
// Lo sent, by its pull request, as main last said. And of approve and ship: its dialog, each run as
// main last said, and what the auto-merge watch last said of each pull request.
// Only this feature writes here.

import type { ProblemAction } from '@lo/ui';
import { createStore } from 'zustand/vanilla';

import { tabState } from '../../tab/window/shared.ts';
import type { Bypass } from './bypass.ts';
import type {
  JobView,
  MergeStatusView,
  MergeView,
  Method,
  Placement,
  Refusal,
  ShipPlan,
  ShipView,
  Watched,
} from '../contract.ts';

export interface StatusState {
  /** Each view's status, by its id, as main last said. */
  readonly views: ReadonlyMap<string, MergeView>;
}

export const statuses = createStore<StatusState>()(() => ({ views: new Map() }));

/** Takes a view's status as main says it. */
export function takeStatus({ id, view }: MergeStatusView): void {
  const views = new Map(statuses.getState().views);
  views.set(id, view);
  statuses.setState({ views });
}

/** Forgets a closed view's status. */
export function forgetStatus(id: string): void {
  if (!statuses.getState().views.has(id)) return;
  const views = new Map(statuses.getState().views);
  views.delete(id);
  statuses.setState({ views });
}

/**
 * The squash commit's text as GitHub would start it, for the head and title it was read at:
 * being read, read, or why GitHub didn't say.
 */
export type Squash =
  | { readonly kind: 'none' }
  | { readonly kind: 'reading'; readonly at: string }
  | {
      readonly kind: 'read';
      readonly at: string;
      readonly title: string;
      readonly message: string;
    }
  | { readonly kind: 'failed'; readonly at: string; readonly why: string };

/** A view's merge panel. */
export interface Panel {
  readonly open: boolean;
  /** Where the control that opened it was clicked, from the window's left, if it was clicked. */
  readonly at: number | undefined;
  /** The reason the keyboard is on, by its row's key. */
  readonly focused: string | undefined;
  /** The method chosen in the panel, until another is. */
  readonly method: Method | undefined;
  /** The squash commit's title and message as the reader typed them: empty leaves GitHub's. */
  readonly title: string;
  readonly message: string;
  /** The account whose they are, once what main kept of them has been read. */
  readonly typedAs: string | undefined;
  readonly squash: Squash;
  /**
   * The pull request's number as typed to merge past the rules, once "Bypass rules…" was pressed,
   * which gave way to its field.
   */
  readonly bypass: Bypass | undefined;
  /**
   * What it was asked to do is with main, which hasn't said yet whether it went, or whether it's held
   * until Lo has read what it takes.
   */
  readonly sending: 'confirm' | 'hold' | undefined;
  /** The press made in it that main holds, by its key: once that goes, it closes. */
  readonly held: string | undefined;
  /** What had changed of what was pressed for, so nothing went, until it's pressed again or closes. */
  readonly note: string | undefined;
  /**
   * What went wrong with what the panel was asked to do, until it's asked again or the panel
   * closes.
   */
  readonly trouble: PanelTrouble | undefined;
}

/** A failure the panel shows: what failed, why, GitHub's own text, and what to do, if anything. */
export interface PanelTrouble {
  readonly title: string;
  readonly reason: string | undefined;
  readonly details: string | undefined;
  readonly action?: ProblemAction | undefined;
}

export const panels = tabState<Panel>(() => ({
  open: false,
  at: undefined,
  focused: undefined,
  method: undefined,
  title: '',
  message: '',
  typedAs: undefined,
  squash: { kind: 'none' },
  bypass: undefined,
  sending: undefined,
  held: undefined,
  note: undefined,
  trouble: undefined,
}));

/** Where the pull request of `view` sits, as its status says: nothing until Lo has worked it out. */
export function placementIn(view: MergeView | undefined): Placement | undefined {
  return view?.kind === 'known' ? (view.state.place ?? undefined) : undefined;
}

/** Where view `id`'s pull request sits, as text, which changes only as its status says so anew. */
export function placeIn(id: string, { views }: StatusState): string {
  return JSON.stringify(placementIn(views.get(id)) ?? null);
}

export interface MergingState {
  /** The merges Lo sent, by their pull request ({@link pullKey}), as main last said. */
  readonly jobs: ReadonlyMap<string, JobView>;
  /** The keys of the merges whose end the reader has seen. */
  readonly seen: ReadonlySet<string>;
  /** The keys of the merges GitHub is being asked about again, as "Check again" does. */
  readonly checking: ReadonlySet<string>;
  /** The views whose auto-merge is being turned off, until main answers. */
  readonly turningOff: ReadonlySet<string>;
}

export const merging = createStore<MergingState>()(() => ({
  jobs: new Map(),
  seen: new Set(),
  checking: new Set(),
  turningOff: new Set(),
}));

/** What names a pull request among the merges: its repository, ignoring case, and its number. */
export function pullKey(owner: string, repo: string, number: number): string {
  return `${owner.toLowerCase()}/${repo.toLowerCase()}#${number}`;
}

/** The merge Lo sent of view `tab`'s pull request, if it has one. */
export function jobOf(tab: { owner: string; repo: string; number: number }): JobView | undefined {
  return merging.getState().jobs.get(pullKey(tab.owner, tab.repo, tab.number));
}

/**
 * Approve and ship's dialog:
 *
 * - `planning`: main is planning it for view `id`, of pull request `number`;
 * - `confirm`: the plan, for the reader to confirm, with `note`, what changed since one before it,
 *   while `sending` the confirmation to main;
 * - `refused`: main refused it, for `refusal`, and nothing was sent: as it planned, for a newer push
 *   than the one on screen, or as it was confirmed, `plan`; or, for a refusal of kind `unread` or
 *   `where` with no plan, Lo is still finding out where its merge would go, and asks again;
 * - `running`: it was confirmed and runs, as `runs` says.
 */
export type ShipDialog =
  | { readonly kind: 'planning'; readonly id: string; readonly number: number }
  | {
      readonly kind: 'confirm';
      readonly plan: ShipPlan;
      readonly note: string | undefined;
      readonly sending: boolean;
    }
  | {
      readonly kind: 'refused';
      readonly id: string;
      readonly number: number;
      readonly plan: ShipPlan | undefined;
      readonly refusal: Refusal;
      /** It was planned from GitHub read again, as asking again plans it. */
      readonly afresh?: boolean | undefined;
    }
  | {
      readonly kind: 'running';
      readonly plan: ShipPlan;
      /** "Check again" is looking whether an approval whose answer was lost went through. */
      readonly looking?: boolean | undefined;
    };

export interface ShippingState {
  readonly dialog: ShipDialog | undefined;
  /** Each run, by its plan's key, as main last said. */
  readonly runs: ReadonlyMap<string, ShipView>;
  /** What the auto-merge watch last said, by its pull request ({@link pullKey}). */
  readonly watched: ReadonlyMap<string, Watched>;
}

export const shipping = createStore<ShippingState>()(() => ({
  dialog: undefined,
  runs: new Map(),
  watched: new Map(),
}));

/** The key of the merge approve and ship's dialog shows now, if it shows one. */
export function shipShows(): string | undefined {
  const { dialog, runs } = shipping.getState();
  if (dialog?.kind !== 'running') return undefined;
  const phase = runs.get(dialog.plan.key)?.phase;
  return phase?.kind === 'sending' ? phase.job : undefined;
}

/** Whether the merge named `key` was sent by approve and ship. */
export function shipSent(key: string): boolean {
  for (const run of shipping.getState().runs.values()) {
    if (run.phase.kind === 'sending' && run.phase.job === key) return true;
  }
  return false;
}
