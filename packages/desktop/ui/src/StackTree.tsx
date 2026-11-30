import { cva } from 'class-variance-authority';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';

import { Avatar } from './Avatar.tsx';
import { Collapse } from './Collapse.tsx';
import { handOffFocus } from './focus.ts';
import { useGiveUp } from './giveUp.ts';
import { Icon } from './Icon.tsx';
import type { IconName } from './icons.ts';
import { Skeletons, useWaited } from './Loading.tsx';
import { Skeleton, Spinner } from './Spinner.tsx';
import { STATE_ICONS, type PullRequestState } from './StatePill.tsx';
import { Tag } from './Tag.tsx';
import { Tooltip } from './Tooltip.tsx';

/** What a layer's reviews say. */
export type StackReview = 'approved' | 'changes' | 'required';

/** Where a layer's checks stand: all passing, some running, or one failing. */
export type StackChecks = 'passing' | 'running' | 'failing';

/**
 * Whether a layer has an overview: for the newest push, for an older one, one that can't be shown,
 * or none. A layer that can't have one, such as a layer from a fork, has no value at all.
 */
export type StackOverview = 'current' | 'stale' | 'error' | 'none';

/**
 * A layer's place in a run chosen to view as one diff: the run's first layer, one between, its last,
 * or the only one.
 */
export type StackRun = 'start' | 'middle' | 'end' | 'only';

/** One layer of the stack: a pull request, as its row shows it. */
export interface StackTreeLayer {
  /** What identifies the row, such as the layer's view. */
  key: string;
  number: number;
  title: string;
  state: PullRequestState;
  /** Who opened it, by login, with the address of their picture. A deleted account has none. */
  author?: { login: string; image: string | undefined } | undefined;
  /** Shown for an open layer; any other says its state in its place ("Draft", "Merged"). */
  review?: StackReview | undefined;
  checks?: StackChecks | undefined;
  /** Its place in the merge queue, counting from 1. */
  queue?: number | undefined;
  /** A layer whose lower layer was squash-merged. */
  needsRebase?: boolean | undefined;
  overview?: StackOverview | undefined;
  /**
   * How many of its files are viewed, of how many. `partial` when GitHub said only of the first
   * ones, so there may be more.
   */
  viewed?: { viewed: number; total: number; partial?: boolean | undefined } | undefined;
  /**
   * How many of its review threads are unresolved, shown while any are. `partial` when GitHub said
   * only of the first ones, so there may be more.
   */
  threads?: { unresolved: number; partial?: boolean | undefined } | undefined;
  /** How long ago it merged or closed, as the row says it: "40 min ago". */
  when?: string | undefined;
  /**
   * On a branch's own rail, one step in: a later child of a branching layer, and the layers that
   * sit on it.
   */
  branch?: boolean | undefined;
  /**
   * The layer it sits on, when that isn't the row above. It starts a branch: its rail bends off the
   * trunk, and its meta says "on #4819".
   */
  sitsOn?: number | undefined;
  /** In the run being chosen, and where. While one is, the layers outside it step back. */
  run?: StackRun | undefined;
}

/**
 * Why a stack's tree, and its overview's Layers, show one layer alone, which `merged`, or is open or
 * closed.
 */
export function layersLost(merged: boolean): string {
  const lost = 'The other layers can’t be found.';
  return merged ? `${lost} Their branches changed before they merged.` : lost;
}

/** The key of the stack overview's row, which no layer's key is: layers are keyed by number. */
export const STACK_OVERVIEW_KEY = 'overview';

/** What marks the scroller of a stack's rows, or of the skeletons that hold their place. */
export const STACK_ROWS = 'data-stack-rows';

/**
 * The stack's own overview, as its row at the top of the tree shows it: whether it's on screen, in
 * the Overview view, in place of the layer's.
 */
export interface StackTreeOverview {
  shown: boolean;
}

/** A note under the rows: what Lo looked at, and why the tree may be missing layers. */
export interface StackTreeNote {
  key: string;
  /** Plain text and `<strong>`, as React draws them, or a piece with a frame of its own. */
  text: ReactNode;
  /** It has a frame of its own, such as a `Problem`'s, so the note draws none around it. */
  bare?: boolean | undefined;
}

export interface StackTreeProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'title'> {
  /** The layers in the order `]s` walks them: the bottom first, each branch finished in turn. */
  layers: readonly StackTreeLayer[];
  /** The branch the bottom layer sits on. */
  root: string;
  /** Every layer is in one GitHub stack, which the head says. */
  githubStack?: boolean | undefined;
  /**
   * Some of the layers, not all, are a GitHub stack, as the notes under the rows say: the head
   * says "Stack", neither a GitHub stack nor a branch stack.
   */
  githubPartly?: boolean | undefined;
  /**
   * The other layers can't be found, so it holds one: the head says "Stack" alone, with no kind and
   * no count.
   */
  lone?: boolean | undefined;
  /**
   * What's still being checked of the stack: "Checking merged pull requests…". The head's ring says
   * it, where there's room already, so nothing moves as it comes or goes.
   */
  checking?: string | undefined;
  /** Controls at the end of the head, such as the arrows that step through the layers. */
  actions?: ReactNode;
  /** The layer the keyboard is on, by key. */
  focused?: string | undefined;
  /** The layer on screen, by key. */
  current?: string | undefined;
  /**
   * The stack's own overview, when it has one: a row of its own first in the tree, above the base
   * branch, keyed {@link STACK_OVERVIEW_KEY}. While it's on screen, it's the row marked current, and
   * the layer on screen keeps only its Powder ball.
   */
  overview?: StackTreeOverview | undefined;
  /**
   * A run is being chosen: the head says how many layers it holds, "2 selected", in place of how many
   * the stack has.
   */
  choosing?: boolean | undefined;
  /** A layer was clicked, by key, or the stack overview's row, by {@link STACK_OVERVIEW_KEY}. */
  onShow?: ((key: string) => void) | undefined;
  /** A right-click on a layer. */
  onMenu?: ((key: string, event: MouseEvent<HTMLElement>) => void) | undefined;
  /**
   * What goes between the head and the rows, such as the offer to convert to a GitHub stack. It
   * comes and goes with the Open move, and gives the tree focus as it goes while it holds it, as
   * once its offer is dismissed.
   */
  callout?: ReactNode;
  /** Under the rows. */
  notes?: readonly StackTreeNote[] | undefined;
  /** The scrolling element, which is the tree and takes focus. */
  treeRef?: Ref<HTMLDivElement> | undefined;
}

/** The rails of a layer with none worked out, which every layer has. */
const NO_RAIL: RailShape = { branch: false, sprout: false, trunk: false, last: true };

/** The longest a branch's name shows before its middle gives way to an ellipsis. */
const BRANCH_SHOWN = 30;

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * `text`, with its middle cut out for an ellipsis when it's longer than `length` characters, and no
 * character cut in two. The end is the part of a branch name that tells it from the others, so it
 * keeps more.
 */
function middleOut(text: string, length: number): string {
  const letters = Array.from(GRAPHEMES.segment(text), (each) => each.segment);
  if (letters.length <= length) return text;
  const start = Math.ceil((length - 1) / 3);
  return `${letters.slice(0, start).join('')}…${letters.slice(letters.length - (length - 1 - start)).join('')}`;
}

const ORDINALS = new Intl.PluralRules('en', { type: 'ordinal' });
const SUFFIXES: Record<Intl.LDMLPluralRule, string> = {
  zero: 'th',
  one: 'st',
  two: 'nd',
  few: 'rd',
  many: 'th',
  other: 'th',
};

/** 1st, 2nd, 3rd, 4th. */
function ordinal(position: number): string {
  return `${position}${SUFFIXES[ORDINALS.select(position)]}`;
}

/**
 * "GitHub stack" when every layer is in one GitHub stack, "Stack" when only some are, and "Branch
 * stack" when none is.
 */
function kindText(githubStack: boolean, partly: boolean): string {
  return githubStack ? 'GitHub stack' : partly ? 'Stack' : 'Branch stack';
}

/** Whether a layer merged or closed. */
function isOver({ state }: Pick<StackTreeLayer, 'state'>): boolean {
  return state === 'merged' || state === 'closed';
}

/**
 * How many layers the stack has, and how many of them landed: "4 layers", "2 of 4 merged" while
 * some are open, "3 merged" once none is, and each with "1 closed" after it when one is.
 */
export function countText(layers: readonly Pick<StackTreeLayer, 'state'>[]): string {
  const count = layers.length;
  const merged = layers.filter(({ state }) => state === 'merged').length;
  const closed = layers.filter(({ state }) => state === 'closed').length;
  const words: string[] = [];
  if (merged === 0 && closed < count) words.push(`${count} ${count === 1 ? 'layer' : 'layers'}`);
  else if (merged > 0)
    words.push(merged + closed < count ? `${merged} of ${count} merged` : `${merged} merged`);
  if (closed > 0) words.push(`${closed} closed`);
  return words.join(' · ');
}

/**
 * What the head gives up when it's too narrow: the ring of what's being checked, which is still heard,
 * then the stack's kind, which "Stack" beside it still says.
 */
const HEAD_STEPS = ['drop1', 'kind'];

/** Whether a layer is on a branch's own rail: one that starts a branch, or sits above one. */
function onBranch(layer: Pick<StackTreeLayer, 'branch' | 'sitsOn'>): boolean {
  return layer.branch === true || layer.sitsOn !== undefined;
}

/** How a layer's row draws its part of the rails. */
export interface RailShape {
  /** It's on a branch's own rail, one step in. */
  branch: boolean;
  /** It starts a branch: its rail bends off the trunk to its ball. */
  sprout: boolean;
  /** The trunk runs on down past it to a later layer that branches off it. */
  trunk: boolean;
  /** Its rail ends at its ball: nothing below it is on the same rail. */
  last: boolean;
}

/**
 * How each of `layers`' rows draws its part of the rails, the layers in the order `]s` walks them:
 * the bottom first, each branch finished in turn.
 */
export function railsOf(layers: readonly Pick<StackTreeLayer, 'branch' | 'sitsOn'>[]): RailShape[] {
  // Whether a later layer starts a branch, for each layer: the trunk runs on down to its elbow.
  const branchesBelow: boolean[] = [];
  for (let index = layers.length - 1, below = false; index >= 0; index--) {
    branchesBelow[index] = below;
    if (layers[index]?.sitsOn !== undefined) below = true;
  }
  return layers.map((layer, index) => {
    const branch = onBranch(layer);
    const next = layers[index + 1];
    return {
      branch,
      sprout: layer.sitsOn !== undefined,
      trunk: branch && branchesBelow[index] === true,
      // A branch's rail ends at its last layer's ball; the trunk's goes on to whatever's below.
      last: next === undefined || (branch && (next.sitsOn !== undefined || !onBranch(next))),
    };
  });
}

const row = cva('stack-layer move-tint', {
  variants: {
    branch: { true: 'stack-branch', false: '' },
    sprout: { true: 'stack-sprout', false: '' },
    // The trunk the later children branch off, running down past the branch's rows to the last.
    trunk: { true: 'stack-trunk', false: '' },
    // A run shares one band, rounded at its ends. The layer on screen, outside a run, has the
    // ground of what's on screen; any other layer takes the pointer's.
    ground: {
      start: 'rounded-t-sm bg-accent-soft',
      middle: 'bg-accent-soft',
      end: 'rounded-b-sm bg-accent-soft',
      only: 'rounded-sm bg-accent-soft',
      current: 'rounded-sm bg-on-screen',
      rest: 'rounded-sm hover:bg-hover',
    },
    // Only while the tree itself has keyboard focus: a click gives it focus too, with no ring.
    focused: { true: 'group-focus-visible/tree:shadow-ring-inset', false: '' },
  },
});

export const rail = cva('stack-rail', {
  variants: {
    sprout: { true: 'stack-rail-sprout', false: '' },
    last: { true: 'stack-rail-last', false: '' },
    ball: {
      rest: '',
      current: 'stack-ball-current',
      run: 'stack-ball-run',
      merged: 'stack-ball-merged',
      mergedHere: 'stack-ball-merged-here',
      closed: 'stack-ball-closed',
      closedHere: 'stack-ball-closed-here',
      held: 'stack-ball-held',
    },
  },
});

/**
 * A layer's ball: its state's fill once it merged or closed, Powder in a run or while it's the layer
 * in the header, and hollow otherwise. The layer in the header has the halo in any state.
 */
export function ballOf(
  { state, run }: Pick<StackTreeLayer, 'state' | 'run'>,
  inHeader: boolean,
): 'rest' | 'current' | 'run' | 'merged' | 'mergedHere' | 'closed' | 'closedHere' {
  if (state === 'merged') return inHeader ? 'mergedHere' : 'merged';
  if (state === 'closed') return inHeader ? 'closedHere' : 'closed';
  if (run !== undefined) return 'run';
  return inHeader ? 'current' : 'rest';
}

/** The stack overview's row: as tall as a control, its icon in the balls' column with no rail. */
const overviewRow = cva('flex h-control-h items-center gap-8 px-8 move-tint', {
  variants: {
    shown: { true: 'rounded-sm bg-on-screen', false: 'rounded-sm hover:bg-hover' },
    focused: { true: 'group-focus-visible/tree:shadow-ring-inset', false: '' },
  },
});

const title = cva('truncate', {
  variants: {
    weight: { regular: 'text-ui', medium: 'text-ui-medium', strong: 'text-ui-strong' },
    tone: { normal: 'text-fg', muted: 'text-fg-muted' },
  },
});

/** What each review says, in a word and the color GitHub gives it. */
export const REVIEWS: Record<StackReview, { word: string; tone: string }> = {
  approved: { word: 'Approved', tone: 'text-review-approved' },
  changes: { word: 'Changes requested', tone: 'text-review-changes' },
  required: { word: 'Review required', tone: 'text-review-required' },
};

const CHECKS: Record<StackChecks, { words: string; tone: string; icon: IconName }> = {
  passing: { words: 'Checks passed', tone: 'text-check-pass', icon: 'circle-check' },
  running: { words: 'Checks running', tone: 'text-check-running', icon: 'clock' },
  failing: { words: 'Checks failed', tone: 'text-check-fail', icon: 'circle-x' },
};

const OVERVIEWS: Record<StackOverview, { words: string; className: string }> = {
  current: { words: 'Overview', className: 'lo-ovmark' },
  stale: { words: 'Overview · out of date', className: 'lo-ovmark lo-ovmark--stale' },
  error: { words: 'Overview · can’t show', className: 'lo-ovmark lo-ovmark--error' },
  none: { words: 'No overview yet', className: 'lo-ovmark lo-ovmark--none' },
};

/** One thing in a layer's meta, which wraps as a whole and never runs wider than the row. */
function Item({
  tone = 'text-fg-muted',
  width = 'max-w-full',
  title: hint,
  children,
}: {
  tone?: string;
  /** How wide it may be: as wide as the row, unless it's given one. */
  width?: string;
  title?: string;
  children: ReactNode;
}) {
  const item = (
    <span className={`inline-flex min-w-0 items-center gap-4 whitespace-nowrap ${width} ${tone}`}>
      {children}
    </span>
  );
  return hint === undefined ? item : <Tooltip label={hint}>{item}</Tooltip>;
}

/** What a layer's state says in place of a review: a finished layer's, or a draft's. */
export const FINISHED: Partial<Record<PullRequestState, { word: string; tone: string }>> = {
  draft: { word: 'Draft', tone: 'text-fg-muted' },
  merged: { word: 'Merged', tone: 'text-state-merged' },
  closed: { word: 'Closed', tone: 'text-state-closed' },
};

/**
 * A layer's unresolved threads as a comment mark and their number, standing out as a file's count
 * does while any is unresolved, and nothing while none is.
 */
function Unresolved({ threads }: { threads: StackTreeLayer['threads'] }) {
  if (threads === undefined || threads.unresolved <= 0) return null;
  const more = threads.partial === true;
  const said = `${threads.unresolved}${more ? '+' : ''} unresolved ${threads.unresolved === 1 && !more ? 'thread' : 'threads'}`;
  return (
    <Tooltip label={said}>
      <span
        role="img"
        aria-label={said}
        data-open=""
        className="lo-num inline-flex flex-none items-center gap-2 text-fg"
      >
        <Icon name="message-square" size={12} />
        {threads.unresolved}
        {more ? '+' : ''}
      </span>
    </Tooltip>
  );
}

/** How many of a layer's files are viewed, of how many: "12 / 40", named "12 / 40 files viewed". */
function Viewed({ viewed }: { viewed: NonNullable<StackTreeLayer['viewed']> }) {
  const count = `${viewed.viewed}${viewed.partial === true ? '+' : ''} / ${viewed.total}`;
  const said = `${count} files viewed`;
  return (
    <Tooltip label={said}>
      <span
        role="img"
        aria-label={said}
        className="inline-flex max-w-full min-w-0 items-center gap-4 whitespace-nowrap text-fg-muted"
      >
        <span className="ball-files" aria-hidden="true" />
        <span className="lo-num">{count}</span>
      </span>
    </Tooltip>
  );
}

function Meta({ layer }: { layer: StackTreeLayer }) {
  const { state, review, checks, viewed, overview, queue } = layer;
  const said = FINISHED[state];
  const reviewed = state === 'open' && review !== undefined ? REVIEWS[review] : undefined;
  const checked = checks === undefined ? undefined : CHECKS[checks];
  const about = overview === undefined ? undefined : OVERVIEWS[overview];
  const mark = about && (
    <Tooltip label={about.words}>
      <span
        className={about.className}
        role="img"
        aria-label={about.words}
        data-overview={overview}
      />
    </Tooltip>
  );
  const stands = said !== undefined && (
    <Item tone={said.tone}>
      <Icon name={STATE_ICONS[state]} size={12} />
      {said.word}
      {state !== 'draft' && layer.when !== undefined && ` ${layer.when}`}
    </Item>
  );
  // A row of one that landed ends here, on one line where it can: its author is cut short before it
  // wraps, and its overview's mark has its room before it's known to have one.
  const over = isOver(layer);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-8 gap-y-2 text-fg-muted text-micro">
      <span className="lo-num">#{layer.number}</span>
      {layer.author !== undefined && (
        <Item width={over ? 'stack-author-short' : 'max-w-full'}>
          <Avatar login={layer.author.login} image={layer.author.image} size="sm" />
          <Tooltip label={layer.author.login} cut>
            <span className="min-w-0 truncate">{layer.author.login}</span>
          </Tooltip>
        </Item>
      )}
      {over ? (
        <span className="inline-flex max-w-full min-w-0 items-center gap-8">
          {stands}
          {mark ?? <span className="lo-ovmark invisible" aria-hidden="true" />}
        </span>
      ) : (
        stands
      )}
      {reviewed !== undefined && <Item tone={reviewed.tone}>{reviewed.word}</Item>}
      {checked !== undefined && (
        <Tooltip label={checked.words}>
          <span
            className={`inline-flex ${checked.tone}`}
            role="img"
            aria-label={checked.words}
            data-checks={checks}
          >
            <Icon name={checked.icon} size={12} />
          </span>
        </Tooltip>
      )}
      {queue !== undefined && (
        <Item tone="text-queue">
          <span className="size-6 flex-none rounded-pill bg-queue" aria-hidden="true" />
          Queued, {ordinal(queue)}
        </Item>
      )}
      {!over && mark}
      {viewed !== undefined && <Viewed viewed={viewed} />}
      <Unresolved threads={layer.threads} />
      {layer.needsRebase === true && <Tag tone="warning">Needs a rebase</Tag>}
      {layer.sitsOn !== undefined && !over && (
        <span className="lo-num">Based on #{layer.sitsOn}</span>
      )}
    </div>
  );
}

/**
 * Brings the row with `key` into view in `tree`, scrolling no more than it takes, and says whether
 * the row was there. The first row brings what's above it too, so walking up to the top shows what
 * the stack sits on, and the stack overview's row over it.
 */
function reveal(tree: HTMLElement | null, key: string | undefined): boolean {
  if (tree === null || key === undefined) return false;
  const items = [...tree.querySelectorAll<HTMLElement>('[role="treeitem"]')];
  const found = items.find((each) => each.dataset['key'] === key);
  if (found === undefined) return false;
  const first = items.find((each) => each.dataset['key'] !== STACK_OVERVIEW_KEY);
  const top = found === first || found.dataset['key'] === STACK_OVERVIEW_KEY ? 0 : found.offsetTop;
  const bottom = top + found.offsetHeight;
  if (top < tree.scrollTop) tree.scrollTop = top;
  else if (bottom > tree.scrollTop + tree.clientHeight) tree.scrollTop = bottom - tree.clientHeight;
  return true;
}

/**
 * Brings the layer the keyboard moved to, and the one on screen when it changes, into view, and
 * keeps it in view when the tree's height changes under it: an offer arriving above it, a note
 * below, or the window's size. Once the tree has been scrolled by hand, a change in its height
 * leaves it where it is, until another layer is moved to. A run on screen has no one layer, so it
 * keeps none: a resize doesn't bring back the layer the run was chosen from.
 */
function useKeptInView(
  scroller: RefObject<HTMLDivElement | null>,
  focused: string | undefined,
  current: string | undefined,
): void {
  const keeping = useRef<string | undefined>(undefined);
  // Where the last reveal left the tree, and whether it's been scrolled by hand since.
  const placed = useRef<{ key: string | undefined; top: number; byHand: boolean }>({
    key: undefined,
    top: 0,
    byHand: false,
  });
  const show = useCallback(
    (key: string | undefined) => {
      const tree = scroller.current;
      if (tree === null) return;
      placed.current = {
        key: reveal(tree, key) ? key : undefined,
        top: tree.scrollTop,
        byHand: false,
      };
    },
    [scroller],
  );
  useEffect(() => {
    if (focused !== undefined) keeping.current = focused;
    show(focused);
  }, [focused, show]);
  useEffect(() => {
    keeping.current = current;
    show(current);
  }, [current, show]);
  useEffect(() => {
    const tree = scroller.current;
    if (tree === null) return undefined;
    // Reveals move the tree to where `placed` says; any other place it's at was somebody's hand.
    const scrolled = () => {
      if (Math.abs(tree.scrollTop - placed.current.top) >= 1) placed.current.byHand = true;
    };
    tree.addEventListener('scroll', scrolled, { passive: true });
    const watching =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(() => {
            const kept = keeping.current;
            if (kept === undefined) return;
            if (kept === placed.current.key && placed.current.byHand) return;
            show(kept);
          });
    watching?.observe(tree);
    return () => {
      tree.removeEventListener('scroll', scrolled);
      watching?.disconnect();
    };
  }, [scroller, show]);
}

/**
 * The stack's head: "Stack", a ring while something of it is being checked, what it says of it, at its
 * end, and its controls. One line, which never wraps: what it can't say whole, its tooltip does, as
 * `whole`.
 */
function Head({
  text,
  whole = null,
  checking,
  actions,
}: {
  text?: ReactNode;
  whole?: string | null;
  checking?: string | undefined;
  actions: ReactNode;
}) {
  const head = useRef<HTMLDivElement>(null);
  useGiveUp(head, HEAD_STEPS);
  return (
    <div
      ref={head}
      className="give-up flex flex-none items-center gap-6 ps-16 pe-8 pt-12 pb-8 whitespace-nowrap"
    >
      <h2 className="flex-none label-caps text-fg-muted text-label">Stack</h2>
      {checking !== undefined && (
        <Tooltip label={checking}>
          <span role="status" data-gives="drop1" data-heard="" className="flex flex-none">
            <Spinner />
            <span className="sr-only">{checking}</span>
          </span>
        </Tooltip>
      )}
      <Tooltip label={whole} cut>
        <span data-fit="" className="min-w-0 flex-1 truncate text-end text-fg-muted text-small">
          {text}
        </span>
      </Tooltip>
      {actions !== undefined && actions !== null && (
        <span className="flex flex-none items-center">{actions}</span>
      )}
    </div>
  );
}

/** The stack overview's row, first in the tree. */
function OverviewRow({
  id,
  shown,
  focused,
  dim,
  onShow,
}: {
  id: string;
  shown: boolean;
  focused: boolean;
  dim: boolean;
  onShow: ((key: string) => void) | undefined;
}) {
  return (
    <div
      id={id}
      role="treeitem"
      aria-level={1}
      aria-current={shown ? 'true' : undefined}
      aria-selected={dim ? false : undefined}
      data-key={STACK_OVERVIEW_KEY}
      data-dim={dim ? '' : undefined}
      data-focused={focused ? '' : undefined}
      className={overviewRow({ shown, focused })}
      onClick={() => onShow?.(STACK_OVERVIEW_KEY)}
    >
      <OverviewWords shown={shown} />
    </div>
  );
}

/** What the stack overview's row says: its icon, in the balls' column, and its name. */
function OverviewWords({ shown }: { shown: boolean }) {
  return (
    <>
      <span
        aria-hidden="true"
        className={`flex w-16 flex-none justify-center ${shown ? 'text-accent' : 'text-fg-muted'}`}
      >
        <Icon name="scroll-text" size={14} />
      </span>
      <Tooltip label="Stack overview" cut>
        <span className={`min-w-0 truncate text-fg ${shown ? 'text-ui-strong' : 'text-ui'}`}>
          Stack overview
        </span>
      </Tooltip>
    </>
  );
}

export interface StackSkeletonProps {
  /** How many layers the stack has. */
  layers: number;
  /** The wait, which takes the base branch's row: "Checking stack…". None once it's over. */
  status?: string | undefined;
  /** The stack's own overview, once it's known to have one, as the tree has it. */
  overview?: { readonly shown: boolean } | undefined;
  /** The stack overview's row was clicked: show it. */
  onShowOverview?: (() => void) | undefined;
  /** Controls at the end of the head, as the tree has them. */
  actions?: ReactNode;
  /** What goes under the rows, in a frame of its own, as why the stack couldn't be read. */
  note?: ReactNode;
  className?: string;
}

/**
 * A stack GitHub has named, and how many layers it has, while they're read: the tree's place, held
 * from its first frame, its skeletons once the wait has run a moment. The rows replace it in one
 * `Swap`.
 */
export function StackSkeleton({
  layers,
  status,
  overview,
  onShowOverview,
  actions,
  note,
  className = '',
}: StackSkeletonProps) {
  const waited = useWaited();
  const still = status === undefined;
  const rows = (
    <>
      <div className="flex h-row-h items-center px-8 text-fg-muted text-small">{status}</div>
      {Array.from({ length: layers }, (_, index) => (
        <div key={index} className="stack-layer">
          <span className={rail({ last: index === layers - 1, ball: 'held' })} />
          <div className="min-w-0">
            <div className="flex h-1lh items-center text-ui-medium">
              <Skeleton still={still} className="stack-title-wait" />
            </div>
            <div className="mt-2 flex stack-meta-wait items-center text-micro">
              <Skeleton still={still} className="stack-meta-bar-wait" />
            </div>
          </div>
        </div>
      ))}
    </>
  );
  return (
    <section aria-label="Stack" className={`flex min-h-0 flex-col bg-bg-chrome ${className}`}>
      <Head
        text={
          (waited || still) && (
            <Skeleton still={still} className="ms-auto stack-head-wait max-w-full" />
          )
        }
        actions={actions}
      />
      <div className="min-h-0 overflow-auto px-6 pb-6" {...{ [STACK_ROWS]: '' }}>
        {overview !== undefined && (
          <button
            type="button"
            aria-current={overview.shown ? 'true' : undefined}
            className={`w-full ${overviewRow({ shown: overview.shown, focused: false })}`}
            onClick={onShowOverview}
          >
            <OverviewWords shown={overview.shown} />
          </button>
        )}
        {still ? (
          <div aria-hidden="true">{rows}</div>
        ) : (
          <Skeletons status={status} holds>
            {rows}
          </Skeletons>
        )}
      </div>
      {note !== undefined && <div className="mx-8 mb-8 flex-none">{note}</div>}
    </section>
  );
}

/**
 * The stack, top of the left panel: a head that says what kind of stack and how many layers, any
 * offer under it, then a tree with the stack's own overview first when it has one, the base branch
 * as its root and a rail with a ball for each layer, open, merged and closed. The head is one line,
 * and never wraps: too narrow, it gives up the stack's kind. The tree is one focusable element with
 * `role="tree"`: the layer the keyboard is on is its active descendant, and the layer on screen is
 * marked `aria-current` and a ball with a halo, which is not the same thing. A run of layers chosen
 * to view as one diff, or on screen as one, shares a band, and the rest step back; while it's being
 * chosen, the head says how many it holds: "2 selected".
 *
 * It draws what it's given, as text, and asks for nothing: a click shows a layer, and a right-click
 * asks for its menu. The keys, and what a pull request's text is cleaned of, belong to the caller.
 */
export function StackTree({
  layers,
  root,
  githubStack = false,
  githubPartly = false,
  lone = false,
  checking,
  actions,
  focused,
  current,
  overview,
  choosing = false,
  onShow,
  onMenu,
  callout,
  notes = [],
  treeRef,
  className = '',
  ...rest
}: StackTreeProps) {
  const prefix = useId();
  const scroller = useRef<HTMLDivElement | null>(null);
  const banded = layers.some((each) => each.run !== undefined);
  /** How many layers the run being chosen holds so far. */
  const chosen = layers.filter((each) => each.run !== undefined).length;
  const focusedIndex =
    focused === undefined ? -1 : layers.findIndex((each) => each.key === focused);
  const rails = railsOf(layers);
  /** Whether a layer is still open, which the ones that landed step back from. */
  const anyOpen = layers.some((each) => !isOver(each));
  /** The stack overview is on screen: its row is current, and the layer keeps only its ball. */
  const overviewShown = overview?.shown === true;
  const onKeyboard =
    overview !== undefined && focused === STACK_OVERVIEW_KEY
      ? `${prefix}-${STACK_OVERVIEW_KEY}`
      : focusedIndex < 0
        ? undefined
        : `${prefix}-${layers[focusedIndex]?.key ?? ''}`;

  useKeptInView(scroller, focused, overviewShown ? STACK_OVERVIEW_KEY : current);

  // The callout leaving with focus in it, as an offer dismissed from its own button, gives the
  // tree focus, not the page.
  const calloutBox = useRef<HTMLDivElement>(null);
  const hasCallout = callout !== undefined && callout !== null;
  const hadCallout = useRef(hasCallout);
  useLayoutEffect(() => {
    if (hadCallout.current && !hasCallout) {
      handOffFocus([calloutBox.current], () => [scroller.current]);
    }
    hadCallout.current = hasCallout;
  });

  const setRefs = (element: HTMLDivElement | null) => {
    scroller.current = element;
    if (typeof treeRef === 'function') treeRef(element);
    else if (treeRef) treeRef.current = element;
  };

  const kind = `${kindText(githubStack, githubPartly)} · `;
  const count = countText(layers);
  return (
    <section aria-label="Stack" className="flex min-h-0 flex-col bg-bg-chrome">
      <span id={`${prefix}-root`} className="sr-only">
        Base branch {root}
      </span>
      <Head
        text={
          choosing ? (
            <span className="lo-num">{`${chosen.toLocaleString('en')} selected`}</span>
          ) : (
            !lone && (
              <span className="lo-num">
                <span data-gives="kind">{kind}</span>
                {count}
              </span>
            )
          )
        }
        whole={choosing || lone ? null : `${kind}${count}`}
        checking={checking}
        actions={actions}
      />
      <Collapse open={hasCallout} className="flex-none">
        {hasCallout && (
          <div ref={calloutBox} className="ps-16 pe-8 pb-8">
            {callout}
          </div>
        )}
      </Collapse>
      <div
        ref={setRefs}
        role="tree"
        tabIndex={0}
        aria-label="Layers"
        aria-describedby={`${prefix}-root`}
        aria-multiselectable={banded ? true : undefined}
        aria-activedescendant={onKeyboard}
        className={`group/tree relative min-h-0 overflow-auto px-6 pb-6 outline-none ${className}`}
        {...{ [STACK_ROWS]: '' }}
        {...rest}
      >
        {overview !== undefined && (
          <OverviewRow
            id={`${prefix}-${STACK_OVERVIEW_KEY}`}
            shown={overviewShown}
            focused={focused === STACK_OVERVIEW_KEY}
            dim={banded}
            onShow={onShow}
          />
        )}
        <div role="presentation" className="flex h-row-h items-center gap-8 px-8">
          <span className="flex w-16 flex-none justify-center text-fg-muted">
            <Icon name="git-branch" size={12} />
          </span>
          <Tooltip label={root} cut={middleOut(root, BRANCH_SHOWN) === root}>
            <span aria-hidden="true" className="min-w-0 truncate text-fg-muted code-small">
              {middleOut(root, BRANCH_SHOWN)}
            </span>
          </Tooltip>
        </div>
        {layers.map((layer, index) => {
          const { branch, sprout: sprouts, trunk, last } = rails[index] ?? NO_RAIL;
          // One that landed steps back from the layers still open, unless it's on screen.
          const back = isOver(layer) && anyOpen;
          // The layer in the header keeps its Powder ball while the stack overview is on screen.
          const inHeader = layer.key === current;
          const onScreen = inHeader && !overviewShown;
          const outside = banded && layer.run === undefined;
          return (
            <div
              key={layer.key}
              id={`${prefix}-${layer.key}`}
              role="treeitem"
              aria-level={branch ? 2 : 1}
              aria-current={onScreen ? 'true' : undefined}
              aria-selected={banded ? layer.run !== undefined : undefined}
              data-key={layer.key}
              data-state={layer.state}
              data-run={layer.run}
              data-dim={outside ? '' : undefined}
              data-focused={layer.key === focused ? '' : undefined}
              className={row({
                branch,
                sprout: sprouts,
                trunk,
                ground: layer.run ?? (onScreen ? 'current' : 'rest'),
                focused: layer.key === focused,
              })}
              onClick={() => onShow?.(layer.key)}
              onContextMenu={(event) => onMenu?.(layer.key, event)}
            >
              <span
                aria-hidden="true"
                className={rail({
                  sprout: sprouts,
                  last,
                  ball: ballOf(layer, inHeader),
                })}
              />
              <div className="min-w-0">
                <Tooltip label={layer.title} cut>
                  <div
                    className={title({
                      weight: onScreen ? 'strong' : outside ? 'regular' : 'medium',
                      tone: outside || (back && !onScreen) ? 'muted' : 'normal',
                    })}
                  >
                    {layer.title}
                  </div>
                </Tooltip>
                <Meta layer={layer} />
              </div>
            </div>
          );
        })}
      </div>
      {notes.map((note) => (
        <div
          key={note.key}
          role="note"
          className={
            note.bare === true
              ? 'mx-8 mb-8 flex-none'
              : 'mx-8 mb-8 flex-none rounded-sm bg-hover px-8 py-8 stack-note text-fg-muted text-small'
          }
        >
          {note.text}
        </div>
      ))}
    </section>
  );
}
