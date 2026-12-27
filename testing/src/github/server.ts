/**
 * A made GitHub: a server on this machine that answers the app as GitHub would, for pull requests
 * nothing recorded ({@link madePull}), each answer after a delay, as GitHub's come. The app takes
 * its address as it takes a replay server's, and fetches from the same repositories it reads.
 *
 * It's for runs that ask how long things take. What GitHub really says is a recording's to hold.
 */

import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { buffer } from 'node:stream/consumers';

import { type GitHubUrls, IMAGES_PREFIX, PREFIXES, fromGitHub } from '../server.ts';
import { graphqlRoot, type Holdings, inAnHour, restAnswer } from './answers.ts';
import { answerQuery } from './schema.ts';

/** A request the app made, and when, in milliseconds since the Unix epoch. */
export interface MadeRequest {
  readonly method: string;
  /** Its path and query, without the server's own prefix. */
  readonly path: string;
  /** A GraphQL request's operation, and its variables. */
  readonly operation?: string | undefined;
  readonly variables?: unknown;
  readonly started: number;
  /** When its answer was sent, and what it was. */
  ended?: number;
  status?: number;
  bytes?: number;
}

export interface MadeServer {
  /** Where the app finds it, for `LO_GITHUB`. */
  readonly origin: string;
  /** Every request so far, in the order they came. */
  readonly requests: MadeRequest[];
  close(): Promise<void>;
}

/** A picture of one gray pixel, for every avatar and image. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==',
  'base64',
);

interface Answer {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: Buffer;
}

/** How long an answer to a request takes to begin, in milliseconds. */
export type Latency = (request: Pick<MadeRequest, 'path' | 'operation' | 'variables'>) => number;

/** Serves what `holdings` holds, each answer as long after its request as `latency` says. */
export async function serveGitHub(holdings: Holdings, latency: Latency): Promise<MadeServer> {
  const requests: MadeRequest[] = [];
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('the server has no port');
  const origin = `http://127.0.0.1:${address.port}`;
  const urls: GitHubUrls = {
    api: origin + PREFIXES.api,
    web: origin + PREFIXES.web,
    uploads: origin + PREFIXES.uploads,
  };
  // Answers that take git a while, as a large repository's tree does, are made once.
  const kept = new Map<string, Answer>();

  const answer = async (incoming: IncomingMessage, outgoing: ServerResponse): Promise<void> => {
    const started = Date.now();
    const body = await buffer(incoming);
    const url = new URL(incoming.url ?? '/', origin);
    const api = url.pathname.startsWith(`${PREFIXES.api}/`);
    const path = api ? url.pathname.slice(PREFIXES.api.length) : url.pathname;
    const method = incoming.method ?? 'GET';
    let request: MadeRequest;
    let answered: Answer;
    if (api && method === 'POST' && path === '/graphql') {
      const { query, variables, operationName }: Record<string, unknown> = JSON.parse(
        body.toString('utf8'),
      );
      if (typeof query !== 'string') throw new Error('A GraphQL request had no query.');
      const operation = typeof operationName === 'string' ? operationName : undefined;
      request = { method, path, operation, variables, started };
      requests.push(request);
      const values = typeof variables === 'object' && variables !== null ? { ...variables } : {};
      answered = json(200, answerQuery(graphqlRoot(holdings), query, values), 'graphql');
    } else {
      request = { method, path: path + url.search, started };
      requests.push(request);
      const key = `${method} ${path}${url.search}`;
      const held = kept.get(key);
      answered = held ?? restOf(method, path, url);
      if (!held && /\/git\/(?:trees|blobs)\//.test(path)) kept.set(key, answered);
      const etag = answered.headers.etag;
      if (etag !== undefined && incoming.headers['if-none-match'] === etag) {
        answered = { ...answered, status: 304, body: Buffer.alloc(0) };
      }
    }
    const left = latency(request) - (Date.now() - started);
    if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
    outgoing.writeHead(answered.status, answered.headers);
    outgoing.end(answered.body);
    request.ended = Date.now();
    request.status = answered.status;
    request.bytes = answered.body.length;
  };

  const restOf = (method: string, path: string, url: URL): Answer => {
    if (path.startsWith(`${IMAGES_PREFIX}/`)) {
      return { status: 200, headers: { 'content-type': 'image/png' }, body: PIXEL };
    }
    const found = method === 'GET' ? restAnswer(holdings, path, url.searchParams) : undefined;
    if (!found) return json(404, { message: 'Not Found' }, 'core');
    const answered = json(200, found.json, 'core');
    for (const [name, value] of Object.entries(found.headers ?? {})) {
      answered.headers[name] = name === 'link' ? fromGitHub(value, urls) : value;
    }
    answered.headers.etag = `"${createHash('sha256').update(answered.body).digest('hex')}"`;
    return answered;
  };

  server.on('request', (incoming: IncomingMessage, outgoing: ServerResponse) => {
    answer(incoming, outgoing).catch((error: unknown) => {
      console.error(`The made GitHub couldn't answer ${incoming.url}:`, error);
      if (!outgoing.headersSent) outgoing.writeHead(500, { 'content-type': 'text/plain' });
      outgoing.end(String(error));
    });
  });
  return {
    origin,
    requests,
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/** An answer of `value` as JSON, with the rate limit GitHub reports for `resource`. */
function json(status: number, value: unknown, resource: 'core' | 'graphql'): Answer {
  return {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'x-ratelimit-limit': '5000',
      'x-ratelimit-remaining': '4900',
      'x-ratelimit-used': '100',
      'x-ratelimit-reset': String(Math.floor(Date.parse(inAnHour()) / 1000)),
      'x-ratelimit-resource': resource,
    },
    body: Buffer.from(JSON.stringify(value)),
  };
}
