/**
 * Answers what Lo asks about the pull requests around one (`StackNeighbours`, and the merged ones
 * from a branch, `MergedPullRequests`) out of the whole lists of open ones a cassette recorded, as
 * GitHub would have when it gave them (`testing/README.md`, "The pull requests around one").
 */

import { isObject, type Interaction, type Json, type RecordedResponse } from './cassette.ts';

type Fields = { [key: string]: Json };

/** A repository's pull requests as one recorded list has them, with where it was recorded. */
interface List {
  readonly at: number;
  readonly repo: string;
  readonly defaultBranch: Json;
  readonly open: Fields[];
  readonly headers: RecordedResponse['headers'];
}

/** Which list a repository's walks are answered from, and what they asked since it's been that. */
interface Current {
  readonly list: List;
  readonly asked: Set<string>;
}

/** The operation the whole lists were recorded as, which Lo no longer sends. */
export const WHOLE_LIST = 'OpenPullRequests';

/** How many branches `StackNeighbours` and `MergedPullRequests` ask about: their aliases. */
const ALIASES = 10;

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
        lists.push({ at, repo, defaultBranch, open: [...open], headers: response.headers });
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
    if (operation === 'StackNeighbours') return this.#neighbours(variables);
    return operation === 'MergedPullRequests' ? this.#mergedFrom(variables) : undefined;
  }

  #mergedIn(repo: string): Map<Json, Fields> {
    const merged = this.#merged.get(repo) ?? new Map<Json, Fields>();
    this.#merged.set(repo, merged);
    return merged;
  }

  /**
   * The list `repo`'s walk is answered from when it asks `keys`: the first recorded since the last
   * write, then the next one each time a walk asks something again, as a later poll does, but none
   * from after a write Lo hasn't sent.
   */
  #listFor(repo: string, keys: readonly string[]): List | undefined {
    const all = this.#lists.filter((list) => list.repo === repo);
    const next = this.#writes.find((at) => at > this.#wrote) ?? Infinity;
    const since = all.filter(({ at }) => at > this.#wrote && at < next);
    const before = all.findLast(({ at }) => at < this.#wrote);
    const lists =
      since.length > 0 ? since : [before ?? all[0]].filter((list) => list !== undefined);
    const current = this.#current.get(repo);
    let index = current ? lists.indexOf(current.list) : -1;
    let asked = index < 0 ? undefined : current?.asked;
    if (index < 0) index = 0;
    if (asked && keys.some((key) => asked?.has(key))) {
      index = Math.min(index + 1, lists.length - 1);
      asked = undefined;
    }
    const list = lists[index];
    if (list) this.#current.set(repo, { list, asked: new Set([...(asked ?? []), ...keys]) });
    return list;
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
    const list = this.#listFor(repo, [
      ...wanted.map(String),
      ...asks.flatMap(({ asked, ...ask }) => (asked ? [JSON.stringify(ask)] : [])),
    ]);
    if (!list) return undefined;
    const open = list.open.map((pull): Fields => ({ ...pull, state: 'OPEN', mergeCommit: null }));
    const isOpen = new Set(open.map((pull) => pull['number']));
    const merged = [...this.#mergedIn(repo).values()].flatMap((pull): Fields[] => {
      const number = text(pull, 'number');
      if (isOpen.has(pull['number'])) return [];
      const id = this.#ids.get(`${repo}#${number}`) ?? `merged ${number}`;
      return [{ ...UNSAID, ...pull, id, state: 'MERGED' }];
    });
    const all = [...open, ...merged];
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
        nodes: found.slice(start, end),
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
        const pull = all.find((each) => each['id'] === id);
        return pull ? read(pull, all, repo) : null;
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
}

/**
 * Every pull request in the first whole list in `interactions`, as Lo knows one it looks around, for a
 * test that wants them all.
 */
export function everyOpen(interactions: Iterable<Interaction>): {
  id: string;
  number: number;
  head: string | undefined;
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
  baseRefOid: '',
  headRef: null,
  headRepositoryOwner: null,
};

/** `pull` as reading it by its ID answers, with those of `all` that hold its commits, and its stack's. */
function read(pull: Fields, all: readonly Fields[], repo: string): Fields {
  const brief = (other: Fields): Fields => ({
    id: other['id'] ?? null,
    number: other['number'] ?? null,
    state: other['state'] ?? null,
    headRefOid: other['headRefOid'] ?? null,
    mergeCommit: other['mergeCommit'] ?? null,
    baseRefName: other['baseRefName'] ?? null,
    isCrossRepository: other['isCrossRepository'] ?? null,
    headRef: { id: `branch ${text(other, 'headRefName')}` },
    repository: { id: repo },
  });
  const stack = field(pull['stackEntry'], 'stack', 'number');
  return {
    __typename: 'PullRequest',
    ...pull,
    sharing: {
      nodes: commitsOf(pull).map((oid) => ({
        commit: {
          oid,
          associatedPullRequests: {
            // GitHub names the pull requests that list a commit, and the one that merged with it.
            nodes: all
              .filter(
                (other) =>
                  commitsOf(other).includes(oid) || field(other['mergeCommit'], 'oid') === oid,
              )
              .map(brief),
          },
        },
      })),
    },
    inStack:
      stack === undefined
        ? null
        : {
            stack: {
              entries: {
                nodes: all
                  .filter((other) => field(other['stackEntry'], 'stack', 'number') === stack)
                  .map((other) => ({ pullRequest: brief(other) })),
              },
            },
          },
  };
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
