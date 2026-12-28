/**
 * What the workflow asks GitHub's REST API, with its token: when it last went through, the pull
 * requests updated since, each one's repositories and whether it's open, closed or merged, and the
 * account a commit's author maps to. Every answer is read for only the fields used, each checked for
 * its shape, so an answer of any other shape is a failure, never a guess.
 */

/** GitHub couldn't be asked, or answered with a failure, and why, in words. */
export class GitHubError extends Error {
  override name = 'GitHubError';
}

/** A repository, by its id, which never changes, and its name, `owner/repo`. */
export interface Repository {
  id: number;
  name: string;
}

/** What the workflow needs of a pull request. */
export interface PullRequest {
  number: number;
  /** The repository it merges into. */
  base: Repository;
  /** The repository its branch is in: the base's, a fork, or undefined once the fork is deleted. */
  head: Repository | undefined;
  /** Whether it's open, drafts too, closed without merging, or merged. */
  state: 'open' | 'closed' | 'merged';
  /** When it merged, as GitHub writes a time: `2026-11-27T10:30:00Z`. */
  mergedAt: string | undefined;
  /** When it was closed, merged or not, written the same. */
  closedAt: string | undefined;
  /** The login of the account that opened it, if GitHub says. */
  author: string | undefined;
}

/** What the workflow asks GitHub. */
export interface GitHub {
  /** The pull request `number` of `repo`, or undefined when there's none. */
  pull(repo: string, number: number): Promise<PullRequest | undefined>;
  /** `repo`'s pull requests updated at `since` or later, the last updated first, `most` at most. */
  updated(repo: string, since: Date, most: number): Promise<PullRequest[]>;
  /**
   * When the newest run of `repo`'s workflow `file` that a push to `branch` started, and that went
   * through, began, or undefined when there's none.
   */
  lastRun(repo: string, file: string, branch: string): Promise<Date | undefined>;
  /**
   * The login of the account GitHub maps the author of `repo`'s commit `id` to, or undefined when
   * it maps it to none, or has no such commit.
   */
  commitLogin(repo: string, id: string): Promise<string | undefined>;
}

/** A repository's name, `owner/repo`, as GitHub allows them, a managed user's `_` included. */
const REPOSITORY = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

/** Whether `name` is a repository's name, `owner/repo`, and not one git treats as a path. */
export function isRepositoryName(name: string): boolean {
  if (!REPOSITORY.test(name)) return false;
  const repo = name.slice(name.indexOf('/') + 1);
  return repo !== '.' && repo !== '..' && !repo.endsWith('.git');
}

/**
 * A GitHub login: letters, digits and hyphens, not starting with a hyphen, at most 39 in all, and
 * `[bot]` after an app's. The store holds no other.
 */
const LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}(?:\[bot\])?$/;

/** How many pull requests GitHub lists in one answer, the most it does. */
export const PAGE = 100;

/** The most of an answer read: more than {@link PAGE} pull requests with the longest text hold. */
const ANSWER_LIMIT = 64 * 1024 * 1024;

/** How long one request may take, in milliseconds. */
const TIMEOUT = 30_000;

/**
 * GitHub's REST API at `api`, such as `https://api.github.com`, asked with `token`, through `fetch`.
 * A request that fails on the way, or that GitHub answers with a server error, is asked once more.
 */
export function gitHubApi(
  api: string,
  token: string,
  fetcher: typeof fetch = fetch,
  pause: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
): GitHub {
  const base = api.replace(/\/+$/, '');

  /** The answer to `GET path`, or undefined for `404` and `422`. */
  const get = async (path: string): Promise<unknown> => {
    let failure: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) await pause(2_000);
      let response: Response;
      try {
        response = await fetcher(`${base}${path}`, {
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'User-Agent': 'withlo-overview',
            'X-GitHub-Api-Version': '2022-11-28',
          },
          redirect: 'error',
          signal: AbortSignal.timeout(TIMEOUT),
        });
      } catch (error) {
        failure = new GitHubError(`GitHub couldn't be reached: ${messageOf(error)}`);
        continue;
      }
      const text = await bounded(response);
      if (response.status === 404 || response.status === 422) return undefined;
      if (response.status >= 500) {
        failure = new GitHubError(`GitHub answered ${response.status}${said(text)}`);
        continue;
      }
      if (!response.ok) throw new GitHubError(`GitHub answered ${response.status}${said(text)}`);
      try {
        return JSON.parse(text);
      } catch {
        throw new GitHubError("GitHub's answer isn't JSON.");
      }
    }
    throw failure;
  };

  return {
    async pull(repo, number) {
      const answer = await get(`/repos/${repoPath(repo)}/pulls/${number}`);
      if (answer === undefined) return undefined;
      return pullOf(answer, number);
    },
    async updated(repo, since, most) {
      const found = new Map<number, PullRequest>();
      const query = `state=all&sort=updated&direction=desc&per_page=${PAGE}`;
      for (let page = 1; ; page++) {
        const answer = await get(`/repos/${repoPath(repo)}/pulls?${query}&page=${page}`);
        if (!Array.isArray(answer)) {
          throw new GitHubError("GitHub's answer isn't a list of pull requests.");
        }
        for (const each of answer) {
          const { number, at } = listedAt(each);
          if (at < since) return [...found.values()];
          // One updated as they're listed can come again, further down.
          if (!found.has(number)) found.set(number, pullOf(whole(each), number));
          if (found.size >= most) return [...found.values()];
        }
        if (answer.length < PAGE) return [...found.values()];
      }
    },
    async lastRun(repo, file, branch) {
      const query = `event=push&status=success&per_page=1&branch=${encodeURIComponent(branch)}`;
      const path = `/repos/${repoPath(repo)}/actions/workflows/${encodeURIComponent(file)}/runs`;
      const answer = await get(`${path}?${query}`);
      const runs = isRecord(answer) ? answer['workflow_runs'] : undefined;
      if (!Array.isArray(runs)) throw new GitHubError("GitHub's answer isn't a list of runs.");
      const [last] = runs;
      if (last === undefined) return undefined;
      const at = isRecord(last) ? timeOf(last['created_at']) : undefined;
      if (at === undefined) throw new GitHubError("GitHub's answer doesn't say when a run began.");
      return new Date(at);
    },
    async commitLogin(repo, id) {
      if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(id))
        throw new GitHubError(`${id} isn't a commit.`);
      const answer = await get(`/repos/${repoPath(repo)}/commits/${id}`);
      if (!isRecord(answer)) return undefined;
      const author = answer['author'];
      if (!isRecord(author)) return undefined;
      const login = author['login'];
      return typeof login === 'string' && LOGIN.test(login) ? login : undefined;
    },
  };
}

/** `repo`, `owner/repo`, for a path. Throws for anything else, so nothing else reaches the URL. */
function repoPath(repo: string): string {
  if (!isRepositoryName(repo)) throw new GitHubError(`${JSON.stringify(repo)} isn't a repository.`);
  return repo;
}

/** The pull request in `answer`, which GitHub gave for `number`. Throws if it isn't one. */
function pullOf(answer: unknown, number: number): PullRequest {
  if (!isRecord(answer) || answer['number'] !== number) {
    throw new GitHubError(`GitHub's answer isn't pull request #${number}.`);
  }
  const base = isRecord(answer['base']) ? repositoryOf(answer['base']['repo']) : undefined;
  if (!base) throw new GitHubError(`GitHub's answer doesn't name #${number}'s base repository.`);
  const headRecord = isRecord(answer['head']) ? answer['head'] : undefined;
  // A deleted fork's pull request has no head repository.
  const head =
    headRecord && headRecord['repo'] !== null ? repositoryOf(headRecord['repo']) : undefined;
  if (headRecord && headRecord['repo'] !== null && !head) {
    throw new GitHubError(`GitHub's answer doesn't name #${number}'s head repository.`);
  }
  const user = isRecord(answer['user']) ? answer['user']['login'] : undefined;
  const author = typeof user === 'string' && LOGIN.test(user) ? user : undefined;
  const state = stateOf(answer, number);
  const mergedAt = timeOf(answer['merged_at']);
  return { number, base, head, state, mergedAt, closedAt: timeOf(answer['closed_at']), author };
}

/** `value` when it's a time as GitHub writes one, such as `2026-11-27T10:30:00Z`. */
function timeOf(value: unknown): string | undefined {
  return typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value)
    ? value
    : undefined;
}

/** The number of the pull request `value` is, in a list of them, and when it was last updated. */
function listedAt(value: unknown): { number: number; at: Date } {
  const number = isRecord(value) ? value['number'] : undefined;
  const at = isRecord(value) ? timeOf(value['updated_at']) : undefined;
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1 || !at) {
    throw new GitHubError("GitHub's list holds something other than a pull request.");
  }
  return { number, at: new Date(at) };
}

/**
 * `value`, a pull request in a list of them, with whether it merged, which a list says only by when
 * it did.
 */
function whole(value: unknown): unknown {
  if (!isRecord(value)) return value;
  const at = value['merged_at'];
  return { ...value, merged: at === null ? false : typeof at === 'string' ? true : undefined };
}

/**
 * Whether the pull request `answer` is of, #`number`, is open, closed or merged. Throws when the
 * answer's fields don't agree on one: what waits for a pull request is dropped once it's closed, so
 * one that merged is never taken for closed.
 */
function stateOf(answer: Record<string, unknown>, number: number): PullRequest['state'] {
  const { state, merged, merged_at: at } = answer;
  if (state === 'open' && merged === false && at === null) return 'open';
  if (state === 'closed' && merged === false && at === null) return 'closed';
  if (state === 'closed' && merged === true) return 'merged';
  throw new GitHubError(
    `GitHub's answer doesn't say whether #${number} is open, closed or merged.`,
  );
}

function repositoryOf(value: unknown): Repository | undefined {
  if (!isRecord(value)) return undefined;
  const id = value['id'];
  const name = value['full_name'];
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) return undefined;
  if (typeof name !== 'string' || !isRepositoryName(name)) return undefined;
  return { id, name };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The text of `response`, at most {@link ANSWER_LIMIT} bytes of it. Throws past it. */
async function bounded(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > ANSWER_LIMIT) {
      await reader.cancel();
      throw new GitHubError('GitHub answered with more than the workflow reads.');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** GitHub's own message in `text`, its answer, as a sentence's end. */
function said(text: string): string {
  try {
    const answer: unknown = JSON.parse(text);
    if (isRecord(answer) && typeof answer['message'] === 'string') {
      return `: ${plain(answer['message'])}.`;
    }
  } catch {
    // Not JSON: nothing of it is said.
  }
  return '.';
}

/** `text` on one line, with nothing that moves or hides text, cut to a few dozen characters. */
export function plain(text: string): string {
  const flat = text.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]+/gu, ' ').trim();
  let kept = '';
  let count = 0;
  for (const char of flat) {
    if (count === 200) return `${kept}…`;
    kept += char;
    count += 1;
  }
  return kept;
}

function messageOf(error: unknown): string {
  return plain(error instanceof Error ? error.message : String(error));
}
