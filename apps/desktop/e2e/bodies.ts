// A server in front of the replay server, for tests that show posts: it answers each read of posts'
// HTML (`RenderedBodies`) itself, from what the cassette recorded, and passes every other request
// on. Which posts the window asks for at once depends on which are near the screen, and so on the
// window's size and how fast it draws, so a read can't be matched to a recorded one as it was
// asked. Each post is answered as it was recorded, and one that wasn't as GitHub answers an ID it
// has no post for. A test can hold a request at it, as an upload is held until the test lets it go,
// or a write GitHub has yet to get or to answer, or cut the connection of a write once it has passed
// the request on, as a proxy that drops it before the answer would, or take a while over a read. It
// says which GraphQL operations came.

import { createServer, type ServerResponse } from 'node:http';
import { buffer } from 'node:stream/consumers';

import { cassetteDir, parseJson, readCassette, type Json } from '@lo/testing';

/** An object of JSON, or nothing for any other value. */
function objectOf(value: Json | undefined): { [key: string]: Json } | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined;
}

/**
 * Every read of posts' HTML `cassette` recorded, as one: the first answer's description and
 * rate limit, and the posts of them all.
 */
function recordedBodies(cassette: string): {
  data: { [key: string]: Json };
  posts: Map<Json, Json>;
} {
  const answers = readCassette(cassetteDir(cassette))
    .interactions.filter(({ interaction }) => interaction.request.operation === 'RenderedBodies')
    .map(({ interaction }) => objectOf(objectOf(interaction.response.body)?.['data']))
    .filter((data) => data !== undefined);
  const [data] = answers;
  if (!data) throw new Error(`${cassette} has no read of posts' HTML`);
  const posts = new Map<Json, Json>();
  for (const answer of answers) {
    const nodes = Array.isArray(answer['nodes']) ? answer['nodes'] : [];
    for (const node of nodes) {
      const id = objectOf(node)?.['id'];
      if (id !== undefined) posts.set(id, node);
    }
  }
  return { data, posts };
}

function json(outgoing: ServerResponse, body: Json, headers: Record<string, string>): void {
  outgoing.writeHead(200, { 'content-type': 'application/json; charset=utf-8', ...headers });
  outgoing.end(JSON.stringify(body));
}

export interface BodiesServer {
  /** Where Lo finds GitHub: this server's origin. */
  readonly origin: string;
  /** The name of each GraphQL operation that came, in order. */
  readonly operations: string[];
  close(): Promise<void>;
}

export interface BodiesOptions {
  /**
   * The GraphQL operation whose connection is cut once its whole request has come and been passed
   * on, with no answer, as a proxy that drops the connection before GitHub's answer comes back
   * would.
   */
  readonly cut?: string | undefined;
  /** The GraphQL operation answered a second late, for what a reader does before it's in. */
  readonly slow?: string | undefined;
  /** Posts' HTML, by their IDs, in place of what the cassette recorded of them. */
  readonly drawn?: Readonly<Record<string, string>> | undefined;
  /** The GraphQL operation that comes and goes no further until the test says. */
  readonly held?: { readonly operation: string; readonly until: Promise<void> } | undefined;
  /** The GraphQL operation passed on at once, whose answer comes only when the test says. */
  readonly unanswered?: { readonly operation: string; readonly until: Promise<void> } | undefined;
  /**
   * When it is by GitHub's clock as the server starts, for a test of when what was recorded was
   * made: by this computer's unless asked.
   */
  readonly clock?: string | undefined;
  /** The port it's on, for one that comes back where another was: a free one unless asked. */
  readonly port?: number | undefined;
}

/**
 * Serves, on `127.0.0.1`, reads of posts' HTML from what `cassette` recorded, and passes every
 * other request on to the replay server at `behind`, its origin, once `hold` lets it go: what it
 * answers for a request's path, when there's anything to wait for.
 */
export async function serveBodies(
  cassette: string,
  behind: string,
  hold: (path: string) => Promise<void> | undefined = () => undefined,
  options: BodiesOptions = {},
): Promise<BodiesServer> {
  const { data, posts } = recordedBodies(cassette);
  for (const [id, bodyHTML] of Object.entries(options.drawn ?? {})) {
    const post = objectOf(posts.get(id));
    if (!post) throw new Error(`${cassette} has no HTML of ${id}`);
    posts.set(id, { ...post, bodyHTML });
  }
  const operations: string[] = [];
  const started = Date.now();
  const { clock, unanswered } = options;
  /** The time of an answer sent now, where the clock is another than this computer's. */
  const dated = (): Record<string, string> =>
    clock === undefined
      ? {}
      : { date: new Date(Date.parse(clock) + Date.now() - started).toUTCString() };
  const front = createServer((incoming, outgoing) => {
    void (async () => {
      const body = await buffer(incoming);
      await hold(incoming.url ?? '/');
      let cut = false;
      let waits: Promise<void> | undefined;
      if (incoming.url?.endsWith('/graphql')) {
        const asked = objectOf(parseJson(body.toString('utf8')));
        const name = asked?.['operationName'];
        if (typeof name === 'string') operations.push(name);
        cut = name !== undefined && name === options.cut;
        if (name !== undefined && name === options.slow)
          await new Promise((go) => setTimeout(go, 1_000));
        if (name !== undefined && name === options.held?.operation) await options.held.until;
        if (name !== undefined && name === unanswered?.operation) waits = unanswered.until;
        if (asked?.['operationName'] === 'RenderedBodies') {
          const ids = objectOf(asked['variables'])?.['ids'];
          const strings = Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [];
          const nodes = strings.map((id) => posts.get(id) ?? null);
          return json(outgoing, { data: { ...data, nodes } }, dated());
        }
      }
      const headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (typeof value === 'string' && name !== 'host') headers.set(name, value);
      }
      const method = incoming.method ?? 'GET';
      const response = await fetch(`${behind}${incoming.url ?? '/'}`, {
        method,
        headers,
        body: method === 'GET' || method === 'HEAD' ? undefined : new Uint8Array(body),
        redirect: 'manual',
      });
      // GitHub has the write, and its answer is lost on the way back.
      if (cut) {
        incoming.socket.destroy();
        return undefined;
      }
      const out: Record<string, string> = {};
      response.headers.forEach((value, name) => {
        if (!['content-length', 'content-encoding', 'transfer-encoding'].includes(name)) {
          out[name] = value;
        }
      });
      const answer = Buffer.from(await response.arrayBuffer());
      await waits;
      outgoing.writeHead(response.status, { ...out, ...dated() });
      outgoing.end(answer);
      return undefined;
    })().catch(() => {
      // The test has ended, and the replay server with it: the request goes unanswered.
      outgoing.destroy();
    });
  });
  // Cutting a write's connection, the connections stay open between requests, as GitHub's do, so
  // a network stack that sends a request again when its reused connection drops has one to reuse.
  if (options.cut !== undefined) front.keepAliveTimeout = 60_000;
  await new Promise<void>((resolve) => front.listen(options.port ?? 0, '127.0.0.1', resolve));
  const address = front.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    operations,
    async close() {
      front.closeAllConnections();
      await new Promise((resolve) => front.close(resolve));
    },
  };
}
