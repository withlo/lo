// A stack overview's Layers section: Lo's own list of the stack's layers, drawn live from the stack
// as its tree draws it, with the tree's rails and balls. Each layer is a button that shows it: its
// title, number and state, then what its overview's tl;dr says, or its description's first line.

import { cva } from 'class-variance-authority';
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { Swap } from '../Collapse.tsx';
import { withoutBidi } from '../controls.ts';
import { Icon } from '../Icon.tsx';
import { useWaited } from '../Loading.tsx';
import { ROWS_ATTRIBUTE } from '../reveal.ts';
import { Skeleton } from '../Spinner.tsx';
import {
  ballOf,
  FINISHED,
  rail,
  railsOf,
  REVIEWS,
  type StackReview,
  type StackTreeLayer,
} from '../StackTree.tsx';
import { STATE_ICONS } from '../StatePill.tsx';

/**
 * What a layer's row says under its title: its overview's tl;dr as text, three lines at most; else
 * its description's first line; else that it has neither. While its overview is read (`of`), or its
 * description, a skeleton, as tall as what's read may be.
 */
export type LayerSummary =
  | { kind: 'tldr'; text: string }
  | { kind: 'description'; text: string }
  | { kind: 'none' }
  | { kind: 'reading'; of: 'overview' | 'description' };

/** One layer of the stack, as its row in a stack overview shows it. */
export interface StackLayer extends Pick<
  StackTreeLayer,
  'key' | 'number' | 'title' | 'state' | 'when' | 'branch' | 'sitsOn'
> {
  /** Shown for an open layer; any other says its state in its place ("Draft", "Merged"). */
  review?: StackReview | undefined;
  summary: LayerSummary;
}

export interface StackLayersProps {
  /** The layers in the order the stack's tree draws them: the bottom first, each branch in turn. */
  layers: readonly StackLayer[];
  /** The layer in the pull request's header, by key: its ball is Powder. */
  current?: string | undefined;
  /** A layer was clicked, or `⏎` pressed on it: show it, as `stacks.show` does. */
  onShow?: ((key: string) => void) | undefined;
  /** What it says under the layers, as that the others can't be found. */
  note?: string | undefined;
}

const row = cva(
  'stack-layer min-w-0 flex-1 cursor-default text-start move-tint hover:bg-hover focus-visible:shadow-ring-inset',
  {
    variants: {
      branch: { true: 'stack-branch', false: '' },
      sprout: { true: 'stack-sprout', false: '' },
      trunk: { true: 'stack-trunk', false: '' },
    },
  },
);

/** What a layer's state says after its number: a finished layer's or a draft's, or its review. */
function State({ layer }: { layer: StackLayer }) {
  const finished = FINISHED[layer.state];
  if (finished !== undefined) {
    return (
      <span className={`stack-layers-state whitespace-nowrap text-small ${finished.tone}`}>
        <span className="me-4 inline-flex align-middle">
          <Icon name={STATE_ICONS[layer.state]} size={12} />
        </span>
        {finished.word}
        {layer.state !== 'draft' && layer.when !== undefined && ` ${layer.when}`}
      </span>
    );
  }
  if (layer.review === undefined) return null;
  const review = REVIEWS[layer.review];
  return (
    <span className={`stack-layers-state whitespace-nowrap text-small ${review.tone}`}>
      {review.word}
    </span>
  );
}

/** How many lines a summary takes, or has room for. */
type Lines = 1 | 2 | 3;

/** The most lines a tl;dr takes. */
const TLDR_LINES: Lines = 3;

/** A summary's words: cut to the lines it has room for. */
const words = cva('text-fg-muted read-comment', {
  variants: { lines: { 1: 'line-clamp-1', 2: 'line-clamp-2', 3: 'line-clamp-3' } },
});

/** A summary's room, which it may not fill. */
const held = cva('', {
  variants: { lines: { 1: 'min-h-1lh', 2: 'min-h-2lh', 3: 'min-h-3lh' } },
});

/** Bars where `lines` lines of words will be, once their wait has run a moment; their room at once. */
function Bars({ lines }: { lines: Lines }) {
  const waited = useWaited();
  return Array.from({ length: lines }, (_, index) => (
    <span key={index} className="flex h-1lh items-center read-comment">
      {waited && <Skeleton className={index === lines - 1 ? 'w-3/5' : 'w-full'} />}
    </span>
  ));
}

/** What a layer's row says under its title, in `lines` lines, in `read-comment` and `lo-fg-muted`. */
function Words({ summary, lines }: { summary: LayerSummary; lines: Lines }) {
  switch (summary.kind) {
    case 'tldr':
      return <span className={words({ lines })}>{withoutBidi(summary.text)}</span>;
    case 'description':
      return (
        <span className="block truncate text-fg-muted read-comment">
          {withoutBidi(summary.text)}
        </span>
      );
    case 'none':
      return <span className="block text-fg-subtle read-comment">No description</span>;
    case 'reading':
      return <Bars lines={summary.of === 'overview' ? lines : 1} />;
    default:
      summary satisfies never;
      return null;
  }
}

/** How many lines `box` takes, where the page says. */
function linesOf(box: HTMLElement): Lines | undefined {
  const line = Number.parseFloat(getComputedStyle(box).lineHeight);
  const lines = Math.round(box.getBoundingClientRect().height / line);
  return lines === 1 || lines === 2 || lines === 3 ? lines : undefined;
}

/** How many lines `summary` holds for what's read: a tl;dr's take what they need. */
function roomOf(summary: LayerSummary): Lines | undefined {
  if (summary.kind === 'tldr') return undefined;
  return summary.kind === 'reading' && summary.of === 'overview' ? TLDR_LINES : 1;
}

/**
 * How many lines `summary` has room for, in `box`: as many as what its row said first, so what takes
 * that's place moves nothing under it. Nothing while a tl;dr said first is still what it says.
 */
function useRoom(summary: LayerSummary, box: RefObject<HTMLElement | null>): Lines | undefined {
  const [first] = useState(summary);
  const [room, setRoom] = useState(() => roomOf(first));
  // Taken as it's drawn: once another takes its place, it's too late to ask.
  useLayoutEffect(() => {
    if (room === undefined && box.current) setRoom(linesOf(box.current));
  }, [room, box]);
  const still = first.kind === 'tldr' && summary.kind === 'tldr' && summary.text === first.text;
  return still ? undefined : room;
}

/** What a layer's row says under its title, in the room what it said first had. */
function Summary({ summary }: { summary: LayerSummary }) {
  const box = useRef<HTMLSpanElement>(null);
  const room = useRoom(summary, box);
  return (
    <span ref={box} className={`block read-comment ${held({ lines: room })}`}>
      <Swap id={summary.kind === 'reading' ? 'reading' : 'summary'}>
        <Words summary={summary} lines={room ?? TLDR_LINES} />
      </Swap>
    </span>
  );
}

/**
 * The stack's layers, a row each, at the measure: the rail and ball in a 20 px column, as the tree
 * draws them, the title in `text-ui` 600, its number, its state, with when it merged or closed, and
 * under them its summary. Each row is a button and a stop for `Tab`; a click or `⏎` shows the layer.
 * It draws what it's given, as text.
 */
export function StackLayers({ layers, current, onShow, note }: StackLayersProps) {
  const rails = railsOf(layers);
  const list = (
    <div className="stack-layers" role="list" aria-label="Layers" {...{ [ROWS_ATTRIBUTE]: '' }}>
      {layers.map((layer, index) => {
        const shape = rails[index];
        const onScreen = layer.key === current;
        return (
          <div key={layer.key} role="listitem" className="flex">
            <button
              type="button"
              aria-current={onScreen ? 'true' : undefined}
              data-key={layer.key}
              data-state={layer.state}
              className={row({
                branch: shape?.branch ?? false,
                sprout: shape?.sprout ?? false,
                trunk: shape?.trunk ?? false,
              })}
              onClick={() => onShow?.(layer.key)}
            >
              <span
                aria-hidden="true"
                className={rail({
                  // The bottom layer's rail starts at its ball: nothing's drawn below the list.
                  sprout: (shape?.sprout ?? false) || index === 0,
                  last: shape?.last ?? true,
                  ball: ballOf(layer, onScreen),
                })}
              />
              <span className="flex min-w-0 flex-col gap-2 wrap-anywhere">
                {/* The gaps are at the ends of what's before them, and the state may start a line:
                    one that does starts where the title does. */}
                <span className="text-ui">
                  <span className="me-8 text-fg text-ui-strong">{withoutBidi(layer.title)}</span>
                  <span className="lo-num me-8 text-fg-muted">#{layer.number}</span>
                  <wbr />
                  <State layer={layer} />
                </span>
                <Summary summary={layer.summary} />
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );
  if (note === undefined) return list;
  return (
    <>
      {list}
      <p className="m-0 mt-8 text-fg-muted text-small">{note}</p>
    </>
  );
}

/**
 * A stack's layers while they're read: the list's place, held for `layers` of them, each as tall as a
 * row whose title wraps and whose overview is read, with its skeletons once the wait, `status`, has
 * run a moment.
 */
export function StackLayersSkeleton({ layers, status }: { layers: number; status: string }) {
  const waited = useWaited();
  return (
    <>
      <span role="status" className="sr-only">
        {status}
      </span>
      <div className="stack-layers" aria-hidden="true">
        {Array.from({ length: layers }, (_, index) => (
          <div key={index} className="flex">
            <div className="stack-layer min-w-0 flex-1">
              <span
                className={rail({ sprout: index === 0, last: index === layers - 1, ball: 'held' })}
              />
              <span className="flex min-w-0 flex-col gap-2">
                <span className="text-ui">
                  <span className="flex h-1lh items-center">
                    {waited && <Skeleton className="stack-title-wait" />}
                  </span>
                  <span className="flex h-1lh items-center">
                    {waited && <Skeleton className="stack-meta-bar-wait" />}
                  </span>
                </span>
                <span className="block">
                  <Bars lines={TLDR_LINES} />
                </span>
              </span>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
