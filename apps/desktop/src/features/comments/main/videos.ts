// Videos for the window, attached to posts on GitHub. The window's player asks for each on the media
// scheme (`ipc/media.ts`), a part at a time, as players do; main fetches the part, and hands it on
// as it comes.
//
// - **Where:** each request goes over `https` on the default port, with no user name, to one of the
//   hosts GitHub keeps attachments on, and no redirect is followed but an attachment's to GitHub's
//   store on S3 (`mayFetch`). They're files, not GitHub's API, so they take no turn in the account's
//   queue, as images don't.
// - **Who asks:** the account the video's view acts as, or nobody. What was read of a video is kept
//   for that account alone: what one tab's account could see never reaches another's.
// - **The token** goes only to an attachment's address on github.com, which answers with where its
//   file is, at an address signed for a few minutes. That address, or the one that came signed with
//   the post (`signatures.ts`), is used for each part while it's good. Once its host doesn't take
//   it, it's found again, and the same part asked for there, so a video paused for an hour plays on.
//   One github.com doesn't open is where its post says once it's read again.
// - **What's served:** an MP4, MOV or WebM video, by its first bytes alone, of 100 MiB at most, as
//   GitHub takes them. A host that sends nothing for 15 s has stopped. One that stops, can't be
//   reached or can't answer now is asked again up to three times, after a wait each time, from where
//   it stopped. Anything else fails.
// - **Its first picture** takes a player several parts, one after another: the start, the end, where
//   many files keep their index, then the start again. So the first part asked for fetches the start
//   and the end together, and they're kept, 32 MiB of the videos played last at most.
// - **A paused video** holds no connection for long: a part nobody has read from for a few seconds
//   lets its request go, and asks for the rest once it's read again.

import {
  ATTACHMENT_KINDS,
  bytesAgree,
  VIDEO_LIMIT,
  type AttachmentKind,
  type Token,
} from '@lo/github';

import type { VideoAsked } from '../../../ipc/media.ts';
import type { ServedVideo } from '../../../main/security.ts';
import { isAttachment, isFor, mayFetch } from './images.ts';
import { SIGNED_FOR, type Signatures } from './signatures.ts';

/** What a post's video may be, and how it's fetched. */
export interface VideoLimits {
  /** The most bytes a video may be. */
  bytes: number;
  /** How much of its start and its end is fetched first, and kept. */
  head: number;
  tail: number;
  /** The most bytes of starts and ends kept. */
  kept: number;
  /** How long a host may send nothing, in milliseconds. */
  patience: number;
  /** How long a part may go unread before its request is let go, in milliseconds. */
  idle: number;
  /** How long to wait before each time a host that couldn't answer is asked again, in milliseconds. */
  waits: readonly number[];
}

export const VIDEO_LIMITS: VideoLimits = {
  bytes: VIDEO_LIMIT,
  head: 256 * 1024,
  tail: 64 * 1024,
  kept: 32 * 1024 * 1024,
  patience: 15_000,
  idle: 3_000,
  waits: [1_000, 2_000, 4_000],
};

/** The kinds of video GitHub takes: MOV last, since one that starts as an MP4 does plays as one. */
const KINDS: readonly AttachmentKind[] = ['mp4', 'webm', 'mov'];

/** What's asked for of a host: only the types Lo serves. */
const ACCEPT = KINDS.map((kind) => ATTACHMENT_KINDS[kind].contentType).join(', ');

const REDIRECTS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/** What a host answers where it hasn't got a file, or won't give it, as at an address it signed once. */
const REFUSED: ReadonlySet<number> = new Set([400, 401, 403, 404, 410]);

/**
 * Why a video wasn't served, or stopped. Its message names a host at most, never an address's query
 * or a header.
 */
export class VideoError extends Error {
  override name = 'VideoError';
  /** Whether it may come if it's asked for again: its host couldn't be reached, or not answer now. */
  readonly passing: boolean;

  constructor(message: string, passing = false) {
    super(message);
    this.passing = passing;
  }
}

export interface VideosOptions {
  /** The `fetch` videos come through, which hands over each answer as it begins. */
  fetch: typeof globalThis.fetch;
  /**
   * The login of the account view `view` acts as, as the window asks for a video in it, or nothing
   * for a view acting as nobody, or no such view.
   */
  acting(view: string): string | undefined;
  /** Account `login`'s token, read as an attachment's request starts. */
  token(login: string): Promise<Token | undefined>;
  /** The addresses GitHub signed for posts' attachments, for each account that read them. */
  signatures?: Pick<Signatures, 'find' | 'drop' | 'renew'> | undefined;
  /** Where to send a request for `address`: the address itself, or in a test run, a stand-in. */
  route?: ((address: URL) => string) | undefined;
  /** A video stopped partway, which the window hears only as an answer that ended. */
  stopped?: ((error: unknown) => void) | undefined;
  now?: (() => number) | undefined;
  limits?: Partial<VideoLimits> | undefined;
}

/** A video at its lasting address, as account `as` or nobody sees it, and what it's kept by. */
interface Source {
  readonly asked: VideoAsked;
  readonly as: string | undefined;
  readonly key: string;
}

/** What's known of a video from its start and its end. */
interface Video {
  readonly contentType: string;
  readonly size: number;
  readonly head: Uint8Array<ArrayBuffer>;
  readonly tail: Uint8Array<ArrayBuffer>;
}

/** Part of a video, as its host sends it. */
interface Sending {
  /** The first byte it sends, and how many the whole video has. */
  readonly first: number;
  readonly size: number;
  /** The next bytes of it, or nothing at its end. */
  next(): Promise<Uint8Array | undefined>;
  stop(): void;
}

/** Fetches the videos the window plays, a part at a time. */
export class Videos {
  readonly #options: VideosOptions;
  readonly #limits: VideoLimits;
  readonly #now: () => number;
  /** The starts and ends kept, the one served last at the end. */
  readonly #kept = new Map<string, Video>();
  #keptBytes = 0;
  /** The starts and ends being fetched, so several parts asked for at once fetch them once. */
  readonly #loading = new Map<string, Promise<Video>>();
  /** Where attachments' files are, while that address is good, and those being found. */
  readonly #places = new Map<string, { readonly address: URL; readonly until: number }>();
  readonly #finding = new Map<string, Promise<URL>>();

  constructor(options: VideosOptions) {
    this.#options = options;
    this.#limits = { ...VIDEO_LIMITS, ...options.limits };
    this.#now = options.now ?? Date.now;
  }

  /**
   * The part of the video `asked` asks for that `range`, a player's `Range`, names, or all of it, as
   * the account its view acts as now. Throws a {@link VideoError}.
   */
  async open(asked: VideoAsked, range?: string): Promise<ServedVideo> {
    const as = this.#options.acting(asked.view);
    if (!isFor(asked, as)) throw new VideoError('the tab it’s in acts as another account now');
    const key = `${as === undefined ? 'nobody' : `@${as.toLowerCase()}`} ${asked.address}`;
    const source: Source = { asked, as, key };
    const video = await this.#known(source);
    const part = range === undefined ? undefined : readRange(range, video.size);
    if (range !== undefined && part === undefined) {
      throw new VideoError('the player asked for a part it doesn’t have');
    }
    const [first, last] = part ?? [0, video.size - 1];
    return {
      contentType: video.contentType,
      size: video.size,
      range: part,
      body: this.#body(source, video, first, last),
    };
  }

  /** What's known of `source`: kept, or fetched and checked. */
  async #known(source: Source): Promise<Video> {
    const { key } = source;
    const kept = this.#kept.get(key);
    if (kept) {
      this.#kept.delete(key);
      this.#kept.set(key, kept);
      return kept;
    }
    let loading = this.#loading.get(key);
    if (loading === undefined) {
      loading = this.#tried(() => this.#opened(source))
        .then((video) => {
          this.#keep(key, video);
          return video;
        })
        .finally(() => this.#loading.delete(key));
      this.#loading.set(key, loading);
    }
    return loading;
  }

  #keep(key: string, video: Video): void {
    this.#kept.set(key, video);
    this.#keptBytes += video.head.length + video.tail.length;
    for (const [oldest, { head, tail }] of this.#kept) {
      if (this.#keptBytes <= this.#limits.kept) break;
      this.#kept.delete(oldest);
      this.#keptBytes -= head.length + tail.length;
    }
  }

  /** Runs `fetch`, and again after each wait while what failed may pass. */
  async #tried<T>(fetch: () => Promise<T>, stop?: AbortSignal): Promise<T> {
    for (const wait of this.#limits.waits) {
      try {
        return await fetch();
      } catch (error) {
        if (!(error instanceof VideoError) || !error.passing || stop?.aborted) throw error;
      }
      await new Promise<void>((resolve) => setTimeout(resolve, wait));
      stop?.throwIfAborted();
    }
    return fetch();
  }

  /** Fetches `source`'s start and end together, and checks them. */
  async #opened(source: Source): Promise<Video> {
    const { bytes, head, tail } = this.#limits;
    const [start, end] = await Promise.all([
      this.#read(source, `bytes=0-${head - 1}`, head),
      // Without it, the player asks for the end as it does for any other part.
      this.#read(source, `bytes=-${tail}`, tail).catch(() => undefined),
    ]);
    if (start.first !== 0) throw new VideoError('its host sent another part than the start');
    if (start.size > bytes) throw new VideoError(`it’s more than ${bytes} bytes`);
    const kind = KINDS.find((each) => bytesAgree(each, start.bytes));
    if (kind === undefined) throw new VideoError('it’s something other than an MP4, MOV or WebM');
    const ends = end?.size === start.size && end.first + end.bytes.length === end.size;
    return {
      contentType: ATTACHMENT_KINDS[kind].contentType,
      size: start.size,
      head: start.bytes,
      tail: ends ? end.bytes : new Uint8Array(),
    };
  }

  /** Up to `most` bytes of the part of `source` that `range` names, whole. */
  async #read(source: Source, range: string, most: number) {
    const sending = await this.#send(source, range);
    const bytes = new Uint8Array(Math.min(most, sending.size - sending.first));
    let length = 0;
    try {
      while (length < bytes.length) {
        const chunk = await sending.next();
        if (chunk === undefined) throw new VideoError('its host stopped partway', true);
        bytes.set(chunk.subarray(0, bytes.length - length), length);
        length += chunk.length;
      }
    } finally {
      sending.stop();
    }
    return { first: sending.first, size: sending.size, bytes };
  }

  /**
   * Bytes `first` to `last` of `video`, as they're read: from what's kept, and the rest from its
   * host, which is asked only once that's read.
   */
  #body(
    source: Source,
    video: Video,
    first: number,
    last: number,
  ): ReadableStream<Uint8Array<ArrayBuffer>> {
    const { idle } = this.#limits;
    const over = new AbortController();
    let at = first;
    let sending: Sending | undefined;
    let unread: ReturnType<typeof setTimeout> | undefined;
    const release = () => {
      sending?.stop();
      sending = undefined;
    };
    /** The next bytes from its host, up to `end`. */
    const next = async (end: number): Promise<Uint8Array> => {
      try {
        if (sending === undefined) {
          sending = await this.#send(source, `bytes=${at}-${end}`, over.signal);
          if (sending.first !== at || sending.size !== video.size) {
            throw new VideoError('its host sent part of another video');
          }
        }
        const chunk = await sending.next();
        if (chunk === undefined) throw new VideoError('its host stopped partway', true);
        return chunk;
      } catch (error) {
        release();
        throw error;
      }
    };
    return new ReadableStream<Uint8Array<ArrayBuffer>>(
      {
        pull: async (controller) => {
          clearTimeout(unread);
          try {
            let bytes = held(video, at, last);
            if (bytes === undefined) {
              // What follows it is held, if the end is in this part.
              const end = Math.min(last, video.size - video.tail.length - 1);
              const chunk = await this.#tried(() => next(end), over.signal);
              bytes = new Uint8Array(chunk.subarray(0, end - at + 1));
            }
            if (over.signal.aborted) return;
            at += bytes.length;
            controller.enqueue(bytes);
            if (at > last) {
              release();
              controller.close();
              return;
            }
            unread = setTimeout(release, idle);
          } catch (error) {
            release();
            if (over.signal.aborted) return;
            this.#options.stopped?.(error);
            controller.error(error);
          }
        },
        cancel: () => {
          over.abort();
          clearTimeout(unread);
          release();
        },
      },
      { highWaterMark: 0 },
    );
  }

  /** Asks for the part of `source` that `range` names, from where its file is. */
  async #send(source: Source, range: string, over?: AbortSignal): Promise<Sending> {
    let refused: Refusal | undefined;
    for (let again = 2; ; again--) {
      const address = await this.#place(source, refused);
      const asked = await this.#ask(address, { accept: ACCEPT, range }, over);
      const { status } = asked.response;
      if (status === 200 || status === 206) return this.#sending(address, asked);
      asked.stop();
      const error = answered(address, status);
      if (!REFUSED.has(status) || again === 0) throw error;
      // Its signature has run out, or was never good: where it is now takes the same part.
      this.#forget(source, address);
      refused = { address, error };
    }
  }

  /** Reads what `address` answered `asked` with, as it comes. */
  #sending(address: URL, asked: Asked): Sending {
    const { response, stop, late } = asked;
    const said = /^bytes (\d+)-\d+\/(\d+)$/.exec(response.headers.get('content-range') ?? '');
    const first = response.status === 206 ? Number(said?.[1] ?? NaN) : 0;
    const size = Number(
      response.status === 206 ? said?.[2] : response.headers.get('content-length'),
    );
    const reader = response.body?.getReader();
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(size) || first >= size || !reader) {
      stop();
      throw new VideoError(`${address.host} didn’t say which part it sent`);
    }
    return {
      first,
      size,
      stop: () => {
        // One stopped before its end is cancelled, and its reader may fail with that: nobody asks.
        reader.cancel().catch(() => undefined);
        stop();
      },
      next: async () => {
        const { done, value } = await late(reader.read());
        return done ? undefined : value;
      },
    };
  }

  /**
   * Asks `address` with `headers`. Whatever then waits on the host, its answer or its next bytes
   * (`late`), fails once it has sent nothing for as long as Lo waits, or once `over` says it's not
   * wanted.
   */
  async #ask(address: URL, headers: Record<string, string>, over?: AbortSignal): Promise<Asked> {
    const { patience } = this.#limits;
    const { host } = address;
    const giveUp = new AbortController();
    const signal = over === undefined ? giveUp.signal : AbortSignal.any([giveUp.signal, over]);
    const stop = () => giveUp.abort();
    const late = async <T>(answer: Promise<T>): Promise<T> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const waited = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new VideoError(`${host} sent nothing for ${patience / 1000} s`, true));
          stop();
        }, patience);
      });
      try {
        return await Promise.race([answer, waited]);
      } catch (error) {
        // Only what kind of failure it was: an error's message may say what was sent.
        throw error instanceof VideoError
          ? error
          : new VideoError(`${host} couldn’t be reached`, true);
      } finally {
        clearTimeout(timer);
      }
    };
    const response = await late(
      this.#options.fetch(this.#options.route?.(address) ?? address.href, {
        headers,
        redirect: 'manual',
        signal,
        cache: 'no-store',
        credentials: 'omit',
      }),
    );
    return { response, late, stop };
  }

  /**
   * Where `source`'s file is: at the address signed for it with its post, or found, or signed anew.
   * One just `refused` where it always is isn't looked for there again.
   */
  async #place(source: Source, refused?: Refusal): Promise<URL> {
    const { asked, as } = source;
    const { signatures } = this.#options;
    const signed = as && signatures?.find(as, asked.address);
    if (signed) return signed;
    const lasting = new URL(asked.address);
    try {
      if (isAttachment(lasting)) return await this.#found(source, lasting);
      if (refused?.address.href !== lasting.href) return lasting;
      throw refused.error;
    } catch (error) {
      const missing = error instanceof VideoError && !error.passing;
      const renewed = missing && as ? await signatures?.renew(as, asked.address) : undefined;
      if (renewed === undefined) throw error;
      return renewed;
    }
  }

  /** Where github.com says the file of the attachment at `lasting` is, `source`'s, while that's good. */
  async #found({ asked, as, key }: Source, lasting: URL): Promise<URL> {
    const kept = this.#places.get(key);
    if (kept && kept.until > this.#now()) return kept.address;
    let finding = this.#finding.get(key);
    if (finding === undefined) {
      finding = this.#find(asked, lasting, as)
        .then((address) => {
          for (const [old, { until }] of this.#places) {
            if (until <= this.#now()) this.#places.delete(old);
          }
          this.#places.set(key, { address, until: this.#now() + SIGNED_FOR });
          return address;
        })
        .finally(() => this.#finding.delete(key));
      this.#finding.set(key, finding);
    }
    return finding;
  }

  /** Asks github.com, as account `as`, where the file of the attachment at `lasting` is. */
  async #find(asked: VideoAsked, lasting: URL, as: string | undefined): Promise<URL> {
    const { response, stop } = await this.#ask(lasting, await this.#credentials(as));
    stop();
    const { status } = response;
    const location = REDIRECTS.has(status) ? response.headers.get('location') : null;
    const address = location === null ? null : URL.parse(location, lasting.href);
    if (address === null) throw answered(lasting, status);
    if (!mayFetch({ kind: 'post', ...asked }, address, lasting)) {
      throw new VideoError(
        `${lasting.host} redirected to ${address.host}, which isn’t where GitHub keeps attachments`,
      );
    }
    return address;
  }

  /** The header that says who asks: nothing for nobody, or for an account that's signed out. */
  async #credentials(as: string | undefined): Promise<Record<string, string>> {
    try {
      const token = as === undefined ? undefined : await this.#options.token(as);
      return token === undefined ? {} : { authorization: `token ${token.expose()}` };
    } catch {
      return {};
    }
  }

  /** Lets go of `address`, where `source` was, which its host no longer takes. */
  #forget({ asked, as, key }: Source, address: URL): void {
    if (this.#places.get(key)?.address === address) this.#places.delete(key);
    if (as !== undefined) this.#options.signatures?.drop(as, asked.address, address);
  }
}

/** Why a video isn't served from `address`, which answered with `status`: it may pass, past 500. */
function answered(address: URL, status: number): VideoError {
  return new VideoError(`${address.host} answered ${status}`, status >= 500);
}

/** Where a host refused a video, and what it answered. */
interface Refusal {
  readonly address: URL;
  readonly error: VideoError;
}

/** A host's answer, and what waits on it. */
interface Asked {
  readonly response: Response;
  readonly late: <T>(answer: Promise<T>) => Promise<T>;
  readonly stop: () => void;
}

/** The bytes of `video` from `at` on, to `last` at most, that are kept, or nothing. */
function held(
  { size, head, tail }: Video,
  at: number,
  last: number,
): Uint8Array<ArrayBuffer> | undefined {
  // A copy, since what's handed over isn't Lo's any more.
  if (at < head.length) return head.slice(at, last + 1);
  const from = size - tail.length;
  return at >= from ? tail.slice(at - from, last + 1 - from) : undefined;
}

/**
 * The first and last byte `range` asks for of a video of `size` bytes, as a player writes it: one
 * part, `bytes=0-`, `bytes=0-99` or `bytes=-99`. Nothing for any other, or a part it doesn't have.
 */
export function readRange(range: string, size: number): readonly [number, number] | undefined {
  const [, from, to] = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(range) ?? [];
  if (from === undefined || to === undefined || (from === '' && to === '')) return undefined;
  const first = from === '' ? Math.max(0, size - Number(to)) : Number(from);
  const last = from === '' || to === '' ? size - 1 : Math.min(Number(to), size - 1);
  return first <= last ? [first, last] : undefined;
}
