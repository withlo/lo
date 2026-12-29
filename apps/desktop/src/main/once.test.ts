import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { once } from 'node:events';
import { createServer as createHttpServer, type IncomingMessage, type Server } from 'node:http';
import { createSecureServer } from 'node:http2';
import { createServer as createHttpsServer } from 'node:https';
import { connect, createServer as createNetServer, Socket } from 'node:net';

import { classifyNetworkError, classifyProxy, neverSent, type FetchInit } from '@lo/github';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { UPLOAD_PROGRESS_EVERY } from './fetch.ts';
import { authorities, onceFetch, routeOf, writesOnce } from './once.ts';
import { AUTHORITY, LOCALHOST } from './test/tls.ts';

/** What reached a test server: each request, with its body. */
interface Arrival {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingMessage['headers'];
  readonly body: string;
}

const closers: (() => void)[] = [];

afterEach(() => {
  for (const close of closers.splice(0)) close();
});

/** Starts `server` on a free port of 127.0.0.1, closed after the test, and gives the port. */
async function listening(server: Server | ReturnType<typeof createNetServer>): Promise<number> {
  const sockets = new Set<Socket>();
  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  closers.push(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return address.port;
}

/**
 * A server that answers each request with `answer`: an answer, `'drop'` to drop the connection
 * without a word, as a proxy cut off does, or `'hold'` to say nothing. `tls` serves https.
 */
async function serving(
  answer: (arrival: Arrival) => { status: number; body?: string } | 'drop' | 'hold' = () => ({
    status: 200,
    body: '{"ok":true}',
  }),
  tls = false,
): Promise<{ origin: string; arrivals: Arrival[] }> {
  const arrivals: Arrival[] = [];
  const server = (tls ? createHttpsServer(LOCALHOST) : createHttpServer()).on(
    'request',
    (asked: IncomingMessage, reply) => {
      const chunks: Buffer[] = [];
      asked.on('data', (chunk: Buffer) => chunks.push(chunk));
      asked.on('end', () => {
        const arrival = {
          method: asked.method ?? '',
          url: asked.url ?? '',
          headers: asked.headers,
          body: Buffer.concat(chunks).toString(),
        };
        arrivals.push(arrival);
        const answered = answer(arrival);
        if (answered === 'hold') return;
        if (answered === 'drop') {
          asked.socket.destroy();
          return;
        }
        reply.writeHead(answered.status, { 'content-type': 'application/json', 'x-seen': '1' });
        reply.end(answered.body);
      });
    },
  );
  const port = await listening(server);
  return { origin: `${tls ? 'https' : 'http'}://localhost:${port}`, arrivals };
}

/** An HTTP proxy that opens tunnels, or answers each `CONNECT` with `refuse`'s status. */
async function httpProxy(
  options: { refuse?: number; tls?: boolean } = {},
): Promise<{ port: number; asked: string[] }> {
  const asked: string[] = [];
  const server = options.tls ? createHttpsServer(LOCALHOST) : createHttpServer();
  server.on('connect', (request: IncomingMessage, client: Socket, head: Buffer) => {
    asked.push(request.url ?? '');
    if (options.refuse !== undefined) {
      client.end(`HTTP/1.1 ${options.refuse} No\r\n\r\n`);
      return;
    }
    const [host = '', port = ''] = (request.url ?? '').split(/:(?=\d+$)/);
    const onward = connect(Number(port), host === 'localhost' ? '127.0.0.1' : host, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      onward.write(head);
      onward.pipe(client).pipe(onward);
    });
    onward.on('error', () => client.destroy());
    client.on('error', () => onward.destroy());
  });
  return { port: await listening(server), asked };
}

/**
 * A SOCKS5 proxy that connects without asking who's asking, by the name it's given, or stops at its
 * greeting or its reply with what `says` gives for that.
 */
async function socksProxy(
  says: { greeting?: number; reply?: number } = {},
): Promise<{ port: number; asked: string[] }> {
  const asked: string[] = [];
  const server = createNetServer((client) => {
    let held = Buffer.alloc(0);
    client.on('data', (chunk: Buffer) => {
      held = Buffer.concat([held, chunk]);
      if (held.length === 3) {
        client.write(Buffer.from([5, says.greeting ?? 0]));
        held = Buffer.alloc(0);
        return;
      }
      const length = held[4] ?? 0;
      if (held[3] !== 3 || held.length < 5 + length + 2) return;
      client.removeAllListeners('data');
      const host = held.subarray(5, 5 + length).toString();
      const port = held.readUInt16BE(5 + length);
      asked.push(`${host}:${port}`);
      if (says.reply !== undefined) {
        client.write(Buffer.from([5, says.reply, 0, 1, 0, 0, 0, 0, 0, 0]));
        return;
      }
      const onward = connect(port, host === 'localhost' ? '127.0.0.1' : host, () => {
        client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
        onward.pipe(client).pipe(onward);
      });
      onward.on('error', () => client.destroy());
      client.on('error', () => onward.destroy());
    });
  });
  return { port: await listening(server), asked };
}

/** A server that takes connections and never says a word, as a TLS handshake that stalls. */
async function silent(): Promise<number> {
  return listening(createNetServer(() => undefined));
}

/** A port nothing listens on. */
async function closedPort(): Promise<number> {
  const server = createNetServer();
  const port = await listening(server);
  server.close();
  return port;
}

/**
 * Breaks the first connection opened from here on, a write's own, with the system's `code`, as the
 * system does when the network goes away under it.
 */
function breaking(): (code: string) => void {
  let first: Socket | undefined;
  const hear = (message: unknown) => {
    const socket: unknown = Reflect.get(Object(message), 'socket');
    if (socket instanceof Socket) first ??= socket;
  };
  subscribe('net.client.socket', hear);
  closers.push(() => unsubscribe('net.client.socket', hear));
  return (code) => first?.destroy(Object.assign(new Error(`read ${code}`), { code }));
}

/** A `fetch` of writes that goes the way `proxy` says, trusting `ca`. */
function writes(proxy = 'DIRECT', ca: () => readonly string[] = () => [AUTHORITY]) {
  return onceFetch({ proxy: () => Promise.resolve(proxy), ca });
}

/** What a failed write threw. */
async function thrown(answer: Promise<unknown>): Promise<unknown> {
  return answer.then(
    () => expect.fail('the write was answered'),
    (error: unknown) => error,
  );
}

const comment = (): FetchInit => ({
  method: 'POST',
  headers: { authorization: 'token t', 'content-type': 'application/json' },
  body: '{"body":"Looks good"}',
  once: true,
});

describe('a write', () => {
  it('goes once, and its whole answer comes back', async () => {
    const { origin, arrivals } = await serving();

    const answer = await writes()(`${origin}/repos/o/r/pulls/1/comments?x=1`, comment());

    expect(answer.status).toBe(200);
    expect(answer.headers.get('content-type')).toBe('application/json');
    expect(await answer.json()).toEqual({ ok: true });
    expect(arrivals).toEqual([
      expect.objectContaining({
        method: 'POST',
        url: '/repos/o/r/pulls/1/comments?x=1',
        body: '{"body":"Looks good"}',
        headers: expect.objectContaining({
          host: new URL(origin).host,
          authorization: 'token t',
          'content-length': '21',
        }) as unknown,
      }),
    ]);
  });

  it('goes without a body where it has none', async () => {
    const { origin, arrivals } = await serving();

    await writes()(`${origin}/x`, { ...comment(), method: 'DELETE', body: null });

    expect(arrivals).toEqual([expect.objectContaining({ method: 'DELETE', body: '' })]);
  });

  it('goes over HTTP/1.1, straight or through a proxy, though GitHub has HTTP/2', async () => {
    const versions: string[] = [];
    const server = createSecureServer({ ...LOCALHOST, allowHTTP1: true }, (asked, reply) => {
      versions.push(asked.httpVersion);
      reply.end();
    });
    const port = await listening(server);
    const proxy = await httpProxy();

    await writes()(`https://localhost:${port}/x`, comment());
    await writes(`PROXY 127.0.0.1:${proxy.port}`)(`https://localhost:${port}/x`, comment());

    expect(versions).toEqual(['1.1', '1.1']);
  });

  it('leaves no connection open once it’s answered', async () => {
    const server = createHttpServer((_, reply) => reply.end('{}'));
    let closed = 0;
    server.on('connection', (socket) => socket.on('close', () => (closed += 1)));
    const port = await listening(server);

    await writes()(`http://localhost:${port}/x`, comment());

    await vi.waitFor(() => expect(closed).toBe(1));
  });

  it('whose connection drops before its answer is never sent again, and fails as lost', async () => {
    const { origin, arrivals } = await serving(() => 'drop');

    const error = await thrown(writes()(`${origin}/graphql`, comment()));

    expect(arrivals).toHaveLength(1);
    expect([classifyNetworkError(error), neverSent(error)]).toEqual(['lost', false]);
  });

  it.for(['ENETDOWN', 'EHOSTUNREACH', 'ENETUNREACH', 'ERR_SSL_BAD_RECORD_TYPE'])(
    'that breaks with %s once it has gone may be done, straight or through a proxy',
    async (code) => {
      const fail = async (proxy: (port: number) => string) => {
        const breaks = breaking();
        const { origin, arrivals } = await serving(() => {
          breaks(code);
          return 'hold';
        });
        const error = await thrown(
          writes(proxy(Number(new URL(origin).port)))(`${origin}/graphql`, comment()),
        );
        expect(arrivals).toHaveLength(1);
        return [classifyNetworkError(error), error instanceof Error ? error.message : error];
      };

      expect(await fail(() => 'DIRECT')).toEqual(['lost', `read ${code}`]);
      // A proxy that forwards, whose connection is the one that breaks.
      expect(await fail((port) => `PROXY 127.0.0.1:${port}`)).toEqual(['lost', `read ${code}`]);
    },
  );

  it.for(['PROXY', 'SOCKS5'])('that breaks in a %s’s tunnel may be done', async (kind) => {
    const { port } = await (kind === 'PROXY' ? httpProxy() : socksProxy());
    const breaks = breaking();
    const { origin, arrivals } = await serving(() => {
      breaks('ENETDOWN');
      return 'hold';
    }, true);

    const error = await thrown(writes(`${kind} 127.0.0.1:${port}`)(`${origin}/graphql`, comment()));

    expect(arrivals).toHaveLength(1);
    expect(classifyNetworkError(error)).toBe('lost');
  });

  it('that breaks halfway through its answer may be done', async () => {
    const breaks = breaking();
    const port = await listening(
      createHttpServer((_, reply) => {
        reply.writeHead(201, { 'content-length': '100' });
        reply.write('{"id":');
      }),
    );
    const cut: FetchInit = { ...comment(), answerBegan: () => breaks('ENETDOWN') };

    const error = await thrown(writes()(`http://localhost:${port}/graphql`, cut));

    expect(classifyNetworkError(error)).toBe('lost');
  });

  it('whose connection never opens was never sent', async () => {
    const down = await closedPort();

    const error = await thrown(writes()(`http://localhost:${down}/graphql`, comment()));

    expect(classifyNetworkError(error)).toBe('offline');
  });

  it('whose handshake with GitHub is cut off was never sent, straight or through a proxy', async () => {
    // Once the handshake has begun, at the one address it listens on: what's said of a second that never
    // opened would stand in for it.
    const cut = await listening(
      createNetServer((socket) => socket.once('data', () => socket.resetAndDestroy())),
    );
    const { port } = await httpProxy();
    const fail = async (proxy: string) => {
      const error = await thrown(writes(proxy)(`https://127.0.0.1:${cut}/graphql`, comment()));
      // The system says what it says of one cut off on its way.
      return [classifyNetworkError(error), neverSent(error)];
    };

    expect(await fail('DIRECT')).toEqual(['lost', true]);
    expect(await fail(`PROXY 127.0.0.1:${port}`)).toEqual(['lost', true]);
  });

  it('a forwarding proxy turns away was never sent', async () => {
    const asking = await serving(() => ({ status: 407 }));
    const { port } = new URL(asking.origin);

    const error = await thrown(
      writes(`PROXY 127.0.0.1:${port}`)('http://github.test/graphql', comment()),
    );

    expect(classifyNetworkError(error)).toBe('refused');
  });

  it('goes over TLS, trusting only the authorities it was given', async () => {
    const { origin, arrivals } = await serving(undefined, true);

    expect((await writes()(`${origin}/graphql`, comment())).status).toBe(200);
    const error = await thrown(writes('DIRECT', authorities)(`${origin}/graphql`, comment()));

    expect(classifyNetworkError(error)).toBe('refused');
    expect(arrivals).toHaveLength(1);
  });

  it('goes through an HTTP proxy, or an HTTPS one, by a tunnel', async () => {
    const { origin, arrivals } = await serving(undefined, true);
    const plain = await httpProxy();
    const secure = await httpProxy({ tls: true });

    const through = await writes(`PROXY 127.0.0.1:${plain.port}`)(`${origin}/graphql`, comment());
    const securely = await writes(`HTTPS localhost:${secure.port}`)(`${origin}/x`, comment());

    expect([through.status, securely.status]).toEqual([200, 200]);
    expect(plain.asked).toEqual([new URL(origin).host]);
    expect(secure.asked).toEqual([new URL(origin).host]);
    expect(arrivals).toHaveLength(2);
  });

  it('goes through a SOCKS5 proxy, which finds GitHub by name', async () => {
    const { origin, arrivals } = await serving(undefined, true);
    const socks = await socksProxy();

    await writes(`SOCKS5 127.0.0.1:${socks.port}`)(`${origin}/graphql`, comment());

    expect(socks.asked).toEqual([new URL(origin).host]);
    expect(arrivals).toHaveLength(1);
  });

  it('stops when its proxy fails, and never goes another way, even when DIRECT comes next', async () => {
    const { origin, arrivals } = await serving(undefined, true);
    const asking = await httpProxy({ refuse: 407 });
    const refusing = await httpProxy({ refuse: 502 });
    const down = await closedPort();
    const fail = async (proxy: string) => {
      const error = await thrown(writes(`${proxy}; DIRECT`)(`${origin}/x`, comment()));
      return [
        classifyNetworkError(error),
        classifyProxy(error),
        error instanceof Error ? error.message : error,
      ];
    };

    expect(await fail(`PROXY 127.0.0.1:${asking.port}`)).toEqual([
      'refused',
      'signIn',
      // Only where the proxy is, and what it answered, for Details.
      `127.0.0.1:${asking.port}\n407`,
    ]);
    expect(await fail(`PROXY 127.0.0.1:${refusing.port}`)).toEqual([
      'tunnel',
      'refused',
      `127.0.0.1:${refusing.port}\n502`,
    ]);
    expect(await fail(`PROXY 127.0.0.1:${down}`)).toEqual([
      'offline',
      'refused',
      `127.0.0.1:${down}\nECONNREFUSED`,
    ]);
    const signIn = await socksProxy({ greeting: 0xff });
    expect(await fail(`SOCKS5 127.0.0.1:${signIn.port}`)).toEqual([
      'refused',
      'signIn',
      `127.0.0.1:${signIn.port}\nUND_ERR_SOCKS5_AUTH_REJECTED`,
    ]);
    const unruly = await socksProxy({ reply: 2 });
    expect(await fail(`SOCKS5 127.0.0.1:${unruly.port}`)).toEqual([
      'tunnel',
      'refused',
      `127.0.0.1:${unruly.port}\nUND_ERR_SOCKS5_REPLY_2`,
    ]);
    expect(arrivals).toEqual([]);
    expect([asking.asked, refusing.asked]).toEqual([
      [new URL(origin).host],
      [new URL(origin).host],
    ]);
  });

  it('blames its proxy only when the proxy failed, not GitHub’s handshake timing out through the tunnel', async () => {
    const github = await silent();
    const tunnel = await httpProxy();
    const stalled = await silent();
    const fail = async (proxy: string) => {
      const timing = onceFetch({
        proxy: () => Promise.resolve(proxy),
        ca: () => [AUTHORITY],
        timeout: 250,
      });
      const error = await thrown(timing(`https://localhost:${github}/graphql`, comment()));
      return [
        classifyNetworkError(error),
        classifyProxy(error),
        error instanceof Error ? error.message : error,
      ];
    };

    expect((await fail('DIRECT')).slice(0, 2)).toEqual(['offline', undefined]);
    expect(await fail(`PROXY 127.0.0.1:${tunnel.port}; DIRECT`)).toEqual([
      'offline',
      undefined,
      `127.0.0.1:${tunnel.port}\nUND_ERR_CONNECT_TIMEOUT`,
    ]);
    expect(tunnel.asked).toEqual([`localhost:${github}`]);
    // An HTTPS proxy whose own handshake stalls is the proxy's.
    expect(await fail(`HTTPS localhost:${stalled}`)).toEqual([
      'offline',
      'refused',
      `localhost:${stalled}\nUND_ERR_CONNECT_TIMEOUT`,
    ]);
  });

  it('through a proxy Lo cant take fails as never sent', async () => {
    const { origin, arrivals } = await serving();
    const fail = (proxy: string) => thrown(writes(proxy)(`${origin}/x`, comment()));

    expect(classifyNetworkError(await fail('SOCKS 127.0.0.1:1080; DIRECT'))).toBe('refused');
    expect(classifyNetworkError(await fail('QUIC 127.0.0.1:443'))).toBe('refused');
    expect(classifyNetworkError(await fail(''))).toBe('refused');
    expect(arrivals).toEqual([]);
  });

  it('given up is cancelled, and fails with its reason', async () => {
    let arrived: (() => void) | undefined;
    const reached = new Promise<void>((resolve) => {
      arrived = resolve;
    });
    const { origin, arrivals } = await serving(() => {
      arrived?.();
      return 'hold';
    });
    const giveUp = new AbortController();
    const why = new Error('given up');

    const answer = writes()(`${origin}/x`, { ...comment(), signal: giveUp.signal });
    await reached;
    giveUp.abort(why);

    expect(await thrown(answer)).toBe(why);
    expect(arrivals).toHaveLength(1);
  });

  it('given up before it goes never goes', async () => {
    const { origin, arrivals } = await serving();
    const why = new Error('given up');
    const giveUp = new AbortController();
    const asking = onceFetch({
      proxy: () => {
        giveUp.abort(why);
        return Promise.resolve('DIRECT');
      },
      ca: () => [AUTHORITY],
    });
    const given = { ...comment(), signal: giveUp.signal };

    expect(await thrown(asking(`${origin}/x`, given))).toBe(why);
    expect(await thrown(writes()(`${origin}/x`, given))).toBe(why);
    expect(arrivals).toEqual([]);
  });

  it('tells how much of its body has gone, once more as the answer starts', async () => {
    const { origin, arrivals } = await serving();
    const uploadProgress = vi.fn<(sent: number, total: number) => void>();
    const body = 'x'.repeat(200_000);

    const upload: FetchInit = { ...comment(), body, uploadProgress };

    await writes()(`${origin}/upload`, upload);

    expect(arrivals[0]?.body).toBe(body);
    // Said ahead, though it goes a piece at a time.
    expect(arrivals[0]?.headers['content-length']).toBe('200000');
    expect(uploadProgress).toHaveBeenLastCalledWith(200_000, 200_000);
  });

  it('tells of its body only as more of it has gone, and no longer once it fails', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    closers.push(() => vi.useRealTimers());
    const breaks = breaking();
    const { origin } = await serving(() => 'hold');
    const uploadProgress = vi.fn<(sent: number, total: number) => void>();
    const upload: FetchInit = { ...comment(), body: 'x'.repeat(200_000), uploadProgress };

    const answer = thrown(writes()(`${origin}/upload`, upload));
    await vi.waitFor(() => expect(uploadProgress).toHaveBeenLastCalledWith(200_000, 200_000));
    vi.advanceTimersByTime(3 * UPLOAD_PROGRESS_EVERY);
    const told = uploadProgress.mock.calls.map(([sent]) => sent);
    expect(told).toEqual([...new Set(told)]);

    breaks('ECONNRESET');
    await answer;
    expect(vi.getTimerCount()).toBe(0);
  });
});

it('a write takes the first way Chromium names, and only one it can take', () => {
  const ipv6 = '[::1]';
  expect(routeOf('DIRECT')).toEqual({ kind: 'direct' });
  expect(routeOf('PROXY proxy:80; DIRECT')).toEqual({
    kind: 'proxy',
    uri: 'http://proxy/',
    shown: 'proxy:80',
  });
  expect(routeOf('HTTPS secure.proxy:443').kind).toBe('proxy');
  expect(routeOf(`SOCKS5 ${ipv6}:1081`)).toEqual({
    kind: 'proxy',
    uri: `socks5://${ipv6}:1081`,
    shown: `${ipv6}:1081`,
  });
  for (const answer of ['SOCKS s:1080', 'SOCKS4 s:1080', 'QUIC proxy:443', 'PROXY nowhere']) {
    expect(routeOf(answer)).toEqual({ kind: 'unsupported', shown: answer });
  }
  expect(routeOf('')).toEqual({ kind: 'unsupported', shown: 'no way at all' });
});

it('writes go the way that sends them once, and reads the usual way', async () => {
  const reads = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(new Response('read')));
  const sending = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(new Response('write')));
  const routed = writesOnce(reads, sending);

  await routed('https://api.github.com/graphql', { method: 'POST', once: true } as FetchInit);
  await routed('https://api.github.com/graphql', { method: 'POST' });
  await routed('https://api.github.com/user');

  expect(sending.mock.calls.map(([, init]) => init?.method)).toEqual(['POST']);
  expect(reads).toHaveBeenCalledTimes(2);
});
