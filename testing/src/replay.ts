/**
 * Serves recorded GitHub responses, so tests run offline. One engine answers both an injected
 * `fetch` in unit tests ({@link replayFetch}) and a local HTTP server for the app's tests
 * (`./server.ts`).
 */

import {
  cassette as readNamedCassette,
  compare,
  graphqlBody,
  isObject,
  NULL_BODY,
  queryHash,
  readCassette,
  recordedKey,
  recordedResource,
  requestKey,
  responseBody,
  utf8,
  type Cassette,
  type Interaction,
  type Json,
  type RecordedResponse,
} from './cassette.ts';
import { RecordedLists } from './neighbours.ts';
import { overviewText } from './overviews.ts';
import { FinishedRuns } from './runs.ts';
import { emptyTimeline } from './timelines.ts';

/** A request the replayer received. */
export interface SeenRequest {
  method: string;
  url: string;
  headers: Headers;
  body: Uint8Array;
}

/** A request the cassette can't answer, or one that no longer matches what was recorded. */
export class ReplayError extends Error {
  override name = 'ReplayError';
}

/**
 * Serves a cassette's responses: each request gets the next response recorded for its key, and
 * once only one is left it's repeated, the steady state of a poll. A conditional read the recording
 * has no answer for, but that polls a resource the recording polled the same way, with the
 * validator of the last state it recorded, gets a `304`, as GitHub answers a poll of a state that
 * hasn't changed. So does one with the ETag of the state the replay gave last. What Lo asks about
 * the pull requests around one is answered from the whole lists of them the recording has
 * ({@link RecordedLists}), about a timeline it recorded nothing of, as an empty one
 * ({@link emptyTimeline}), and about check runs that go on, as none finishing
 * ({@link FinishedRuns}). A test can have something change on GitHub after all that
 * ({@link Replay.now}). A request with no response, or a GraphQL query that changed since it was
 * recorded, throws a {@link ReplayError}.
 */
export class Replay {
  /** The cassette's name, for messages. */
  readonly name: string;
  /** Every request received so far, in order. */
  readonly seen: SeenRequest[] = [];
  /** Every request it couldn't answer, in order: each also threw. */
  readonly failures: ReplayError[] = [];
  readonly #byKey = new Map<string, Interaction[]>();
  /** Every answer recorded for a resource, whatever conditions the request sent, as recorded. */
  readonly #byResource = new Map<string, Interaction[]>();
  /** The answer each resource was given last, `304` or not. */
  readonly #given = new Map<string, RecordedResponse>();
  /** What changed since the recording ({@link Replay.now}), by resource or operation. */
  readonly #changed = new Map<string, { change: (body: Json) => void; etag: string }>();
  #changes = 0;
  readonly #recorded: readonly Interaction[];
  readonly #lists: RecordedLists;
  readonly #runs = new FinishedRuns();

  constructor(name: string, interactions: Iterable<Interaction>) {
    this.name = name;
    const all = [...interactions];
    this.#recorded = all;
    this.#lists = new RecordedLists(all);
    for (const interaction of all) {
      const key = recordedKey(interaction.request);
      const queue = this.#byKey.get(key);
      if (queue) queue.push(interaction);
      else this.#byKey.set(key, [interaction]);
      const resource = recordedResource(interaction.request);
      const answers = this.#byResource.get(resource);
      if (answers) answers.push(interaction);
      else this.#byResource.set(resource, [interaction]);
    }
  }

  /** Replays the cassette `name` from `testing/fixtures/github`. */
  static cassette(name: string): Replay {
    return Replay.from(readNamedCassette(name));
  }

  /** Replays the cassette in `dir`. */
  static fromDir(dir: string): Replay {
    return Replay.from(readCassette(dir));
  }

  static from(cassette: Cassette): Replay {
    return new Replay(
      cassette.name,
      cassette.interactions.map(({ interaction }) => interaction),
    );
  }

  /**
   * Has GitHub answer about `what` from now on as `change` makes its last recorded answer: a resource
   * read by `GET`, by its address, or a GraphQL operation, by its name, whatever its variables. A
   * resource has a new ETag then, and was modified when its `updated_at` says, so a conditional read
   * gets what changed once, and a `304` after. A later change goes on from the one before.
   */
  now(what: string, change: (body: Json) => void): void {
    const key = URL.canParse(what) ? requestKey('GET', what, '') : what;
    const before = this.#changed.get(key)?.change;
    this.#changed.set(key, {
      etag: `"changed-${(this.#changes += 1)}"`,
      change: (body) => {
        before?.(body);
        change(body);
      },
    });
  }

  /** Answers a `fetch` request. */
  async respond(request: Request): Promise<Response> {
    const body = new Uint8Array(await request.arrayBuffer());
    return this.answer({
      method: request.method,
      url: request.url,
      headers: request.headers,
      body,
    });
  }

  /** Answers a request with the next response recorded for it. */
  answer(request: SeenRequest): Response {
    try {
      return this.#answer(request);
    } catch (error) {
      if (error instanceof ReplayError) this.failures.push(error);
      throw error;
    }
  }

  #answer(request: SeenRequest): Response {
    this.seen.push(request);
    const key = requestKey(request.method, request.url, request.body, {
      ifNoneMatch: request.headers.get('if-none-match'),
      ifModifiedSince: request.headers.get('if-modified-since'),
    });
    const graphql = graphqlBody(new URL(request.url), () => utf8(request.body));
    if (request.method === 'GET') {
      const changed = this.#asChanged(request);
      if (changed) return changed;
    }
    const queue = this.#byKey.get(key);
    if (!queue) {
      const answer = this.#unrecorded(request);
      if (answer) return answer;
      const listed = graphql
        ? (this.#lists.answer(graphql.operationName, graphql.variables) ??
          emptyTimeline(graphql.operationName, graphql.variables, this.#recorded))
        : request.method === 'GET'
          ? this.#ofLists(new URL(request.url), request.headers.get('if-none-match'))
          : undefined;
      if (listed) return toResponse(listed);
      throw new ReplayError(this.#unknown(key, request));
    }
    const interaction = queue.length > 1 ? queue.shift()! : queue[0]!;
    this.#lists.answered(interaction);
    this.#given.set(recordedResource(interaction.request), interaction.response);

    const recorded = interaction.request.query_sha256;
    if (graphql && recorded !== undefined) {
      let hash: string;
      try {
        hash = queryHash(graphql.query);
      } catch (error) {
        throw new ReplayError(
          `cassette ${this.name}: the ${graphql.operationName} query doesn't parse: ${String(error)}`,
        );
      }
      if (hash !== recorded) {
        throw new ReplayError(
          `re-record cassette ${this.name}: the ${graphql.operationName} query changed since it was recorded`,
        );
      }
    }
    const change = graphql && this.#changed.get(graphql.operationName)?.change;
    const response = change
      ? { ...interaction.response, body: made(interaction, change) }
      : interaction.response;
    if (graphql?.operationName === 'PullRequestCheck') this.#runs.checked(response.body);
    return toResponse(response);
  }

  /** The answer to a `GET` nothing recorded answers, from what else was, if anything says. */
  #ofLists(url: URL, ifNoneMatch: string | null): RecordedResponse | undefined {
    return (
      this.#lists.changes(url, ifNoneMatch) ??
      this.#runs.answer(url, ifNoneMatch) ??
      overviewText(url, this.#recorded)
    );
  }

  /** The answer to a read of a resource that changed since the recording, if it did. */
  #asChanged(request: SeenRequest): Response | undefined {
    const resource = requestKey(request.method, request.url, request.body);
    const now = this.#changed.get(resource);
    if (!now) return undefined;
    const latest = this.#byResource
      .get(resource)
      ?.findLast(({ response }) => response.status === 200);
    if (!latest) throw new ReplayError(`cassette ${this.name} has no ${resource} to change`);
    const body = made(latest, now.change);
    const updated = isObject(body) ? body['updated_at'] : undefined;
    const headers: RecordedResponse['headers'] = { ...latest.response.headers, etag: now.etag };
    if (typeof updated === 'string') headers['last-modified'] = new Date(updated).toUTCString();
    const response = { status: 200, headers, body };
    // As above, the ETag decides when the request has one.
    const etag = request.headers.get('if-none-match');
    const same =
      etag === null
        ? request.headers.get('if-modified-since') === headers['last-modified']
        : shares(etags(now.etag), etags(etag));
    return same ? notModified(response) : toResponse(response);
  }

  /**
   * The `304` for a poll no recorded request matches. One that sends the ETag of the answer the
   * resource was given last gets it, since nothing changed until the next answer recorded. So does
   * one the recording ended before. How many times an app polls depends on how long it runs, so a
   * poll may come after the last one recorded, carrying the ETag or time of the last answer it got,
   * which no recorded request sent back. It's answered when the recording polled the resource with
   * the same kind of condition, an ETag or a time, and the validator is the last recorded state's:
   * that's what GitHub says of a state that hasn't changed. Anything else is a request the cassette
   * has no answer for.
   */
  #unrecorded(request: SeenRequest): Response | undefined {
    const ifNoneMatch = request.headers.get('if-none-match');
    const ifModifiedSince = request.headers.get('if-modified-since');
    if (request.method !== 'GET' || (ifNoneMatch === null && ifModifiedSince === null)) {
      return undefined;
    }
    const resource = requestKey(request.method, request.url, request.body);
    const given = this.#given.get(resource);
    if (given && shares(etags(given.headers.etag), etags(ifNoneMatch))) return notModified(given);
    const answers = this.#byResource.get(resource);
    const latest = answers?.findLast(({ response }) => response.status === 200);
    if (!answers || !latest) return undefined;
    // Like GitHub, the ETags decide when the request has any, and the time only when it hasn't.
    let current: boolean;
    if (ifNoneMatch !== null) {
      if (!answers.some(({ request: asked }) => asked.if_none_match != null)) return undefined;
      current = shares(etags(latest.response.headers.etag), etags(ifNoneMatch));
    } else {
      if (!answers.some(({ request: asked }) => asked.if_modified_since != null)) return undefined;
      const since = Date.parse(ifModifiedSince ?? '');
      current = since === Date.parse(latest.response.headers['last-modified'] ?? '');
    }
    if (!current) return undefined;
    this.#given.set(resource, latest.response);
    return notModified(latest.response);
  }

  /** Why `request`, whose key is `key`, has no response: the nearest recorded request, and its body. */
  #unknown(key: string, request: SeenRequest): string {
    const lines = [`cassette ${this.name} has no response for`, `  ${key}`];
    const nearest = nearestKey(key, [...this.#byKey.keys()]);
    if (nearest === undefined) {
      lines.push('It has no recorded requests.');
    } else {
      lines.push('The nearest recorded request is', `  ${nearest}`);
    }
    const graphql = graphqlBody(new URL(request.url), () => utf8(request.body));
    if (!graphql && request.body.length > 0) {
      lines.push('The request sent the body', `  ${utf8(request.body)}`);
    }
    return lines.join('\n');
  }
}

/** The headers of a `304` GitHub sends: the validators, and the API's version and limits. */
const NOT_MODIFIED_HEADERS = /^(etag|last-modified|x-poll-interval|x-github-.*|x-ratelimit-.*)$/;

/** The body of `interaction`'s answer as `change` makes it. */
function made({ response }: Interaction, change: (body: Json) => void): Json {
  const body = structuredClone(response.body);
  if (body === undefined) throw new ReplayError('only an answer in JSON can change');
  change(body);
  return body;
}

/** What GitHub says of a state that hasn't changed: its validators and limits, and no content. */
function notModified({ headers }: RecordedResponse): Response {
  const kept = Object.entries(headers).filter(([name]) => NOT_MODIFIED_HEADERS.test(name));
  return toResponse({ status: 304, headers: Object.fromEntries(kept) });
}

/** The ETags in an `If-None-Match` or `ETag` header, weak or strong alike: without any `W/`. */
function etags(header: string | null | undefined): Set<string> {
  return new Set(
    (header ?? '')
      .split(',')
      .map((tag) => tag.trim().replace(/^W\//, ''))
      .filter((tag) => tag !== ''),
  );
}

/** Whether two sets of ETags have one in common. */
function shares(a: Set<string>, b: Set<string>): boolean {
  return [...a].some((tag) => b.has(tag));
}

/** A response as recorded. */
export function toResponse(recorded: RecordedResponse): Response {
  const headers = new Headers(recorded.headers);
  if (NULL_BODY.has(recorded.status))
    return new Response(null, { status: recorded.status, headers });
  // Bytes rather than a string, so `Response` adds no content type the recording didn't have.
  return new Response(responseBody(recorded), { status: recorded.status, headers });
}

/**
 * The recorded key nearest `key`: one for the same request line (method, URL and GraphQL
 * operation) if there is one, then the same method and path, and among those the fewest edits away.
 */
export function nearestKey(key: string, recorded: readonly string[]): string | undefined {
  const line = requestLine(key);
  const path = methodAndPath(key);
  const rank = (candidate: string): number =>
    requestLine(candidate) === line ? 0 : methodAndPath(candidate) === path ? 1 : 2;
  let best: { key: string; rank: number; distance: number } | undefined;
  for (const candidate of recorded.toSorted(compare)) {
    const candidateRank = rank(candidate);
    if (best && candidateRank > best.rank) continue;
    const distance = editDistance(key, candidate);
    if (!best || candidateRank < best.rank || distance < best.distance) {
      best = { key: candidate, rank: candidateRank, distance };
    }
  }
  return best?.key;
}

/** The method, the URL and, for GraphQL, the operation: a key without its variables, body or conditions. */
function requestLine(key: string): string {
  const [method = '', url = '', operation = ''] = key.split(' ');
  return operation.includes('=') ? `${method} ${url}` : `${method} ${url} ${operation}`;
}

function methodAndPath(key: string): string {
  const [method = '', url = ''] = key.split(' ');
  return `${method} ${url.replace(/[?#].*$/, '')}`;
}

/** Levenshtein distance. */
function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const substitution = previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1);
      current.push(Math.min(previous[j]! + 1, current[j - 1]! + 1, substitution));
    }
    previous = current;
  }
  return previous[b.length]!;
}
