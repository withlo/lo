// An overview's code blocks and walkthroughs, filled in from the pull request's local copy. A
// code block is laid out from what the overview says it points at, as tall as its lines, and keeps
// what's on screen where it is as its code comes (`Held`). Each file a block shows is read and
// diffed once for every block on it (`files.ts`). A block near the screen draws its code once it's
// in, and those near it as the overview is first laid out draw before it's seen (`drawing.ts`);
// one far from it draws once too, in turn with the others, for its height, and lets its code go,
// keeping its room, or keeps it while the overview is searched. A block whose height is known from
// when the tab last drew it has that room from the start (`rooms.ts`), and far from the screen isn't
// drawn again while its code would be as high. The window keeps no code but what's drawn, and what's
// read for it a little while.

import type { CodeRange, Excerpt, Walkthrough as WalkthroughNode } from '@lo/artifact';
import { Button, Key, unsearched } from '@lo/ui';
import {
  codeTypeface,
  createExcerptView,
  createFileView,
  type ExcerptEvents,
  type ExcerptView,
  type FileEvents,
  type FileView,
  type RenderPopover,
  type RenderThread,
} from '@lo/ui/code';
import {
  BLOCK_ATTRIBUTE,
  blockNumber,
  CodeBlock,
  CodeBody,
  CodeFlag,
  CodeNote,
  CodeSkeleton,
  Held,
  linesDrawnAs,
  useNear,
  useNearness,
  Walkthrough,
  type CodeBlockVariant,
} from '@lo/ui/overview';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';

import { openMenu } from '../../../window/commands/menus.tsx';
import { registry } from '../../../window/commands/registry.ts';
import { findKey, useSearching } from '../../find/window/shared.ts';
import { useLocalCopy, usePull, useTabState, type PullTab } from '../../tab/window/shared.ts';
import { findFile, showFile } from '../../tree/window/shared.ts';
import { onStep, setStep, stepOf } from './blocks.ts';
import type { CodeRead } from './checking.ts';
import { drawnLines } from './copying.ts';
import { useFirstDraw, type FirstDraw } from './drawing.ts';
import { holdFile, type FileCode, type FileHold } from './files.ts';
import { keyOf, OVERVIEW_VIEW } from './labels.ts';
import { blockChange, linesIn, type BlockChange } from './mapping.ts';
import { CompareButton } from './OutOfDate.tsx';
import { usePage } from './page.ts';
import { drawingOf, keepDrawing, keepRoom, roomOf, type Changed } from './rooms.ts';
import { fileSince } from './since.ts';
import { flagWords, labelOf } from './stale.ts';
import { revisions } from './store.ts';
import type { CodeCause } from '../contract.ts';
import { CANT_SHOW, causeWords, showsOf, type Shows, type Target, type Words } from './targets.ts';
import {
  blockIdOf,
  blockKey,
  blockThreader,
  drawBlock,
  onBlockThreads,
  threadsBetween,
  threadsSettled,
  type DrawnBlock,
} from './threaded.ts';

/** Where the base side of a pull request's block starts, each empty where there's none to say. */
interface Start {
  /** The commit a stack's layer is compared with: none for one compared with its base branch. */
  readonly layer: string;
  /** Where the changes start at the overview's commit. */
  readonly at: string;
}

const NO_START: Start = { layer: '', at: '' };

/**
 * Where the base side of tab `tab`'s blocks at `commit` starts, as its local copy last said: it says
 * where the changes of the head on screen start, so nothing of `commit` once another is, and nothing
 * at all while it fetches a push.
 */
function useStartOf(tab: string, commit: string): Start {
  const local = useLocalCopy(tab);
  const [last, setLast] = useState(NO_START);
  if (local?.kind !== 'ready') return last;
  const layer = local.from?.commit ?? '';
  const at = local.head === commit ? (local.mergeBase ?? '') : last.at;
  if (layer === last.layer && at === last.at) return last;
  const now = { layer, at };
  setLast(now);
  return now;
}

/**
 * What the overview's blocks read their code with: the pull request's tab, the commit the overview
 * describes, the head on screen when that's another commit, how far its code was read, and how the
 * check left each place it points at.
 */
export interface CodeContext {
  readonly tab: string;
  /** The pull request's tab, whose threads blocks show. */
  readonly pull: PullTab;
  /** The number Lo gave the overview's tree, which its blocks' ids carry. */
  readonly tree: number;
  readonly commit: string;
  /** The commit the overview describes as Lo names it: `r3`, or its short id. */
  readonly written: string;
  readonly head?: string | undefined;
  readonly read: CodeRead;
  readonly target: (target: CodeRange) => Target;
  /**
   * For the stack's overview: where the stack's changes start, which its blocks' diffs start from,
   * none while that isn't known. Its blocks show no threads, and take no comments: those are the
   * layer's.
   */
  readonly stack?: { readonly from: string | undefined } | undefined;
}

/** The events of a code view in an overview: none it acts on yet. */
const QUIET = {
  cursor() {},
  mode() {},
  jumped() {},
  menu() {},
};

/**
 * The events of a code block's excerpt: a right-click on a thread, its mark or one of its comments,
 * and the `⋯` on its card or on your comment, open the thread's menu, as in the diff, and its own
 * keys that search do so in the overview. Nothing else acts yet.
 */
const EXCERPT: ExcerptEvents = {
  ...QUIET,
  menu(target, x, y) {
    if (target.kind === 'thread') openMenu(target, { x, y });
  },
  find: findKey,
};

/** The events of a walkthrough's code: its keys that search do so in the overview. */
const STEP: FileEvents = { ...QUIET, find: findKey };

/** No lines changed since. */
const UNCHANGED: readonly number[] = [];

/** How many lines `target` names. */
function rowsOf(target: CodeRange): number {
  return target.lines.end - target.lines.start + 1;
}

/**
 * How a block's room is as high as its code: its code is `drawn` in it; or was, and it's `kept` as
 * that was let go; or it's `known` from when the tab was last on screen. While it's `waiting`, it may
 * not be, whatever was kept.
 */
type Room = 'waiting' | 'known' | 'drawn' | 'kept';

/**
 * Where a code block's code goes, as high as `target`'s code at `commit` was when tab `tab` last drew
 * it at this width, until it's `drawn`; and then how high it is, kept for the next time. With a
 * `note` in the code's place, as high as the note.
 */
function CodeRoom({
  tab,
  commit,
  target,
  holds,
  children,
}: {
  tab: string;
  commit: string;
  target: CodeRange;
  holds: 'waiting' | 'drawn' | 'kept' | 'note';
  children: ReactNode;
}) {
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = body.current;
    // Let go, its room is of the width its code was drawn at, whatever that is since.
    if (!element || holds === 'note' || holds === 'kept') return undefined;
    if (holds === 'waiting') {
      const room = roomOf(tab, commit, target, element.getBoundingClientRect().width);
      if (room === undefined) return undefined;
      element.style.minHeight = `${room}px`;
      element.dataset['loRoom'] = '';
      return () => {
        element.style.minHeight = '';
        delete element.dataset['loRoom'];
      };
    }
    const block = element.closest(`[${BLOCK_ATTRIBUTE}]`);
    const at = (block && blockNumber(block)) ?? 0;
    const keep = () => {
      const { width, height } = element.getBoundingClientRect();
      keepRoom(tab, commit, target, { at, width, height });
    };
    // Now, as one far from the screen lets its code go next.
    keep();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const sized = new ResizeObserver(keep);
    sized.observe(element);
    return () => sized.disconnect();
  }, [tab, commit, target, holds]);
  return (
    <CodeBody ref={body} rows={rowsOf(target)}>
      {children}
    </CodeBody>
  );
}

/** What a block says changed by `head`, and whether that's known. */
interface Told {
  readonly head?: string | undefined;
  readonly changed?: Changed | undefined;
  readonly sure: boolean;
}

/** A `:::code` block: the lines it names, at the commit the overview describes. */
export function ExcerptBlock({ node, context }: { node: Excerpt; context: CodeContext }) {
  const { target } = node;
  const shows = showsOf(target, context.target(target), context.read, context.written);
  // Why main couldn't read the code, until the code is read again.
  const [failed, setFailed] = useState<{ read: CodeRead; why: CodeCause } | undefined>(undefined);
  const { read } = context;
  const unread = failed?.read === read ? failed.why : undefined;
  const failing = useCallback((why: CodeCause) => setFailed({ read, why }), [read]);
  const variant: CodeBlockVariant = shows.kind === 'note' ? shows.variant : 'code';
  const { head } = context;
  // Which of its lines changed by the head on screen, said with its code, as it's drawn, and from
  // the start where that's known. After a newer push is loaded, what it said of the last head stays
  // until it's said of the new one.
  const [changed, setChanged] = useState(() => {
    const last = drawingOf(context.tab, context.commit, target)?.changed;
    return last?.head === head ? last : undefined;
  });
  const [room, setRoom] = useState<Room>('waiting');
  const flagged =
    shows.kind === 'code' &&
    unread === undefined &&
    head !== undefined &&
    changed !== undefined &&
    changed.change.kind !== 'none'
      ? changed
      : undefined;
  return (
    <Held>
      <CodeBlock
        target={target}
        variant={variant}
        actions={
          shows.kind === 'note' && shows.action ? (
            <Action shows={shows} tab={context.tab} path={target.path} />
          ) : undefined
        }
        flag={
          flagged && (
            <Flag
              tab={context.tab}
              commit={context.commit}
              head={flagged.head}
              change={flagged.change}
            />
          )
        }
      >
        <CodeRoom
          tab={context.tab}
          commit={context.commit}
          target={target}
          // Known, it's the room it has already: taken off and put back, the page would be shorter
          // for a moment, and could scroll.
          holds={
            shows.kind === 'note' || unread !== undefined
              ? 'note'
              : room === 'known'
                ? 'waiting'
                : room
          }
        >
          {shows.kind === 'note' ? (
            <CodeNote title={shows.title}>
              <Said words={shows.words} />
            </CodeNote>
          ) : shows.kind === 'waiting' ? (
            <CodeSkeleton rows={rowsOf(target)} />
          ) : unread !== undefined ? (
            <CodeNote title={CANT_SHOW}>
              <Said words={causeWords(unread, target.path, context.written)} />
            </CodeNote>
          ) : (
            <ExcerptCode
              tab={context.tab}
              pull={context.pull}
              tree={context.tree}
              commit={context.commit}
              head={head}
              target={target}
              unread={failing}
              room={room}
              roomIs={setRoom}
              changed={setChanged}
              stack={context.stack}
            />
          )}
        </CodeRoom>
      </CodeBlock>
    </Held>
  );
}

/** Each overview's far blocks learning their height, one at a time, once it's first seen. */
const measuring = new WeakMap<object, Promise<void>>();
/** Where blocks outside an overview's first frame, as in tests, take turns. */
const ALONE = {};

/** A far block's turn to draw: `ready` once it's its turn, `done` to end it. */
function turn(first: FirstDraw | undefined): { ready: Promise<void>; done: () => void } {
  let done!: () => void;
  const finished = new Promise<void>((resolve) => (done = resolve));
  const key = first ?? ALONE;
  const before = measuring.get(key) ?? Promise.resolve();
  measuring.set(
    key,
    before.then(() => finished),
  );
  return { ready: Promise.all([before, first?.seen]).then(() => undefined), done };
}

/**
 * The block whose code `element` holds: the lines it names of the file at `path`, in tree `tree` of
 * tab `tab`'s overview, as its threads are placed on it and comments are written on it. Its base side
 * is `from`, and its file ends at line `last`, once that's known.
 */
function blockIn(
  element: Element,
  {
    tab,
    tree,
    id,
    commit,
    path,
    lines: { start, end },
    from,
    last = end,
  }: Pick<DrawnBlock, 'tab' | 'commit' | 'path' | 'lines'> & {
    tree: number;
    id: string;
    from: Start;
    last?: number;
  },
): DrawnBlock {
  return {
    tab,
    key: blockKey(commit, path, start, end),
    block: blockIdOf(element, tree) ?? '',
    file: id,
    path,
    commit,
    from: from.layer === '' ? null : from.layer,
    start: from.at === '' ? null : from.at,
    lines: { start, end: Math.max(start, Math.min(end, last)) },
    named: { start, end },
  };
}

/**
 * What the height of `block`'s code in `element` depends on, in words: the changes it shows, its
 * width, how its lines are drawn and the `threads` between them; and the `head` whose changes its
 * flag tells of. A block's code always wraps, and its two sides are never beside each other.
 */
function drawnAs(
  element: Element,
  { path, from, start }: DrawnBlock,
  head: string | undefined,
  threads: string,
): string {
  const width = Math.round(element.getBoundingClientRect().width);
  const lines = linesDrawnAs(element.parentElement ?? element);
  return JSON.stringify([path, from, start, width, lines, threads, head]);
}

/**
 * A code block's code: drawn once it's in, near the screen; far from it, drawn once in turn for its
 * height, and let go, keeping its `room`, or kept while the overview is searched. Far from it with
 * its room known, since it was last drawn as it would be now, it isn't drawn; once a thread comes or
 * goes between its lines, it's drawn for its height again. Near the screen as the overview is first
 * laid out, it draws before the overview is seen. When `head`, the head on screen, isn't the
 * overview's commit, it's drawn once what changed in its file by the head is in too, its changed
 * lines marked, and says which to `changed` as it's drawn, for its flag. The review threads on its
 * lines at the overview's commit show as they do in the diff, beside its lines or between them,
 * waiting a moment for their first read before it's drawn, and comments are written under its lines.
 */
function ExcerptCode({
  tab,
  pull,
  tree,
  commit,
  head,
  target,
  unread,
  room,
  roomIs,
  changed,
  stack,
}: {
  tab: string;
  pull: PullTab;
  tree: number;
  commit: string;
  head: string | undefined;
  target: CodeRange;
  unread: (why: CodeCause) => void;
  room: Room;
  roomIs: Dispatch<SetStateAction<Room>>;
  changed: (changed: Changed | undefined) => void;
  stack?: CodeContext['stack'];
}) {
  const box = useRef<HTMLDivElement>(null);
  const nearness = useNearness(box);
  const near = nearness === 'near';
  // A search of the overview finds what's drawn, so its code is, however far: a block at a time.
  const searching = useSearching(tab, OVERVIEW_VIEW);
  const page = usePage();
  const first = useFirstDraw();
  const id = `overview-code${useId()}`;
  const [code, setCode] = useState<Extract<FileCode, { kind: 'code' }> | undefined>(undefined);
  // Where that code's base side starts, whose lines a comment on it names.
  const [codeStart, setCodeStart] = useState(NO_START);
  // Its lines that changed by the head on screen, marked as it's drawn.
  const [stale, setStale] = useState<readonly number[]>(UNCHANGED);
  // Gone, as while the local copy is read again, so has its room.
  useLayoutEffect(() => () => roomIs('waiting'), [roomIs]);
  const drawnView = useRef<ExcerptView>(undefined);
  // Far from the screen, for its height alone.
  const learning = nearness === 'far' && room === 'waiting' && !searching;
  const want = near || searching || learning;
  // Ends its turn to draw, far from the screen, once it has.
  const drew = useRef<(() => void) | undefined>(undefined);
  const own = useStartOf(tab, commit);
  const stacked = stack !== undefined;
  const { layer, at } = stack ? { ...NO_START, at: stack.from ?? '' } : own;
  const { path } = target;
  const { start, end } = target.lines;
  // Who's told the code couldn't be read, which changes without asking for it again.
  const failed = useRef(unread);
  useLayoutEffect(() => {
    failed.current = unread;
  }, [unread]);
  // As it was last drawn, which of its lines changed by which head, and whether that's known; and
  // who's told.
  const told = useRef<Told>({ sure: false });
  const tell = useRef(changed);
  useLayoutEffect(() => {
    tell.current = changed;
  }, [changed]);
  // The pull request's tab, which changes as its title or state does, with no need to draw again.
  const pullTab = useRef(pull);
  useLayoutEffect(() => {
    pullTab.current = pull;
  }, [pull]);

  // Near the screen as the overview is first laid out, it draws before it's seen.
  const drawn = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    drawn.current = first?.begin();
    return () => drawn.current?.();
  }, [first]);
  useEffect(() => {
    if (nearness === 'far') drawn.current?.();
  }, [nearness]);

  useEffect(() => {
    if (!want) {
      setCode(undefined);
      roomIs((was) => (was === 'drawn' ? 'kept' : was));
      return undefined;
    }
    let live = true;
    const wait = near ? undefined : turn(first);
    drew.current = wait?.done;
    let hold: FileHold | undefined;
    void (async () => {
      await wait?.ready;
      if (!live) return;
      const lines = { path, lines: { start, end } };
      const last = learning ? drawingOf(tab, commit, lines)?.as : undefined;
      if (last !== undefined) {
        if (!stacked) await threadsSettled(tab);
        const element = box.current;
        if (!live || !element) return;
        const { width } = element.getBoundingClientRect();
        const block = blockIn(element, { tab, tree, id, commit, ...lines, from: { layer, at } });
        const threads = stacked ? '' : threadsBetween(block);
        if (
          last === drawnAs(element, block, head, threads) &&
          roomOf(tab, commit, lines, width) !== undefined
        ) {
          roomIs('known');
          return;
        }
      }
      hold = holdFile(tab, commit, path, first?.onScreen() ?? true, at || layer, stacked);
      const found = await hold.code;
      // What changed by the head on screen, so the code is drawn once, with its flag.
      const since =
        head === undefined || found.kind === 'unread'
          ? undefined
          : await fileSince(tab, commit, head, path, {
              soon: near,
              quick: first?.onScreen() ?? true,
            });
      // Drawn in its own typeface, it's as tall as it stays, with the threads on its lines.
      await Promise.all([codeTypeface(), stacked ? undefined : threadsSettled(tab)]);
      if (!live) return;
      if (found.kind === 'unread') {
        drawn.current?.();
        failed.current(found.why);
        return;
      }
      const change = since && blockChange(since, { start, end });
      setStale(change?.kind === 'lines' ? linesIn(change.changed) : UNCHANGED);
      const said = head === undefined || !change ? undefined : { head, change };
      told.current = { head, changed: said, sure: since?.kind !== 'unknown' };
      tell.current(said);
      setCodeStart({ layer, at });
      setCode(found);
      // Drawn already, as one the reader went past while the overview is searched is, it's done.
      if (drawnView.current) wait?.done();
    })();
    return () => {
      live = false;
      wait?.done();
      hold?.release();
    };
  }, [
    want,
    near,
    learning,
    first,
    tab,
    tree,
    id,
    commit,
    head,
    path,
    start,
    end,
    layer,
    at,
    stacked,
    roomIs,
  ]);

  // Its lines that changed, marked on the view it has, which isn't drawn again for them, so it
  // keeps its highlighting; and on the next one it's drawn with.
  const marked = useRef(stale);
  useLayoutEffect(() => {
    marked.current = stale;
    drawnView.current?.setStale(stale);
  }, [stale]);

  useLayoutEffect(() => {
    const parent = box.current;
    if (!parent || !page || !code) return undefined;
    parent.style.minHeight = '';
    const keys = registry();
    const view = createExcerptView(
      parent,
      {
        id,
        path,
        lines: code.lines,
        diff: code.diff,
        range: { side: 'new', from: start, to: end },
        stale: marked.current,
        vimKeys: keys.vimKeys(),
        nonce: page.nonce,
        threads: blockThreader()?.mode?.() ?? 'between',
      },
      EXCERPT,
    );
    drawnView.current = view;
    // `yy` copies from it.
    const forget = drawnLines(id, code.lines);
    const named = { path, lines: { start, end } };
    const block = blockIn(parent, {
      tab,
      tree,
      id,
      commit,
      ...named,
      from: { layer: codeStart.layer, at: codeStart.at },
      last: code.lines.new.length,
    });
    // The threads between its lines, and whether its room is as high as it is with them.
    let between = '';
    let measured = false;
    // Its height is its code's once the view has measured its lines, which it does a frame on.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        measured = true;
        roomIs('drawn');
        drawn.current?.();
        drew.current?.();
      });
    });
    const stop = keys.subscribe(() => view.setVimKeys(keys.vimKeys()));
    // Let go far from the screen, it keeps its room: as tall as its lines, laid out.
    const letGo = () => {
      drawnView.current = undefined;
      cancelAnimationFrame(frame);
      const height = view.height();
      if (measured) {
        const { head: by, changed: said, sure } = told.current;
        const as = sure && view.linesOnly() ? drawnAs(parent, block, by, between) : undefined;
        keepDrawing(tab, commit, named, { as, changed: said });
      }
      parent.style.minHeight = `${height}px`;
      forget();
      stop();
      view.destroy();
    };
    // The stack's overview's code shows none of the layer's threads, and takes no comments.
    if (stacked) return letGo;
    // The threads on its lines, drawn with it, and as they change; and the comments written on it.
    let rendering:
      { threader: object; render: RenderThread; popover: RenderPopover | undefined } | undefined;
    const threads = () => {
      const threader = blockThreader();
      if (!threader) return;
      if (rendering?.threader !== threader) {
        rendering = {
          threader,
          render: threader.render(pullTab.current, (thread) => view.openThread(thread, 'toggle')),
          popover: threader.popover?.(pullTab.current),
        };
      }
      // As they show in the diff: beside its lines, in the popover every block shares, or under them.
      view.setThreadsMode(threader.mode?.() ?? 'between');
      const { render, popover } = rendering;
      view.setThreads(threader.threadsOn(block), render, popover ? { popover } : {});
      between = threadsBetween(block);
    };
    threads();
    const unthread = onBlockThreads(tab, threads);
    const undraw = drawBlock(block, view, parent);
    return () => {
      unthread();
      undraw();
      letGo();
    };
  }, [
    code,
    codeStart.layer,
    codeStart.at,
    page,
    id,
    path,
    start,
    end,
    tab,
    tree,
    commit,
    stacked,
    roomIs,
  ]);

  // Its code let go, a thread that comes or goes between its lines makes its room another height.
  const empty = code === undefined && room !== 'waiting' && !stacked;
  useEffect(() => {
    const element = box.current;
    if (!empty || !element) return undefined;
    const lines = { path, lines: { start, end } };
    const block = blockIn(element, { tab, tree, id, commit, ...lines, from: { layer, at } });
    const before = threadsBetween(block);
    return onBlockThreads(tab, () => {
      if (threadsBetween(block) !== before) roomIs('waiting');
    });
  }, [empty, tab, tree, id, commit, path, start, end, layer, at, roomIs]);

  // Highlighted near the screen once the diff's job has it, which changes no line's height; drawn
  // only for its height, far from it, it isn't.
  useEffect(() => {
    const view = drawnView.current;
    if (!near || !code || !view) return undefined;
    let live = true;
    void code.highlighted().then((tokens) => {
      if (!live || drawnView.current !== view) return;
      if (tokens.old) view.setTokens('old', tokens.old);
      if (tokens.new) view.setTokens('new', tokens.new);
    });
    return () => {
      live = false;
    };
  }, [near, code]);

  return (
    <div
      ref={box}
      data-lo-code={code ? 'drawn' : room === 'waiting' ? 'waiting' : 'measured'}
      data-lo-excerpt=""
      {...(code ? {} : unsearched('code'))}
    />
  );
}

/**
 * A code block's flag, for lines it shows that changed between the overview's commit and the head
 * on screen, with the way to the comparison.
 */
function Flag({
  tab,
  commit,
  head,
  change,
}: {
  tab: string;
  commit: string;
  head: string;
  change: BlockChange;
}) {
  const known = useTabState(revisions, tab);
  const words = flagWords(change, { written: labelOf(known, commit), now: labelOf(known, head) });
  if (words === undefined) return null;
  // Laid out for the commits' short ids, the widest its labels say, as the banner is.
  const widest = flagWords(change, {
    written: labelOf(undefined, commit),
    now: labelOf(undefined, head),
  });
  return (
    <CodeFlag
      action={<CompareButton tab={tab} from={commit} to={head} />}
      widest={{ text: widest, action: <CompareButton tab={tab} from={commit} to={head} widest /> }}
    >
      {words}
    </CodeFlag>
  );
}

/** A `:::walkthrough` block: its steps beside the current one's file, its lines marked. */
export function WalkthroughBlock({
  node,
  context,
}: {
  node: WalkthroughNode;
  context: CodeContext;
}) {
  // The step the reader left it at, when it's drawn again, and which following it goes to; or the
  // one a note in the diff asked for.
  const at = useSyncExternalStore(onStep, () => stepOf(node));
  const goTo = useCallback((next: number) => setStep(node, next), [node]);
  const step = node.steps[at];
  const shows =
    step && showsOf(step.target, context.target(step.target), context.read, context.written);
  return (
    <Held>
      <Walkthrough
        node={node}
        current={at}
        step={goTo}
        code={
          step &&
          shows &&
          (shows.kind === 'note' ? (
            <Note shows={shows} tab={context.tab} path={step.target.path} />
          ) : shows.kind === 'waiting' ? (
            <CodeSkeleton rows={rowsOf(step.target)} />
          ) : (
            <StepCode
              tab={context.tab}
              commit={context.commit}
              target={step.target}
              written={context.written}
              stack={context.stack}
            />
          ))
        }
      />
    </Held>
  );
}

/** A file read whole for a walkthrough's step: its lines and highlighting, or why it wasn't. */
type StepFile =
  | { path: string; lines: string[]; tokens: Promise<Uint32Array | undefined> }
  | { path: string; unread: CodeCause };

/**
 * The current step's file, whole, at the commit the overview describes, its lines marked and near
 * the top of its box, which scrolls on its own. Read near the screen, drawn once it's in, and let
 * go far from it; another step in the same file marks its lines in the same view.
 */
function StepCode({
  tab,
  commit,
  target,
  written,
  stack,
}: {
  tab: string;
  commit: string;
  target: CodeRange;
  /** The revision the overview describes, as Lo names it. */
  written: string;
  stack?: CodeContext['stack'];
}) {
  const box = useRef<HTMLDivElement>(null);
  const near = useNear(box);
  // As a code block's is, for a search of the overview to find.
  const searching = useSearching(tab, OVERVIEW_VIEW);
  const want = near || searching;
  const isNear = useRef(near);
  isNear.current = near;
  const page = usePage();
  const first = useFirstDraw();
  const id = `overview-step${useId()}`;
  const view = useRef<FileView>(undefined);
  const [file, setFile] = useState<StepFile | undefined>(undefined);
  const { layer, at } = useStartOf(tab, commit);
  const stacked = stack !== undefined;
  const from = stack ? (stack.from ?? '') : at || layer;
  const { path } = target;
  const { start, end } = target.lines;

  useEffect(() => {
    setFile(undefined);
    if (!want) return undefined;
    let live = true;
    const wait = isNear.current ? undefined : turn(first);
    let hold: FileHold | undefined;
    void (async () => {
      await wait?.ready;
      if (!live) return;
      hold = holdFile(tab, commit, path, first?.onScreen() ?? true, from, stacked);
      const found = await hold.code;
      if (!live) return;
      setFile(
        found.kind === 'unread'
          ? { path, unread: found.why }
          : {
              path,
              lines: found.lines.new,
              tokens: found.highlighted().then((tokens) => tokens.new),
            },
      );
      // The next far one's, in a frame of its own.
      requestAnimationFrame(() => wait?.done());
    })();
    return () => {
      live = false;
      wait?.done();
      hold?.release();
    };
  }, [want, first, tab, commit, path, from, stacked]);

  const lines = file && 'lines' in file ? file : undefined;
  useLayoutEffect(() => {
    const parent = box.current;
    if (!parent || !page || !lines) return undefined;
    const keys = registry();
    const made = createFileView(
      parent,
      {
        id,
        path: lines.path,
        lines: lines.lines,
        vimKeys: keys.vimKeys(),
        nonce: page.nonce,
      },
      STEP,
    );
    view.current = made;
    // `yy` copies from it.
    const forget = drawnLines(id, { old: [], new: lines.lines });
    let live = true;
    void lines.tokens.then((tokens) => {
      if (live && tokens) made.setTokens(tokens);
    });
    const stop = keys.subscribe(() => made.setVimKeys(keys.vimKeys()));
    return () => {
      live = false;
      forget();
      stop();
      view.current = undefined;
      made.destroy();
    };
  }, [lines, page, id]);

  // The step's lines, marked and near the top of the box, in the file on screen.
  useLayoutEffect(() => {
    const made = view.current;
    if (!made || lines?.path !== path) return;
    made.setMarks([{ kind: 'lines', at: { file: id, side: 'new', from: start, to: end } }]);
    made.showLine(start);
  }, [lines, path, id, start, end]);

  if (file && 'unread' in file) {
    return (
      <CodeNote title={CANT_SHOW}>
        <Said words={causeWords(file.unread, path, written)} />
      </CodeNote>
    );
  }
  return (
    <div
      ref={box}
      className="h-full"
      data-lo-code={lines ? 'drawn' : 'waiting'}
      {...(lines ? {} : unsearched('code'))}
    />
  );
}

/** Words, with paths set as code. */
function Said({ words }: { words: Words }) {
  return (
    <>
      {words.map((part, index) =>
        typeof part === 'string' ? part : <code key={index}>{part.code}</code>,
      )}
    </>
  );
}

/** What a walkthrough's step says in its code's place, with what the reader can do about it. */
function Note({
  shows,
  tab,
  path,
}: {
  shows: Extract<Shows, { kind: 'note' }>;
  tab: string;
  path: string;
}) {
  return (
    <CodeNote
      title={shows.title}
      action={shows.action && <Action shows={shows} tab={tab} path={path} />}
    >
      <Said words={shows.words} />
    </CodeNote>
  );
}

/** What the reader can do about a block's code that isn't there: find a file, or see the newest. */
function Action({
  shows,
  tab,
  path,
}: {
  shows: Extract<Shows, { kind: 'note' }>;
  tab: string;
  path: string;
}) {
  const { action } = shows;
  if (action?.kind === 'find') return <FindButton name={action.name} />;
  if (action?.kind === 'latest') return <LatestButton tab={tab} path={path} />;
  return null;
}

/** "Go to file…": the file finder, with the name the block gave typed. */
function FindButton({ name }: { name: string }) {
  const keys = keyOf('tree.find');
  return (
    <Button size="sm" onClick={() => findFile(name)}>
      Go to file…
      {keys !== undefined && <Key keys={keys} quiet decorative />}
    </Button>
  );
}

/** "Open whole file": the file whole, at the newest push the tab shows. */
function LatestButton({ tab, path }: { tab: string; path: string }) {
  const pull = usePull(tab);
  if ((pull?.shown ?? undefined) === undefined) return null;
  return (
    <Button size="sm" onClick={() => showFile('whole', tab, path)}>
      Open whole file
    </Button>
  );
}
