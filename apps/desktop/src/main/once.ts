// Main's writes to GitHub, sent at most once, over Node's HTTP stack (undici).
//
// Chromium's network stack, which every read takes (`fetch.ts`), sends a request again by itself,
// whatever its method, when the kept-alive connection it reused drops before any of the answer
// comes: a comment would post twice. undici never sends a request again once it has gone, and says
// when one starts on its open connection: one that fails after that may have reached GitHub, whatever
// the system says of it, and one that fails before never did. Each write gets a dispatcher of its own,
// for one HTTP/1.1 connection that's closed once the write is answered, so it never goes on a
// connection that may already be dead. It takes the way Chromium names first for the address
// (`session.resolveProxy`), so it follows the same proxy settings, PAC included, as reads, and never
// another: a proxy that fails stops the write.

import { Readable } from 'node:stream';
import { getCACertificates } from 'node:tls';

import type { FetchInit } from '@lo/github';
import { Agent, Pool, ProxyAgent, request, type buildConnector, type Dispatcher } from 'undici';

import { UPLOAD_PROGRESS_EVERY } from './fetch.ts';

/** The first way Chromium names for an address: straight there, a proxy, or one Lo can't take. */
export type Route =
  | { readonly kind: 'direct' }
  | { readonly kind: 'proxy'; readonly uri: string; readonly shown: string }
  | { readonly kind: 'unsupported'; readonly shown: string };

/** The proxies Chromium names that a write can go through, as the URL scheme for each. */
const SCHEMES: Readonly<Record<string, string>> = {
  PROXY: 'http',
  HTTPS: 'https',
  SOCKS5: 'socks5',
};

/**
 * The first way Chromium's answer for an address, such as `PROXY proxy:3128; DIRECT`, names. Only
 * the first: when a proxy fails, a write stops rather than go another way. A SOCKS4 or QUIC proxy
 * is one Lo can't take.
 */
export function routeOf(answer: string): Route {
  const first = answer.split(';')[0]?.trim() ?? '';
  const [scheme = '', address = '', ...rest] = first.split(/\s+/);
  if (scheme === 'DIRECT' && address === '') return { kind: 'direct' };
  const shown = first === '' ? 'no way at all' : first;
  const protocol = Object.hasOwn(SCHEMES, scheme) ? SCHEMES[scheme] : undefined;
  const hostAndPort = /^(?:\[[0-9a-fA-F:.]+\]|[^\s/@:[\]]+):\d{1,5}$/.test(address);
  const uri = protocol && hostAndPort ? URL.parse(`${protocol}://${address}`) : null;
  if (uri === null || rest.length > 0) return { kind: 'unsupported', shown };
  return { kind: 'proxy', uri: uri.href, shown: address };
}

let trusted: readonly string[] | undefined;

/**
 * The certificate authorities a write trusts: those Node's `--use-system-ca` does, which are
 * Node's bundled roots, any `NODE_EXTRA_CA_CERTS` names, and the ones the system trusts that Node
 * reads (on macOS, those the keychain's trust settings mark trusted).
 */
export function authorities(): readonly string[] {
  trusted ??= [...new Set([...getCACertificates('default'), ...getCACertificates('system')])];
  return trusted;
}

export interface OnceOptions {
  /** Chromium's answer for the way a request to `address` goes, as `session.resolveProxy` says. */
  readonly proxy: (address: string) => Promise<string>;
  /** The certificate authorities to trust, as PEM. */
  readonly ca: () => readonly string[];
  /**
   * How long each step of opening a write's connection may take, in ms. Unless given, it's
   * undici's: 10 s to open a connection, and 5 s for each step once a SOCKS5 proxy is reached.
   */
  readonly timeout?: number;
}

/**
 * A write a proxy stopped before it went to GitHub, with a code GitHub's client classifies into why
 * (`classifyProxy` in `@lo/github`). Its message is only what Details shows: the proxy's address,
 * and the status it answered or the system's code.
 */
export class ProxyStopped extends Error {
  override name = 'ProxyStopped';
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

/** A write whose connection to GitHub, through a proxy Lo had reached, timed out before it went. */
class GithubTimedOut extends Error {
  override name = 'GithubTimedOut';
  /** As undici says of a connection too slow to open, which GitHub's client classifies. */
  readonly code = 'UND_ERR_CONNECT_TIMEOUT';
}

/**
 * A write that failed once it had started on its open connection, so GitHub may have done it, though
 * the system can say of it what it says of a connection that never opened, as `ENETDOWN` when the
 * network goes away. GitHub's client goes by the name (`classifyNetworkError` in `@lo/github`). Its
 * message is only what Details shows: what `error` said.
 */
class AnswerLost extends Error {
  override name = 'AnswerLost';

  constructor(error: unknown) {
    super(error instanceof Error ? error.message : String(error));
  }
}

/**
 * A write that failed before it started, so GitHub never had it, though the system can say of it what
 * it says of one cut off on its way, as `ECONNRESET` during the TLS handshake. GitHub's client goes by
 * the name (`neverSent` in `@lo/github`), and by the code, `error`'s, for why.
 */
class NeverSent extends Error {
  override name = 'NeverSent';
  readonly code: string;

  constructor(error: unknown) {
    super(error instanceof Error ? error.message : String(error));
    this.code = codeOf(error);
  }
}

/** Statuses whose answer has no body. */
const NO_BODY: ReadonlySet<number> = new Set([204, 205, 304]);

/** How much of a body goes to undici at a time, so an upload's progress can be told. */
const CHUNK = 64 * 1024;

/**
 * A `fetch` that sends each request once, never again by itself, and reads the whole answer before
 * resolving. It follows no redirect: one is the answer. A request given up through its signal is
 * cancelled, and fails with the signal's reason. One that fails any other way once it has started on
 * its connection is one whose answer was lost ({@link AnswerLost}); before that, it was never sent
 * ({@link NeverSent}), or its proxy stopped it ({@link ProxyStopped}). One whose `init` has an
 * `uploadProgress` hears how much of its body has gone every {@link UPLOAD_PROGRESS_EVERY} ms while
 * that changes, and once more as the answer starts, and one with an `answerBegan` hears as the answer
 * starts.
 */
export function onceFetch(options: OnceOptions): typeof globalThis.fetch {
  return async (input, init?: FetchInit) => {
    const asked = new Request(input, init);
    const { signal } = asked;
    signal.throwIfAborted();
    const body = asked.body === null ? undefined : Buffer.from(await asked.arrayBuffer());
    const route = routeOf(await options.proxy(asked.url));
    signal.throwIfAborted();
    if (route.kind === 'unsupported') {
      throw new ProxyStopped(route.shown, 'ERR_NO_SUPPORTED_PROXIES');
    }
    const headers: Record<string, string> = {};
    asked.headers.forEach((value, name) => {
      headers[name] = value;
    });
    if (body !== undefined) headers['content-length'] = String(body.length);
    const tls = { ca: [...options.ca()], rejectUnauthorized: true };
    const { timeout } = options;
    /** Whether the connection to the proxy opened: one that takes too long after it is GitHub's. */
    let reached = false;
    /** Whether the request started on its open connection, so GitHub may have it. */
    let went = false;
    // One HTTP/1.1 connection, for this write alone.
    const dispatcher: Dispatcher =
      route.kind === 'direct'
        ? new Agent({
            connect: { ...tls, ...(timeout === undefined ? {} : { timeout }) },
            allowH2: false,
            connections: 1,
          })
        : new ProxyAgent({
            uri: route.uri,
            requestTls: tls,
            // Only for an HTTPS proxy: given it, undici would speak TLS to a SOCKS5 proxy too.
            ...(route.uri.startsWith('https:') ? { proxyTls: tls } : {}),
            ...(timeout === undefined ? {} : { connectTimeout: timeout }),
            // The client to an HTTP or HTTPS proxy, as undici makes it, telling as it connects.
            clientFactory: (origin, made) =>
              new Pool(
                origin,
                opening(made, () => {
                  reached = true;
                }),
              ),
            allowH2: false,
            connections: 1,
          });
    const listener = init?.uploadProgress;
    const progress = listener && body ? reportProgress(body.length, listener) : undefined;
    try {
      const answer = await request(asked.url, {
        dispatcher: dispatcher.compose(
          (dispatch) => (to, handler) =>
            dispatch(
              to,
              starting(handler, () => {
                went = true;
              }),
            ),
        ),
        method: asked.method,
        headers,
        body: progress && body ? progress.chunks(body) : body,
        signal,
      });
      progress?.report();
      progress?.stop();
      try {
        init?.answerBegan?.();
      } catch {
        // Whoever listens can't stop the request.
      }
      const bytes = Buffer.from(await answer.body.arrayBuffer());
      const answered = new Headers();
      for (const [name, values] of Object.entries(answer.headers)) {
        for (const value of typeof values === 'string' ? [values] : (values ?? [])) {
          answered.append(name, value);
        }
      }
      return new Response(NO_BODY.has(answer.statusCode) ? null : bytes, {
        status: answer.statusCode,
        statusText: answer.statusText,
        headers: answered,
      });
    } catch (error) {
      if (signal.aborted) throw error;
      const refused = route.kind === 'proxy' ? refusedBy(error, route.shown) : undefined;
      if (refused) throw refused;
      if (went) throw new AnswerLost(error);
      throw route.kind === 'proxy' ? unopened(error, route.shown, reached) : new NeverSent(error);
    } finally {
      progress?.stop();
      void dispatcher.destroy().catch(() => undefined);
    }
  };
}

/**
 * Sends the requests whose `init` says `once`, writes, through `writes`, and the rest through
 * `reads`.
 */
export function writesOnce(
  reads: typeof globalThis.fetch,
  writes: typeof globalThis.fetch,
): typeof globalThis.fetch {
  return (input, init?: FetchInit) =>
    init?.once === true ? writes(input, init) : reads(input, init);
}

/**
 * `options` for the client to a proxy, as undici makes them, with `opened` called as each of its
 * connections to the proxy opens.
 */
function opening(options: object, opened: () => void): Pool.Options {
  const connect: unknown = Reflect.get(options, 'connect');
  if (typeof connect !== 'function') return { ...options };
  return {
    ...options,
    connect: (to: buildConnector.Options, callback: buildConnector.Callback): void => {
      Reflect.apply(connect, undefined, [
        to,
        (...args: Parameters<buildConnector.Callback>) => {
          if (args[0] === null) opened();
          callback(...args);
        },
      ]);
    },
  };
}

/** `handler`, with `started` called as its request starts on its open connection, before any of it goes. */
function starting(
  handler: Dispatcher.DispatchHandler,
  started: () => void,
): Dispatcher.DispatchHandler {
  return {
    onRequestStart: (controller, context: unknown) => {
      started();
      handler.onRequestStart?.(controller, context);
    },
    onResponseStart: (...answer) => handler.onResponseStart?.(...answer),
    onResponseData: (...answer) => handler.onResponseData?.(...answer),
    onResponseEnd: (...answer) => handler.onResponseEnd?.(...answer),
    onResponseError: (...failure) => handler.onResponseError?.(...failure),
  };
}

/** The code on `error`, such as `ECONNREFUSED`, or nothing. */
function codeOf(error: unknown): string {
  const code = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined;
  return typeof code === 'string' ? code : '';
}

/**
 * What `error`, from a write through the proxy `shown`, says when the proxy itself stopped the write:
 * it asked Lo to sign in, or wouldn't connect to GitHub. Nothing for any other error. It says only
 * where the proxy is, and what it answered or the system's code, a line each, as {@link unopened}'s
 * does.
 */
function refusedBy(error: unknown, shown: string): ProxyStopped | undefined {
  const code = codeOf(error);
  // A proxy's answer to `CONNECT`, or its refusal of a request for an `http` address it forwards.
  const answered = /^Proxy (?:response|Authentication Required) \((\d{3})\)/.exec(
    error instanceof Error ? error.message : '',
  );
  const status = answered?.[1];
  if (status === '407' || code.startsWith('UND_ERR_SOCKS5_AUTH')) {
    return new ProxyStopped(
      status === undefined ? `${shown}\n${code}` : `${shown}\n${status}`,
      'ERR_PROXY_AUTH_REQUESTED',
    );
  }
  if (status !== undefined || code === 'UND_ERR_PRX_CONN' || code.startsWith('UND_ERR_SOCKS5_')) {
    return new ProxyStopped(`${shown}\n${status ?? code}`, 'ERR_TUNNEL_CONNECTION_FAILED');
  }
  return undefined;
}

/**
 * What `error`, from a write through the proxy `shown` that failed before it went, says when its
 * connection never opened: the proxy couldn't be reached. Once Lo had `reached` an HTTP or HTTPS
 * proxy, a connection that took too long to open was GitHub's, through the proxy's tunnel. Anything
 * else says only that it was never sent.
 */
function unopened(error: unknown, shown: string, reached: boolean): Error {
  const code = codeOf(error);
  // The handshake with GitHub, through the tunnel, timed out: the proxy did its part.
  if (reached && code === 'UND_ERR_CONNECT_TIMEOUT') {
    return new GithubTimedOut(`${shown}\n${code}`);
  }
  // A connection that never opened, through a proxy, is the proxy's. Lo doesn't see a SOCKS5
  // proxy's connection open, so one through it that took too long is the proxy's too.
  if (
    /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|E\w+UNREACH|ENETDOWN|UND_ERR_CONNECT_TIMEOUT)$/.test(code)
  ) {
    return new ProxyStopped(`${shown}\n${code}`, code);
  }
  return new NeverSent(error);
}

/**
 * Hands a body to undici a chunk at a time, telling `listener` how much has gone every
 * {@link UPLOAD_PROGRESS_EVERY} ms while that changes, until stopped. `report` reports it now.
 */
function reportProgress(
  total: number,
  listener: (sent: number, total: number) => void,
): { chunks(body: Buffer): Readable; report(): void; stop(): void } {
  let sent = 0;
  let heard: number | undefined;
  const report = () => {
    if (heard === sent) return;
    heard = sent;
    try {
      listener(sent, total);
    } catch {
      // Whoever listens can't stop the request.
    }
  };
  const timer = setInterval(report, UPLOAD_PROGRESS_EVERY);
  return {
    chunks: (body) =>
      Readable.from(
        (function* () {
          for (let at = 0; at < body.length; at += CHUNK) {
            const chunk = body.subarray(at, at + CHUNK);
            yield chunk;
            sent += chunk.length;
          }
        })(),
        { objectMode: false },
      ),
    report,
    stop: () => clearInterval(timer),
  };
}
