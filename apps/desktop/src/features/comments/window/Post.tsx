// A post's text: a comment's, a review's, a review comment's or a pull request's description, drawn
// from GitHub's rendering of it, as GitHub's page shows it, and from its Markdown until that's
// there, so it's never blank. Where the tree of its Markdown shows raw HTML, a tag that only
// GitHub's rendering draws, it doesn't show that tree: three skeleton lines hold its place until
// its rendering is in, which takes theirs in one Swap. Markdown that may hold a tag waits so too
// until its tree says. It shows its Markdown all the same when the window sent or saved its text,
// or when no rendering is coming. Once it shows a tree, as when it's edited, that stays until the
// next can take its place, drawn into the same elements. Its HTML is asked for as it comes near the
// screen, but not for text GitHub hasn't shown yet, as the reader's own on its way: what came would
// be of the text GitHub still had. That shows from its Markdown from its first frame. Main says at
// once what it kept of it. The background process makes the tree, tried again when the process
// restarts, is busy or doesn't answer; its images and videos load through main, as the view's
// account, and links open through main.

import { mayHoldHtml, type Plain } from '@lo/markdown';
import { Skeleton, Swap } from '@lo/ui';
import { Markdown, type Followed, type MarkdownExtension } from '@lo/ui/markdown';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { IpcError } from '../../../ipc/contract.ts';
import { followLink } from '../../open/window/shared.ts';
import { usePostMedia } from '../../tab/window/shared.ts';
import { MARKDOWN_LIMIT } from '../contract.ts';
import { HTML_LIMIT, type Rendered } from '../jobs.ts';
import type { PostRef } from './bodies.ts';
import { watchNear } from './near.ts';
import { isGoing } from './outbox.ts';
import { SourceLink } from './SourceLink.tsx';
import {
  bodies,
  type Drawn,
  drawnOf,
  keepDrawn,
  keepWrittenTree,
  renderedOf,
  treeOf,
  writtenDrawn,
  wroteHere,
  wroteText,
} from './store.ts';

/** A pull request on github.com. */
export interface PostPull {
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
}

export interface PostProps {
  /** The view of a pull request's tab the post is shown in, whose account reads its HTML. */
  readonly view: string;
  readonly post: PostRef;
  /**
   * What it was drawn under until GitHub gave it its ID, for one sent from here: drawn under either,
   * it's the same post, whose elements stay.
   */
  readonly was?: string | undefined;
  /** Its Markdown, as GitHub gave it with what was read about it. */
  readonly markdown: string;
  /** That's what the reader wrote instead, which what was read doesn't show yet. */
  readonly ahead?: boolean | undefined;
  /** The pull request it's on, which its references and relative links are read against. */
  readonly pull: PostPull;
  /**
   * The lines a suggested change in it replaces, as the diff shows them, for while it's drawn from
   * its Markdown: GitHub's HTML says so itself.
   */
  readonly replaced?: string | undefined;
}

/**
 * The HTML the window holds of `post` at `version`, its Markdown now, re-rendering as it changes:
 * none once the post is edited, until it's read again. And whether none is on its way for now:
 * GitHub gave none, or the read failed.
 */
function useHeld(view: string, post: PostRef, version: string) {
  const subscribe = useCallback(
    (listener: () => void) => bodies.subscribe(view, post, listener),
    [view, post],
  );
  const held = useSyncExternalStore(subscribe, () => bodies.held(view, post, version));
  const missing = useSyncExternalStore(subscribe, () => bodies.missing(view, post, version));
  return { held, missing };
}

/** How wide each line is that holds a post's place while its rendering comes. */
const LINES = ['w-full', 'w-full', 'w-3/5'] as const;

/** Where a post's text goes while GitHub's rendering of it comes: three lines, its line high. */
function Waiting() {
  return LINES.map((width, line) => (
    <div key={line} className="flex h-1lh items-center">
      <Skeleton className={width} />
    </div>
  ));
}

/** Follows a link in a post: a pull request opens in its tab, and any other page through main. */
function follow(target: Followed) {
  return target.kind === 'web' ? followLink(target.url) : undefined;
}

/**
 * How a post on view `view` draws the name over code it shows in place of a permalink to it: a link
 * to its lines in the view's diff, where that has them.
 */
const inView = (view: string): MarkdownExtension<Plain> => ({
  source: (from, link) => (
    <SourceLink view={view} from={from}>
      {link}
    </SourceLink>
  ),
});

/**
 * How a tree's job can fail and still work when tried again: the background process restarted, was
 * busy, or didn't answer.
 */
const PASSING = new Set(['restarted', 'busy', 'unanswered']);

/** The wait before a tree is asked for again after a passing failure, which doubles each time. */
export const FIRST_RETRY = 1_000;

/** How many times a tree is asked for again after passing failures, before it's taken as failed. */
export const RETRIES = 4;

/**
 * The tree post `post` of `text` on view `view` starts from: the one drawn of this text before, or,
 * for one the window just sent or saved, the one its sent card drew; else the one drawn before.
 */
function keptFor(view: string, post: PostRef, text: string): Drawn | undefined {
  const drawn = drawnOf(view, post);
  if (drawn?.markdown === text) return drawn;
  return writtenDrawn(view, text) ?? drawn;
}

/**
 * The trees a post couldn't make: from its HTML, with the Markdown it was made with, when it's made
 * from its Markdown instead; and from its Markdown, which then shows as its text.
 */
interface Failed {
  readonly html?: { readonly html: string; readonly markdown: string };
  readonly markdown?: string;
}

export function Post(props: PostProps) {
  const id = props.post.kind === 'post' ? props.post.id : '#description';
  // What one post showed is never another's.
  return <Text key={`${props.view} ${props.was ?? id}`} {...props} id={id} />;
}

function Text({
  view,
  id,
  markdown,
  ahead = false,
  pull,
  replaced,
}: PostProps & { readonly id: string }) {
  const element = useRef<HTMLDivElement>(null);
  // A post is the same post however its object was made.
  const post = useMemo<PostRef>(
    () => (id === '#description' ? { kind: 'description' } : { kind: 'post', id }),
    [id],
  );
  const text = markdown.slice(0, MARKDOWN_LIMIT);
  // GitHub may not have this text: a comment on its way, or an edit of one.
  const early = ahead || isGoing(id);
  const { held, missing } = useHeld(view, post, text);
  const html = held !== undefined && held.html.length <= HTML_LIMIT ? held.html : null;
  const { owner, repo, number } = pull;
  // One the window just sent or saved starts from the tree its sent card drew, so nothing changes
  // as this card takes that one's place.
  const [made, setMade] = useState(() => keptFor(view, post, text));
  const [near, setNear] = useState(false);
  const media = usePostMedia(view);
  const extension = useMemo(() => inView(view), [view]);
  // What it couldn't make a tree of: from its HTML, it's made from its Markdown instead.
  const [failed, setFailed] = useState<Failed>({});
  const htmlFailed = failed.html?.html === html && failed.html?.markdown === text;
  const from = htmlFailed ? null : html;
  const markdownFailed = from === null && failed.markdown === text;
  // After a passing failure, the tree is asked for again: how many times so far, of what, and each
  // time.
  const tries = useRef<{
    readonly from: string | null;
    readonly text: string;
    readonly count: number;
  }>(undefined);
  const [retry, setRetry] = useState(0);

  // Its tree, made anew from its HTML once that's there, or from its Markdown.
  useEffect(() => {
    // The reader's own: GitHub's copy of it starts from the tree made here, wherever that's drawn.
    if (early) wroteText(view, text);
    const kept = keptFor(view, post, text);
    if (kept && kept.html === from && kept.markdown === text) {
      keepDrawn(view, post, kept);
      setMade(kept);
      return undefined;
    }
    if (markdownFailed) return undefined;
    const stop = new AbortController();
    let again: ReturnType<typeof setTimeout> | undefined;
    const at = { owner, repo, number };
    // One the window just sent may have its tree on the way already.
    const making =
      from === null && wroteHere(view, text)
        ? treeOf(text, at)
        : renderedOf(text, at, { html: from, signal: stop.signal });
    making
      .then((rendered: Rendered) => {
        if (stop.signal.aborted) return;
        const next = { html: from, markdown: text, rendered };
        keepDrawn(view, post, next);
        if (early) keepWrittenTree(view, text, rendered);
        setMade(next);
      })
      .catch((error: unknown) => {
        if (stop.signal.aborted) return;
        const last = tries.current;
        const count = last?.from === from && last.text === text ? last.count : 0;
        if (error instanceof IpcError && PASSING.has(error.code) && count < RETRIES) {
          tries.current = { from, text, count: count + 1 };
          again = setTimeout(() => setRetry((times) => times + 1), FIRST_RETRY * 2 ** count);
          return;
        }
        console.error("Lo couldn't draw a post:", error);
        setFailed((before) =>
          from === null
            ? { ...before, markdown: text }
            : { ...before, html: { html: from, markdown: text } },
        );
      });
    return () => {
      stop.abort();
      clearTimeout(again);
    };
  }, [view, post, from, text, early, markdownFailed, retry, owner, repo, number]);

  // The tree of its text as it is now: one the window just saved is kept before the effect runs.
  const newest = made?.markdown === text ? made : keptFor(view, post, text);
  const now = newest?.markdown === text ? newest : undefined;
  // Whether what it would show holds raw HTML that only GitHub's rendering draws: as the tree of
  // its Markdown says, and, until that's made, if its Markdown may hold any.
  const may = useMemo(() => mayHoldHtml(text), [text]);
  const raw = now === undefined ? may : now.html === null && now.rendered.tree.raw === true;
  // That waits for its tree from GitHub's rendering, unless the window sent or saved its text,
  // which showed until its card came, or no tree from that is coming: GitHub gave none, the read
  // failed, it's longer than Lo reads, or its tree couldn't be made.
  const wrote = useMemo(() => wroteHere(view, text), [view, text]);
  const coming = !early && !missing && !htmlFailed && (held === undefined || html !== null);
  const awaited = raw && coming && !wrote;
  // What it showed last stays until the next can take its place, as when it's edited: a tree, or
  // its text as it's written, which any newer tree or text takes the place of. That's what shows
  // while there's no tree at all, and when one can't be made. What it showed of GitHub's gives way
  // to the reader's own at once.
  const [last, setLast] = useState<{ readonly as: Rendered | string; readonly early: boolean }>();
  const stays = early && last?.early === false ? undefined : last?.as;
  const written = markdownFailed || typeof stays !== 'object' ? text : undefined;
  const next = awaited ? undefined : (now?.rendered ?? written);
  if (next !== undefined && (next !== last?.as || early !== last?.early)) {
    setLast({ as: next, early });
  }
  const shown = next ?? stays;

  // Whether it's on screen or near it, which asks for its HTML.
  useEffect(() => {
    const own = element.current;
    return own ? watchNear(own, setNear) : undefined;
  }, []);
  useEffect(() => {
    if (near && !early) bodies.want(view, post, text);
  }, [near, view, post, early, text]);

  return (
    <div ref={element} data-lo-post={id} aria-busy={shown === undefined ? true : undefined}>
      <Swap id={shown === undefined ? 'waiting' : 'text'}>
        {shown === undefined ? (
          <Waiting />
        ) : typeof shown === 'object' ? (
          <Markdown
            tree={shown.tree}
            onFollow={follow}
            extension={extension}
            {...media}
            replaced={replaced}
            className="lo-prose lo-prose--comment read-comment"
          />
        ) : (
          <p className="wrap-anywhere whitespace-pre-wrap">{shown}</p>
        )}
      </Swap>
    </div>
  );
}
