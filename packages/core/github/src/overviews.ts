/**
 * A pull request's overview, as GitHub's REST API serves it: the ref `refs/lo/pr/<n>` it's pushed
 * to, watched with an ETag; the commit the ref holds, with who wrote it and when; and that commit's
 * files, as they are, by their IDs, or one by its path in the commit, before the commit's tree has
 * named its ID. The tree is {@link repoTree}'s. With them, which pull requests in a repository have
 * an overview, as a stack's tree marks its layers; the refs a base repository keeps copies of forks'
 * overviews on; a stack's overview's refs; any other ref Lo reads the same way, such as the
 * repository's definitions'; and the overview workflow's file.
 */

import type { Conditional, GithubClient } from './client.ts';
import { GithubError, MAX_RETRY_AFTER } from './errors.ts';
import { Fields } from './json.ts';
import type { RepoRef } from './refs.ts';
import { base64Decode } from './timeline.ts';

/** The ref a pull request's overview is pushed to. */
export function overviewRef(number: number): string {
  return `refs/lo/pr/${number}`;
}

/**
 * The ref a base repository keeps its copy of the overview of pull request `number` on, when the
 * pull request is from a fork: the overview workflow copies the fork's there.
 */
export function keptOverviewRef(number: number): string {
  checkNumber(number);
  return `refs/lo/kept/pr/${number}`;
}

/**
 * The ref stack `id`'s overview is pushed to: GitHub's number for the stack, or for a stack of
 * branches, its bottom layer's number when its overview was first written.
 */
export function stackOverviewRef(id: number): string {
  checkNumber(id);
  return `refs/lo/stack/${id}`;
}

/** The ref a base repository keeps its copy of a fork's overview of stack `id` on. */
export function keptStackOverviewRef(id: number): string {
  checkNumber(id);
  return `refs/lo/kept/stack/${id}`;
}

/**
 * The REST path of the refs in `repo` that start with `ref`, a ref's full name such as
 * `refs/lo/terms`, which holds it if it's there. GitHub answers a ref that isn't there with a list,
 * empty or of the refs it starts, and an ETag, so a poll that finds nothing changed costs nothing;
 * asking for the ref alone answers a missing one with a `404`, which has no ETag.
 */
export function matchingRefsPath(repo: RepoRef, ref: string): string {
  if (!/^refs\/lo(?:\/[a-z0-9]+)+$/.test(ref)) {
    throw new RangeError(`${JSON.stringify(ref)} isn't a ref Lo reads`);
  }
  return `/repos/${repo.owner}/${repo.name}/git/matching-refs/${ref.slice('refs/'.length)}`;
}

/**
 * The REST path of the refs in `repo` that start with pull request `number`'s overview's ref, as
 * {@link matchingRefsPath} reads it.
 */
export function overviewRefsPath(repo: RepoRef, number: number): string {
  checkNumber(number);
  return matchingRefsPath(repo, overviewRef(number));
}

/**
 * What a ref Lo reads holds, such as pull request `number`'s overview's: nothing, as when there's
 * no overview; a commit, the overview; or another kind of object (a tag, a tree or a blob), which
 * is no overview.
 */
export type OverviewRef =
  { kind: 'none' } | { kind: 'commit'; sha: string } | { kind: 'other'; type: string; sha: string };

/**
 * GitHub's list of the refs that start with pull request `number`'s overview's ref, read: only
 * the ref itself counts. `refs/lo/pr/8` starts `refs/lo/pr/80`, which is another pull request's.
 */
export function readOverviewRef(number: number): (json: unknown) => OverviewRef {
  return readRef(overviewRef(number));
}

/**
 * GitHub's list of the refs that start with `wanted`, a ref's full name, read: only the ref itself
 * counts. `refs/lo/terms` starts `refs/lo/terms2`, which is another.
 */
export function readRef(wanted: string): (json: unknown) => OverviewRef {
  return (json) => {
    if (!Array.isArray(json)) throw unexpected("the refs aren't a list");
    for (const [index, item] of json.entries()) {
      const ref = new Fields(item, `refs[${index}]`);
      if (ref.text('ref') !== wanted) continue;
      const object = ref.fields('object');
      const sha = objectId(object.text('sha'));
      const type = object.text('type');
      return type === 'commit' ? { kind: 'commit', sha } : { kind: 'other', type, sha };
    }
    return { kind: 'none' };
  };
}

/** The longest wait between reads GitHub's `x-poll-interval` is taken to ask for, in seconds. */
export const MAX_POLL_INTERVAL = MAX_RETRY_AFTER;

/**
 * An answer about an overview's ref: unchanged, or what it holds and its ETag; and the seconds
 * GitHub's `x-poll-interval` asks Lo to wait before asking again, up to {@link MAX_POLL_INTERVAL},
 * if it sent one. GitHub sends it with a new answer, not with a `304`.
 */
export type OverviewRefAnswer = Conditional<OverviewRef> & { pollInterval: number | undefined };

/** The seconds `x-poll-interval` asks for: a whole number of them, up to {@link MAX_POLL_INTERVAL}. */
export function pollInterval(header: string | undefined): number | undefined {
  if (header === undefined || !/^\s*\d{1,9}\s*$/.test(header)) return undefined;
  const seconds = Number(header);
  return seconds > 0 ? Math.min(seconds, MAX_POLL_INTERVAL) : undefined;
}

/**
 * Reads what pull request `number`'s overview's ref holds in `repo`, sending `etag`, the ETag of
 * the last answer, if there's one: GitHub answers `notModified`, free, when nothing changed.
 */
export function watchOverviewRef(
  client: GithubClient,
  repo: RepoRef,
  number: number,
  etag: string | undefined,
): Promise<OverviewRefAnswer> {
  checkNumber(number);
  return watchRef(client, repo, overviewRef(number), etag);
}

/**
 * Reads what `ref`, a ref's full name under `refs/lo/`, holds in `repo`, sending `etag`, the ETag
 * of the last answer, if there's one: GitHub answers `notModified`, free, when nothing changed.
 */
export function watchRef(
  client: GithubClient,
  repo: RepoRef,
  ref: string,
  etag: string | undefined,
): Promise<OverviewRefAnswer> {
  const path = matchingRefsPath(repo, ref);
  const condition = etag === undefined ? undefined : { ifNoneMatch: etag };
  return client.send('GET', path, { condition }).then((response) => {
    const asked = pollInterval(response.header('x-poll-interval'));
    if (response.status === 304) return { notModified: true, pollInterval: asked };
    return {
      notModified: false,
      value: response.json(readRef(ref)),
      etag: response.etag,
      pollInterval: asked,
    };
  });
}

/**
 * The REST path of every overview's ref in `repo`: the refs under `refs/lo/pr/`. GitHub lists them
 * all in one answer, with an ETag.
 */
export function repoOverviewRefsPath(repo: RepoRef): string {
  return `/repos/${repo.owner}/${repo.name}/git/matching-refs/lo/pr/`;
}

/** The pull requests in a repository that have an overview. */
export interface OverviewRefNumbers {
  /** Their numbers, lowest first. */
  numbers: number[];
  /** The answer's ETag, which the next read sends. */
  etag: string | undefined;
}

/**
 * GitHub's list of the refs under `refs/lo/pr/`, read: the numbers of the pull requests whose own
 * overview's ref, named exactly as {@link overviewRef} names it, holds a commit. Any other ref
 * there, such as `refs/lo/pr/80/old` or `refs/lo/pr/080`, is no pull request's, and a ref that
 * holds a tag, a tree or a blob holds no overview.
 */
export function readOverviewRefNumbers(json: unknown): number[] {
  return [...readOverviewRefCommits(json).keys()].toSorted((a, b) => a - b);
}

/**
 * GitHub's list of the refs under `refs/lo/pr/`, read as {@link readOverviewRefNumbers} reads it:
 * the commit each of those pull requests' overview's ref holds, by its number.
 */
export function readOverviewRefCommits(json: unknown): Map<number, string> {
  if (!Array.isArray(json)) throw unexpected("the refs aren't a list");
  const commits = new Map<number, string>();
  for (const [index, item] of json.entries()) {
    const ref = new Fields(item, `refs[${index}]`);
    const number = overviewNumber(ref.text('ref'));
    if (number === undefined) continue;
    const object = ref.fields('object');
    const sha = objectId(object.text('sha'));
    if (object.text('type') === 'commit') commits.set(number, sha);
  }
  return commits;
}

/** The pull request whose overview's ref is `ref`, if it's exactly one's. */
function overviewNumber(ref: string): number | undefined {
  const digits = /^refs\/lo\/pr\/([1-9]\d*)$/.exec(ref)?.[1];
  if (digits === undefined) return undefined;
  const number = Number(digits);
  return Number.isSafeInteger(number) && overviewRef(number) === ref ? number : undefined;
}

/**
 * The pull requests in `repo` that have an overview, from one read of every overview's ref there,
 * sending the ETag of `known`, the list read before, if there's one: an unchanged answer is `known`
 * again, for free. A repository without overviews lists none; one the account can't see is
 * GitHub's `404`, thrown as `notFound`.
 */
export async function overviewRefNumbers(
  client: GithubClient,
  repo: RepoRef,
  known: OverviewRefNumbers | undefined,
): Promise<OverviewRefNumbers> {
  const etag = known?.etag;
  const response = await client.send('GET', repoOverviewRefsPath(repo), {
    condition: etag === undefined ? undefined : { ifNoneMatch: etag },
  });
  if (response.status === 304) {
    if (known?.etag === undefined) {
      throw new GithubError({
        kind: 'inconsistent',
        message: `GitHub said ${repo.toString()}'s overviews hadn't changed, but Lo never read them`,
      });
    }
    return structuredClone(known);
  }
  return { numbers: response.json(readOverviewRefNumbers), etag: response.etag };
}

/** The commit each overview's ref in a repository holds. */
export interface OverviewRefCommits {
  /** The commits, by the number of the pull request whose overview each is. */
  commits: Map<number, string>;
  /** The answer's ETag, which the next read sends. */
  etag: string | undefined;
}

/**
 * The commit each overview's ref in `repo` holds, from one read of every overview's ref there, as
 * {@link overviewRefNumbers} reads them, sending the ETag of `known`, the list read before: an
 * unchanged answer is `known` again, for free.
 */
export async function overviewRefCommits(
  client: GithubClient,
  repo: RepoRef,
  known: OverviewRefCommits | undefined,
): Promise<OverviewRefCommits> {
  const etag = known?.etag;
  const response = await client.send('GET', repoOverviewRefsPath(repo), {
    condition: etag === undefined ? undefined : { ifNoneMatch: etag },
  });
  if (response.status === 304) {
    if (known?.etag === undefined) {
      throw new GithubError({
        kind: 'inconsistent',
        message: `GitHub said ${repo.toString()}'s overviews hadn't changed, but Lo never read them`,
      });
    }
    return { commits: new Map(known.commits), etag: known.etag };
  }
  return { commits: response.json(readOverviewRefCommits), etag: response.etag };
}

/** A commit, as an overview's byline and its files need it. */
export interface CommitSummary {
  sha: string;
  /** Its tree's ID. */
  tree: string;
  /** Its author's login, when GitHub maps the author's address to an account. */
  login: string | undefined;
  /** Its author's name, as git records it. */
  name: string;
  /** When it was committed, in milliseconds since the Unix epoch. */
  committedAt: number;
}

/** The REST path of commit `sha` in `repo`. */
export function commitPath(repo: RepoRef, sha: string): string {
  return `/repos/${repo.owner}/${repo.name}/commits/${objectId(sha)}`;
}

/** GitHub's answer for a commit, read. */
export function readCommitSummary(json: unknown): CommitSummary {
  const answer = new Fields(json, 'commit');
  const commit = answer.fields('commit');
  const committed = Date.parse(commit.fields('committer').text('date'));
  if (!Number.isFinite(committed)) throw unexpected("the commit's date isn't a date");
  return {
    sha: objectId(answer.text('sha')),
    tree: objectId(commit.fields('tree').text('sha')),
    login: answer.maybeFields('author')?.maybeText('login'),
    name: commit.fields('author').text('name'),
    committedAt: committed,
  };
}

/** Commit `sha` in `repo`. */
export function commitSummary(
  client: GithubClient,
  repo: RepoRef,
  sha: string,
): Promise<CommitSummary> {
  return client.get(commitPath(repo, sha), readCommitSummary);
}

/** The REST path of blob `sha` in `repo`. */
export function blobPath(repo: RepoRef, sha: string): string {
  return `/repos/${repo.owner}/${repo.name}/git/blobs/${objectId(sha)}`;
}

/** The media type that asks for a blob's bytes as they are, rather than in JSON as base64. */
export const RAW = 'application/vnd.github.raw+json';

/**
 * The bytes of blob `sha` in `repo`, as they are. They're GitHub's word for what the ID names:
 * whoever keeps them checks them against it.
 */
export async function blobBytes(
  client: GithubClient,
  repo: RepoRef,
  sha: string,
): Promise<Uint8Array> {
  const response = await client.send('GET', blobPath(repo, sha), { accept: RAW });
  if (response.status !== 200) {
    throw unexpected(`GitHub answered a blob's bytes with ${response.status}`);
  }
  return response.body;
}

/** The REST path of the file at `path` in commit `sha` of `repo`. */
export function filePath(repo: RepoRef, sha: string, path: string): string {
  const named = path.split('/').map(encodeURIComponent).join('/');
  return `/repos/${repo.owner}/${repo.name}/contents/${named}?ref=${objectId(sha)}`;
}

/**
 * The bytes of the file at `path` in commit `sha` of `repo`, for asking before the commit's tree
 * has named the file's ID: whoever keeps them checks them against that. `undefined` for what GitHub
 * gives no bytes of: a folder, a submodule, or a file over 1 MB, so nothing large comes unasked.
 */
export async function fileBytes(
  client: GithubClient,
  repo: RepoRef,
  sha: string,
  path: string,
): Promise<Uint8Array | undefined> {
  return client.get(filePath(repo, sha, path), (json) => {
    // A folder's answer is the list of what's in it.
    if (Array.isArray(json)) return undefined;
    const file = new Fields(json, 'file');
    if (file.maybeText('encoding') !== 'base64') return undefined;
    // GitHub breaks it into lines.
    return base64Decode(file.text('content').replaceAll(/\s/g, ''));
  });
}

/** The most of the overview workflow's file Lo reads, in bytes: far more than it has. */
export const WORKFLOW_LIMIT = 64 * 1024;

/**
 * What a repository's default branch has where its overview workflow goes: nothing; a file, with its
 * `text`; or something Lo reads nothing of: a folder, a link, or a file past
 * {@link WORKFLOW_LIMIT}.
 */
export type WorkflowFile = { kind: 'none' } | { kind: 'file'; text: string } | { kind: 'other' };

/** The REST path of the overview workflow's file on `repo`'s default branch. */
export function workflowPath(repo: RepoRef): string {
  return `/repos/${repo.owner}/${repo.name}/contents/.github/workflows/lo-overview.yml`;
}

/** GitHub's answer for that file, read. A folder's is a list. */
export function readWorkflowFile(json: unknown): WorkflowFile {
  if (Array.isArray(json)) return { kind: 'other' };
  const file = new Fields(json, 'file');
  if (file.text('type') !== 'file' || file.integer('size') > WORKFLOW_LIMIT) {
    return { kind: 'other' };
  }
  // Its base64 comes in lines.
  const bytes = base64Decode(file.text('content').replace(/\s/g, ''));
  if (!bytes) throw unexpected("the file isn't in base64");
  return { kind: 'file', text: new TextDecoder().decode(bytes) };
}

/** The overview workflow's file on `repo`'s default branch, for an account that can read it. */
export async function workflowFile(client: GithubClient, repo: RepoRef): Promise<WorkflowFile> {
  try {
    return await client.get(workflowPath(repo), readWorkflowFile);
  } catch (error) {
    if (error instanceof GithubError && error.detail.kind === 'notFound') return { kind: 'none' };
    throw error;
  }
}

/** `sha`, if it's an object's ID as GitHub writes one: 40 hex digits, or 64. */
function objectId(sha: string): string {
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha)) {
    throw unexpected(`${JSON.stringify(sha.slice(0, 80))} isn't an object's ID`);
  }
  return sha;
}

function checkNumber(number: number): void {
  if (!Number.isSafeInteger(number) || number < 1) {
    throw new RangeError(`${number} isn't a pull request's or a stack's number`);
  }
}

function unexpected(message: string): GithubError {
  return new GithubError({ kind: 'decode', message });
}
