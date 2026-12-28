/**
 * GitHub's REST view of a pull request (`GET /repos/{owner}/{repo}/pulls/{number}`): what a tab
 * shows without the full details, and what opening a pull request reads, to copy it locally and know
 * when it opened. Signed in, a pull request is
 * read with the account's client; without an account, anonymously, which works for public
 * repositories only.
 */

import type { Conditional, GithubClient, RestResponse } from './client.ts';
import { GithubError } from './errors.ts';
import { Fields } from './json.ts';
import type { PullRequest } from './queries.ts';
import { RepoRef, type PullRef } from './refs.ts';

/** One side of a pull request. */
export interface PullBranch {
  ref: string;
  sha: string;
}

/**
 * The parts of GitHub's REST view of a pull request that a tab shows without the full details:
 * enough to notice a push, a retitle, a merge or a close, and to look for its stack.
 */
export interface PullSummary {
  /** Its GraphQL node ID. */
  id: string;
  number: number;
  title: string;
  /** `open` or `closed`. */
  state: string;
  draft: boolean;
  merged_at?: string | undefined;
  updated_at: string;
  head: PullBranch;
  base: PullBranch;
  /** Whether its head branch is a fork's, or was. */
  fromFork: boolean;
  /** The repository's default branch. */
  defaultBranch: string;
  /** How many files it changes, where GitHub said. */
  changed_files?: number | undefined;
}

/** Whether the pull request merged. */
export function pullMerged(summary: PullSummary): boolean {
  return summary.merged_at !== undefined;
}

/**
 * When GitHub last updated the pull request, as an HTTP date for `If-Modified-Since`. GitHub's
 * `Last-Modified` for a pull request is its `updated_at`, which a push to another branch or a
 * star doesn't move, unlike its ETag.
 */
export function pullLastModified(summary: PullSummary): string | undefined {
  const time = Date.parse(summary.updated_at);
  return Number.isNaN(time) ? undefined : new Date(time).toUTCString();
}

/** A pull request as GitHub last answered for it, to ask whether anything about it changed. */
export interface PullSeen {
  /** The answer's ETag, which moves with a push to its repository too, or a star. */
  readonly etag: string;
  /** What moves with it and is in no summary: nothing where the answer didn't say. */
  readonly rest: PullRest | undefined;
  /** Where GitHub sent Lo on to for it, if it did, as once its repository was renamed. */
  readonly at?: string | undefined;
}

/** What of a pull request changes without its summary, as when someone comments on a line. */
export interface PullRest {
  readonly comments: number | undefined;
  readonly reviewComments: number | undefined;
  /** Whether it can merge, as GitHub names it: `clean`, `blocked` or `unknown`, for one. */
  readonly mergeable: string | undefined;
}

/** What asking whether a pull request changed came to. */
export interface PullAsked {
  readonly summary: Conditional<PullSummary>;
  readonly seen: PullSeen | undefined;
}

/** How long a glance waits for its answer, in milliseconds: the poll due soon after asks the same. */
export const GLANCE_WAIT = 10_000;

/**
 * Asks GitHub whether `pull` changed since the answer `last`, at the address that came from, or
 * without one, since it last updated `known`: free when it didn't. A changed line comment or merge
 * state moves the ETag alone. An answer from before `known`, as one of GitHub's servers that's behind
 * gives, says nothing.
 */
export async function askPull(
  client: GithubClient,
  pull: PullRef,
  known: PullSummary | undefined,
  last?: PullSeen,
): Promise<PullAsked> {
  const since = known && pullLastModified(known);
  const updated = since === undefined ? undefined : { ifModifiedSince: since };
  const response = await client.send(
    'GET',
    last?.at ?? pull.restPath(),
    last
      ? { condition: { ifNoneMatch: last.etag }, timeoutMs: GLANCE_WAIT }
      : { condition: updated },
  );
  const { etag, movedTo } = response;
  const seen = (rest: PullRest | undefined) =>
    etag === undefined ? undefined : { etag, rest, at: movedTo ?? last?.at };
  if (response.status === 304) return { summary: { notModified: true }, seen: seen(undefined) };
  const { summary, rest } = response.json((json) => ({
    summary: readPullSummary(json),
    rest: readPullRest(json),
  }));
  if (known && Date.parse(summary.updated_at) < Date.parse(known.updated_at)) {
    return { summary: { notModified: true }, seen: undefined };
  }
  return {
    summary: { notModified: false, value: summary, etag },
    seen: seen(rest),
  };
}

function readPullRest(json: unknown): PullRest {
  const pull = new Fields(json, 'pull');
  return {
    comments: pull.maybeInteger('comments'),
    reviewComments: pull.maybeInteger('review_comments'),
    mergeable: pull.maybeText('mergeable_state'),
  };
}

/** GitHub's answer for a pull request, read as a {@link PullSummary}. */
export function readPullSummary(json: unknown): PullSummary {
  const pull = new Fields(json, 'pull');
  const [head, base] = [pull.fields('head'), pull.fields('base')];
  const repo = base.fields('repo');
  return {
    id: pull.text('node_id'),
    number: pull.integer('number'),
    title: pull.text('title'),
    state: pull.text('state'),
    draft: pull.flag('draft'),
    merged_at: pull.maybeText('merged_at'),
    updated_at: pull.text('updated_at'),
    head: branch(head),
    base: branch(base),
    // A fork that's gone leaves none.
    fromFork: head.maybeFields('repo')?.integer('id') !== repo.integer('id'),
    defaultBranch: repo.text('default_branch'),
    changed_files: pull.maybeInteger('changed_files'),
  };
}

/** A pull request's description, as its author wrote it, with the answer's ETag. */
export interface PullBody {
  /** Its Markdown: empty when it has none. */
  body: string;
  /** The answer's ETag, which the next read sends. */
  etag: string | undefined;
}

/** What a write to a pull request needs to know of it. */
export interface PullIdentity {
  /** Its GraphQL node ID, which a mutation names it by. */
  readonly id: string;
  readonly head: string;
  /** Who opened it, or nothing once GitHub no longer has them. */
  readonly author: string | undefined;
}

/** Which pull request `pull` is, read alone, for a write to one Lo hasn't read yet, or keeps no more. */
export function pullIdentity(client: GithubClient, pull: PullRef): Promise<PullIdentity> {
  return client.get(pull.restPath(), (json) => {
    const fields = new Fields(json, 'pull');
    return {
      id: fields.text('node_id'),
      head: fields.fields('head').text('sha'),
      author: fields.maybeFields('user')?.text('login'),
    };
  });
}

/**
 * Whether `pull`'s number is an issue's: a repository numbers its issues with its pull requests, and
 * GitHub says of an issue asked for as a pull request only that it isn't there. Not where it can't
 * be asked.
 */
export async function isIssue(client: GithubClient, { repo, number }: PullRef): Promise<boolean> {
  try {
    return await client.get(
      `/repos/${repo.owner}/${repo.name}/issues/${number}`,
      (json) => new Fields(json, 'issue').maybeFields('pull_request') === undefined,
    );
  } catch {
    return false;
  }
}

/** What a comment on a pull request is planned from: its node ID, and the commits it's on now. */
export type PullAt = Pick<PullRequest, 'id' | 'headRefOid' | 'baseRefOid'>;

/** What pull request `pull` is at, by one request, as its details would say. */
export function pullAt(client: GithubClient, pull: PullRef): Promise<PullAt> {
  return client.get(pull.restPath(), (json) => {
    const read = new Fields(json, 'pull');
    return {
      id: read.text('node_id'),
      headRefOid: read.fields('head').text('sha'),
      baseRefOid: read.fields('base').text('sha'),
    };
  });
}

/** GitHub's answer for a pull request, read for its description: empty when it has none. */
export function readPullBody(json: unknown): string {
  return new Fields(json, 'pull').maybeText('body') ?? '';
}

/**
 * Pull request `pull`'s description, sending `etag`, the ETag of the one read before: none when
 * GitHub answers that it's unchanged, which costs nothing, so the caller keeps only what it needs
 * of the one before.
 */
export async function pullBody(
  client: GithubClient,
  pull: PullRef,
  etag: string | undefined,
): Promise<PullBody | undefined> {
  const response = await client.send('GET', pull.restPath(), {
    condition: etag === undefined ? undefined : { ifNoneMatch: etag },
  });
  if (response.status === 304 && etag !== undefined) return undefined;
  if (response.status !== 200) {
    throw new GithubError({
      kind: 'inconsistent',
      message: `GitHub answered ${pull.toString()} with ${response.status}`,
    });
  }
  return { body: response.json(readPullBody), etag: response.etag };
}

function branch(side: Fields): PullBranch {
  return { ref: side.text('ref'), sha: side.text('sha') };
}

/** The parts of GitHub's pull request Lo reads to open it. */
export interface PullToOpen {
  title: string;
  /** The author. GitHub leaves it out for a deleted account. */
  user?: { login: string } | undefined;
  /** When the pull request was opened, where its revisions start. */
  created_at: Date;
  head: {
    sha: string;
    /**
     * The repository the head branch lives in: the base's own, or a fork. GitHub leaves it out
     * once the fork is deleted.
     */
    repo?:
      | {
          /** GitHub's ID for it, which a rename or a transfer keeps. */
          id: number;
          /** Its `owner/name`. */
          full_name: string;
        }
      | undefined;
  };
  base: {
    /** The branch the pull request merges into. */
    ref: string;
    /** The base commit GitHub compared against, which stands in for the branch once it's gone. */
    sha: string;
    repo: {
      /**
       * GitHub's ID for the repository, which a rename or a transfer keeps: what trust in a
       * repository is kept by.
       */
      id: number;
      /**
       * The repository's canonical `owner/name`, which names its local copy. A link to a renamed
       * or transferred repository still names the old one.
       */
      full_name: string;
      /**
       * Where to clone the repository from. Pull requests from forks are fetched from here too,
       * through `refs/pull/<n>/head`.
       */
      clone_url: string;
    };
  };
  /** How many files it changes. GitHub lists no more than 3,000 of them. */
  changed_files?: number | undefined;
  /** The GitHub stack it's in, open, merged or closed: how many layers it has. */
  stack?: { size: number | undefined } | undefined;
  /** Whether it merged. */
  merged: boolean;
  /**
   * Once it merged, the commit that merged it: a merge commit, the squashed or last rebased
   * commit, or the head itself.
   */
  merge_commit_sha?: string | undefined;
}

/** The repository the pull request merges into, by its canonical name ({@link PullToOpen}'s `base.repo.full_name`). */
export function pullBaseRepo(pull: PullToOpen): RepoRef {
  const { full_name: fullName } = pull.base.repo;
  const repo = RepoRef.parse(fullName);
  if (repo === undefined)
    throw unexpected(`GitHub named the repository ${JSON.stringify(fullName)}`);
  return repo;
}

/**
 * GitHub's answer for a pull request, read as a {@link PullToOpen}: one whose repository is on
 * github.com and named `owner/name`.
 */
export function readPullToOpen(json: unknown): PullToOpen {
  const pull = new Fields(json, 'pull');
  const user = pull.maybeFields('user');
  const head = pull.fields('head');
  const fork = head.maybeFields('repo');
  const base = pull.fields('base');
  const repo = base.fields('repo');
  const stack = pull.maybeFields('stack');
  const opened = pull.text('created_at');
  const createdAt = new Date(opened);
  if (Number.isNaN(createdAt.getTime())) {
    throw unexpected(`pull.created_at, ${JSON.stringify(opened)}, isn't a time`);
  }
  const read: PullToOpen = {
    title: pull.text('title'),
    user: user && { login: user.text('login') },
    created_at: createdAt,
    head: {
      sha: head.text('sha'),
      repo: fork && { id: fork.integer('id'), full_name: fork.text('full_name') },
    },
    base: {
      ref: base.text('ref'),
      sha: base.text('sha'),
      repo: {
        id: repo.integer('id'),
        full_name: repo.text('full_name'),
        clone_url: repo.text('clone_url'),
      },
    },
    changed_files: pull.maybeInteger('changed_files'),
    stack: stack && { size: stack.maybeInteger('size') },
    merged: pull.flag('merged'),
    merge_commit_sha: pull.maybeText('merge_commit_sha'),
  };
  const cloneUrl = read.base.repo.clone_url;
  if (!cloneUrl.startsWith('https://github.com/')) {
    throw unexpected(`the repository's clone URL ${cloneUrl} isn't on github.com`);
  }
  pullBaseRepo(read);
  return read;
}

/** Reads the pull request to open it with `login`'s client. */
export async function fetchPullAs(
  client: GithubClient,
  login: string,
  pull: PullRef,
): Promise<PullToOpen> {
  let json: unknown;
  try {
    json = await client.get(pull.restPath(), (answer) => answer);
  } catch (error) {
    if (error instanceof GithubError && error.detail.kind === 'notFound') {
      throw new Error(`GitHub has no pull request ${pull.toString()}, or ${login} can't see it`, {
        cause: error,
      });
    }
    throw withContext(`asking GitHub for ${pull.toString()}`, error);
  }
  try {
    return readPullToOpen(json);
  } catch (error) {
    throw withContext(`reading GitHub's answer for ${pull.toString()}`, error);
  }
}

/**
 * Reads the pull request to open it with `client`, a client without an account. It works for
 * public repositories only and counts against GitHub's 60 requests an hour per IP address, so the
 * app keeps one such client, which keeps what GitHub last said about that limit for every tab.
 * An unsuccessful answer throws GitHub's own error.
 */
export async function fetchPublicPull(client: GithubClient, pull: PullRef): Promise<PullToOpen> {
  let response: RestResponse;
  try {
    // A renamed repository answers with a redirect to its new name, which the client follows.
    response = await client.getAnswer(pull.restPath());
  } catch (error) {
    throw withContext(`asking GitHub for ${pull.toString()}`, error);
  }
  checkStatus(response);
  try {
    return response.json(readPullToOpen);
  } catch (error) {
    throw withContext(`reading GitHub's answer for ${pull.toString()}`, error);
  }
}

/** How long {@link githubAnswers} waits for an answer, in milliseconds. */
export const ANSWER_TIMEOUT_MS = 15_000;

/**
 * Whether it's worth loading from GitHub again: `GET /rate_limit`, which doesn't count against any
 * rate limit, got an answer with any status within `timeoutMs`, or failed in a way waiting won't
 * fix, such as a proxy that refuses it, which loading then reports.
 */
export async function githubAnswers(
  client: GithubClient,
  timeoutMs = ANSWER_TIMEOUT_MS,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      resolve(false);
    }, timeoutMs);
  });
  const answered = client.getAnswer('/rate_limit').then(
    () => true,
    (error: unknown) => !(error instanceof GithubError && error.isRetryable()),
  );
  try {
    return await Promise.race([answered, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Throws GitHub's error for an unsuccessful answer, as it came: a pull request that's missing or
 * private is `notFound`, and the limit for requests made without signing in is `rateLimited`, with
 * the time it resets. The window says what to do about each.
 */
function checkStatus(response: RestResponse): void {
  const { status, headers } = response;
  if (status >= 200 && status < 300) return;
  throw GithubError.fromResponse(status, headers, response.text());
}

/** `error` after what was being done when it happened: `<context>: <what went wrong>`. */
function withContext(context: string, error: unknown): Error {
  const said =
    error instanceof GithubError && error.detail.kind === 'decode'
      ? error.detail.message
      : error instanceof Error
        ? error.message
        : String(error);
  return new Error(`${context}: ${said}`, { cause: error });
}

function unexpected(message: string): GithubError {
  return new GithubError({ kind: 'decode', message });
}
