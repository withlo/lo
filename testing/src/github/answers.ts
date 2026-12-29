/** What a made GitHub says of its pull requests, over GraphQL and REST. */

import { git, gitBytes } from '../git/index.ts';
import type { MadeComment, MadeFile, MadePull, MadeThread } from './pulls.ts';
import { type Made, page } from './schema.ts';

/** What a made GitHub holds. */
export interface Holdings {
  /** The login of the account that's signed in. */
  readonly viewer: string;
  readonly pulls: readonly MadePull[];
  /** The folder that holds each repository's git folder, as `<owner>/<name>.git`. */
  readonly remote: string;
}

const user = (login: string): Made => ({ __typename: 'User', login });

/** What a commit's node ID starts with, before its SHA. */
const COMMIT_ID = 'C_';

const oidOf = (oid: string): Made => ({ __typename: 'Commit', id: `${COMMIT_ID}${oid}`, oid });

/** GitHub's names of owners and repositories don't mind their case. */
const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** Finds a pull request, or nothing. */
export function pullIn(
  { pulls }: Holdings,
  owner: string,
  repo: string,
  number: number,
): MadePull | undefined {
  return pulls.find(
    (each) => each.number === number && sameName(each.repo, repo) && sameName(each.owner, owner),
  );
}

export function nodeId(pull: MadePull): string {
  return `PR_${pull.owner}_${pull.repo}_${pull.number}`;
}

function repositoryId({ owner, repo }: MadePull): string {
  return `R_${owner}_${repo}`;
}

export function pageOf(pull: MadePull): string {
  return `https://github.com/${pull.owner}/${pull.repo}/pull/${pull.number}`;
}

/** What GraphQL's queries read, from the top. */
export function graphqlRoot(holdings: Holdings): Made {
  return {
    viewer: user(holdings.viewer),
    rateLimit: { cost: 1, limit: 5000, remaining: 4900, used: 100, resetAt: inAnHour() },
    repository: ({ owner, name }: { owner: string; name: string }) =>
      repositoryAnswer(holdings, owner, name),
    nodes: ({ ids }: { ids: readonly string[] }) =>
      ids.map((id) => {
        const pull = holdings.pulls.find((each) => nodeId(each) === id);
        if (pull) return pullAnswer(holdings, pull);
        return id.startsWith(COMMIT_ID)
          ? commitHeldAnswer(holdings, id.slice(COMMIT_ID.length))
          : renderedAnswer(holdings, id);
      }),
    markFileAsViewed: ({ input }: { input: { pullRequestId: string; path: string } }) =>
      viewedAnswer(holdings, input, true),
    unmarkFileAsViewed: ({ input }: { input: { pullRequestId: string; path: string } }) =>
      viewedAnswer(holdings, input, false),
  };
}

/** A commit, with the pull requests that hold it. */
function commitHeldAnswer(holdings: Holdings, oid: string): Made {
  const holding = holdings.pulls.filter(({ commits }) => commits.some((each) => each.oid === oid));
  return {
    ...oidOf(oid),
    associatedPullRequests: (asked: object) =>
      page(
        holding.map((each) => pullAnswer(holdings, each)),
        asked,
      ),
  };
}

/** A made body is plain text, which GitHub draws as one paragraph. */
const drawn = (body: string): string =>
  `<p dir="auto">${body.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</p>`;

/** A comment, on a pull request or in one of its threads, by its ID, as GitHub draws it. */
function renderedAnswer({ pulls }: Holdings, id: string): Made | null {
  for (const { comments, threads } of pulls) {
    const comment = comments.find((each) => each.id === id);
    if (comment) return { __typename: 'IssueComment', id, bodyHTML: drawn(comment.body) };
    for (const { comments: replies } of threads) {
      const reply = replies.find((each) => each.id === id);
      if (reply) return { __typename: 'PullRequestReviewComment', id, bodyHTML: drawn(reply.body) };
    }
  }
  return null;
}

function viewedAnswer(
  holdings: Holdings,
  input: { pullRequestId: string; path: string },
  viewed: boolean,
): Made {
  const pull = holdings.pulls.find((each) => nodeId(each) === input.pullRequestId);
  if (!pull) throw new Error(`There's no pull request ${input.pullRequestId}.`);
  if (viewed) pull.viewed.add(input.path);
  else pull.viewed.delete(input.path);
  return { pullRequest: pullAnswer(holdings, pull) };
}

/** When a rate limit's window ends, a while from now, as the next one always is. */
export function inAnHour(): string {
  return new Date(Date.now() + 3_600_000).toISOString();
}

/** Which of a repository's pull requests a query asks for. */
interface PullsAsked {
  readonly states?: string[] | null;
  readonly baseRefName?: string | null;
  readonly headRefName?: string | null;
  readonly first?: number;
  readonly after?: string;
}

function repositoryAnswer(holdings: Holdings, owner: string, name: string): Made | null {
  const pulls = holdings.pulls.filter(
    (each) =>
      each.owner.toLowerCase() === owner.toLowerCase() &&
      each.repo.toLowerCase() === name.toLowerCase(),
  );
  const [first] = pulls;
  if (!first) return null;
  return {
    __typename: 'Repository',
    id: repositoryId(first),
    name: first.repo,
    nameWithOwner: `${first.owner}/${first.repo}`,
    owner: user(first.owner),
    viewerPermission: 'WRITE',
    mergeCommitAllowed: true,
    squashMergeAllowed: true,
    rebaseMergeAllowed: true,
    viewerDefaultMergeMethod: 'SQUASH',
    squashMergeCommitTitle: 'PR_TITLE',
    squashMergeCommitMessage: 'PR_BODY',
    defaultBranchRef: { name: first.base.branch, target: oidOf(first.base.oid) },
    pullRequest: ({ number }: { number: number }) => {
      const pull = pullIn(holdings, owner, name, number);
      return pull ? pullAnswer(holdings, pull) : null;
    },
    pullRequests: ({ states, baseRefName, headRefName, ...asked }: PullsAsked) =>
      page(
        pulls
          .filter(
            ({ base, head }) =>
              (!states || states.includes('OPEN')) &&
              (baseRefName ?? base.branch) === base.branch &&
              (headRefName ?? head.branch) === head.branch,
          )
          .toSorted((a, b) => b.number - a.number)
          .map((each) => pullAnswer(holdings, each)),
        asked,
      ),
  };
}

function pullAnswer(holdings: Holdings, pull: MadePull): Made {
  const { files, threads, comments, commits } = pull;
  const checks = { state: 'SUCCESS' };
  const items = timelineOf(pull);
  return {
    __typename: 'PullRequest',
    id: nodeId(pull),
    number: pull.number,
    title: pull.title,
    url: pageOf(pull),
    state: 'OPEN',
    isDraft: false,
    author: user(pull.author),
    body: pull.body,
    bodyHTML: drawn(pull.body),
    createdAt: pull.createdAt,
    updatedAt: pull.updatedAt,
    baseRefName: pull.base.branch,
    baseRefOid: pull.base.oid,
    baseRef: { name: pull.base.branch, target: oidOf(pull.base.oid) },
    headRefName: pull.head.branch,
    headRefOid: pull.head.oid,
    headRef: { name: pull.head.branch, target: oidOf(pull.head.oid) },
    isCrossRepository: false,
    repository: { id: repositoryId(pull) },
    headRepository: {
      nameWithOwner: `${pull.owner}/${pull.repo}`,
      name: pull.repo,
      owner: user(pull.owner),
    },
    headRepositoryOwner: user(pull.owner),
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'CLEAN',
    reviewDecision: 'REVIEW_REQUIRED',
    statusCheckRollup: checks,
    changedFiles: files.length,
    files: (asked: object) =>
      page(
        files.map(({ path }) => ({
          path,
          viewerViewedState: pull.viewed.has(path) ? 'VIEWED' : 'UNVIEWED',
        })),
        asked,
      ),
    labels: (asked: object) => page(pull.labels, asked),
    commits: (asked: object) =>
      page(
        commits.map((each) => ({
          commit: { ...oidOf(each.oid), messageHeadline: each.headline, statusCheckRollup: checks },
        })),
        asked,
      ),
    comments: (asked: object) =>
      page(
        comments.map((each) => commentAnswer(pull, each)),
        asked,
      ),
    reviews: () => page([]),
    reviewThreads: (asked: object) =>
      page(
        threads.map((each) => threadAnswer(pull, each)),
        asked,
      ),
    timelineItems: ({ itemTypes, ...asked }: { itemTypes?: string[] }) => {
      const kinds = itemTypes && new Set(itemTypes.map(typeNamed));
      const shown = kinds ? items.filter(({ __typename: type }) => kinds.has(String(type))) : items;
      return { ...page(shown, asked), filteredCount: shown.length, updatedAt: pull.updatedAt };
    },
  };
}

/** The type a timeline item kind names: `ISSUE_COMMENT` is `IssueComment`. */
function typeNamed(kind: string): string {
  return kind
    .split('_')
    .map((word) => word[0]! + word.slice(1).toLowerCase())
    .join('');
}

const madeAt = (each: Made): string => String(each.createdAt);

/** A pull request's commits and comments, oldest first. */
function timelineOf(pull: MadePull): Made[] {
  return [
    ...pull.commits.map((each) => ({
      __typename: 'PullRequestCommit',
      createdAt: each.committedDate,
      commit: {
        ...oidOf(each.oid),
        messageHeadline: each.headline,
        committedDate: each.committedDate,
        author: { name: each.author, user: user(each.author) },
        statusCheckRollup: { state: 'SUCCESS' },
      },
    })),
    ...pull.comments.map((each) => commentAnswer(pull, each)),
  ].toSorted((a: Made, b: Made) => madeAt(a).localeCompare(madeAt(b)));
}

function commentAnswer(pull: MadePull, comment: MadeComment): Made {
  return {
    __typename: 'IssueComment',
    id: comment.id,
    author: user(comment.author),
    body: comment.body,
    createdAt: comment.createdAt,
    url: `${pageOf(pull)}#issuecomment-${comment.id}`,
  };
}

function threadAnswer(pull: MadePull, thread: MadeThread): Made {
  const line = thread.line ?? null;
  return {
    id: thread.id,
    path: thread.path,
    subjectType: thread.line === undefined ? 'FILE' : 'LINE',
    diffSide: thread.side,
    line: thread.outdated ? null : line,
    originalLine: line,
    isOutdated: thread.outdated ?? false,
    isResolved: thread.resolved ?? false,
    viewerCanReply: true,
    viewerCanResolve: true,
    comments: (asked: object) =>
      page(
        thread.comments.map((each) => ({
          id: each.id,
          author: user(each.author),
          body: each.body,
          state: 'SUBMITTED',
          createdAt: each.createdAt,
          url: `${pageOf(pull)}#discussion_r${each.id}`,
          commit: oidOf(pull.head.oid),
          originalCommit: oidOf(pull.head.oid),
          pullRequestReview: { id: `PRR_${each.id}` },
        })),
        asked,
      ),
  };
}

/** What a REST read gets: its JSON, and the headers a kind of read has of its own. */
export interface RestAnswer {
  readonly json: unknown;
  readonly headers?: Readonly<Record<string, string>> | undefined;
}

/** The repository's git folder. */
export function folderOf(holdings: Holdings, owner: string, repo: string): string {
  return `${holdings.remote}/${owner}/${repo}.git`;
}

/** How often GitHub asks for a ref to be read, at most, in seconds. */
const REF_INTERVAL = '300';

/** Orders pull requests by when they last changed, the latest first. */
function lastChanged(a: MadePull, b: MadePull): number {
  return b.updatedAt.localeCompare(a.updatedAt);
}

/** Answers a REST read of `path`, or nothing for one the made GitHub doesn't know. */
export function restAnswer(
  holdings: Holdings,
  path: string,
  query: URLSearchParams,
): RestAnswer | undefined {
  if (path === '/user') {
    return {
      json: { login: holdings.viewer, id: 1, node_id: 'U_1', avatar_url: '', type: 'User' },
      headers: { 'x-oauth-scopes': 'read:org, repo, workflow' },
    };
  }
  const [, owner = '', repo = '', rest = ''] =
    /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(path) ?? [];
  const pulls = holdings.pulls.filter((each) => each.owner === owner && each.repo === repo);
  if (pulls.length === 0) return undefined;
  const folder = folderOf(holdings, owner, repo);

  if (rest === '') return { json: repositoryView(pulls[0]!) };
  if (rest === '/pulls') {
    const newest =
      query.get('sort') === 'updated' ? pulls.toSorted(lastChanged) : pulls.toReversed();
    return listed(newest, path, query, pullView);
  }
  if (rest.startsWith('/rules/branches/') || rest === '/activity') return { json: [] };

  const [, number, files] = /^\/pulls\/(\d+)(\/files)?$/.exec(rest) ?? [];
  if (number !== undefined) {
    const pull = pullIn(holdings, owner, repo, Number(number));
    if (!pull) return undefined;
    return files === undefined
      ? { json: pullView(pull) }
      : listed(pull.files, path, query, (file) => fileView(pull, file));
  }
  const [, refs] = /^\/git\/matching-refs\/(.+)$/.exec(rest) ?? [];
  if (refs !== undefined) {
    return { json: refsAnswer(folder, refs), headers: { 'x-poll-interval': REF_INTERVAL } };
  }
  const [, tree] = /^\/git\/trees\/([0-9a-f]{40})$/.exec(rest) ?? [];
  if (tree !== undefined) return { json: treeAnswer(folder, tree, query.has('recursive')) };
  const [, blob] = /^\/git\/blobs\/([0-9a-f]{40})$/.exec(rest) ?? [];
  if (blob !== undefined) {
    const bytes = gitBytes(folder, ['cat-file', 'blob', blob]);
    return {
      json: {
        sha: blob,
        size: bytes.length,
        encoding: 'base64',
        content: bytes.toString('base64'),
      },
    };
  }
  const [, commit] = /^\/commits\/([0-9a-f]{40})$/.exec(rest) ?? [];
  if (commit !== undefined) return { json: commitAnswer(folder, commit, holdings.viewer) };
  return undefined;
}

function repositoryView(pull: MadePull): Made {
  const { owner, repo, base } = pull;
  return {
    id: 1,
    node_id: repositoryId(pull),
    name: repo,
    full_name: `${owner}/${repo}`,
    private: false,
    owner: { login: owner, id: 1, type: 'Organization' },
    clone_url: `https://github.com/${owner}/${repo}.git`,
    default_branch: base.branch,
    permissions: { admin: false, maintain: false, push: true, triage: true, pull: true },
  };
}

function pullView(pull: MadePull): Made {
  const { owner, repo, base, head } = pull;
  const repository = repositoryView(pull);
  const side = ({ branch, oid }: { branch: string; oid: string }) => ({
    label: `${owner}:${branch}`,
    ref: branch,
    sha: oid,
    user: { login: owner, id: 1 },
    repo: repository,
  });
  return {
    id: pull.number,
    node_id: nodeId(pull),
    url: `https://api.github.com/repos/${owner}/${repo}/pulls/${pull.number}`,
    html_url: pageOf(pull),
    number: pull.number,
    state: 'open',
    locked: false,
    title: pull.title,
    user: { login: pull.author, id: 2, type: 'User' },
    body: pull.body,
    created_at: pull.createdAt,
    updated_at: pull.updatedAt,
    closed_at: null,
    merged_at: null,
    merge_commit_sha: null,
    draft: false,
    head: side(head),
    base: side(base),
    merged: false,
    commits: pull.commits.length,
    changed_files: pull.files.length,
    comments: pull.comments.length,
    review_comments: pull.threads.length,
  };
}

/** A page of `items`, as REST lists them, with the links to the pages around it. */
function listed<T>(
  items: readonly T[],
  path: string,
  query: URLSearchParams,
  view: (item: T) => Made,
): RestAnswer {
  const size = Number(query.get('per_page') ?? 30);
  const at = Number(query.get('page') ?? 1);
  const last = Math.max(1, Math.ceil(items.length / size));
  const link = (to: number, rel: string) => {
    const asked = new URLSearchParams(query);
    asked.set('page', String(to));
    return `<https://api.github.com${path}?${asked.toString()}>; rel="${rel}"`;
  };
  const links = [
    ...(at > 1 ? [link(at - 1, 'prev')] : []),
    ...(at < last ? [link(at + 1, 'next'), link(last, 'last')] : []),
  ];
  return {
    json: items.slice((at - 1) * size, at * size).map(view),
    ...(links.length === 0 ? {} : { headers: { link: links.join(', ') } }),
  };
}

/** A file as GitHub lists it, whose links name the commit it's read at: a deleted one's, the base. */
function fileView({ owner, repo, base, head }: MadePull, file: MadeFile): Made {
  const { oid } = file.status === 'removed' ? base : head;
  const path = file.path.split('/').map(encodeURIComponent).join('/');
  return {
    contents_url: `https://api.github.com/repos/${owner}/${repo}/contents/${path}?ref=${oid}`,
    sha: file.sha,
    filename: file.path,
    status: file.status,
    additions: file.additions,
    deletions: file.deletions,
    changes: file.additions + file.deletions,
    ...(file.previousPath === undefined ? {} : { previous_filename: file.previousPath }),
    ...(file.patch === undefined ? {} : { patch: file.patch }),
  };
}

function refsAnswer(folder: string, matching: string): Made[] {
  return git(folder, 'for-each-ref', '--format=%(refname) %(objecttype) %(objectname)')
    .split('\n')
    .filter((line) => line.startsWith(`refs/${matching}`))
    .map((line) => {
      const [ref, type, sha] = line.split(' ');
      return { ref, object: { type, sha } };
    });
}

/** GitHub lists at most this many entries of a tree. */
const MAX_TREE = 100_000;

function treeAnswer(folder: string, tree: string, recursive: boolean): Made {
  const entries = gitBytes(folder, ['ls-tree', '-z', ...(recursive ? ['-r', '-t'] : []), tree])
    .toString('utf8')
    .split('\0')
    .filter((line) => line !== '');
  return {
    sha: tree,
    truncated: entries.length > MAX_TREE,
    tree: entries.slice(0, MAX_TREE).map((line) => {
      const tab = line.indexOf('\t');
      const [mode, type, sha] = line.slice(0, tab).split(' ');
      return { path: line.slice(tab + 1), mode, type, sha };
    }),
  };
}

function commitAnswer(folder: string, oid: string, login: string): Made {
  const format = '--format=%an%x00%ae%x00%aI%x00%T%x00%P%x00%B';
  const [name, email, date, tree, parents = '', message] = git(
    folder,
    'show',
    '-s',
    format,
    oid,
  ).split('\0');
  return {
    sha: oid,
    commit: {
      author: { name, email, date },
      committer: { name, email, date },
      message,
      tree: { sha: tree },
    },
    author: { login, id: 1 },
    committer: { login, id: 1 },
    parents: parents
      .split(' ')
      .filter(Boolean)
      .map((sha) => ({ sha })),
  };
}
