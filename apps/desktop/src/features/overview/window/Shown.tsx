// An overview Lo shows: the document, with who wrote it and for which revision above it, each
// figure as the check left it, and each code block and walkthrough filled in from the local copy
// (`Code.tsx`). With nothing on its first screen under one of those, which its contents would move,
// it's seen at once, and they fill in where they are. Else it's first seen once the code blocks and
// figures near the screen have drawn, with the local copy if it's coming, within the bound for each
// (`drawing.ts`); a figure still being read then says so, and fills in keeping what's on screen
// where it is, as code does (`Held`). A code block whose height is known, from when the tab last drew
// it, has its room already and holds nothing back (`rooms.ts`). The document opens where the reader
// last was (`place.ts`).
// Every block is keyed by the parsed tree's own objects, which stay the same for as long as the
// overview's commit is on screen, so nothing is drawn again from scratch under the reader.

import type {
  CheckedCode,
  CheckedFigure,
  Excerpt,
  Figure as FigureNode,
  FigureState,
  FigurePart,
  Overview,
  Walkthrough as WalkthroughNode,
} from '@lo/artifact';
import { ago, Button, HintButton, swapIn } from '@lo/ui';
import { Figure, type PartLink } from '@lo/ui/figures';
import { generationOf, MarkdownBlocks, secureLink, useRendering } from '@lo/ui/markdown';
import {
  Held,
  OverviewDocument,
  OverviewSkeleton,
  blockHints,
  useNearness,
  type OverviewTarget,
  type OverviewViews,
} from '@lo/ui/overview';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type Ref,
  type RefObject,
} from 'react';

import { useServedMedia } from '../../../window/images.ts';
import { followLink } from '../../open/window/shared.ts';
import { afterHold } from '../../revisions/window/shared.ts';
import {
  MiddlePlaceholder,
  useLogin,
  usePull,
  useTabState,
  waitShown,
  type PullTab,
} from '../../tab/window/shared.ts';
import type { OverviewCommit, OverviewFile } from '../contract.ts';
import { targetsOf } from './targets.ts';
import { blockId, codeAt } from './blocks.ts';
import { ExcerptBlock, WalkthroughBlock, type CodeContext } from './Code.tsx';
import { drawing as firstDraw, FirstDrawContext, useFirstDraw } from './drawing.ts';
import { copyOf, revisionAt, type Standing } from './facts.ts';
import { drawnIn, followCode, loadNewer, recordFrom } from './follow.ts';
import { DefinitionsLine, useOverviewTerms } from './Glossary.tsx';
import { useDefinitions, useNow } from './hooks.ts';
import { openings } from './opening.ts';
import { OutOfDateBanner } from './OutOfDate.tsx';
import { placeIn, places, putAt } from './place.ts';
import { glossaryBlock, repoOf, useFolds } from './sections.ts';
import { AuthorPicture, WhoWrote } from './Author.tsx';
import { authorOf, copyLabel, linesOf, shortId } from './says.ts';
import { labelOf, staleAgainst } from './stale.ts';
import { layersBlockOf, namedBy, stackStates, startOf, type Showing } from './stack.ts';
import { useStackView } from './stacked.ts';
import { Layers, StackNotice } from './StackParts.tsx';
import { revisions, states } from './store.ts';

type ShownStanding = Extract<Standing, { kind: 'shown' }>;

const NO_FIGURES: readonly CheckedFigure[] = [];
const NO_CODE: readonly CheckedCode[] = [];

/** What a figure the check didn't read for its block shows as. */
const UNREAD: FigureState = { state: 'unread', why: 'failed' };

/** Bytes main sent, as the figure takes them: on an `ArrayBuffer` of their own, copied once. */
const owned = new WeakMap<Uint8Array, Uint8Array<ArrayBuffer>>();

function ownBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  if (isOwn(bytes)) return bytes;
  let copy = owned.get(bytes);
  if (!copy) {
    copy = new Uint8Array(bytes);
    owned.set(bytes, copy);
  }
  return copy;
}

function isOwn(bytes: Uint8Array): bytes is Uint8Array<ArrayBuffer> {
  return bytes.buffer instanceof ArrayBuffer;
}

/**
 * Each `:::figure` block in `tree`, by its place among them, in the order they're written: the
 * order the parse lists the figures the check read. It walks with an explicit stack, so no tree can
 * overflow it.
 */
export function figuresIn(tree: object): ReadonlyMap<FigureNode, number> {
  const found = new Map<FigureNode, number>();
  const stack: unknown[] = [tree];
  while (stack.length > 0) {
    const value = stack.pop();
    if (typeof value !== 'object' || value === null) continue;
    if (Array.isArray(value)) {
      for (let at = value.length - 1; at >= 0; at--) stack.push(value[at]);
      continue;
    }
    if (isFigure(value)) found.set(value, found.size);
    const fields = Object.values(value);
    for (let at = fields.length - 1; at >= 0; at--) stack.push(fields[at]);
  }
  return found;
}

function isFigure(value: object): value is FigureNode {
  return (
    Reflect.get(value, 'kind') === 'figure' &&
    typeof Reflect.get(value, 'path') === 'string' &&
    Array.isArray(Reflect.get(value, 'caption'))
  );
}

/** Where a figure's part goes, in words, for its link's name: "src/a.ts · lines 3–9". */
function partLabel(target: FigurePart['target']): string {
  switch (target.kind) {
    case 'code':
      return target.lines ? `${target.path} · ${linesOf(target.lines)}` : target.path;
    case 'term':
      return `Term: ${target.key}`;
    case 'anchor':
      return `Section: ${target.name}`;
    case 'web':
      return target.url;
    default:
      target satisfies never;
      return 'Part of the figure';
  }
}

/**
 * One figure, as its check left it, with an image's bytes as main read them (`file`), or none yet
 * while it's `coming`. Near the screen as the overview is first laid out, one still coming holds
 * the first frame back, within the bound; then it fills in as it comes, held where it would move
 * what's on screen.
 */
function ShownFigure({
  node,
  at,
  checked,
  file,
  coming,
}: {
  node: FigureNode;
  at: number | undefined;
  checked: readonly CheckedFigure[];
  file: OverviewFile | undefined;
  coming: boolean;
}) {
  const found = at === undefined ? undefined : checked[at];
  // A figure the check didn't read for this block is left out, as one it couldn't read.
  const figure = found?.reference.path === node.path ? found.figure : UNREAD;
  const box = useRef<HTMLDivElement>(null);
  const nearness = useNearness(box);
  const first = useFirstDraw();
  const drawn = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    if (!coming) return undefined;
    const done = first?.begin();
    drawn.current = done;
    return () => {
      drawn.current = undefined;
      done?.();
    };
  }, [first, coming]);
  useEffect(() => {
    if (nearness === 'far') drawn.current?.();
  }, [nearness]);
  const bytes = file?.kind === 'file' && file.bytes ? ownBytes(file.bytes) : undefined;
  const parts = useMemo<PartLink[]>(
    () => node.parts.map((part) => ({ id: part.id, label: partLabel(part.target) })),
    [node.parts],
  );
  const rendering = useRendering<Overview>();
  // A part goes where it points, as a link in the overview does.
  const follow = useCallback(
    (link: PartLink, from: Element) => {
      const target = node.parts.find((part) => part.id === link.id)?.target;
      const followed = target && partTarget(target);
      if (followed) rendering.follow(followed, from);
    },
    [node.parts, rendering],
  );
  return (
    <Held>
      <div ref={box}>
        <Figure
          path={node.path}
          figure={figure}
          reading={coming}
          bytes={figure.state === 'kept' && figure.type !== 'svg' ? bytes : undefined}
          number={(at ?? 0) + 1}
          caption={<MarkdownBlocks<Overview> blocks={node.caption} />}
          parts={parts}
          onFollow={follow}
        />
      </div>
    </Held>
  );
}

/** Where a figure's part goes, as a link's target: a web page only when Lo may open it. */
function partTarget(target: FigurePart['target']): OverviewTarget | undefined {
  if (target.kind !== 'web') return target;
  const url = secureLink(target.url);
  return url === undefined ? undefined : { kind: 'web', url };
}

/**
 * The buttons under the outline: the block keys, which step from block to block. They can't
 * before the overview's blocks have drawn, so they ask again once they have.
 */
function OutlineFoot({ drawing }: { drawing: boolean }) {
  const [, askAgain] = useReducer((count: number) => count + 1, 0);
  useLayoutEffect(() => {
    if (!drawing) askAgain();
  }, [drawing]);
  return (
    // Buttons for the mouse: the keys they show are the keyboard's way, so `Tab` passes them.
    <div className="flex flex-col items-start" data-lo-hints="">
      <HintButton command="overview.nextBlock" />
      <HintButton command="overview.previousBlock" />
    </div>
  );
}

/**
 * Who wrote the overview and when, which revision it describes, whose copy it is where it isn't the
 * pull request's own (the fork's, the repo's copy of the fork's, or the one Lo saved once GitHub
 * had none), and a newer one, when pushed: as tall with the offer as without it, at any width, so
 * nothing under it moves as the offer comes, nor as who wrote it does, which main reads after the
 * rest. A saved copy is offered nothing newer: there's nowhere to read one from.
 * Where the article is too narrow for the offer beside the rest, the offer has a line of its own,
 * kept free for it, and narrower still, so has what it describes. Who wrote it gives up its room
 * first, clipped, then the offer's words and what it describes; the way to load it never does.
 */
function Byline({
  tab,
  commit,
  described,
  stack = false,
}: {
  tab: PullTab;
  commit: OverviewCommit;
  described: string;
  /** Whether it's the stack's overview, which says so first, and names no revision. */
  stack?: boolean;
}) {
  const own = useTabState(states, tab.id);
  const stacked = useTabState(stackStates, tab.id);
  const state = stack ? stacked : own;
  const known = useTabState(revisions, tab.id);
  // The time it was written ages as the overview stays on screen.
  const now = useNow(true, 60_000);
  const { byline } = commit;
  const author = byline && authorOf(byline);
  const copy = copyOf(state);
  const revision = revisionAt(known, described)?.number;
  const copied = copy !== undefined && (
    <>
      <span className="lo-ov-byline__dot" aria-hidden="true">
        ·
      </span>
      {copyLabel(copy)}
    </>
  );
  if (stack) {
    return (
      <div className="lo-ov-bylines" data-lo-byline>
        <div className="lo-ov-byline">
          <span className="text-fg text-ui-strong">Stack overview</span>
          {author && byline && (
            <>
              <span className="lo-ov-byline__dot" aria-hidden="true">
                ·
              </span>
              <AuthorPicture author={author} />
              <span className="lo-ov-byline__who">
                <WhoWrote author={author} when={ago(byline.at, now)} />
              </span>
            </>
          )}
          {copied && <span className="lo-ov-byline__said">{copied}</span>}
          {state?.newer && copy !== 'saved' && <NewerOffer tab={tab.id} stack />}
        </div>
      </div>
    );
  }
  return (
    <div className="lo-ov-bylines" data-lo-byline>
      <div className="lo-ov-byline">
        {author && byline ? (
          <>
            <AuthorPicture author={author} />
            <span className="lo-ov-byline__who">
              <WhoWrote author={author} when={ago(byline.at, now)} />
            </span>
            <span className="lo-ov-byline__dot" aria-hidden="true">
              ·
            </span>
          </>
        ) : (
          // The picture's room, kept for it.
          <span className="size-20" aria-hidden="true" />
        )}
        <span className="lo-ov-byline__said">
          written for{' '}
          {revision === undefined ? (
            <span className="lo-commit">{shortId(described)}</span>
          ) : (
            <strong>r{revision}</strong>
          )}
          {copied}
        </span>
        {state?.newer && copy !== 'saved' && <NewerOffer tab={tab.id} />}
      </div>
    </div>
  );
}

/**
 * "Overview updated · Show latest": the latest goes on screen only when asked. The stack's, with
 * `stack`.
 */
export function NewerOffer({ tab, stack = false }: { tab: string; stack?: boolean }) {
  return (
    <span className="lo-ov-byline__end lo-ov-offer items-center" role="status">
      <span className="lo-ov-offer__text">
        Overview updated
        <span className="lo-ov-offer__dot" aria-hidden="true">
          ·
        </span>
      </span>
      <Button size="sm" variant="ghost" onClick={() => loadNewer(tab, stack)}>
        Show latest
      </Button>
    </span>
  );
}

/**
 * Whether something on the first screen of the overview laid out in `box` is under a block whose
 * contents come by themselves, and may change its height: a code block, a walkthrough or a figure,
 * but one with its room.
 */
function movesFirstScreen(box: HTMLElement): boolean {
  const { bottom } = box.getBoundingClientRect();
  return [...box.querySelectorAll('.lo-held')].some(
    (block) =>
      block.getBoundingClientRect().bottom <= bottom && !block.querySelector('[data-lo-room]'),
  );
}

/** The scrolling element of the overview drawn in `box`. */
function scrollerIn(box: HTMLElement | null): HTMLElement | null {
  return box?.querySelector<HTMLElement>('.lo-ov') ?? null;
}

/**
 * Opens overview `of`, drawn in `box`, where the reader last was in it in tab `tab`, and keeps where
 * they are from the time it's `seen`: as they stop scrolling, and as it goes from the screen.
 */
function useKeptPlace(
  tab: string,
  of: string,
  box: RefObject<HTMLDivElement | null>,
  seen: boolean,
): void {
  /** How far it was scrolled as it was put back, until it's seen. */
  const put = useRef<number | undefined>(undefined);
  const back = () => {
    const place = places.get(tab);
    const scroller = scrollerIn(box.current);
    if (place?.of !== of || !scroller) return;
    putAt(scroller, place);
    put.current = scroller.scrollTop;
  };
  // Before its blocks look how near the screen they are, so those near its place draw first.
  useLayoutEffect(back, []);
  useLayoutEffect(() => {
    const scroller = scrollerIn(box.current);
    if (!seen || !scroller) return undefined;
    // What's above it drew unseen meanwhile, unless a jump into it went elsewhere since.
    if (put.current === scroller.scrollTop) back();
    put.current = undefined;
    const keep = () => places.set(tab, placeIn(scroller, of));
    scroller.addEventListener('scrollend', keep);
    return () => {
      scroller.removeEventListener('scrollend', keep);
      keep();
    };
    // `back` reads what it needs as it runs.
  }, [tab, of, box, seen]);
}

export function Shown({
  tab,
  subject = 'pull',
  standing,
  scroller,
  onScreen = true,
  focused,
}: {
  tab: PullTab;
  /** Whose overview it is: the layer's own, or its stack's. */
  subject?: Showing;
  standing: ShownStanding;
  scroller?: Ref<HTMLDivElement> | undefined;
  /** Whether the overview is the middle view on screen, rather than kept drawn behind another. */
  onScreen?: boolean;
  /** The block that shows its ring and its keys, by its number. */
  focused?: number | undefined;
}) {
  const { parsed, result, commit, header } = standing;
  const { outcome } = result.checked;
  const checked = outcome.kind === 'shown' ? outcome.figures : NO_FIGURES;
  const code = outcome.kind === 'shown' ? outcome.code : NO_CODE;
  const { figures: files, coming: figuresComing } = result;
  const index = useMemo(() => figuresIn(parsed.tree), [parsed.tree]);
  const figure = useCallback(
    (node: FigureNode) => (
      <ShownFigure
        node={node}
        at={index.get(node)}
        checked={checked}
        file={files.get(node.path)}
        coming={figuresComing.includes(node.path)}
      />
    ),
    [index, checked, files, figuresComing],
  );
  // The head on screen, when the overview was written for another commit. The stack's overview
  // describes the whole stack, which no head of the layer's says is out of date.
  const stack = subject === 'stack';
  const pulled = staleAgainst(header.commit, usePull(tab.id));
  const head = stack ? undefined : pulled;
  const labelled = labelOf(useTabState(revisions, tab.id), header.commit);
  const written = stack ? shortId(header.commit) : labelled;
  // Where the stack's changes start, which its code blocks' diffs start from.
  const stackView = useStackView(tab.id);
  const stackFrom = stack ? startOf(stackView) : undefined;
  // How each block's code stands, the same object for as long as the check's result is.
  const context = useMemo<CodeContext>(
    () => ({
      tab: tab.id,
      pull: tab,
      tree: generationOf(parsed.tree),
      commit: header.commit,
      written,
      head,
      read: result.code,
      target: targetsOf(code, result.code),
      stack: stack ? { from: stackFrom } : undefined,
    }),
    [tab, parsed.tree, header.commit, written, head, result.code, code, stack, stackFrom],
  );
  // What each focused block's chip offers, run on that block.
  const generation = context.tree;
  const hints = useCallback(
    (block: Parameters<typeof blockHints>[0], number: number) =>
      blockHints(block).map((hint) => ({
        ...hint,
        target: { kind: 'block' as const, block: blockId(generation, number) },
      })),
    [generation],
  );
  const excerpt = useCallback(
    (node: Excerpt) => <ExcerptBlock node={node} context={context} />,
    [context],
  );
  const walkthrough = useCallback(
    (node: WalkthroughNode) => <WalkthroughBlock node={node} context={context} />,
    [context],
  );
  const views = useMemo<OverviewViews>(
    () => ({ figure, excerpt, walkthrough }),
    [figure, excerpt, walkthrough],
  );
  // A link followed: code goes to the diff; a section or a term, which the overview has brought
  // on screen, leaves its block in the tab's history for `⌃o`; and a web page opens through main,
  // in a tab when it's a pull request, only when it's `https://`.
  const tabId = tab.id;
  const media = useServedMedia(tabId, useLogin(tabId));
  const follow = useCallback(
    (target: OverviewTarget, from: Element) => {
      if (target.kind === 'web') {
        const url = secureLink(target.url);
        if (url !== undefined) void followLink(url);
        return;
      }
      const overview = drawnIn(tabId);
      if (!overview) return;
      if (target.kind === 'code') followCode(overview, from, codeAt(target));
      else if (target.kind === 'term' || target.kind === 'anchor') recordFrom(overview, from);
    },
    [tabId],
  );
  // The stack's overview's Layers, Lo's own, in place of the block its tree holds for them.
  const listed = stack ? layersBlockOf(parsed.tree) : undefined;
  const own = useMemo(
    () => (listed ? new Map([[listed, <Layers key="layers" tab={tab} />]]) : undefined),
    [listed, tab],
  );
  // Where something on its first screen is under a code block or a figure, it's seen once those near
  // the screen have drawn, with the local copy if it's coming, or at the bound, counted from when
  // the tab opened and never again; until then, the tab's placeholder, as the overview's skeleton.
  const box = useRef<HTMLDivElement>(null);
  const [drawing, setDrawing] = useState(true);
  const [first] = useState(() => firstDraw(() => setDrawing(false)));
  // Seen once it's drawn and the middle view on screen, as `first.seen` says, but as it renders,
  // so its place on the page is held from the frame that shows it. Drawn behind another view, it's
  // seen only once it's shown.
  const [seen, setSeen] = useState(false);
  if (!seen && !drawing && onScreen) setSeen(true);
  // Before what's on its first screen is looked at, since that's where it opens.
  useKeptPlace(tab.id, commit.id, box, seen);
  const copy = useRef<(() => void) | undefined>(undefined);
  const coming = result.code.kind === 'waiting';
  useLayoutEffect(() => {
    if (coming) {
      copy.current ??= first.begin();
      return;
    }
    copy.current?.();
  }, [first, coming]);
  useLayoutEffect(() => {
    // With nothing there under one, there's nothing to wait for: they can come at any height.
    if (box.current && !movesFirstScreen(box.current)) first.open();
    first.settle();
  }, [first]);
  // Far blocks draw for their height only once the overview is on screen, and blocks diff their
  // files here only then: before any block asks for its file.
  useLayoutEffect(() => {
    if (onScreen) first.show();
  }, [first, onScreen]);
  useLayoutEffect(() => {
    return afterHold(openings.get(tab.id).since ?? Date.now(), () => first.open());
  }, [first, tab.id]);
  // What each term shows with the repo's definitions.
  const definitions = useDefinitions(tab, standing);
  const terms = useOverviewTerms(tab.id, repoOf(tab), definitions);
  const folds = useFolds(tab, parsed.tree);
  // Drawn once its wait has shown, it takes the skeleton's place in one Swap. A quick load's comes
  // at once, with nothing shown before it.
  const wasDrawing = useRef(drawing);
  useLayoutEffect(() => {
    const came = wasDrawing.current && !drawing;
    wasDrawing.current = drawing;
    return came && box.current && waitShown(tab) ? swapIn(box.current) : undefined;
  }, [drawing, tab]);
  return (
    <FirstDrawContext value={first}>
      <div ref={box} className="relative h-full">
        <OverviewDocument
          ref={scroller}
          tree={parsed.tree}
          label={stack ? 'Stack overview' : undefined}
          own={own}
          byline={
            <>
              <Byline tab={tab} commit={commit} described={header.commit} stack={stack} />
              {!stack && <StackNotice tab={tab} named={namedBy(standing) ?? undefined} />}
              <DefinitionsLine
                definitions={definitions}
                section={glossaryBlock(parsed.tree) !== undefined}
              />
            </>
          }
          banner={
            head !== undefined && <OutOfDateBanner tab={tab} commit={header.commit} head={head} />
          }
          views={views}
          {...media}
          drawing={drawing}
          seen={seen}
          focused={focused}
          outlineFoot={<OutlineFoot drawing={drawing} />}
          hints={hints}
          folds={folds}
          terms={terms}
          onFollow={follow}
        />
        {/* Over the overview as it's laid out unseen, and its scrollbar. */}
        {drawing && (
          <div className="absolute inset-0 bg-bg">
            <MiddlePlaceholder tab={tab} skeleton={<OverviewSkeleton />} />
          </div>
        )}
      </div>
    </FirstDrawContext>
  );
}
