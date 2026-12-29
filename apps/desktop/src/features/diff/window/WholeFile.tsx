// The whole-file view, one of a pull request's tab's middle views: one file, read-only, from the
// local copy, in `@lo/ui/code`'s whole-file view, under a bar that names the file and the commit
// it's at, with the way back. A file that isn't text, or is too large, shows a note in place of its
// lines, and one larger than Lo loads at once loads when asked. It opens from the diff (`gf`), the
// tree and the file finder, and `⌃o` goes back through the tab's history to where it was opened
// from. Keys in it act on the cursor's line, or on the file while it shows a note. As a push comes
// in, what's on screen goes on until the file is read at it, and then changes in place, where the
// reader is: the bar says it's at work, or what that waits for (`waits.ts`).

import {
  bytes,
  EmptyState,
  HintButton,
  HintRow,
  Icon,
  Loading,
  Problem,
  Spinner,
  Tag,
  Tooltip,
  useSlow,
  type ProblemAction,
} from '@lo/ui';
import { keyLabels, NO_TARGET, setScopeSource, type Target } from '@lo/ui/commands';
import { createFileView, type FileView, lineAfter, type LineChange, type Mark } from '@lo/ui/code';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { openMenu } from '../../../window/commands/menus.tsx';
import { inCodeOf, registry, setMiddle, useKeys } from '../../../window/commands/registry.ts';
import { FindIn, findKey } from '../../find/window/shared.ts';
import {
  besideNow,
  focusNowhere,
  focusNowhereFor,
  MiddlePlaceholder,
  onRefresh,
  tabState,
  useLocalCopy,
  usePull,
  useTabState,
  type PullTab,
} from '../../tab/window/shared.ts';
import type { TreePath } from '../../tree/contract.ts';
import { followFile } from '../../tree/window/shared.ts';
import type { FileVersions, Version, WholeRefusal } from '../contract.ts';
import { hintsShown, restedIn } from './code.ts';
import { spotOf } from './drawing.ts';
import { shownPath, tooLargeReason } from './files.ts';
import { usePage } from './page.ts';
import { placesFor } from './places.ts';
import { loaderOf, useSnapshot } from './tabs.ts';
import { threader } from './threads.ts';
import { LASTING, useWholeWait } from './waits.ts';
import { useSaysWait, WaitNote } from './WaitNote.tsx';
import { onInput } from './wanted.ts';
import {
  askedIn,
  changedIn,
  type Content,
  isIn,
  nextReads,
  opened,
  type Opened,
  pathIn,
  readAgain,
  readOf,
  reads,
  readWhole,
  setWholeDrawn,
  takeNext,
  WHOLE_VIEW,
  openedAt,
  wholeFrom,
  wholeNow,
  wholePlace,
  wholePlaces,
  wholeWork,
} from './whole.ts';

declare global {
  interface Window {
    /**
     * The whole-file view on screen, for the smoke test, in a build run from source: the file it
     * has open, what it shows of it, and where its cursor is.
     */
    loWhole?:
      | {
          file(): { id: string; path: string; version: Version } | undefined;
          content(): Content['kind'] | undefined;
          cursor(): Target | undefined;
        }
      | undefined;
  }
}

/** How long the reader is still in it before where they are is kept, in milliseconds. */
const STILL_AFTER = 150;

/**
 * What each tab's view has done with the last ask it took up, by its count: it gives focus, and goes
 * to its place, once for each. A place in a push that's still to come is kept until that's in, or
 * the reader does anything else: the view `waits` for it, or is `there` already, on a line of what's
 * on screen with the same code, which may turn out to be another.
 */
interface Heard {
  readonly count: number;
  readonly is: 'waits' | 'there' | 'done';
}
const heard = tabState<Heard>(() => ({ count: 0, is: 'done' }));

/** What each tab's file is to its pull request, as of the push it's on screen at. */
const changesShown = tabState<FileVersions | undefined>(() => undefined);

/** Whether the view that has done `is` with what it heard has yet to be done with what `open` asks. */
function asks({ count, is }: Heard, open: Opened | undefined): open is Opened {
  return open !== undefined && (count !== open.ask.count || is !== 'done');
}

/** Has tab `tab`'s view done with what it was asked, its file as `now` has it from here on. */
function done(tab: string, now: Opened): void {
  heard.set(tab, { count: now.ask.count, is: 'done' });
  opened.set(tab, now);
}

/**
 * The marks for lines `marked` picks out in file `id`'s `version`, if any, with code features'
 * inline hints.
 */
function marksOf(
  id: string,
  version: Version,
  marked: Opened['marked'],
  hints: readonly Mark[] = [],
): Mark[] {
  const lines: Mark[] = marked
    ? [{ kind: 'lines', at: { file: id, side: version, ...marked } }]
    : [];
  return [...lines, ...hints];
}

/** What's drawn on lines `from` to `to` of a file, once `changes` are made to it: none on others. */
function movedSpan(
  changes: readonly LineChange[],
  { from, to }: { readonly from: number; readonly to: number },
): { from: number; to: number } | undefined {
  const [first, last] = [lineAfter(changes, from), lineAfter(changes, to)];
  return first.same && last.same ? { from: first.line, to: last.line } : undefined;
}

/**
 * Has what's drawn on the lines of tab `tab`'s file go with them, as `changes` are made to it: but for
 * the lines picked out, where those were asked for in what it `becomes`.
 */
function moveMarks(tab: string, changes: readonly LineChange[], becomes: boolean): void {
  opened.update(tab, (open) => {
    if (!open?.marked || becomes) return open;
    return { ...open, marked: movedSpan(changes, open.marked) };
  });
  hintsShown.update(tab, (shown) => ({
    ...shown,
    file: shown.file.flatMap((hint) => {
      const { line, same } = lineAfter(changes, hint.at.line);
      return same ? [{ ...hint, at: { ...hint.at, line } }] : [];
    }),
  }));
}

/** Whether the cursor of `view` is on the line `at` is on. */
function isOn(view: FileView, at: Target): boolean {
  const [now, there] = [spotOf(view.keyState().target), spotOf(at)];
  return now?.kind === 'line' && there?.kind === 'line' && now.at.line === there.at.line;
}

/** The file's header, which keys act on while it shows no lines. */
function headerOf(open: Opened): Target {
  return { kind: 'header', file: open.id, side: open.version };
}

/**
 * Whether focus is on the view itself, or nowhere in particular for it, so the code can take it.
 */
function focusIsFree(own: HTMLElement | null): boolean {
  return (own !== null && document.activeElement === own) || focusNowhereFor(own);
}

/** The first key `id` has now, as this system shows it, if it has one. */
function keyOf(id: string): string[] | undefined {
  const [first] = registry().keysOf(id);
  return first && keyLabels(first, registry().system);
}

/**
 * A pull request's tab's whole-file view. While another middle view is on screen it stays drawn,
 * hidden, so coming back to it finds the file as it was.
 */
export function WholeFile({ tab, shown }: { tab: PullTab; shown: boolean }) {
  useKeys();
  const open = useTabState(opened, tab.id);
  const read = useTabState(reads, tab.id);
  const next = useTabState(nextReads, tab.id);
  const loader = loaderOf(tab.id);
  const { state } = useSnapshot(loader);
  const local = useLocalCopy(tab.id);
  const page = usePage();
  const head = state?.at ?? undefined;
  const from = wholeFrom(state, open?.version);
  const copyReady = local?.kind === 'ready' && local.head === head;
  // Main reads the base's version of a file once it knows where the diff starts, or that it can't.
  const startKnown = state?.start != null || state?.comparison != null || state?.problem != null;
  const readable = copyReady && (open?.version !== 'old' || startKnown);
  const change = open && changedIn(loader.files(), open.key);
  const path = open && pathIn(change, open.version, () => open.path);
  const hints = useTabState(hintsShown, tab.id, (each) => each.file);
  /** The code view, for the find bar over it to follow, and for what draws in its place. */
  const [drawn, setDrawn] = useState<FileView>();
  // What's read of the file stays, whatever the head, until it's read at this one.
  const mine = open && read?.key === open.key && read.version === open.version ? read : undefined;
  const stale = mine !== undefined && (mine.at !== head || mine.from !== from);
  // A place asked for in the next one is kept until that's in, or the reader has moved on. What's on
  // screen shows it meanwhile where it has the same code, and otherwise isn't searched for it: where
  // the reader goes there, rather than follows, the next one comes whatever they had in hand here.
  const asked = asks(useTabState(heard, tab.id), open);
  const has = useMemo(
    () => (asked && stale ? askedIn(open, mine) : 'itself'),
    [asked, stale, open, mine],
  );
  const keeps = has !== 'itself';
  const seeks = has === undefined;
  const goes = seeks && open?.ask.focus === true;
  // Without the local copy nothing's on its way.
  const stuck = local?.kind === 'failed' || local?.kind === 'noGit';
  const shows = seeks && (!drawn || (goes && stuck)) ? next : mine;
  const content = shows?.content;
  const lines = content?.kind === 'text' ? content.lines : undefined;
  const tokens = content?.kind === 'text' ? content.tokens : undefined;
  // Asked for by its line in another revision, it's where that is in this one.
  const here = useMemo(
    () => (asked && !seeks && lines ? openedAt(open, lines) : open),
    [asked, seeks, open, lines],
  );
  // Those of a place in the next one aren't of the lines on screen.
  const marked = seeks ? undefined : here?.marked;

  const scope = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const view = useRef<FileView>(undefined);
  /** The lines it shows. */
  const linesDrawn = useRef<readonly string[]>([]);
  // What a new code view is made with, read as it's made.
  const latest = useRef({ path, lines, tokens, marked, shown });
  latest.current = { path, lines, tokens, marked, shown };

  // The tab's places in the diff and here, for `⌃o` and `⌃i`.
  useEffect(() => placesFor(tab.id), [tab.id]);

  // The tree marks the file on screen.
  const key = open?.key;
  useEffect(() => {
    if (shown && key !== undefined) followFile(tab.id, key);
  }, [tab.id, key, shown]);

  // Read anew for another file, version, head or start; again once the local copy has it, and after
  // a failure when the file is asked for again.
  useEffect(() => {
    const filePath = latest.current.path;
    if (!open || head === undefined || !filePath) return;
    const on = reads.get(tab.id);
    if (readOf(on, open, head, from) && isIn(on.content) && on.content.kind !== 'failed') {
      // Back at what's on screen, what was to take its place isn't.
      nextReads.set(tab.id, undefined);
      return;
    }
    const now = nextReads.get(tab.id) ?? on;
    if (readOf(now, open, head, from)) {
      const again = (now.content.kind === 'waiting' && readable) || now.content.kind === 'failed';
      if (!again) return;
    }
    // One the reader asked to load though it's large loads at a push too.
    const large = now?.key === open.key && now.version === open.version && now.large;
    readWhole(tab.id, { ...open, path: filePath }, head, from, large, wholeWork(tab.id));
  }, [tab.id, open, head, from, readable]);

  // Read at a newer push, it takes the place of what's on screen, unless that waits. What's marked
  // in it goes with its lines.
  const ready = next && isIn(next.content) ? next : undefined;
  const { waits, show } = useWholeWait(tab.id, view, ready, shown, goes);
  useLayoutEffect(() => {
    if (!ready || waits !== undefined) return;
    const now = ready.content;
    if (now.kind === 'text' && now !== reads.get(tab.id)?.content) {
      moveMarks(tab.id, now.changes ?? [], keeps);
    }
    takeNext(tab.id);
  }, [tab.id, ready, waits, keeps]);
  const refreshes = shown && waits !== undefined && LASTING.has(waits);
  useEffect(() => {
    if (!refreshes) return undefined;
    return onRefresh((tabId) => {
      if (tabId !== tab.id) return false;
      show();
      return true;
    });
  }, [tab.id, refreshes, show]);
  const saysWait = useSaysWait(waits, false);

  // What keys act on while there's no code to act on.
  useEffect(() => {
    const element = scope.current;
    if (!element) return undefined;
    return setScopeSource(element, {
      target: () => {
        const now = opened.get(tab.id);
        return now ? headerOf(now) : NO_TARGET;
      },
    });
  }, [tab.id]);

  // While it's on screen, the middle view, for `Esc` and history, and the keys' whole file.
  useEffect(() => {
    if (!shown) return undefined;
    const element = scope.current;
    const stops = [
      setMiddle({
        focus: () => (view.current ? view.current.focus() : element?.focus()),
        root: () => element,
        holds: (focused) =>
          view.current
            ? (element?.contains(focused) ?? false) && inCodeOf(focused, 'file')
            : focused === element,
        here: () => {
          const now = opened.get(tab.id);
          if (!now) return undefined;
          return { view: 'file', at: view.current?.keyState().target ?? headerOf(now) };
        },
      }),
      setWholeDrawn(tab.id, () => view.current),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [tab.id, shown]);

  // The code, once its lines are read, until it's another file's, or shows none. A layout effect ends
  // while the view's still on the page, so where the reader is can be read as their tab goes from the
  // screen.
  const id = open?.id;
  const version = open?.version;
  const showsLines = lines !== undefined;
  useLayoutEffect(() => {
    const parent = box.current;
    const { path: filePath, lines: own } = latest.current;
    if (
      !parent ||
      !own ||
      !page ||
      id === undefined ||
      !version ||
      !filePath ||
      key === undefined
    ) {
      return undefined;
    }
    const keys = registry();
    const keep = () => {
      const { target } = made.keyState();
      const spot = spotOf(target);
      const cursor = spot?.kind === 'line' ? spot.at.line : 1;
      wholePlaces.set(
        tab.id,
        wholePlace({ key, version }, linesDrawn.current, { cursor, top: made.viewport() }),
      );
    };
    let still: ReturnType<typeof setTimeout> | undefined;
    const rest = () => {
      clearTimeout(still);
      still = setTimeout(keep, STILL_AFTER);
    };
    const made = createFileView(
      parent,
      {
        id,
        path: shownPath(filePath.text),
        side: version,
        lines: own,
        tokens: latest.current.tokens,
        marks: marksOf(id, version, latest.current.marked, hintsShown.get(tab.id).file),
        vimKeys: keys.vimKeys(),
        nonce: page.nonce,
      },
      {
        cursor: rest,
        mode() {},
        jumped: (left) => keys.history.record({ view: 'file', at: left }),
        menu: (target, x, y) => {
          openMenu(target, { x, y });
        },
        find: findKey,
        threadAt: (line) => threader()?.on?.(tab.id, { file: id, side: version, line }),
        // For a type hover, while the file is on screen.
        rested: (at) => {
          if (latest.current.shown || at === undefined) restedIn(tab.id, 'file', at);
        },
      },
    );
    view.current = made;
    linesDrawn.current = own;
    setDrawn(made);
    const stop = keys.subscribe(() => made.setVimKeys(keys.vimKeys()));
    // Shown again without a new ask, as when its tab's back, after a restart or at a newer push: where
    // the reader was.
    const before = wholePlaces.get(tab.id);
    const wasAsked = asks(heard.get(tab.id), opened.get(tab.id));
    if (!wasAsked && before?.key === key && before.version === version) {
      const { cursor, top } = wholeNow(before, own);
      made.reveal({ kind: 'line', at: { file: id, side: version, line: cursor } });
      made.scrollTo(top);
    }
    parent.addEventListener('scroll', rest, { capture: true, passive: true });
    if (latest.current.shown && focusIsFree(scope.current)) made.focus();
    return () => {
      parent.removeEventListener('scroll', rest, { capture: true });
      clearTimeout(still);
      // Its lines gone, as from a push that has the file no more, it's off the page already.
      if (parent.isConnected) keep();
      stop();
      view.current = undefined;
      setDrawn(undefined);
      made.destroy();
    };
  }, [tab.id, showsLines, page, id, version, key]);

  // Its lines at a newer push, in place, with what's drawn on them.
  const changes = content?.kind === 'text' ? content.changes : undefined;
  useLayoutEffect(() => {
    const made = view.current;
    if (!made || !lines || lines === linesDrawn.current || id === undefined || !version) return;
    linesDrawn.current = lines;
    made.setFile({
      lines,
      changes: changes ?? [],
      tokens,
      marks: marksOf(id, version, marked, hintsShown.get(tab.id).file),
    });
  }, [tab.id, lines, changes, tokens, marked, id, version]);

  useEffect(() => {
    if (tokens) view.current?.setTokens(tokens);
  }, [tokens]);

  // The lines picked out, which another ask for the same file can change, and the hints.
  useEffect(() => {
    if (id === undefined || !version) return;
    view.current?.setMarks(marksOf(id, version, marked, hints));
  }, [id, version, marked, hints]);

  // As in the diff, the reader's next key, click or wheel drops a place that's kept, with code on
  // screen for them to go on in.
  const drops = keeps && shown && drawn !== undefined;
  useEffect(() => {
    if (!drops || !here) return undefined;
    return onInput(() => {
      // Not one asked for since.
      if (opened.get(tab.id) === open) done(tab.id, seeks ? { ...here, marked: undefined } : here);
    });
  }, [tab.id, drops, open, here, seeks]);

  // Each ask answered once, while the view is on screen: its place, and focus when it asks for it
  // or focus is free. Without code to show, the view's note takes focus in its place. While the
  // file's still read there's neither: focus waits in the middle of the window, nowhere in
  // particular, so keys typed meanwhile go on in the code once it's drawn and takes focus. Shown
  // again with nothing new asked, as after `` ` ``, it takes focus that's free.
  const settled = content !== undefined && isIn(content);
  const ends = settled || (stuck && content?.kind === 'waiting');
  useEffect(() => {
    if (!shown) return;
    const { count, is } = heard.get(tab.id);
    const isNew = asked && open.ask.count !== count;
    const takes = (isNew && open.ask.focus) || focusIsFree(scope.current);
    const made = view.current;
    if (!made) {
      if (takes && (ends || !open)) scope.current?.focus();
      else if (takes) focusNowhere();
      if (asked && settled) done(tab.id, open);
      else if (isNew) heard.set(tab.id, { count: open.ask.count, is: 'waits' });
      return;
    }
    const at = asked && !seeks ? here?.ask.at : undefined;
    // Gone to already by its code, it's where the reader is, unless this has the line elsewhere.
    if (at && !(is === 'there' && !isNew && isOn(made, at))) {
      made.reveal(at);
      // In the code's place beside a reading view, as a link or a follow brought it.
      if (besideNow()) made.land(at);
    }
    if (takes) made.focus();
    if (!asked || !here) return;
    // Followed there, it stays here for good where the next one waits for what's in hand.
    const stays = seeks && !goes && (stuck || (waits !== undefined && LASTING.has(waits)));
    if (stays) done(tab.id, { ...here, marked: undefined });
    else if (!keeps) done(tab.id, here);
    else heard.set(tab.id, { count: here.ask.count, is: seeks ? 'waits' : 'there' });
  }, [tab.id, open, here, asked, settled, ends, shown, seeks, keeps, goes, stuck, waits]);

  // Readings for the smoke test, in a build run from source, while it's on screen.
  useEffect(() => {
    if (!page || page.packaged || !shown) return undefined;
    const testing: NonNullable<Window['loWhole']> = {
      file() {
        const now = opened.get(tab.id);
        const filePath = latest.current.path;
        return now && filePath && { id: now.id, path: filePath.text, version: now.version };
      },
      content: () => reads.get(tab.id)?.content.kind,
      cursor: () => view.current?.keyState().target,
    };
    window.loWhole = testing;
    return () => {
      if (window.loWhole === testing) window.loWhole = undefined;
    };
  }, [tab.id, page, shown]);

  // The commit it's at, and what it is to the pull request there: what's on screen's, until it's
  // read anew.
  const held = shows !== undefined && (shows.at !== head || shows.from !== from);
  useLayoutEffect(() => {
    if (!held) changesShown.set(tab.id, change);
  }, [tab.id, held, change]);
  const base = local?.kind === 'ready' ? local.mergeBase : null;
  const commit = open?.version === 'old' ? (held ? shows.from : base) : (shows?.at ?? head);
  const loads = useSlow(next !== undefined && !(next.content.kind === 'waiting' && stuck));

  return (
    <div
      ref={scope}
      tabIndex={-1}
      data-lo-scope="file"
      data-lo-whole={tab.id}
      className="flex h-full min-h-0 flex-col bg-bg focus-visible:shadow-none"
    >
      {open && path && (
        <Bar
          open={open}
          path={path}
          change={held ? changesShown.get(tab.id) : change}
          commit={commit}
          end={
            saysWait ? (
              <WaitNote
                tab={tab.id}
                waits={saysWait}
                at={next?.at}
                range={undefined}
                drawn={mine?.at}
                onShow={show}
                onBack={(what) => view.current?.backTo(what)}
              />
            ) : (
              loads && <Spinner />
            )
          }
        />
      )}
      {lines ? (
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div ref={box} className="min-h-0 flex-1" />
          <FindIn
            tab={tab.id}
            view={WHOLE_VIEW}
            shown={shown}
            finder={drawn?.finder}
            focus={() => drawn?.focus()}
          />
        </div>
      ) : (
        <Note
          tab={tab}
          open={open}
          content={content}
          waiting={head === undefined ? 'opening' : stuck ? 'nothing' : 'copy'}
          path={path}
        />
      )}
    </div>
  );
}

/** A commit's id, short. */
function short(commit: string): string {
  return commit.slice(0, 7);
}

/** What the bar says the file is to the pull request. */
function tagOf(change: FileVersions | undefined, version: Version): string {
  if (change === undefined) return 'Unchanged';
  return version === 'old' ? 'Before changes' : 'Changed';
}

/**
 * What the bar gives up after its key chips, where it's too narrow: its tag, then its folders, cut
 * short and then whole, then its last two buttons, last first, then the commit, and only then is the
 * file's name cut, or what a push waits for.
 */
const GIVES = ['tags', 'folders', 'drop1', 'drop2', 'drop3', 'drop4', 'cut'];

/**
 * The bar over the file: the way back, the file's path, its commit, what it is to the pull request,
 * and at its `end`, that it's being read at a newer push, or what that waits for.
 */
function Bar({
  open,
  path,
  change,
  commit,
  end,
}: {
  open: Opened;
  path: TreePath;
  change: FileVersions | undefined;
  commit: string | null | undefined;
  end: ReactNode;
}) {
  const header = headerOf(open);
  const text = shownPath(path.text);
  const slash = text.lastIndexOf('/');
  return (
    <HintRow
      className="h-file-header-h flex-none items-center gap-8 border-b border-border-subtle bg-diff-file-header-bg px-8 text-fg-muted text-small"
      more={GIVES}
    >
      <HintButton command="keys.back" variant="secondary">
        <Icon name="chevron-left" size={12} />
        Back
      </HintButton>
      <Tooltip label={text} cut>
        <span data-fit className="lo-path lo-selectable flex min-w-cut">
          {slash >= 0 && (
            <span data-cuts="folders" data-gives="drop1" data-heard className="min-w-cut truncate">
              {text.slice(0, slash + 1)}
            </span>
          )}
          <b data-cuts className="min-w-cut truncate">
            {text.slice(slash + 1)}
          </b>
        </span>
      </Tooltip>
      {commit && (
        <span data-gives="drop4" data-heard className="lo-num flex-none">
          at <span className="text-fg code-small">{short(commit)}</span>
        </span>
      )}
      <span data-gives="tags" data-heard className="flex flex-none">
        <Tag>{tagOf(change, open.version)}</Tag>
      </span>
      <span className="min-w-8 flex-1" />
      <span data-cuts className="flex min-w-0">
        {end}
      </span>
      <span data-gives="drop3" className="flex flex-none">
        <HintButton command="diff.copyPath" target={header}>
          Copy path
        </HintButton>
      </span>
      <span data-gives="drop2" className="flex flex-none">
        <HintButton command="diff.openOnGithub" target={header}>
          Open on GitHub
        </HintButton>
      </span>
    </HintRow>
  );
}

/** What shows in place of the file's lines: why there are none, or none yet. */
function Note({
  tab,
  open,
  content,
  waiting,
  path,
}: {
  tab: PullTab;
  open: Opened | undefined;
  content: Content | undefined;
  /** What it's read from once that's there: the tab, or the local copy, or `nothing` without one. */
  waiting: 'opening' | 'copy' | 'nothing';
  path: TreePath | undefined;
}) {
  if (!open || !path) {
    return <EmptyState icon="file-code" title="No whole file open" actions={['tree.find']} />;
  }
  const header = headerOf(open);
  const github: ProblemAction = {
    label: 'Open on GitHub',
    keys: keyOf('diff.openOnGithub'),
    onClick: () => registry().run('diff.openOnGithub', header),
  };
  switch (content?.kind) {
    case undefined:
    case 'reading':
      // The tab's own wait, which this view carries on.
      if (waiting === 'opening') {
        return (
          <div className="min-h-0 flex-1">
            <MiddlePlaceholder tab={tab} />
          </div>
        );
      }
      return (
        <div className="min-h-0 flex-1">
          <Loading status="Reading file…" />
        </div>
      );
    case 'waiting':
      if (waiting === 'nothing') {
        return <CantShow reason="The local copy can’t be used." action={github} />;
      }
      return (
        <div className="min-h-0 flex-1">
          <Loading status="Fetching local copy…" />
        </div>
      );
    case 'text':
      return null;
    case 'large':
      return (
        <EmptyState
          icon="file-code"
          title={`${bytes(content.size)} file`}
          actions={[
            { command: 'diff.loadWhole', target: header },
            { command: 'diff.openOnGithub', target: header },
          ]}
        />
      );
    case 'binary':
      return <CantShow reason={`It’s a binary file, ${bytes(content.size)}.`} action={github} />;
    case 'tooLarge':
      return <CantShow reason={tooLargeReason(content.why)} action={github} />;
    case 'refused':
      return <CantShow reason={<Refused refusal={content} tab={tab} />} action={github} />;
    case 'failed':
      return (
        <CantShow
          reason={content.why}
          action={{
            label: 'Try again',
            onClick: () => readAgain(tab.id, path, wholeWork(tab.id)),
          }}
          others={[github]}
        />
      );
    default:
      content satisfies never;
      return null;
  }
}

/** Why the file can't be shown whole, in place of its lines, with what can be done about it. */
function CantShow({
  reason,
  action,
  others,
}: {
  reason: ReactNode;
  action: ProblemAction;
  others?: readonly ProblemAction[];
}) {
  return (
    <div className="min-h-0 flex-1">
      <Problem
        layout="view"
        title="Can’t show this file"
        reason={reason}
        action={action}
        others={others}
      />
    </div>
  );
}

/** Why Lo won't show a file whole, besides its size: the base branch by name, as code. */
function Refused({ refusal, tab }: { refusal: WholeRefusal; tab: PullTab }) {
  const base = usePull(tab.id)?.header?.base.branch;
  switch (refusal.why) {
    case 'compared':
      return `The changes are over the ${bytes(refusal.limit)} limit.`;
    case 'unrelated':
      return base === undefined ? (
        'This pull request shares no history with its base branch.'
      ) : (
        <>
          This pull request shares no history with <code>{base}</code>.
        </>
      );
    case 'submodule':
      return 'It’s a submodule.';
    case 'unchanged':
      return 'This pull request doesn’t change it.';
    case 'missing':
      return 'It isn’t in this revision.';
    case 'notInBase':
      return base === undefined ? (
        'It isn’t in the base branch.'
      ) : (
        <>
          It isn’t in <code>{base}</code>.
        </>
      );
    default:
      throw new Error(`A refusal Lo doesn’t know: ${JSON.stringify(refusal satisfies never)}`);
  }
}
