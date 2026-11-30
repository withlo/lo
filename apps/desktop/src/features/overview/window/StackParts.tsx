// What the overview draws of the stack a pull request is a layer of: the stack overview's Layers,
// Lo's own list of the stack's layers, drawn live from the stack with what each layer's overview or
// description says, or why there are none to list; and, on a layer's own overview, the line that says
// it's part of a stack whose overview Lo has, with the way to it.

import { ago, Button, handOffFocus, layersLost, Problem, Swap, type StackReview } from '@lo/ui';
import { NO_TARGET } from '@lo/ui/commands';
import {
  Held,
  OverviewLine,
  StackLayers,
  StackLayersSkeleton,
  type LayerSummary,
  type StackLayer,
} from '@lo/ui/overview';
import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';

import { registry } from '../../../window/commands/registry.ts';
import { signInAsk, useSignedIn } from '../../accounts/window/shared.ts';
import type { Review, StackView } from '../../stacks/contract.ts';
import { usePull, useTabState, withoutBidi, type PullTab } from '../../tab/window/shared.ts';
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
import { lookForStackAgain, showStackLayer, useStackView } from './stacked.ts';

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
  if (said === undefined) return { kind: 'reading', of: 'overview' };
  if (said.tldr !== undefined) return { kind: 'tldr', text: said.tldr };
  if (said.line === undefined) return { kind: 'reading', of: 'description' };
  return said.line === null ? { kind: 'none' } : { kind: 'description', text: said.line };
}

/** Why Layers has no layer to list. */
export type Unlisted =
  /** A tab that acts as nobody reads no stack. */
  | { readonly kind: 'signIn' }
  /** They're being read: how many rows hold their place. */
  | { readonly kind: 'reading'; readonly layers: number }
  /** They couldn't be read, as `title` says. */
  | { readonly kind: 'failed'; readonly title: string }
  /** None can be found. */
  | { readonly kind: 'lost'; readonly merged: boolean };

/** How many rows hold the place of layers GitHub hasn't counted: as few as a stack has. */
const FEWEST = 2;

/** Why Layers has no layer of `view` to list, if it has none, in a tab that acts as nobody or not. */
export function unlistedIn(view: StackView | undefined, nobody: boolean): Unlisted | undefined {
  if (rowsOf(view).length > 0) return undefined;
  if (nobody) return { kind: 'signIn' };
  if (view === undefined || view.kind === 'unknown') {
    return { kind: 'reading', layers: view?.layers ?? FEWEST };
  }
  // What GitHub keeps of it is asked for as its overview names it.
  if (view.kind === 'stack' || view.lone === null) return { kind: 'reading', layers: FEWEST };
  for (const note of view.lone.notes) {
    if (note.kind === 'mergedFailed') return { kind: 'failed', title: note.text };
    if (note.kind === 'lost') return note;
  }
  return { kind: 'lost', merged: false };
}

/** What Layers shows of a stack in `tab` with no layer to list, in their place: `why`. */
function NoLayers({ tab, why }: { tab: PullTab; why: Unlisted }) {
  switch (why.kind) {
    case 'signIn':
      return <SignIn />;
    case 'reading':
      return <StackLayersSkeleton layers={why.layers} status="Checking stack…" />;
    case 'failed':
      return <Failed id={tab.id} title={why.title} />;
    case 'lost':
      return <p className="m-0 text-fg-muted text-small">{layersLost(why.merged)}</p>;
    default:
      why satisfies never;
      throw new Error(`A reason for no layers Lo doesn’t know: ${JSON.stringify(why)}.`);
  }
}

/** What Layers shows with a button in it: its block has focus once it goes with focus in it. */
function useHandOff(): RefObject<HTMLDivElement | null> {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const leaving = box.current;
    const block = leaving?.closest<HTMLElement>('[data-lo-block]');
    return () => handOffFocus([leaving], () => [block]);
  }, []);
  return box;
}

/** That the layers need an account to be read: the button signs in, or adds one, as it says. */
function SignIn() {
  const box = useHandOff();
  const ask = signInAsk('see the stack', useSignedIn());
  return (
    // Its words start where the text does.
    <div ref={box} className="-ms-8">
      <Button size="sm" variant="ghost" onClick={() => registry().run(ask.command, NO_TARGET)}>
        {ask.title}
      </Button>
    </div>
  );
}

/** That view `id`'s stack's layers couldn't be read, with Try again. */
function Failed({ id, title }: { id: string; title: string }) {
  const box = useHandOff();
  return (
    <div ref={box}>
      <Problem
        layout="inline"
        title={withoutBidi(title)}
        action={{ label: 'Try again', onClick: () => lookForStackAgain(id) }}
      />
    </div>
  );
}

/**
 * The stack overview's Layers: its list of layers, or why it lists none, which come in the place
 * that's held for them. What they say changes by itself, and moves nothing under them.
 */
export function Layers({ tab }: { tab: PullTab }) {
  const nobody = usePull(tab.id)?.acting?.kind === 'anonymous';
  const unlisted = unlistedIn(useStackView(tab.id), nobody);
  return (
    // Signing in is the reader's doing, and what it shows then takes its room.
    <Held key={nobody ? 'nobody' : 'someone'}>
      <Swap id={unlisted?.kind ?? 'listed'}>
        {unlisted ? <NoLayers tab={tab} why={unlisted} /> : <Listed tab={tab} />}
      </Swap>
    </Held>
  );
}

/**
 * The stack overview's list of layers, in the order the stack's tree draws them: each with its
 * overview's tl;dr, else its description's first line, which are read as it's drawn. A layer's row
 * shows that layer, as `⏎` in the stack's tree does.
 */
function Listed({ tab }: { tab: PullTab }) {
  const box = useHandOff();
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
    <div ref={box}>
      <StackLayers
        layers={layers}
        current={current === undefined ? undefined : String(current.number)}
        onShow={(key) => showStackLayer(tab, Number(key))}
        note={lost && layersLost(lost.merged)}
      />
    </div>
  );
}

/** What the notice says of `view`: how many layers its stack has, unless no other can be found. */
export function noticeText(view: StackView | undefined): string | undefined {
  if (view?.kind === 'stack') return `Part of a ${view.rows.length}-layer stack`;
  return view?.kind === 'none' && view.lone ? 'Part of a stack' : undefined;
}

/**
 * On a layer's own overview, which names stack `named`: that the layer is part of a stack of so
 * many layers, with the way to its overview, while Lo has that stack's overview. Its room is there
 * from the first, so nothing moves as it comes: the stack and its overview are read after the
 * layer's. It needs none in a tab that acts as nobody, which no stack is read for.
 */
export function StackNotice({ tab, named }: { tab: PullTab; named: number | undefined }) {
  const view = useStackView(tab.id);
  const present = useTabState(stackStates, tab.id, presentIn) === true;
  const nobody = usePull(tab.id)?.acting?.kind === 'anonymous';
  if (named === undefined || nobody) return null;
  const text = noticeText(view);
  const shown = present && followedStack(tab.id) === named && text !== undefined;
  return (
    <div className="pt-8">
      <Swap id={shown ? 'shown' : 'held'} className="h-24">
        {shown && (
          <OverviewLine icon="layers" action={{ command: SHOW_STACK, label: 'Stack overview' }}>
            {text}
          </OverviewLine>
        )}
      </Swap>
    </div>
  );
}
