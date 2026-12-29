/**
 * A pull request's review threads (`docs/design.md`, "Comments", "Threads panel"), each with every
 * comment, read with `ReviewThreads`: several pages at once where there are many, with
 * `ReviewThreadCursors` for where each starts. A thread with more comments than a page holds reads the
 * rest with `ReviewThreadComments`, whose comments have the same fields. They come back as GitHub
 * gives them; `@lo/review` maps them into its threads.
 *
 * A write to a few of them whose answer was lost is settled with `WrittenNow`, which asks for those
 * alone, by ID.
 */

import type { GithubClient } from './client.ts';
import {
  ReviewThreadCommentsDocument,
  ReviewThreadCursorsDocument,
  ReviewThreadsDocument,
  type ReviewThreadsQuery,
  type ThreadFieldsFragment,
  WrittenNowDocument,
} from './generated/graphql.ts';
import { inconsistent, notFound, PAGE_SIZE, Pager } from './pager.ts';
import type { PullRef } from './refs.ts';

type ReviewThreadConnection = NonNullable<
  NonNullable<ReviewThreadsQuery['repository']>['pullRequest']
>['reviewThreads'];

/** A thread as `ReviewThreads` reads it. In a {@link ReviewThreadList}, it holds every comment. */
export type ReviewThread = NonNullable<NonNullable<ReviewThreadConnection['nodes']>[number]>;

/** A thread's comment, as both queries read it. */
export type ReviewThreadComment = NonNullable<
  NonNullable<ReviewThread['comments']['nodes']>[number]
>;

/**
 * A pull request's review threads, each with every comment, in GitHub's order. Your pending
 * review's threads and replies are among them; nobody else's are.
 */
export interface ReviewThreadList {
  /** The threads as GitHub gives them. A comment GitHub left out with an error is a `null`. */
  nodes: ReviewThread[];
  /**
   * How many threads and comments GitHub left out with an error, keeping the rest. The list isn't
   * complete while any are, so it's read again after a wait.
   */
  missing: number;
}

/**
 * `list` with the threads a write changed as `known` has them: those whose ID, or one of whose
 * comments', is in `written`. One only `list` has stays as it is there.
 */
export function threadsAround(
  list: ReviewThreadList,
  known: ReviewThreadList,
  written: ReadonlySet<string>,
): ReviewThreadList {
  const changed = (thread: ReviewThread) =>
    written.has(thread.id) ||
    (thread.comments.nodes ?? []).some((comment) => comment !== null && written.has(comment.id));
  const kept = new Map(known.nodes.filter(changed).map((thread) => [thread.id, thread]));
  return { ...list, nodes: list.nodes.map((thread) => kept.get(thread.id) ?? thread) };
}

/** `list` with `thread`, just made, last, as GitHub lists them: as it is where it has it already. */
export function withThread(list: ReviewThreadList, thread: ReviewThread): ReviewThreadList {
  if (list.nodes.some(({ id }) => id === thread.id)) return list;
  return { ...list, nodes: [...list.nodes, thread] };
}

/** `list` with `comment`, just made, last in the thread `thread`: as it is where it has it already. */
export function withReply(
  list: ReviewThreadList,
  thread: string,
  comment: ReviewThreadComment,
): ReviewThreadList {
  return inThreads(list, (each) => {
    const nodes = each.comments.nodes ?? [];
    if (each.id !== thread || nodes.some((held) => held?.id === comment.id)) return each;
    return withComments(each, [...nodes, comment]);
  });
}

/** `list` with the comment `comment` is as `change` makes it: gone where that's nothing, with its thread if it was the last. */
export function withComment(
  list: ReviewThreadList,
  comment: string,
  change: (held: ReviewThreadComment) => ReviewThreadComment | undefined,
): ReviewThreadList {
  return inThreads(list, (each) => {
    const nodes = each.comments.nodes ?? [];
    if (!nodes.some((held) => held?.id === comment)) return each;
    const kept = nodes.flatMap((held) => {
      const now = held?.id === comment ? change(held) : held;
      return now === undefined ? [] : [now];
    });
    return kept.length === 0 ? undefined : withComments(each, kept);
  });
}

/** `list` with the thread `fields` are of as they say, its comments as they were. */
export function withFields(list: ReviewThreadList, fields: ThreadFieldsFragment): ReviewThreadList {
  return inThreads(list, (each) => (each.id === fields.id ? { ...each, ...fields } : each));
}

/** `list` with the thread `thread` `resolved` or not by the reader, who may then take it back. */
export function withResolved(
  list: ReviewThreadList,
  thread: string,
  resolved: boolean,
): ReviewThreadList {
  return inThreads(list, (each) =>
    each.id === thread && each.isResolved !== resolved
      ? {
          ...each,
          isResolved: resolved,
          viewerCanResolve: !resolved,
          viewerCanUnresolve: resolved,
        }
      : each,
  );
}

/** `list` with the comments of the review `review`, submitted just now, posted. */
export function withSubmitted(list: ReviewThreadList, review: string): ReviewThreadList {
  const posted = (held: ReviewThreadComment | null) =>
    held?.pullRequestReview?.id === review && held.state === 'PENDING'
      ? { ...held, state: 'SUBMITTED' as const }
      : held;
  return inThreads(list, (each) => {
    const nodes = each.comments.nodes ?? [];
    const now = nodes.map(posted);
    return now.every((held, at) => held === nodes[at]) ? each : withComments(each, now);
  });
}

/** `list` with each thread as `change` makes it, gone where that's nothing: `list` itself where nothing changed. */
function inThreads(
  list: ReviewThreadList,
  change: (thread: ReviewThread) => ReviewThread | undefined,
): ReviewThreadList {
  const nodes = list.nodes.flatMap((thread) => change(thread) ?? []);
  const same =
    nodes.length === list.nodes.length && nodes.every((now, at) => now === list.nodes[at]);
  return same ? list : { ...list, nodes };
}

/** `thread` with `nodes` as every comment it has. */
function withComments(
  thread: ReviewThread,
  nodes: readonly (ReviewThreadComment | null)[],
): ReviewThread {
  const added = nodes.length - (thread.comments.nodes ?? []).length;
  const { comments } = thread;
  return {
    ...thread,
    comments: { ...comments, totalCount: comments.totalCount + added, nodes: [...nodes] },
  };
}

/**
 * How many threads a page holds where several are asked for at once. GitHub takes about 40 ms over
 * each thread, so a hundred take it 4 seconds, and three such pages, one after another, 10.
 *
 * Several can be, since GitHub lists threads by when they were made, and a cursor holds that time and
 * the thread's ID, not its place in the list, as it did for all 225 of kubernetes#125488's on
 * 2026-12-28. So one made or deleted between two pages moves no other from one into the other, but
 * for the threads of a review someone else sends just then: those are from when they were drafted,
 * and may push one out of the page before. The check counts them, and the list is read again.
 */
const THREADS_AT_ONCE = 50;

/**
 * `pull`'s review threads, each with every comment, several pages at once if there are more than one
 * holds. `count` is how many Lo last knew of, or, where it's still to hear, will. One added or
 * deleted meanwhile may be in the list or not: it changes the pull request's check, which has the
 * list read again.
 */
export async function reviewThreads(
  client: GithubClient,
  pull: PullRef,
  count: number | Promise<number> = 0,
): Promise<ReviewThreadList> {
  if (typeof count !== 'number') return threadsUncounted(client, pull, count);
  if (count <= THREADS_AT_ONCE) return reviewThreadsPaged(client, pull, PAGE_SIZE);
  return withEveryComment(client, await pagesFrom(client, pull, null), PAGE_SIZE);
}

/**
 * {@link reviewThreads} before Lo knows how many there are: the first hundred, which are all of most
 * pull requests', and those after them as soon as `count`, or that page, says there are any.
 */
async function threadsUncounted(
  client: GithubClient,
  pull: PullRef,
  count: Promise<number>,
): Promise<ReviewThreadList> {
  const first = threadsPage(client, pull, PAGE_SIZE, null);
  const counted = await Promise.race([count, first.then(() => 0)]);
  const { totalCount, pageInfo } = await (counted > PAGE_SIZE
    ? cursorsPage(client, pull, null)
    : first);
  const pager = new Pager('review threads', totalCount, PAGE_SIZE);
  const next = pager.next(pageInfo.hasNextPage, pageInfo.endCursor);
  const rest = next === undefined ? [] : pagesFrom(client, pull, next, pager);
  const [page, others] = await Promise.all([first, rest]);
  return withEveryComment(client, [page, ...others], PAGE_SIZE);
}

/**
 * {@link reviewThreads}, reading `pageSize` threads a page, one page after another, each with its
 * first `pageSize` comments, and a longer thread's other comments `pageSize` a page.
 */
export async function reviewThreadsPaged(
  client: GithubClient,
  pull: PullRef,
  pageSize: number,
): Promise<ReviewThreadList> {
  const pages: ReviewThreadConnection[] = [];
  let pager: Pager | undefined;
  let after: string | null | undefined = null;
  while (after !== undefined) {
    const page = await threadsPage(client, pull, pageSize, after);
    pages.push(page);
    pager ??= new Pager('review threads', page.totalCount, pageSize);
    after = pager.next(page.pageInfo.hasNextPage, page.pageInfo.endCursor);
  }
  return withEveryComment(client, pages, pageSize);
}

/** The page of `first` of `pull`'s threads that comes after `after`, or the first. */
async function threadsPage(
  client: GithubClient,
  pull: PullRef,
  first: number,
  after: string | null,
): Promise<ReviewThreadConnection> {
  const { owner, name } = pull.repo;
  // `repository.pullRequest` is what was asked for; errors below it only leave out the threads and
  // comments they're about.
  const { data } = await client.graphqlWithErrors(
    ReviewThreadsDocument,
    { owner, name, number: pull.number, first, after },
    2,
  );
  const threads = data.repository?.pullRequest?.reviewThreads;
  if (!threads) throw notFound(`pull request ${pull.toString()}`);
  return threads;
}

/** What GitHub has now by one ID: a thread, without its comments, a comment, or nothing. */
export type WrittenNow =
  | { readonly kind: 'thread'; readonly fields: ThreadFieldsFragment }
  | { readonly kind: 'comment' }
  | { readonly kind: 'gone' };

/** How many IDs one request names: as many as GitHub takes. */
const IDS_AT_ONCE = 100;

/**
 * What GitHub has now of `pull`'s threads and comments `ids`, by ID, those on the pull request itself
 * too. One it left out with an error that says nothing of whether it's there isn't in it. 1 point for
 * each hundred, however many threads `pull` has.
 *
 * GitHub says the same of what's gone and of what an account can no longer see, so where it's `pull`
 * the account can't see, that throws "not found".
 */
export async function writtenNow(
  client: GithubClient,
  pull: PullRef,
  ids: readonly string[],
): Promise<Map<string, WrittenNow>> {
  const { owner, name } = pull.repo;
  const asked: string[][] = [];
  for (let at = 0; at < ids.length; at += IDS_AT_ONCE) asked.push(ids.slice(at, at + IDS_AT_ONCE));
  const answers = await Promise.all(
    asked.map(async (some) => {
      const { data, errors } = await client.graphqlWithErrors(
        WrittenNowDocument,
        { owner, name, number: pull.number, ids: some },
        1,
      );
      if (!data.repository?.pullRequest) throw notFound(`pull request ${pull.toString()}`);
      return some.flatMap((id, at): [string, WrittenNow][] => {
        const node = data.nodes[at];
        if (node) {
          return [
            [id, 'isResolved' in node ? { kind: 'thread', fields: node } : { kind: 'comment' }],
          ];
        }
        const isGone = errors.some(({ type, path }) => type === 'NOT_FOUND' && path[1] === at);
        return isGone ? [[id, { kind: 'gone' }]] : [];
      });
    }),
  );
  return new Map(answers.flat());
}

/** Where the hundred of `pull`'s threads after `after`, or the first, are in the list. */
async function cursorsPage(client: GithubClient, pull: PullRef, after: string | null) {
  const { owner, name } = pull.repo;
  const variables = { owner, name, number: pull.number, after };
  const data = await client.graphql(ReviewThreadCursorsDocument, variables);
  const threads = data.repository?.pullRequest?.reviewThreads;
  if (!threads) throw notFound(`pull request ${pull.toString()}`);
  return threads;
}

/**
 * `pull`'s threads after `after`, in pages of {@link THREADS_AT_ONCE}, each asked for as soon as it's
 * known where it starts: GitHub says that of a hundred threads well before it gives one page of them.
 */
async function pagesFrom(
  client: GithubClient,
  pull: PullRef,
  after: string | null,
  pager?: Pager,
): Promise<ReviewThreadConnection[]> {
  const ask = (from: string | null) => threadsPage(client, pull, THREADS_AT_ONCE, from);
  const others = async (): Promise<ReviewThreadConnection[]> => {
    const { totalCount, pageInfo, edges } = await cursorsPage(client, pull, after);
    const pages = pager ?? new Pager('review threads', totalCount, PAGE_SIZE);
    const next = pages.next(pageInfo.hasNextPage, pageInfo.endCursor);
    // After every fiftieth but the last, which nothing follows, or the next hundred does.
    const starts = (edges ?? [])
      .slice(0, -1)
      .filter((_, index) => (index + 1) % THREADS_AT_ONCE === 0)
      .map((edge) => {
        if (!edge) throw inconsistent('a review thread had no cursor');
        return edge.cursor;
      });
    const rest = next === undefined ? [] : pagesFrom(client, pull, next, pages);
    const [here, further] = await Promise.all([Promise.all(starts.map(ask)), rest]);
    return [...here, ...further];
  };
  const [first, more] = await Promise.all([ask(after), others()]);
  return [first, ...more];
}

/**
 * The threads `pages` hold, each once, in their order, with every comment: those past the ones a
 * page held are read `pageSize` a page, for every thread at once.
 */
async function withEveryComment(
  client: GithubClient,
  pages: readonly ReviewThreadConnection[],
  pageSize: number,
): Promise<ReviewThreadList> {
  const given = pages.flatMap((page) => page.nodes ?? []);
  const threads = given.filter((node) => node !== null);
  // One deleted between two pages has the first of them reach into the second.
  const each = new Map(threads.map((thread) => [thread.id, thread]));
  const nodes = await Promise.all(
    [...each.values()].map((thread) => withOtherComments(client, thread, pageSize)),
  );
  const comments = nodes.flatMap((thread) => thread.comments.nodes ?? []);
  const left = comments.filter((comment) => comment === null).length;
  return { nodes, missing: given.length - threads.length + left };
}

/** `thread` with the comments past the ones its page held. */
async function withOtherComments(
  client: GithubClient,
  thread: ReviewThread,
  pageSize: number,
): Promise<ReviewThread> {
  const { comments } = thread;
  const pager = new Pager("a thread's comments", comments.totalCount, pageSize);
  let after = pager.next(comments.pageInfo.hasNextPage, comments.pageInfo.endCursor);
  if (after === undefined) return thread;
  const nodes = [...(comments.nodes ?? [])];
  let pageInfo = comments.pageInfo;
  while (after !== undefined) {
    // The thread is what was asked for; errors below it only leave out the comments they're about.
    const { data } = await client.graphqlWithErrors(
      ReviewThreadCommentsDocument,
      { id: thread.id, first: pageSize, after },
      1,
    );
    // Only a review thread has comments: any other node, or none, isn't the thread.
    const { node } = data;
    if (!node || !('comments' in node)) throw notFound(`review thread ${thread.id}`);
    nodes.push(...(node.comments.nodes ?? []));
    pageInfo = node.comments.pageInfo;
    after = pager.next(pageInfo.hasNextPage, pageInfo.endCursor);
  }
  return { ...thread, comments: { ...comments, nodes, pageInfo } };
}
