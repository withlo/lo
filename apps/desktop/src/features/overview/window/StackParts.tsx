// What the overview draws of the stack a pull request is a layer of: the stack overview's Layers,
// Lo's own list of the stack's layers, drawn live from the stack with what each layer's overview or
// description says; and, on a layer's own overview, the line that says it's part of a stack whose
// overview Lo has, with the way to it.

import { ago, Collapse, layersLost, type StackReview } from '@lo/ui';
import {
  holdUnder,
  OverviewLine,
  StackLayers,
  type LayerSummary,
  type StackLayer,
} from '@lo/ui/overview';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { Review, StackView } from '../../stacks/contract.ts';
import { pullOf, useTabState, type PullTab } from '../../tab/window/shared.ts';
import { useNow } from './hooks.ts';
import {
  followedStack,
  layersSaid,
  presentIn,
  readLines,
  rowsOf,
  stackStates,
  type LayerSaid,
} from './stack.ts';
import { showStackLayer, useStackView } from './stacked.ts';

/** The command that shows the stack overview. */
export const SHOW_STACK = 'overview.showStack';

/** A layer's review, as the stack's tree words it. */
const REVIEWS: Readonly<Record<Review, StackReview>> = {
  approved: 'approved',
  changesRequested: 'changes',
  reviewRequired: 'required',
};

/** What a layer's row says under its title, from what was read of it. */
export function summaryOf(said: LayerSaid | undefined): LayerSummary {
  if (said === undefined) return { kind: 'reading' };
  if (said.tldr !== undefined) return { kind: 'tldr', text: said.tldr };
  if (said.line === undefined) return { kind: 'reading' };
  return said.line === null ? { kind: 'none' } : { kind: 'description', text: said.line };
}

/**
 * The stack overview's list of layers, in the order the stack's tree draws them: each with its
 * overview's tl;dr, else its description's first line, which are read as it's drawn. A layer's row
 * shows that layer, as `⏎` in the stack's tree does.
 */
export function Layers({ tab }: { tab: PullTab }) {
  const view = useStackView(tab.id);
  const said = useTabState(layersSaid, tab.id);
  useEffect(() => {
    readLines(tab.id, view);
  }, [tab.id, view, said]);
  const rows = useMemo(() => rowsOf(view), [view]);
  const now = useNow(
    rows.some((row) => row.endedAt !== null),
    30_000,
  );
  const layers = useMemo(
    () =>
      rows.map((row): StackLayer => ({
        key: String(row.number),
        number: row.number,
        title: row.title,
        state: row.state,
        when: row.endedAt === null ? undefined : ago(row.endedAt, now),
        branch: row.branch,
        sitsOn: row.on ?? undefined,
        review: row.review === null ? undefined : REVIEWS[row.review],
        summary: summaryOf(said.get(row.number)),
      })),
    [rows, said, now],
  );
  const current = rows.find((row) => row.current);
  const notes = view?.kind === 'none' ? (view.lone?.notes ?? []) : [];
  const lost = notes.find((note) => note.kind === 'lost');
  return (
    <StackLayers
      layers={layers}
      current={current === undefined ? undefined : String(current.number)}
      onShow={(key) => showStackLayer(tab, Number(key))}
      note={lost && layersLost(lost.merged)}
    />
  );
}

/** What the notice says of `view`: how many layers its stack has, unless no other can be found. */
export function noticeText(view: StackView | undefined): string | undefined {
  if (view?.kind === 'stack') return `Part of a ${view.rows.length}-layer stack`;
  return view?.kind === 'none' && view.lone ? 'Part of a stack' : undefined;
}

/**
 * On a layer's own overview, which names stack `named`: that the layer is part of a stack of so
 * many layers, with the way to its overview, while Lo has that stack's overview. It comes and goes
 * with the Open move; nothing otherwise. One of a pull request that merged or closed, whose stack
 * was found after its overview was drawn, comes whole, with the overview's scroll held.
 */
export function StackNotice({ tab, named }: { tab: PullTab; named: number | undefined }) {
  const view = useStackView(tab.id);
  const present = useTabState(stackStates, tab.id, presentIn) === true;
  const text = noticeText(view);
  const shown =
    named !== undefined && present && followedStack(tab.id) === named && text !== undefined;
  const line = useRef<HTMLDivElement>(null);
  const [drewFirst] = useState(shown);
  const [held, setHeld] = useState(false);
  if (shown && !drewFirst && !held) {
    const state = pullOf(tab.id)?.header?.state;
    if (state === 'merged' || state === 'closed') setHeld(true);
  }
  const holds = shown && held;
  useLayoutEffect(() => {
    if (holds && line.current) holdUnder(line.current);
  }, [holds]);
  const notice = shown && (
    <div className="pt-8">
      <OverviewLine icon="layers" action={{ command: SHOW_STACK, label: 'Stack overview' }}>
        {text}
      </OverviewLine>
    </div>
  );
  return <div ref={line}>{held ? notice : <Collapse open={shown}>{notice}</Collapse>}</div>;
}
