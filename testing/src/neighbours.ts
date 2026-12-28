/**
 * Answers what Lo asks about the pull requests around one (`StackNeighbours`, who holds their
 * commits, `CommitHolders`, every commit of one, `PullCommits`, the merged ones from a branch,
 * `MergedPullRequests`, and what changed in the repository, over REST) out of the whole lists of open
 * ones a cassette recorded, as GitHub would have when it gave them, and what it asks about some of a
 * stack's layers out of what it recorded of all of them (`testing/README.md`, "The pull requests
 * around one").
 */

import { createHash } from 'node:crypto';

import { isObject, type Interaction, type Json, type RecordedResponse } from './cassette.ts';

type Fields = { [key: string]: Json };

/** A repository's pull requests as one recorded list has them, with where it was recorded. */
interface List {
  readonly at: number;
  readonly repo: string;
  readonly defaultBranch: Json;
  readonly open: Fields[];
  /** Those closed without merging, as far as it says. */
  readonly closed: Fields[];
  readonly headers: RecordedResponse['headers'];
}

/** Which list a repository's walks are answered from, and whether one asked what changed there. */
interface Current {
  readonly list: List;
  readonly polled: boolean;
}

/** The operation the whole lists were recorded as, which Lo no longer sends. */
export const WHOLE_LIST = 'OpenPullRequests';

/** How many branches `StackNeighbours` and `MergedPullRequests` ask about: their aliases. */
const ALIASES = 10;
/** How many of a pull request's commits `StackNeighbours` gives, the latest. */
const COMMITS_GIVEN = 20;
/** How many of the pull requests that hold a commit `CommitHolders` gives at once, the oldest first. */
const HOLDERS_GIVEN = 20;
/** How many of a pull request's first and last commits `PullCommits` gives. */
const COMMITS_LISTED = 100;

/** The fields a GraphQL query's answer has at its root, which tell it from a mutation's. */
const QUERIED = new Set(['rateLimit', 'repository', 'nodes', 'node', 'viewer', 'search', 'user']);

export class RecordedLists {
  readonly #interactions: readonly Interaction[];
  readonly #lists: readonly List[];
  /** Where the writes are, in order. */
  readonly #writes: readonly number[];
  /** The merged pull requests every answer names, by repository and number. */
  readonly #merged = new Map<string, Map<Json, Fields>>();
  /** The merged pull requests found from each branch looked up, by repository and branch. */
  readonly #lookedUp = new Map<string, Json[]>();
  /** The node IDs that REST gave the pull requests it read, by repository and number. */
  readonly #ids = new Map<string, string>();
  readonly #current = new Map<string, Current>();
  /** Where the last write answered is: the lists after it hold, up to the next. */
  #wrote = -1;

  constructor(interactions: readonly Interaction[]) {
    this.#interactions = interactions;
    const lists: List[] = [];
    interactions.forEach(({ request, response }, at) => {
      const { operation, variables } = request;
      const pull = /\/repos\/([^/]+\/[^/]+)\/pulls\/(\d+)$/.exec(new URL(request.url).pathname);
      const id = isObject(response.body) ? response.body['node_id'] : undefined;
      if (pull && typeof id === 'string') {
        this.#ids.set(`${pull[1]?.toLowerCase()}#${pull[2]}`, id);
      }
      if (operation !== WHOLE_LIST && operation !== 'MergedPullRequests') return;
      const repo = repoOf(variables);
      const answered = field(response.body, 'data', 'repository');
      if (!isObject(answered)) return;
      if (operation === 'MergedPullRequests') {
        for (let index = 0; index < ALIASES; index++) {
          const found = nodes(answered[`b${index}`]);
          for (const each of found) this.#mergedIn(repo).set(each['number'] ?? null, each);
          this.#lookedUp.set(`${repo} ${text(variables, `b${index}`)}`, found);
        }
        return;
      }
      for (const each of nodes(answered['mergedPullRequests'])) {
        this.#mergedIn(repo).set(each['number'] ?? null, each);
      }
      const open = nodes(answered['pullRequests']);
      const before = lists.findLast((list) => list.repo === repo);
      // A page after the first is the rest of the same list.
      if (before && field(variables, 'after') != null) before.open.push(...open);
      else {
        const defaultBranch = answered['defaultBranchRef'] ?? null;
        const closed = nodes(answered['closedPullRequests']);
        const { headers } = response;
        lists.push({ at, repo, defaultBranch, open: [...open], closed, headers });
      }
    });
    this.#lists = lists;
    this.#writes = interactions.flatMap((each, at) => (isWrite(each) ? [at] : []));
  }

  /** Notes that `interaction` was answered: once a write is, the lists recorded after it hold. */
  answered(interaction: Interaction): void {
    if (!isWrite(interaction)) return;
    this.#wrote = Math.max(this.#wrote, this.#interactions.indexOf(interaction));
  }

  /** GitHub's answer to `operation` with `variables`, if the recorded lists say what it is. */
  answer(operation: string, variables: Json): RecordedResponse | undefined {
    switch (operation) {
      case 'StackNeighbours':
        return this.#neighbours(variables);
      case 'CommitHolders':
        return this.#holders(variables);
      case 'PullCommits':
        return this.#commits(variables);
      case 'MergedPullRequests':
        return this.#mergedFrom(variables);
      case 'StackLayers':
        return this.#layersOf(variables);
      default:
        return undefined;
    }
  }

  /**
   * GitHub's answer to a GET of what changed in a repository: its pull requests, newest change first,
   * or its GitHub stacks. It's a `304` for the ETag of the same answer.
   */
  changes(url: URL, ifNoneMatch: string | null): RecordedResponse | undefined {
    const [, name = '', kind] = /\/repos\/([^/]+\/[^/]+)\/(pulls|stacks)$/.exec(url.pathname) ?? [];
    const asked = url.searchParams;
    const pulls =
      kind === 'pulls' && asked.get('sort') === 'updated' && asked.get('state') === 'all';
    if (!pulls && !(kind === 'stacks' && !asked.has('pull_request'))) return undefined;
    const repo = name.toLowerCase();
    const list = this.#listFor(repo, pulls);
    if (!list) return undefined;
    const all = this.#all(repo, list);
    const body: Json = pulls
      ? this.#byChange(repo, list, all).slice(0, Number(asked.get('per_page')))
      : stacksOf(all);
    const etag = `"${createHash('sha256').update(JSON.stringify(body)).digest('hex')}"`;
    const headers = { ...list.headers, etag };
    return ifNoneMatch === etag ? { status: 304, headers } : { status: 200, headers, body };
  }

  #mergedIn(repo: string): Map<Json, Fields> {
    const merged = this.#merged.get(repo) ?? new Map<Json, Fields>();
    this.#merged.set(repo, merged);
    return merged;
  }

  /**
   * The list `repo`'s walks are answered from: the first recorded since the last write, then the next
   * one each time a walk asks what changed (`polled`), as every poll does once, but none from after a
   * write Lo hasn't sent.
   */
  #listFor(repo: string, polled = false): List | undefined {
    const all = this.#lists.filter((list) => list.repo === repo);
    const next = this.#writes.find((at) => at > this.#wrote) ?? Infinity;
    const since = all.filter(({ at }) => at > this.#wrote && at < next);
    const before = all.findLast(({ at }) => at < this.#wrote);
    const lists =
      since.length > 0 ? since : [before ?? all[0]].filter((list) => list !== undefined);
    const current = this.#current.get(repo);
    const at = current ? lists.indexOf(current.list) : -1;
    const asked = at >= 0 && current?.polled === true;
    const list = lists[Math.min(Math.max(at, 0) + (polled && asked ? 1 : 0), lists.length - 1)];
    if (list) this.#current.set(repo, { list, polled: polled || asked });
    return list;
  }

  /** Every pull request of `repo`, open and merged, as `list` has it. */
  #all(repo: string, list: List): Fields[] {
    const open = list.open.map((pull): Fields => ({ ...pull, state: 'OPEN', mergeCommit: null }));
    const isOpen = new Set(open.map((pull) => pull['number']));
    const before = this.#before(repo, list);
    const merged = [...this.#mergedIn(repo).values()].flatMap((pull): Fields[] => {
      const { number = null } = pull;
      if (isOpen.has(number)) return [];
      const id =
        pull['id'] ??
        this.#ids.get(`${repo}#${text(number)}`) ??
        before.get(number)?.['id'] ??
        `merged ${text(number)}`;
      return [{ ...UNSAID, ...pull, id, state: 'MERGED' }];
    });
    return [...open, ...merged];
  }

  /** The pull requests of `repo` that were open in a list before `list`, by number, as last listed. */
  #before(repo: string, list: List): Map<Json, Fields> {
    const earlier = this.#lists.filter((each) => each.repo === repo && each.at < list.at);
    return new Map(
      earlier.flatMap(({ open }) => open).map((pull) => [pull['number'] ?? null, pull]),
    );
  }

  /**
   * `all` of `list`, and the closed ones, as REST lists them, newest change first. One that merged or
   * closed since an earlier list changed last, for all the recording says.
   */
  #byChange(repo: string, list: List, all: readonly Fields[]): Json[] {
    const known = this.#before(repo, list);
    const listed = new Set(all.map((pull) => pull['number']));
    const gone = [...known.values()].filter((pull) => !listed.has(pull['number']));
    const newest = [...known.values(), ...all]
      .map((pull) => text(pull, 'updatedAt'))
      .toSorted()
      .at(-1);
    const closed = [...list.closed, ...gone].map((pull): Fields => ({ ...pull, state: 'CLOSED' }));
    return [...all, ...closed]
      .map((pull): Fields => {
        const left = pull['state'] !== 'OPEN' && known.has(pull['number'] ?? null);
        return left ? { ...pull, updatedAt: newest ?? null } : pull;
      })
      .toSorted((a, b) => text(b, 'updatedAt').localeCompare(text(a, 'updatedAt')))
      .map((pull) => {
        const merged = pull['state'] === 'MERGED';
        return {
          node_id: pull['id'] ?? null,
          number: pull['number'] ?? null,
          title: pull['title'] ?? '',
          draft: pull['isDraft'] ?? false,
          state: pull['state'] === 'OPEN' ? 'open' : 'closed',
          merged_at: merged ? (pull['updatedAt'] ?? null) : null,
          merge_commit_sha: field(pull['mergeCommit'], 'oid') ?? null,
          updated_at: pull['updatedAt'] ?? null,
          head: {
            ref: pull['headRefName'] ?? null,
            sha: pull['headRefOid'] ?? null,
            repo: { id: pull['isCrossRepository'] === true ? 2 : 1 },
          },
          base: { ref: pull['baseRefName'] ?? null, sha: '', repo: { id: 1 } },
        };
      });
  }

  /** What GitHub says of the nodes asked for by `variables`, each as `given` makes it of its pull request. */
  #nodes(
    variables: Json,
    repo: string | undefined,
    given: (id: string, all: readonly Fields[], repo: string) => Json,
  ): RecordedResponse | undefined {
    const ids = field(variables, 'ids');
    // `PullCommits` names no repository: a recording has one.
    const of = repo ?? this.#lists[0]?.repo;
    const list = of === undefined ? undefined : this.#listFor(of);
    if (of === undefined || !list) return undefined;
    const all = this.#all(of, list);
    return answerOf(list.headers, {
      rateLimit: null,
      repository: { id: of },
      nodes: (Array.isArray(ids) ? ids : []).map((id) => given(text(id), all, of)),
    });
  }

  /** Who holds each commit, {@link HOLDERS_GIVEN} at once: every pull request that lists it, and the one that merged with it. */
  #holders(variables: Json): RecordedResponse | undefined {
    const after = field(variables, 'after');
    const start = typeof after === 'string' ? Number(after) : 0;
    return this.#nodes(variables, repoOf(variables), (id, all, repo) => {
      const oid = id.replace(COMMIT_ID, '');
      const found = all
        .filter(
          (pull) => commitsOf(pull).includes(oid) || field(pull['mergeCommit'], 'oid') === oid,
        )
        .toSorted((a, b) => text(a, 'createdAt').localeCompare(text(b, 'createdAt')));
      const end = start + HOLDERS_GIVEN;
      const hasNextPage = found.length > end;
      const associatedPullRequests = {
        pageInfo: { hasNextPage, endCursor: hasNextPage ? String(end) : null },
        nodes: found.slice(start, end).map((pull) => brief(pull, repo)),
      };
      return { __typename: 'Commit', id, oid, associatedPullRequests };
    });
  }

  /** The first and the last {@link COMMITS_LISTED} commits of each pull request. */
  #commits(variables: Json): RecordedResponse | undefined {
    return this.#nodes(variables, undefined, (id, all) => {
      const pull = all.find((each) => each['id'] === id);
      if (!pull) return null;
      const commits = commitsOf(pull).map(commitNode);
      return {
        __typename: 'PullRequest',
        id,
        number: pull['number'] ?? null,
        headRefOid: pull['headRefOid'] ?? null,
        oldest: { totalCount: commits.length, nodes: commits.slice(0, COMMITS_LISTED) },
        latest: { nodes: commits.slice(-COMMITS_LISTED) },
      };
    });
  }

  #neighbours(variables: Json): RecordedResponse | undefined {
    const repo = repoOf(variables);
    const ids = field(variables, 'ids');
    const wanted = Array.isArray(ids) ? ids : [];
    const asks = Array.from({ length: ALIASES }, (_, index) => ({
      asked: field(variables, `ask${index}`) === true,
      base: field(variables, `base${index}`) ?? null,
      head: field(variables, `head${index}`) ?? null,
      after: field(variables, `after${index}`) ?? null,
    }));
    const list = this.#listFor(repo);
    if (!list) return undefined;
    const all = this.#all(repo, list);
    const open = all.filter((pull) => pull['state'] === 'OPEN');
    const closed = list.closed.map((pull): Fields => ({ ...pull, state: 'CLOSED' }));
    const first = Number(field(variables, 'first'));
    const pages = asks.map(({ asked, base, head, after }) => {
      if (!asked) return undefined;
      const found = open.filter(
        (pull) =>
          (base === null || pull['baseRefName'] === base) &&
          (head === null || pull['headRefName'] === head),
      );
      const start = after === null ? 0 : Number(after);
      const end = start + first;
      const hasNextPage = found.length > end;
      return {
        pageInfo: { hasNextPage, endCursor: hasNextPage ? String(end) : null },
        // Only reading one by its ID says more.
        nodes: found
          .slice(start, end)
          .map(({ state: _state, mergeCommit: _merge, ...pull }) => withCommits(pull)),
      };
    });
    const repository: Fields = { id: repo, defaultBranchRef: list.defaultBranch };
    pages.forEach((page, index) => {
      if (page) repository[`branch${index}`] = page;
    });
    return answerOf(list.headers, {
      rateLimit: null,
      repository,
      nodes: wanted.map((id) => {
        const pull = [...all, ...closed].find((each) => each['id'] === id);
        return pull ? read(pull, all) : null;
      }),
    });
  }

  /**
   * The merged pull requests from each branch asked about, once the recording looked each up, or had
   * one from it already.
   */
  #mergedFrom(variables: Json): RecordedResponse | undefined {
    const repo = repoOf(variables);
    const headers = this.#lists.find((list) => list.repo === repo)?.headers;
    if (!headers) return undefined;
    const repository: Fields = {};
    for (let index = 0; index < ALIASES; index++) {
      const branch = text(variables, `b${index}`);
      const known = [...this.#mergedIn(repo).values()].filter(
        (pull) => pull['headRefName'] === branch,
      );
      const found = this.#lookedUp.get(`${repo} ${branch}`) ?? known;
      if (found === known && known.length === 0) return undefined;
      repository[`b${index}`] = { nodes: found };
    }
    return answerOf(headers, { rateLimit: null, repository });
  }

  /**
   * Some of a stack's layers, once the recording asked for them with others: Lo asks for those it has
   * found, and once it has found more, for them all.
   */
  #layersOf(variables: Json): RecordedResponse | undefined {
    const asked = field(variables, 'ids');
    const ids = Array.isArray(asked) ? asked : [];
    const next = this.#writes.find((at) => at > this.#wrote) ?? Infinity;
    const recorded = this.#interactions
      .map(({ request, response }, at) => ({ request, response, at }))
      .filter(({ request, at }) => request.operation === 'StackLayers' && at < next);
    // From since the last write first, as the lists are.
    const since = recorded.filter(({ at }) => at > this.#wrote);
    const before = recorded.filter(({ at }) => at < this.#wrote).toReversed();
    for (const { response } of [...since, ...before]) {
      const layers = field(response.body, 'data', 'nodes');
      const given = (Array.isArray(layers) ? layers : []).filter(isObject);
      const found = ids.flatMap((id) => given.find((layer) => layer['id'] === id) ?? []);
      if (found.length < ids.length) continue;
      return answerOf(response.headers, { rateLimit: null, nodes: found });
    }
    return undefined;
  }
}

/**
 * Every pull request in the first whole list in `interactions`, as Lo knows one it looks around, for a
 * test that wants them all.
 */
export function everyOpen(interactions: Iterable<Interaction>): {
  id: string;
  number: number;
  head: string | undefined;
  oid: string;
  base: string;
  defaultBranch: string;
}[] {
  for (const { request, response } of interactions) {
    if (request.operation !== WHOLE_LIST) continue;
    const repository = field(response.body, 'data', 'repository');
    const defaultBranch = text(repository, 'defaultBranchRef', 'name');
    return nodes(field(repository, 'pullRequests')).map((pull) => ({
      id: text(pull, 'id'),
      number: Number(pull['number']),
      head: pull['isCrossRepository'] === true ? undefined : text(pull, 'headRefName'),
      oid: text(pull, 'headRefOid'),
      base: text(pull, 'baseRefName'),
      defaultBranch,
    }));
  }
  return [];
}

/** What a list of merged pull requests doesn't say of one. */
const UNSAID: Fields = {
  title: '',
  isDraft: false,
  updatedAt: '2026-01-01T00:00:00Z',
  author: null,
  headRef: null,
};

/** What a commit's node ID starts with, before its SHA. */
const COMMIT_ID = /^commit /;

function commitNode(oid: Json): Json {
  return { commit: { id: `commit ${text(oid)}`, oid } };
}

/** `pull` as `StackNeighbours` gives one: with its latest commits, and not when it last changed. */
function withCommits(pull: Fields): Fields {
  const commits = commitsOf(pull);
  const given = commits.slice(-COMMITS_GIVEN).map(commitNode);
  const node: Fields = { ...pull, commits: { totalCount: commits.length, nodes: given } };
  delete node['updatedAt'];
  return node;
}

/** `pull` as `CommitHolders` names one. */
function brief(pull: Fields, repo: string): Fields {
  return {
    id: pull['id'] ?? null,
    number: pull['number'] ?? null,
    state: pull['state'] ?? null,
    headRefOid: pull['headRefOid'] ?? null,
    mergeCommit: pull['mergeCommit'] ?? null,
    baseRefName: pull['baseRefName'] ?? null,
    isCrossRepository: pull['isCrossRepository'] ?? null,
    headRef: { name: text(pull, 'headRefName') },
    repository: { id: repo },
  };
}

/** `pull` as reading it by its ID answers, with the layers of its GitHub stack. */
function read(pull: Fields, all: readonly Fields[]): Fields {
  const stack = field(pull['stackEntry'], 'stack', 'number');
  const layers = all.filter((other) => field(other['stackEntry'], 'stack', 'number') === stack);
  const entries = layers.map(({ id = null, number = null, state = null }) => ({
    pullRequest: { id, number, state },
  }));
  return {
    __typename: 'PullRequest',
    ...withCommits(pull),
    inStack: stack === undefined ? null : { stack: { entries: { nodes: entries } } },
  };
}

/** The open GitHub stacks `all` are in, newest first, as REST lists them. */
function stacksOf(all: readonly Fields[]): Json[] {
  const layers = all.filter((pull) => field(pull['stackEntry'], 'stack', 'number') !== undefined);
  const byStack = Map.groupBy(layers, (pull) =>
    Number(field(pull['stackEntry'], 'stack', 'number')),
  );
  return [...byStack]
    .toSorted(([a], [b]) => b - a)
    .map(([number, pulls]) => ({
      number,
      node_id: `stack ${number}`,
      base: { ref: text(pulls[0], 'stackEntry', 'stack', 'baseRefName') },
      open: pulls.some((pull) => pull['state'] === 'OPEN'),
      pull_requests: pulls
        .toSorted((a, b) => position(a) - position(b))
        .map((pull) => ({
          number: pull['number'] ?? null,
          state: pull['state'] === 'OPEN' ? 'open' : 'closed',
          draft: pull['isDraft'] ?? false,
          merged_at: pull['state'] === 'MERGED' ? (pull['updatedAt'] ?? null) : null,
          head: { ref: pull['headRefName'] ?? null, sha: pull['headRefOid'] ?? null },
        })),
    }));
}

function position(pull: Fields): number {
  return Number(field(pull['stackEntry'], 'position') ?? 0);
}

function commitsOf(pull: Fields): Json[] {
  return nodes(pull['commits']).flatMap((node) => field(node, 'commit', 'oid') ?? []);
}

function answerOf(headers: RecordedResponse['headers'], data: Fields): RecordedResponse {
  return { status: 200, headers, body: { data } };
}

function repoOf(variables: Json | undefined): string {
  return `${text(variables, 'owner')}/${text(variables, 'name')}`.toLowerCase();
}

/** The value at `path` in `json`, if it's there. */
function field(json: Json | undefined, ...path: string[]): Json | undefined {
  let value = json;
  for (const key of path) value = isObject(value) ? value[key] : undefined;
  return value;
}

/** The text or number at `path` in `json`, as text: empty when there's none. */
function text(json: Json | undefined, ...path: string[]): string {
  const value = field(json, ...path);
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

/** A connection's `nodes`, without the ones GitHub left out. */
function nodes(connection: Json | undefined): Fields[] {
  const found = field(connection, 'nodes');
  return Array.isArray(found) ? found.filter(isObject) : [];
}

/** Whether a recorded request changed something: anything but a GET or a GraphQL query. */
function isWrite({ request, response }: Interaction): boolean {
  if (request.method === 'GET') return false;
  if (request.operation === undefined) return true;
  const data = field(response.body, 'data');
  return isObject(data) && !Object.keys(data).some((key) => QUERIED.has(key));
}
