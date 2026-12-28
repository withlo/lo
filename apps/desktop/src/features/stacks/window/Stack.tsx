// The stack, at the top of a pull request's tab's left panel, above the files: its tree, a row a
// layer, with each layer's review, checks, place in the merge queue, overview, viewed count and
// unresolved threads, the arrows that step through the layers, the offer to convert the chain to a
// GitHub stack while Lo could, with Dismiss, and what Lo couldn't read. Layers being selected, or on screen as
// one diff, share a band, and while they're selected the tree says which layers, with a hint row
// of their keys. Nothing shows while there's no stack. One GitHub has already named, with how many
// layers it has, holds its place while they're read; nothing holds any other's. One found once the
// files of a pull request that merged or closed are drawn comes above them with the panel's scroll
// held, so no file moves, as what comes above a tree's rows does: the stack overview's row, and layers
// that landed. And where the pull request's overview names a stack and no other layer can
// be found, the tree shows the layer alone, so the stack's overview keeps its row.

import {
  ago,
  Button,
  handOffFocus,
  HintButton,
  Icon,
  Key,
  layersLost,
  Offer as OfferLine,
  Problem,
  STACK_OVERVIEW_KEY,
  STACK_ROWS,
  StackSkeleton,
  StackTree,
  Swap,
  type StackChecks,
  type StackOverview,
  type StackReview,
  type StackRun,
  type StackTreeLayer,
  type StackTreeNote,
} from '@lo/ui';
import { controlOf, runControl, setScopeSource, type Target } from '@lo/ui/commands';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';

import { currentMenu, openMenu, useNoticeTarget } from '../../../window/commands/menus.tsx';
import { useKeys } from '../../../window/commands/registry.ts';
import { avatarImage } from '../../../window/images.ts';
import {
  useOverviewMark,
  useStackOverviewRow,
  type OverviewMark,
} from '../../overview/window/shared.ts';
import {
  pullOf,
  useHeldAbove,
  useTabState,
  withoutBidi,
  type PullTab,
} from '../../tab/window/shared.ts';
import { useViewedCount } from '../../tree/window/shared.ts';
import type { Checks, Note, Review, Row, StackView } from '../contract.ts';
import { makeStack } from './actions.ts';
import { useLayerCount } from './counts.ts';
import { convertNotice } from './dismiss.ts';
import {
  catchUp,
  choosing,
  focused,
  keepLastTree,
  keyboardLayer,
  lastTree,
  limitedText,
  look,
  mayHaveMore,
  OVERVIEW_ROW,
  OVERVIEW_TARGET,
  rowsOf,
  runTrouble,
  sameTab,
  stacks,
  treeFrom,
} from './layers.ts';
import { chainIn, choiceLine, type Choice } from './runs.ts';
import { runAgain, showTarget, stackTarget, stopChoosing, takeRefocus } from './walk.ts';

const REVIEWS: Readonly<Record<Review, StackReview>> = {
  approved: 'approved',
  changesRequested: 'changes',
  reviewRequired: 'required',
};

const CHECKS: Readonly<Record<Checks, StackChecks>> = {
  passing: 'passing',
  running: 'running',
  failing: 'failing',
};

/** Where each layer of `band`, bottom first, sits in it, for its row: its ends, or between. */
export function bandOf(band: readonly number[]): ReadonlyMap<number, StackRun> {
  if (band.length === 1) return new Map(band.map((number) => [number, 'only']));
  return new Map(
    band.map((number, index) => [
      number,
      index === 0 ? 'start' : index === band.length - 1 ? 'end' : 'middle',
    ]),
  );
}

/**
 * A button in the stack's head that steps through its layers as `]s` (`down`) or `[s` does: its
 * command's label and key in its tooltip, dimmed with why while it can't.
 */
function StepButton({ id, down }: { id: string; down: boolean }) {
  const control = controlOf(id);
  if (!control) return null;
  const off = control.off !== undefined;
  return (
    <Button
      variant="ghost"
      size="sm"
      icon
      aria-label={control.label}
      disabled={off}
      hint={control.off ?? control.label}
      hintKeys={off ? undefined : control.keys}
      hintShortcut={off ? undefined : control.shortcut}
      // A click leaves focus where it was, so the keys there go on working.
      onMouseDown={(event: MouseEvent) => event.preventDefault()}
      onClick={() => {
        if (!off) runControl(id);
      }}
    >
      <Icon name={down ? 'chevron-down' : 'chevron-up'} size={16} />
    </Button>
  );
}

/**
 * The offer to convert the chain through the layer on screen to a GitHub stack: one line, with
 * Dismiss, whose menu (its right-click's and `⇧F10`'s too) dismisses it for this stack or for all,
 * and the command's button.
 */
function Offer({ line, tab }: { line: string; tab: PullTab }) {
  const control = controlOf('stacks.convert');
  const off = control?.off;
  const notice = useNoticeTarget(convertNotice(tab));
  return (
    <OfferLine
      {...notice}
      line={withoutBidi(line)}
      action={
        <Button
          size="sm"
          disabled={off !== undefined}
          hint={off ?? null}
          onClick={() => {
            if (control) runControl('stacks.convert');
            else makeStack(tab.id, tab.number);
          }}
        >
          {control?.label ?? 'Convert to GitHub stack…'}
          {control?.keys && <Key keys={control.keys} decorative />}
        </Button>
      }
    />
  );
}

/**
 * What the tree says while layers are selected: the layer it started from, or which layers and
 * what they're compared with, and a hint row of the keys that grow, show and stop the selection.
 */
function Selecting({
  rows,
  root,
  choice,
  target,
}: {
  rows: readonly Row[];
  root: string;
  choice: Choice;
  target: Target;
}) {
  const line = choiceLine(rows, root, choice);
  const from = line.code ? <span className="code-small">{line.from}</span> : line.from;
  return (
    // A note, as the tree's notes are, though it stands in the offer's place.
    <div role="note" className="flex flex-col gap-6">
      <p className="m-0">
        {line.name === undefined ? (
          <>Selecting layers from {from}</>
        ) : (
          <>
            {line.name}, compared with {from}
          </>
        )}
      </p>
      <div className="-ms-8 flex min-w-0 flex-nowrap items-center gap-4">
        {line.name === undefined ? (
          <>
            <HintButton command="stacks.down">Next</HintButton>
            <HintButton command="stacks.up">Previous</HintButton>
          </>
        ) : (
          <HintButton command="stacks.show" target={target}>
            Show {line.name.toLowerCase()}
          </HintButton>
        )}
        <HintButton command="stacks.cancel">Stop</HintButton>
      </div>
    </div>
  );
}

/** What marks the stack's section, with its view's id. */
const SECTION = 'data-lo-stack';

/** A note main sent, as the tree of view `id` draws it: one that says what failed is a problem. */
function noteOf(id: string, note: Note, index: number): StackTreeNote {
  const key = `${note.kind}-${index}`;
  switch (note.kind) {
    case 'limited':
      return { key, text: limitedText(note.searched) };
    case 'lost':
      return { key, text: layersLost(note.merged) };
    case 'mergedFailed':
      return { key, bare: true, text: <Failed id={id} title={note.text} /> };
    case 'github':
    case 'busy':
    case 'merged':
    case 'checking':
    case 'cycle':
    case 'start':
      return { key, text: withoutBidi(note.text) };
    default:
      note satisfies never;
      throw new Error(`A note of a kind Lo doesn’t know: ${JSON.stringify(note)}.`);
  }
}

/**
 * That merged pull requests couldn't be looked up for view `id`, with Try again. Going with focus in
 * it, as its stack is read, it gives the tree focus, or the section until there's a tree.
 */
function Failed({ id, title }: { id: string; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const leaving = box.current;
    const section = leaving?.closest<HTMLElement>(`[${SECTION}]`);
    return () =>
      handOffFocus([leaving], () => [
        section?.querySelector<HTMLElement>('[role="tree"]'),
        section,
      ]);
  }, []);
  return (
    <div ref={box}>
      <Problem
        layout="inline"
        title={withoutBidi(title)}
        action={{ label: 'Try again', onClick: () => look(id, true) }}
      />
    </div>
  );
}

/**
 * What the layer on screen's viewed count says: of the files its diff shows, as `e` marks them, with
 * whether there may be more than GitHub has listed; and how many of its review threads are
 * unresolved, once they're read.
 */
export interface OnScreen {
  readonly count:
    { readonly viewed: number; readonly total: number; readonly partial: boolean } | undefined;
  readonly overview: OverviewMark | undefined;
  readonly threads?: number | undefined;
}

/**
 * `row` as the tree draws it: its text without what would turn its direction around, and the layer
 * on screen's overview, viewed count and unresolved threads from its tab, which change as they're
 * read; until its threads are, what was read with the layers. One that merged or closed has neither
 * count, and says how long before `now` it did.
 */
export function layerOf(row: Row, onScreen: OnScreen, now: number): StackTreeLayer {
  const { viewed, threads } = row;
  const over = row.state === 'merged' || row.state === 'closed';
  return {
    key: String(row.number),
    number: row.number,
    title: withoutBidi(row.title),
    state: row.state,
    author:
      row.author === null
        ? undefined
        : {
            login: withoutBidi(row.author),
            image: avatarImage({ login: row.author, type: row.authorType ?? '' }, 'xs'),
          },
    review: row.review === null ? undefined : REVIEWS[row.review],
    checks: row.checks === null ? undefined : CHECKS[row.checks],
    queue: row.queue ?? undefined,
    needsRebase: row.needsRebase,
    overview: row.current ? onScreen.overview : overviewOf(row.overview),
    viewed: over
      ? undefined
      : row.current
        ? onScreen.count && {
            viewed: onScreen.count.viewed,
            total: onScreen.count.total,
            partial: onScreen.count.partial,
          }
        : viewed?.source === 'layers'
          ? { viewed: viewed.viewed, total: viewed.files, partial: !viewed.complete }
          : undefined,
    threads: over
      ? undefined
      : row.current && onScreen.threads !== undefined
        ? { unresolved: onScreen.threads }
        : threads === null
          ? undefined
          : { unresolved: threads.unresolved, partial: !threads.complete },
    when: row.endedAt === null ? undefined : ago(row.endedAt, now),
    branch: row.branch,
    sitsOn: row.on ?? undefined,
  };
}

/** A layer's overview, from the read of its repository's: none for one from a fork, or unread. */
function overviewOf(has: boolean | null): StackOverview | undefined {
  if (has === null) return undefined;
  return has ? 'current' : 'none';
}

/** The box the stack takes at the top of the panel: half of it at most. */
const BOX = 'flex max-h-1/2 min-h-0 flex-none flex-col';

const NO_ROWS: readonly Row[] = [];

/** Whether the files beside `box`, in its panel, have a row drawn. */
function filesDrawnBeside(box: HTMLElement | null): boolean {
  return box?.parentElement?.querySelector('[data-lo-scope="tree"] [role="treeitem"]') != null;
}

/** What the section shows first: the stack overview's row, and its first layer. */
export function topOf(overview: boolean, rows: readonly Row[]): string {
  return `${overview ? 'overview' : ''} ${rows[0]?.number ?? ''}`;
}

/**
 * Whether something came above what the section showed first, `before`, which it still shows: the
 * stack overview's row, or layers under the one that was first.
 */
export function grewAtTop(before: string, overview: boolean, rows: readonly Row[]): boolean {
  const [had, first] = before.split(' ', 2);
  if (had === '' && overview) return true;
  return rows.findIndex((row) => String(row.number) === first) > 0;
}

/** The scroller of the rows `box` draws. */
function rowsIn(box: HTMLElement): HTMLElement | null {
  return box.querySelector<HTMLElement>(`[${STACK_ROWS}]`);
}

/**
 * The layer the tree marks as on screen: the one before, for the frame a view of another layer of
 * the stack is first drawn in, so the mark passes from one to the other as the Tint move has it.
 */
function useShownLayer(tab: PullTab): number {
  const [first, setFirst] = useState(() => {
    const before = lastTree();
    return before && sameTab(before.id, tab.id) ? before.number : undefined;
  });
  useEffect(() => {
    if (first === undefined) return undefined;
    const frame = requestAnimationFrame(() => setFirst(undefined));
    return () => cancelAnimationFrame(frame);
  }, [first]);
  return first ?? tab.number;
}

/** The time now, again each half minute while `ticking`, for how long ago a layer merged. */
function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [ticking]);
  return now;
}

/**
 * What the left panel shows of `view`, a pull request's stack: its tree; its place, with how many
 * layers it has, while GitHub has named it and they're read, or once they couldn't be; the one layer
 * there is when no other can be found, for one whose overview names a stack (`named`) or that may be
 * in one Lo couldn't read all of; or nothing.
 */
export function sectionOf(
  view: StackView | undefined,
  named: boolean,
):
  | { kind: 'tree'; view: Extract<StackView, { kind: 'stack' }> }
  | { kind: 'held'; layers: number; failed: string | undefined }
  | { kind: 'lone'; rows: readonly Row[]; root: string; notes: readonly Note[] }
  | undefined {
  switch (view?.kind) {
    case undefined:
      return undefined;
    case 'unknown':
      return view.layers === null
        ? undefined
        : { kind: 'held', layers: view.layers, failed: undefined };
    case 'none': {
      const { lone } = view;
      if (!lone) return undefined;
      const failed = lone.notes.find((note) => note.kind === 'mergedFailed');
      if (lone.layers !== null && failed && 'text' in failed) {
        return { kind: 'held', layers: lone.layers, failed: failed.text };
      }
      if (!named && !mayHaveMore(lone)) return undefined;
      return { kind: 'lone', rows: rowsOf(view), root: lone.root ?? '', notes: lone.notes };
    }
    case 'stack':
      return { kind: 'tree', view };
    default:
      view satisfies never;
      throw new Error(`A stack of a kind Lo doesn’t know: ${JSON.stringify(view)}.`);
  }
}

/** Whether `waiting` has lasted a second, which most reads don't. */
function useLasted(waiting: boolean): boolean {
  const [lasted, setLasted] = useState(false);
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => setLasted(true), 1000);
    return () => {
      clearTimeout(timer);
      setLasted(false);
    };
  }, [waiting]);
  return waiting && lasted;
}

/**
 * The stack the view `tab` of a pull request's tab is in, if it's in one. A view of another layer of
 * the stack on screen starts with the tree that was, its layer as main has yet to say it.
 */
export function Stack({ tab }: { tab: PullTab }) {
  // Key caps follow the keymap file.
  useKeys();
  const view = useTabState(stacks, tab.id);
  const keyboard = useTabState(focused, tab.id);
  const choice = useTabState(choosing, tab.id);
  const trouble = useTabState(runTrouble, tab.id);
  const overview = useOverviewMark(tab.id);
  const count = useViewedCount(tab.id);
  const threads = useLayerCount(tab.id);
  // The stack overview's row, first, while the stack has one.
  const [hadOverview] = useState(() => {
    const before = lastTree();
    return before !== undefined && sameTab(before.id, tab.id) && before.overview;
  });
  const stackOverview = useStackOverviewRow(tab, hadOverview);
  const hasOverview = stackOverview !== undefined;
  const section = sectionOf(view, hasOverview);
  const late = useLasted(
    section?.kind === 'tree' && section.view.notes.some(({ kind }) => kind === 'checking'),
  );
  const rows =
    section?.kind === 'tree'
      ? section.view.rows
      : section?.kind === 'lone'
        ? section.rows
        : NO_ROWS;
  const now = useNow(rows.some((row) => row.endedAt !== null));

  // The tree of the layer shown before, until main says this one's.
  useLayoutEffect(() => {
    const before = lastTree();
    if (before && sameTab(before.id, tab.id) && stacks.get(tab.id) === undefined) {
      const seeded = treeFrom(before.view, tab.number);
      if (seeded) stacks.set(tab.id, seeded);
    }
  }, [tab.id, tab.number]);
  useEffect(() => {
    if (stacks.get(tab.id) === undefined) catchUp(tab.id);
  }, [tab.id]);
  useEffect(() => {
    if (view?.kind !== 'stack') return;
    // A run never has the stack overview's row: the layer shown after it has it if the one before did.
    const before = tab.run && lastTree();
    const kept = before?.overview && (before.id === tab.id || sameTab(before.id, tab.id));
    keepLastTree({ id: tab.id, number: tab.number, view, overview: hasOverview || kept === true });
  }, [tab.id, tab.number, tab.run, view, hasOverview]);
  const drawn = useShownLayer(tab);

  // Keys in the tree act on the layer the keyboard is on. A layer shown from the tree keeps the
  // keyboard in it, once its view's tree is drawn.
  const element = useRef<HTMLDivElement | null>(null);
  const stop = useRef<(() => void) | undefined>(undefined);
  const wanted = useRef(false);
  const take = useCallback(() => {
    const tree = element.current;
    if (!wanted.current || !tree) return;
    wanted.current = false;
    focused.set(tab.id, tab.number);
    tree.focus({ preventScroll: true });
  }, [tab]);
  const treeRef = useCallback(
    (tree: HTMLDivElement | null) => {
      element.current = tree;
      stop.current?.();
      stop.current = tree ? setScopeSource(tree, { target: () => stackTarget(tab) }) : undefined;
      // The section held focus until there was a tree.
      if (tree && document.activeElement === tree.closest(`[${SECTION}]`)) {
        tree.focus({ preventScroll: true });
      }
      take();
    },
    [tab, take],
  );
  useEffect(() => {
    wanted.current = takeRefocus();
    take();
    return () => {
      wanted.current = false;
    };
  }, [take]);

  // Found once the files are drawn, a stack that landed comes above them, held out of sight.
  const box = useRef<HTMLDivElement>(null);
  const [drewFirst] = useState(section !== undefined);
  const bringIntoSight = useHeldAbove(
    box,
    section !== undefined,
    () => {
      const state = pullOf(tab.id)?.header?.state;
      const landed = state === 'merged' || state === 'closed';
      // Of an open one, only what landed is found late, and makes a stack of it.
      const alone = rows.length > 1 && rows.filter((row) => row.endedAt === null).length < 2;
      return !drewFirst && (landed || alone) && filesDrawnBeside(box.current);
    },
    {
      top: topOf(hasOverview, rows),
      grows: (before) => grewAtTop(before, hasOverview, rows) && filesDrawnBeside(box.current),
      rows: rowsIn,
    },
  );

  // The reader opening the stack overview, or stepping to a layer, goes to its row. A row that only
  // comes, of what's on screen already, is no one going to it.
  const overviewShown = stackOverview?.shown;
  const went = useRef({ overviewShown, layer: drawn });
  useEffect(() => {
    const { overviewShown: shown, layer } = went.current;
    went.current = { overviewShown, layer: drawn };
    if (!(shown === false && overviewShown === true) && layer === drawn) return;
    const row = box.current?.querySelector('[aria-current="true"]');
    if (row) bringIntoSight(row);
  }, [overviewShown, drawn, bringIntoSight]);

  if (!section) return null;
  const actions = (
    <>
      <StepButton id="stacks.previousLayer" down={false} />
      <StepButton id="stacks.nextLayer" down />
    </>
  );
  if (section.kind === 'held') {
    const { layers, failed } = section;
    return (
      <div ref={box} className={BOX} {...{ [SECTION]: tab.id }}>
        <Swap id="held" className="flex min-h-0 flex-col">
          <StackSkeleton
            layers={layers}
            status={failed === undefined ? 'Checking stack…' : undefined}
            overview={stackOverview}
            onShowOverview={() => showTarget(OVERVIEW_TARGET)}
            actions={actions}
            note={failed === undefined ? undefined : <Failed id={tab.id} title={failed} />}
          />
        </Swap>
      </div>
    );
  }
  const stack = section.kind === 'tree' ? section.view : undefined;
  const root = withoutBidi(section.kind === 'tree' ? section.view.root : section.root);
  const onScreen = { count, overview, threads };
  // A run on screen, or being chosen, is a band; it has no one layer on screen.
  const band = choice
    ? (chainIn(rows, choice.anchor, choice.end) ?? [choice.anchor])
    : (tab.run?.layers ?? []);
  const runs = bandOf(band);
  const current = tab.run ? undefined : rows.find((row) => row.number === drawn);
  const on = keyboardLayer(view, keyboard, tab.number);
  const onRow = keyboard === OVERVIEW_ROW && stackOverview !== undefined;
  const said = section.kind === 'tree' ? section.view.notes : section.notes;
  // One that's still being checked is the head's to say, where it takes no room from what's drawn.
  const [checking] = said.flatMap((note) =>
    note.kind === 'merged' || (note.kind === 'checking' && late) ? [note.text] : [],
  );
  const notes = said.flatMap((note, index) =>
    note.kind === 'merged' || note.kind === 'checking' ? [] : [noteOf(tab.id, note, index)],
  );
  if (trouble !== undefined) {
    notes.unshift({
      key: 'run',
      bare: true,
      text: (
        <Problem
          layout="inline"
          title={trouble.title}
          details={trouble.details}
          action={{ label: 'Try again', onClick: () => runAgain(tab) }}
        />
      ),
    });
  }
  // While layers are selected, the bar saying so takes the offer's place, which can't be used
  // then: the two are as tall, so the layers under them stay where they are.
  const callout = choice ? (
    <Selecting
      rows={rows}
      root={root}
      choice={choice}
      target={on === undefined ? { kind: 'none' } : { kind: 'layer', layer: on }}
    />
  ) : !stack || stack.callout === null ? undefined : (
    <Offer line={stack.callout} tab={tab} />
  );
  return (
    <div ref={box} className={BOX} {...{ [SECTION]: tab.id }}>
      <Swap id="tree" className="flex min-h-0 flex-col">
        <StackTree
          layers={rows.map((row) => {
            // Layers shown as one diff are none of them the view's own: each is as it was read.
            const layer = layerOf(tab.run ? { ...row, current: false } : row, onScreen, now);
            const run = runs.get(row.number);
            return run === undefined ? layer : { ...layer, run };
          })}
          root={root}
          githubStack={stack?.githubStack}
          // The notes say which layers are a GitHub stack where only some are: the head agrees.
          githubPartly={said.some((note) => note.kind === 'github')}
          lone={!stack}
          checking={checking}
          actions={actions}
          overview={stackOverview}
          focused={onRow ? STACK_OVERVIEW_KEY : on === undefined ? undefined : String(on)}
          current={current === undefined ? undefined : String(current.number)}
          choosing={choice !== undefined}
          onShow={(key) => {
            // A click shows the layer clicked, or the stack overview, whatever was being chosen.
            stopChoosing(tab.id);
            showTarget(
              key === STACK_OVERVIEW_KEY ? OVERVIEW_TARGET : { kind: 'layer', layer: Number(key) },
            );
          }}
          onMenu={(key, event: MouseEvent<HTMLElement>) => {
            // The browser's own event for the key that opened a menu, which is open.
            if (currentMenu() !== undefined) {
              event.preventDefault();
              return;
            }
            const layer = Number(key);
            stopChoosing(tab.id);
            focused.set(tab.id, layer);
            if (openMenu({ kind: 'layer', layer }, { x: event.clientX, y: event.clientY })) {
              event.preventDefault();
            }
          }}
          callout={callout}
          notes={notes}
          treeRef={treeRef}
          onBlur={() => {
            // Leaving the tree stops choosing, though leaving the window doesn't.
            if (document.hasFocus()) stopChoosing(tab.id);
          }}
          data-lo-scope="stack"
        />
      </Swap>
    </div>
  );
}
