// The stack a pull request's tab shows, worked out from its repository's stacks, the open pull
// request list they were found in, what GitHub keeps of its layers that merged or closed, the state
// of the layers and the repository's overviews, as read for the tab on screen: each row, the notes,
// and the offer to make the chain a GitHub stack. Nothing here calls Electron or GitHub.

import {
  actor,
  layerThreads,
  openPullRequest,
  viewedFiles,
  type OpenPullRequestList,
  type PullRequestReviewDecision,
  type RecordedPull,
  type StackLayer,
  type StackLayerList,
  type StatusState,
} from '@lo/github';
import {
  isOver,
  layerOf,
  MAX_SEARCHED,
  planConversion,
  wholeStack,
  type Cycle,
  type Layer,
  type PullRequest,
  type StackRecord,
  type Stacks,
  type WholeStack,
} from '@lo/stacks';

import type { PullState } from '../../tab/contract.ts';
import {
  writersTop,
  type Checks,
  type Note,
  type Review,
  type Row,
  type StackView,
} from '../contract.ts';
import { heldBy, heldFrom, startFrom, type Held } from './runs.ts';
import { calloutKind, calloutText, CHECKING_MERGED, numbers, type CalloutKind } from './words.ts';

/** What the tree says when Lo doesn't read every pull request around the one on screen. */
const SOME_LEFT_OUT = 'Some pull requests in this stack may not be shown';
/** What the tree says when merged pull requests couldn't be looked up. */
const MERGED_FAILED = 'Couldn’t check merged pull requests';

/** What GitHub keeps of the stacks of a repository's pull requests, as read for its tabs. */
export interface Landed {
  /** Each pull request once, as it was read last. */
  readonly pulls: readonly RecordedPull[];
  /** What each sits on among them, as `recordedLinks` says. */
  readonly links: ReadonlyMap<number, number>;
  /** When each was read. */
  readonly readAt?: ReadonlyMap<number, number> | undefined;
}

/** What a tab's stack is worked out from. */
export interface ViewInput {
  /** The tab's pull request. */
  readonly number: number;
  /** Whether the tab shows a run of layers as one diff, whose files aren't its pull request's. */
  readonly run?: boolean | undefined;
  /** Its repository's name, as the notes name it. */
  readonly repository: string;
  /** Its repository's stacks, or nothing until they're known. */
  readonly forest: Stacks | undefined;
  /** The pull requests the stacks were found among, for where the stack's changes start. */
  readonly prs?: readonly PullRequest[] | undefined;
  /** The open pull requests the stacks were found among. */
  readonly list: OpenPullRequestList | undefined;
  /** When they were listed. */
  readonly listedAt?: number | undefined;
  /** The layers' state, as last read for the tab, if it was. */
  readonly layers: StackLayerList | undefined;
  /** The pull requests in the repository that have an overview, once that's been read. */
  readonly overviews: readonly number[] | undefined;
  /** The pull request's state, as its tab has it. */
  readonly state: PullState | undefined;
  /** The stack the tab showed last, if it showed one. */
  readonly shown: Shown | undefined;
  /** What GitHub keeps of the repository's stacks, as read for its tabs. */
  readonly landed?: Landed | undefined;
  /**
   * What was read of this one's stack, for it or for another of its layers: `reading` while the tab
   * waits for it, `waiting` while GitHub can't be asked for it, `failed` once reading it failed. One
   * read since the open pull requests were listed has every layer, so it's `fresh`.
   */
  readonly record?:
    | (Pick<StackRecord, 'limited' | 'failed'> & { readonly fresh: boolean })
    | 'reading'
    | 'waiting'
    | 'failed'
    | undefined;
  /** How many layers the GitHub stack it's in has, when GitHub said so as the tab opened. */
  readonly stackSize?: number | undefined;
}

/** A stack a tab showed: its rows, each with what it sat on, which kept a row it showed in place. */
export interface Shown {
  readonly root: string;
  readonly rows: readonly ShownRow[];
}

/** A row a tab showed. */
export interface ShownRow {
  readonly row: Row;
  /** The pull request's node ID, to read its state by. */
  readonly id: string;
  /** The layer it sat on, if it sat on one. */
  readonly parent: number | undefined;
  readonly createdAt: number;
  /** When it was last listed as open, if it was. */
  readonly listedAt?: number | undefined;
}

/** A tab's stack, what to keep of it, and the layers to read the state of. */
export interface ViewOutput {
  readonly view: StackView;
  /**
   * Which offer `view`'s callout is, where it has one, or would be, before the layers' state is
   * read.
   */
  readonly callout?: CalloutKind | undefined;
  readonly shown: Shown | undefined;
  /** The node IDs of the layers whose state the tree shows, bottom first: none for no stack. */
  readonly ids: readonly string[];
  /** The layers that left the open pull requests since, whose end no read has said yet. */
  readonly left: readonly number[];
  /** The open layers pushed to since their stack was read, as `<number>:<head>`. */
  readonly pushed: readonly string[];
}

/** The most layers a stack holds its place for while it's read. */
const MAX_HELD = 100;

/**
 * The stack the tab of pull request `input.number` shows. It's unknown until the forest is, and for
 * one that landed, or whose open layers alone are no stack, until what GitHub keeps of its stack is,
 * and who else holds its commits. Where GitHub said it has more layers than are open, it holds their
 * place while they're read. It shows when it has two layers or more, when the pull request is in a
 * GitHub stack, or when it needs a rebase, alone or not, so its note says why its diff starts where it
 * does. A layer that merges or closes keeps its row.
 */
export function viewOf(input: ViewInput): ViewOutput {
  const { forest, list, number, shown, record } = input;
  const size = input.stackSize;
  const layers = size === undefined || size < 1 ? null : Math.min(size, MAX_HELD);
  const unknown = (): ViewOutput => ({
    view: { kind: 'unknown', layers },
    shown,
    ids: [],
    left: [],
    pushed: [],
  });
  const pull = input.landed?.pulls.find((each) => each.number === number);
  if (!forest || !list) {
    // A GitHub stack is whole in what GitHub keeps of it, as read for this layer or the one shown
    // before it. One found by its branches goes by the repository's trunks too.
    if (pull?.nativeStack) return drawn(input);
    return readFailed(record) ? none(input, layers) : unknown();
  }
  const own = layerOf(forest, number);
  const kept = shown?.rows.some(({ row }) => row.number === number) === true;
  const unread = (record === 'reading' || record === 'waiting') && !pull;
  if (unread && !own) return unknown();
  if (!own && !pull && !kept) {
    if (input.state === undefined) return unknown();
    return none(input, layers);
  }
  const whole = wholeOf(input);
  const alone = own
    ? own.nativeStack === undefined && own.needsRebase === undefined
    : !pull?.nativeStack;
  if (whole.layers.length < 2 && alone) {
    return unread || list.commits.reading.includes(number) ? unknown() : none(input, layers);
  }
  if (unread && record === 'reading' && whole.layers.length < (layers ?? 0)) return unknown();
  return drawn(input);
}

/** Whether reading what GitHub keeps of a stack failed, or stopped part of the way. */
function readFailed(record: ViewInput['record']): boolean {
  return record === 'failed' || (typeof record === 'object' && record.failed !== null);
}

/**
 * No stack: what to show of it all the same where its overview names one, or GitHub did, with
 * `layers` layers, or where one may be there that Lo couldn't read.
 */
function none(input: ViewInput, layers: number | null): ViewOutput {
  const { number, record } = input;
  const out = { shown: undefined, ids: [], left: [], pushed: [] };
  const leftOut = input.list?.leftOut.includes(number) === true;
  const waits = record === undefined || record === 'reading' || record === 'waiting';
  if (waits && !leftOut) return { view: { kind: 'none', lone: null }, ...out };
  const failed = readFailed(record);
  const { rows, root, start } =
    input.list && (input.forest ? layerOf(input.forest, number) : undefined) !== undefined
      ? drawn(input).parts
      : input.landed?.pulls.some((pull) => pull.number === number)
        ? drawn(input).parts
        : { rows: [], root: null, start: null };
  const note: Note = failed
    ? { kind: 'mergedFailed', text: MERGED_FAILED }
    : (limitOf(record) ??
      (leftOut
        ? { kind: 'busy', text: SOME_LEFT_OUT }
        : { kind: 'lost', merged: leftAs(input) === 'merged' }));
  const row = rows.find((each) => each.number === number) ?? null;
  return {
    view: {
      kind: 'none',
      lone: { root, start, row, layers: failed ? layers : null, notes: [note] },
    },
    ...out,
  };
}

/** What the tree says where the search for layers stopped short, if it did. */
function limitOf(record: ViewInput['record']): Note | undefined {
  if (typeof record !== 'object' || !record.limited) return undefined;
  return { kind: 'limited', searched: record.limited === 'searched' ? MAX_SEARCHED : null };
}

/** Whether the tab's pull request merged or closed, as its tab or the layers' state say. */
function leftAs({ state, layers, number }: ViewInput): 'merged' | 'closed' | undefined {
  if (state === 'merged' || state === 'closed') return state;
  return endOf(layers, number);
}

/** Whether layer `number` merged or closed, as the layers' state says. */
function endOf(
  layers: StackLayerList | undefined,
  number: number,
): 'merged' | 'closed' | undefined {
  const read = layers?.layers.find((layer) => layer.number === number);
  if (read?.state === 'MERGED') return 'merged';
  if (read?.state === 'CLOSED') return 'closed';
  return undefined;
}

/** Every layer of the tab's stack, open, merged and closed. */
function wholeOf(input: ViewInput): WholeStack {
  const { record, list } = input;
  // A layer neither the list nor a read made since has is gone, as one moved to another stack.
  const fresh = typeof record === 'object' && record.fresh;
  return wholeStack(input.number, {
    forest: input.forest,
    createdAt: (number) => {
      const pr = list && openPullRequest(list, number);
      return pr && Date.parse(pr.createdAt);
    },
    pulls: input.landed?.pulls ?? [],
    links: input.landed?.links ?? new Map(),
    kept: fresh
      ? []
      : (input.shown?.rows ?? []).map(({ row, parent, createdAt }) => ({
          number: row.number,
          parent,
          createdAt,
        })),
  });
}

/** A layer that isn't open, or that no list has, and how it stands. */
function landedRow(
  input: ViewInput,
  number: number,
): (Omit<ShownRow, 'parent'> & { readonly left: boolean }) | undefined {
  const pull = input.landed?.pulls.find((each) => each.number === number);
  const kept = input.shown?.rows.find(({ row }) => row.number === number);
  if (!pull && !kept) return undefined;
  const isOwn = number === input.number;
  // One listed as open since it was read has opened again.
  const reopened = (kept?.listedAt ?? -Infinity) > (input.landed?.readAt?.get(number) ?? Infinity);
  const over = pull && isOver(pull) && !reopened ? pull.state : undefined;
  // The read of the stack is older than what says it landed.
  const ended = over ?? (isOwn ? leftAs(input) : endOf(input.layers, number));
  const state = ended ?? pull?.state ?? kept?.row.state ?? 'open';
  return {
    id: pull?.id ?? kept?.id ?? '',
    createdAt: pull?.createdAt ?? kept?.createdAt ?? 0,
    listedAt: kept?.listedAt,
    // No longer listed as open, and nothing says how it ended, or only that it did.
    left: over === undefined && input.forest !== undefined,
    row: {
      number,
      title: pull?.title ?? kept?.row.title ?? '',
      author: pull ? pull.author : (kept?.row.author ?? null),
      authorType: pull ? pull.authorType : (kept?.row.authorType ?? null),
      head: pull?.head ?? kept?.row.head ?? '',
      state,
      endedAt: over === undefined ? null : (pull?.endedAt ?? null),
      current: isOwn,
      branch: false,
      on: null,
      path: [],
      from: number,
      review: null,
      checks: null,
      queue: null,
      needsRebase: false,
      overview: pull
        ? overviewOf(input.overviews, { number, headInBaseRepo: pull.headInBaseRepo })
        : (kept?.row.overview ?? null),
      viewed: isOwn && !input.run ? { source: 'tab' } : null,
      threads: null,
    },
  };
}

/** The tab's stack: its rows, head and notes. */
function drawn(input: ViewInput): ViewOutput & { readonly parts: Parts } {
  const { forest, list } = input;
  const whole = wholeOf(input);
  const read = (number: number) => input.layers?.layers.find((layer) => layer.number === number);
  const held = heldBy(forest, input.prs, input.landed?.pulls ?? []);
  const lowest = heldFrom(held);
  const fresh = typeof input.record === 'object' && input.record.fresh;
  const paths = new Map<number, number[]>();
  const left: number[] = [];
  const pushed: string[] = [];
  const stated: string[] = [];
  const rows: ShownRow[] = whole.layers.flatMap(({ number, parent }, index): ShownRow[] => {
    const path = [...(parent === undefined ? [] : (paths.get(parent) ?? [])), number];
    paths.set(number, path);
    // Where the row sits: a later layer on the same one is a branch, and a layer that isn't on the
    // row above names the one it's on.
    const before = whole.layers.slice(0, index);
    const place = {
      path,
      from: lowest(path) ?? number,
      branch: parent !== undefined && before.some((each) => each.parent === parent),
      on: parent !== undefined && parent !== before.at(-1)?.number ? parent : null,
    };
    const layer = forest && layerOf(forest, number);
    const pr = list && openPullRequest(list, number);
    if (!layer) {
      const landed = landedRow(input, number);
      if (!landed) return [];
      if (landed.left) {
        left.push(number);
        if (landed.id !== '') stated.push(landed.id);
      }
      return [{ ...landed, parent, row: { ...landed.row, ...place } }];
    }
    if (pr) stated.push(pr.id);
    const author = actor(pr?.author);
    const pull = input.landed?.pulls.find((each) => each.number === number);
    if (pr && pull && !fresh && pr.headRefOid !== pull.headOid) {
      pushed.push(`${number}:${pr.headRefOid}`);
    }
    return [
      {
        id: pr?.id ?? '',
        parent,
        createdAt: Date.parse(pr?.createdAt ?? ''),
        listedAt: input.listedAt,
        row: {
          number,
          title: pr?.title ?? '',
          author: author?.login ?? null,
          authorType: author?.type ?? null,
          head: pr?.headRefName ?? '',
          state: pr?.isDraft ? 'draft' : 'open',
          endedAt: null,
          current: number === input.number,
          ...place,
          ...stateOf(read(number)),
          needsRebase: layer.needsRebase !== undefined,
          overview: overviewOf(input.overviews, layer),
          viewed: viewedOf(read(number), number === input.number && !input.run),
          threads: threadsOf(read(number)),
        },
      },
    ];
  });
  const native = whole.layers.map(({ number }) => ({
    number,
    nativeStack:
      (forest && layerOf(forest, number)?.nativeStack) ??
      input.landed?.pulls.find((pull) => pull.number === number)?.nativeStack ??
      undefined,
  }));
  const root = whole.root ?? input.shown?.root ?? '';
  const start = startOf(input, rows, held);
  const callout = forest && layerOf(forest, input.number) ? calloutOf(input, forest) : null;
  return {
    view: {
      kind: 'stack',
      root,
      start,
      githubStack: oneGithubStack(native),
      rows: rows.map(({ row }) => row),
      notes: [...githubNotes(native), ...notesOf(input, whole)],
      // Until the finder hears what the reader dismissed or turned off.
      offered: true,
      callout: callout?.line ?? null,
    },
    callout: callout?.kind,
    shown: { root, rows },
    ids: stated,
    left,
    pushed,
    parts: { rows: rows.map(({ row }) => row), root, start },
  };
}

/** What a stack's view is made of, for a pull request in none. */
interface Parts {
  readonly rows: readonly Row[];
  readonly root: string;
  readonly start: string | null;
}

/**
 * Where the stack of `rows` starts, as one diff of it does: at the lowest layer that the branch its
 * overview's writer goes up still holds. None while that isn't known.
 */
function startOf(input: ViewInput, rows: readonly ShownRow[], held: Held): string | null {
  const top = writersTop(rows.map(({ row }) => row));
  if (!top) return null;
  const { forest, prs } = input;
  return startFrom(forest && prs && { stacks: forest, prs }, held, top.from) ?? null;
}

/** A layer's review, checks and place in the merge queue, from its state as read. */
function stateOf(layer: StackLayer | undefined): Pick<Row, 'review' | 'checks' | 'queue'> {
  if (!layer) return { review: null, checks: null, queue: null };
  const position = layer.mergeQueueEntry?.position;
  return {
    review: reviewOf(layer.reviewDecision),
    checks: checksOf(layer),
    queue:
      position !== undefined && Number.isSafeInteger(position) && position >= 1 ? position : null,
  };
}

/** A review decision as GitHub gives it, or none for one Lo doesn't know. */
export function reviewOf(decision: PullRequestReviewDecision | null | undefined): Review | null {
  if (decision == null) return null;
  switch (decision) {
    case 'APPROVED':
      return 'approved';
    case 'CHANGES_REQUESTED':
      return 'changesRequested';
    case 'REVIEW_REQUIRED':
      return 'reviewRequired';
    default:
      // GitHub may add a decision: it shows as none.
      decision satisfies never;
      return null;
  }
}

/** How a layer's checks stand together, or none without checks or for a state Lo doesn't know. */
export function checksOf(layer: Pick<StackLayer, 'statusCheckRollup'>): Checks | null {
  const state: StatusState | undefined = layer.statusCheckRollup?.state;
  if (state === undefined) return null;
  switch (state) {
    case 'SUCCESS':
      return 'passing';
    case 'PENDING':
    case 'EXPECTED':
      return 'running';
    case 'FAILURE':
    case 'ERROR':
      return 'failing';
    default:
      // GitHub may add a state: it shows as none.
      state satisfies never;
      return null;
  }
}

/** Where a layer's viewed count comes from: the tab's files for the layer on screen. */
function viewedOf(layer: StackLayer | undefined, current: boolean): Row['viewed'] {
  if (current) return { source: 'tab' };
  if (!layer) return null;
  return { source: 'layers', ...viewedFiles(layer) };
}

/** How many of a layer's review threads are unresolved, as read with the layers. */
function threadsOf(layer: StackLayer | undefined): Row['threads'] {
  return layer ? layerThreads(layer) : null;
}

/** Whether every one of `layers` is in one GitHub stack, as the head then says. */
export function oneGithubStack(layers: readonly Pick<Layer, 'nativeStack'>[]): boolean {
  const github = new Set(layers.map((layer) => layer.nativeStack?.stack));
  return layers.length > 0 && github.size === 1 && !github.has(undefined);
}

/**
 * Which layers are a GitHub stack, a note for each GitHub stack in a stack that isn't one, bottom
 * first: "#82 and #83 are a GitHub stack.", or "#2 is in a GitHub stack." for its one layer here.
 * The head says so when every layer is in one.
 */
export function githubNotes(layers: readonly Pick<Layer, 'number' | 'nativeStack'>[]): Note[] {
  if (oneGithubStack(layers)) return [];
  const stacks = Map.groupBy(
    layers.filter((layer) => layer.nativeStack !== undefined),
    (layer) => layer.nativeStack?.stack,
  );
  return [...stacks.values()].map((held) => {
    const prs = held
      .toSorted((a, b) => (a.nativeStack?.position ?? 0) - (b.nativeStack?.position ?? 0))
      .map(({ number }) => number);
    return {
      kind: 'github',
      text: `${numbers(prs)} ${prs.length === 1 ? 'is in' : 'are'} a GitHub stack.`,
    };
  });
}

/**
 * Whether `layer` has an overview, of those `overviews` lists: nothing until they're read, and for
 * a layer from a fork, whose overview's ref would be in the fork, where Lo doesn't look.
 */
function overviewOf(
  overviews: readonly number[] | undefined,
  layer: Pick<Layer, 'number' | 'headInBaseRepo'>,
): boolean | null {
  if (overviews === undefined || !layer.headInBaseRepo) return null;
  return overviews.includes(layer.number);
}

/**
 * Which offer to make the chain through the layer on screen a GitHub stack the tree makes, while
 * the core would plan it, and what it says, once the layers' state has been read, to know none of
 * the chain is in a merge queue. Before then, which offer it would be, with no line, so an offer
 * the merge panel makes meanwhile is kept, and dismissed, as the one the tree will make. The Stacks
 * API is taken to be there until `gS` finds otherwise.
 */
function calloutOf(
  input: ViewInput,
  forest: Stacks,
): { readonly kind: CalloutKind; readonly line: string | null } | null {
  const { layers } = input;
  const queued = layers?.layers.flatMap((read) => (read.isInMergeQueue ? [read.number] : [])) ?? [];
  const conversion = planConversion(forest, input.number, { stacksApi: true, queued });
  if (conversion.kind !== 'plan') return null;
  const kind = calloutKind(conversion.plan);
  const read = new Set(layers?.layers.map((layer) => layer.number));
  if (!conversion.plan.path.every((number) => read.has(number))) return { kind, line: null };
  return { kind, line: calloutText(conversion.plan) };
}

/**
 * What the tree says under the rows of `stack`: what Lo couldn't read, and loops. Of a stack with no
 * layer open, only what it couldn't read of its layers.
 */
function notesOf(input: ViewInput, stack: WholeStack): Note[] {
  const { forest, list, record } = input;
  const notes: Note[] = [];
  const inStack = new Set(stack.layers.map(({ number }) => number));
  const anyOpen = forest !== undefined && [...inStack].some((each) => layerOf(forest, each));
  const gaps = new Set(anyOpen ? forest.gaps.map((gap) => gap.kind) : []);
  if (gaps.has('openPullRequests') || list?.leftOut.some((number) => inStack.has(number))) {
    notes.push({ kind: 'busy', text: SOME_LEFT_OUT });
  }
  const limit = limitOf(record);
  if (limit) notes.push(limit);
  if (readFailed(record) || (anyOpen && input.layers?.lookupsFailed !== undefined)) {
    notes.push({ kind: 'mergedFailed', text: MERGED_FAILED });
  } else if (gaps.has('mergedPullRequests')) {
    notes.push({ kind: 'merged', text: CHECKING_MERGED });
  }
  for (const cycle of forest?.cycles ?? []) {
    if (cycle.prs.some((pr) => inStack.has(pr)))
      notes.push({ kind: 'cycle', text: cycleText(cycle) });
  }
  return notes;
}

/** "#12 and #14 are each based on the other." */
function cycleText({ prs }: Cycle): string {
  const named = prs.map((pr) => `#${pr}`);
  return named.length === 2
    ? `${named.join(' and ')} are each based on the other.`
    : `${named.slice(0, -1).join(', ')} and ${named.at(-1) ?? ''} are based on each other in a loop.`;
}
