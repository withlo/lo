// Images for the window, from GitHub's image hosts: a post's, by the address GitHub's rendering or
// the post's Markdown gives, an account's avatar, by its login, and a bot's, by its app's slug.
// The window asks for each on the image scheme (`ipc/images.ts`); main fetches it, checks that
// it's an image, and serves it.
//
// - **Where:** each request goes over `https` on the default port, with no user name, to one of
//   GitHub's image hosts (`imageAddress`), or for an avatar to `avatars.githubusercontent.com`,
//   following at most 5 redirects, each to the same list. GitHub's attachment store on S3 is
//   reached only as an attachment's redirect. A bot's picture is the app's, at an address only
//   GitHub knows (`/in/<app id>`), which GitHub's answer for the bot's account gives (`bots.ts`).
// - **Who asks:** a post's image is fetched as the account its view acts as, or as nobody, and
//   kept for that account alone: what one tab's account could see never reaches another's.
// - **The token** goes only to the first request for an attachment's address on github.com
//   (`/user-attachments/assets/<uuid>`), which answers with a redirect to its bytes at an address
//   signed for a few minutes. Every other request, each redirect's included, goes without it:
//   signed and proxied addresses need none.
// - **An attachment** goes by its lasting address. While the read of its post brought a signed one
//   that's still good (`signatures.ts`), it's fetched from there, one request in place of two, and
//   if that doesn't answer with it, from its lasting one. If that doesn't either, its post is read
//   again for a new signed one.
// - **What's served:** a PNG, JPEG, GIF or WebP image, by its first bytes alone, whose header gives
//   a size no browser balks at; and in a post an SVG, as most badges are, which Lo draws anew
//   (`svg/write.ts`), so the window never gets the file. Any is 16 MiB at most, fetched within 30 s,
//   6 at once. A bot's picture's address is found before its turn. A host that can't be reached, takes
//   too long, or says it can't answer now, is asked again up to three times, after a wait each time.
//   Anything else fails.
// - **What's kept:** the bytes served last, 64 MiB at most, each by the account it was fetched as
//   and its address. Avatars and attachments are also kept from run to run (`pictures.ts`), so they
//   show at once and while GitHub is silent. An attachment never changes, so it's not fetched again.
//   An avatar may, so it's fetched all the same, for the next run. What an account fetched goes as
//   that account is removed.

import { imageHeader, imageType, LIMITS, type ImageType } from '@lo/artifact';
import type { Token } from '@lo/github';
import { imageAddress } from '@lo/markdown';

import type { ImageAsked, PostAsked } from '../../../ipc/images.ts';
import { AnswerTooLarge } from '../../../main/fetch.ts';
import type { KeptPictures } from './pictures.ts';
import type { Signatures } from './signatures.ts';
import { isSvg, redraw, type Pixels } from './svg/write.ts';

/** What a post's image or an avatar may be, and how much of them is kept. */
export interface ImageLimits {
  /** The most bytes an image may be. */
  bytes: number;
  /** The most pixels a side, as an overview's image figures. */
  side: number;
  /** The most pixels in all, width times height. */
  pixels: number;
  /** How long an image may take, its redirects and all, in milliseconds. */
  deadline: number;
  /** The most redirects an image may follow. */
  redirects: number;
  /** The most bytes of images kept to serve again. */
  kept: number;
  /** The most images fetched at once: the rest wait their turn, so no more is ever held. */
  fetching: number;
  /** How long to wait before each time a host that couldn't answer is asked again, in milliseconds. */
  waits: readonly number[];
}

export const IMAGE_LIMITS: ImageLimits = {
  bytes: 16 * 1024 * 1024,
  side: LIMITS.side,
  pixels: LIMITS.pixels,
  deadline: 30_000,
  redirects: 5,
  kept: 64 * 1024 * 1024,
  fetching: 6,
  waits: [1_000, 2_000, 4_000],
};

/** Where avatars are, by login. */
export const AVATAR_HOST = 'avatars.githubusercontent.com';

/** Where an attachment's address on github.com redirects to: its bytes, at a signed address. */
export const ATTACHMENT_STORE = 'github-production-user-asset-6210df.s3.amazonaws.com';

/** An image checked and ready to serve. */
export interface LoadedImage {
  readonly type: ImageType | 'svg';
  readonly contentType: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

const CONTENT_TYPES: Readonly<Record<LoadedImage['type'], string>> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
};

/** What's asked for of an image host: only the types Lo serves. */
const ACCEPT = Object.values(CONTENT_TYPES).join(', ');

const REDIRECTS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/**
 * Why an image wasn't served: `refused` for somewhere it may not come from, `failed` for a host
 * that couldn't be reached or didn't serve it, and `unsafe` for bytes that aren't an image Lo
 * serves. Its message names the host at most, never an address's query or a header.
 */
export class ImageError extends Error {
  override name = 'ImageError';
  readonly reason: 'refused' | 'failed' | 'unsafe';
  /** Whether it may load if it's asked for again: its host didn't answer, or not with it for now. */
  readonly passing: boolean;

  constructor(reason: 'refused' | 'failed' | 'unsafe', message: string, passing = false) {
    super(message);
    this.reason = reason;
    this.passing = passing;
  }
}

/**
 * Whether what `asked` asks for is still for account `as`, or for nobody: the one its view acts as
 * now, since the window shows again, without asking, what it was given at the same address.
 */
export function isFor(asked: PostAsked, as: string | undefined): boolean {
  return asked.as?.toLowerCase() === as?.toLowerCase();
}

export interface ImagesOptions {
  /** The `fetch` images come through: main's, which keeps no cookie and nothing on disk. */
  fetch: typeof globalThis.fetch;
  /**
   * The login of the account view `view` acts as, as the window asks for an image in it, or
   * nothing for a view acting as nobody, or no such view.
   */
  acting(view: string): string | undefined;
  /** Account `login`'s token, read as an attachment's request starts. */
  token(login: string): Promise<Token | undefined>;
  /** The addresses GitHub signed for posts' attachments, for each account that read them. */
  signatures?: Pick<Signatures, 'find' | 'drop' | 'renew'> | undefined;
  /**
   * Where bot `login`'s picture is on the avatars' host, with no size (`BotPictures`), or an
   * {@link ImageError} saying why not. Without it, a bot's avatar is refused.
   */
  botPicture?: ((login: string) => Promise<URL>) | undefined;
  /**
   * Bot `login`'s picture didn't load from `address`, where `botPicture` said it was, though the
   * avatars' host answered: it has nothing there (404, 410), or what it sent isn't an image.
   */
  botMissing?: ((login: string, address: URL) => void) | undefined;
  /**
   * Where to send a request for `address`, on one of GitHub's image hosts: the address itself, or
   * in a test run, a stand-in for the host. Redirects are read against the host's own address.
   */
  route?: ((address: URL) => string) | undefined;
  /** The pictures kept from run to run. Without it, each is there once it has been fetched. */
  pictures?: KeptPictures | undefined;
  limits?: Partial<ImageLimits> | undefined;
}

/** Fetches, checks and keeps the images the window asks for. */
export class Images {
  readonly #fetch: typeof globalThis.fetch;
  readonly #acting: (view: string) => string | undefined;
  readonly #token: (login: string) => Promise<Token | undefined>;
  readonly #signatures: Pick<Signatures, 'find' | 'drop' | 'renew'> | undefined;
  readonly #botPicture: ((login: string) => Promise<URL>) | undefined;
  readonly #botMissing: (login: string, address: URL) => void;
  readonly #route: (address: URL) => string;
  readonly #pictures: KeptPictures | undefined;
  readonly #limits: ImageLimits;
  /** The images kept, the one served last at the end. */
  readonly #kept = new Map<string, LoadedImage>();
  #keptBytes = 0;
  /** The images being fetched, or waiting their turn, so two asks at once fetch once. */
  readonly #loading = new Map<string, Promise<LoadedImage>>();
  /**
   * How many times what's kept by each start of a key was let go of (`#letGo`): a fetch begun
   * before keeps nothing, since it may be of the picture a bot had, or an account's that's gone.
   */
  readonly #forgotten = new Map<string, number>();
  /** How many images are being fetched now, and those waiting their turn, oldest first. */
  #fetching = 0;
  readonly #waiting: (() => void)[] = [];

  constructor(options: ImagesOptions) {
    this.#fetch = options.fetch;
    this.#acting = (view) => options.acting(view);
    this.#token = (login) => options.token(login);
    this.#signatures = options.signatures;
    this.#botPicture = options.botPicture;
    this.#botMissing = (login, address) => options.botMissing?.(login, address);
    this.#route = options.route ?? ((address) => address.href);
    this.#pictures = options.pictures;
    this.#limits = { ...IMAGE_LIMITS, ...options.limits };
  }

  /**
   * The image `asked` asks for: kept, or fetched and checked, as the account its view acts as now.
   * Throws an {@link ImageError}.
   */
  async load(asked: ImageAsked): Promise<LoadedImage> {
    // An avatar is fetched as nobody, whoever asks.
    const as = asked.kind === 'post' ? this.#acting(asked.view) : undefined;
    if (asked.kind === 'post' && !isFor(asked, as)) {
      throw new ImageError('refused', 'the tab it’s in acts as another account now');
    }
    const key = keyOf(asked, as);
    const kept = this.#kept.get(key);
    if (kept) {
      this.#kept.delete(key);
      this.#kept.set(key, kept);
      return kept;
    }
    const loading = this.#loading.get(key);
    if (loading) return loading;
    const last = this.#fromLastRun(asked, key);
    if (last) this.#keep(key, last);
    if (last && asked.kind === 'post') return last;
    const start = startOf(asked, as);
    const forgotten = this.#forgotten.get(start);
    // A bot's picture's address is found first, so asking GitHub takes no turn, and no time, of
    // the image's.
    const fetching: Promise<LoadedImage> = this.#firstAddress(asked)
      .then((address) => this.#tried(asked, address, as))
      .then((image) => {
        if (this.#forgotten.get(start) === forgotten) {
          // One from an earlier run stays for this one, which has drawn it.
          if (!last) this.#keep(key, image);
          if (isKeptOn(asked)) this.#pictures?.keep(key, image.bytes);
        }
        return image;
      })
      .finally(() => {
        // Unless a later ask, after it was let go of, fetches it again.
        if (this.#loading.get(key) === fetching) this.#loading.delete(key);
      });
    this.#loading.set(key, fetching);
    if (!last) return fetching;
    fetching.catch((error: unknown) => {
      if (isMissing(error)) this.#pictures?.forget(key);
    });
    return last;
  }

  /** The picture called `key` as an earlier run kept it, checked as if it had just come. */
  #fromLastRun(asked: ImageAsked, key: string): LoadedImage | undefined {
    const bytes = isKeptOn(asked) ? this.#pictures?.read(key) : undefined;
    if (!bytes) return undefined;
    const made = this.#checked(asked, bytes);
    return typeof made === 'string' ? undefined : made;
  }

  /**
   * Lets go of bot `login`'s picture, at every size, as when it has moved. The next ask fetches it
   * from where it is now.
   */
  forgetBot(login: string): void {
    this.#letGo(startOf({ kind: 'bot', login, size: 0 }));
  }

  /** Lets go of what account `login` fetched, as it's removed. */
  forgetAccount(login: string): void {
    this.#letGo(startOf({ kind: 'post', view: '', address: '', as: login }, login));
  }

  /**
   * Lets go of all that's kept by a key that starts with `start`, in this run and from others, and of
   * any fetch under way, which goes on for those that asked for it but keeps nothing.
   */
  #letGo(start: string): void {
    this.#forgotten.set(start, (this.#forgotten.get(start) ?? 0) + 1);
    for (const [key, { bytes }] of this.#kept) {
      if (!key.startsWith(start)) continue;
      this.#kept.delete(key);
      this.#keptBytes -= bytes.length;
    }
    for (const key of this.#loading.keys()) {
      if (key.startsWith(start)) this.#loading.delete(key);
    }
    this.#pictures?.forget(start);
  }

  /** Runs `fetch` once fewer than the most images are being fetched. */
  async #inTurn<T>(fetch: () => Promise<T>): Promise<T> {
    // A turn that ends goes to the next waiting, so none starts out of turn meanwhile.
    if (this.#fetching < this.#limits.fetching) this.#fetching += 1;
    else await new Promise<void>((resolve) => this.#waiting.push(resolve));
    try {
      return await fetch();
    } finally {
      const next = this.#waiting.shift();
      if (next) next();
      else this.#fetching -= 1;
    }
  }

  #keep(key: string, image: LoadedImage): void {
    if (image.bytes.length > this.#limits.kept) return;
    this.#kept.set(key, image);
    this.#keptBytes += image.bytes.length;
    for (const [oldest, { bytes }] of this.#kept) {
      if (this.#keptBytes <= this.#limits.kept) break;
      this.#kept.delete(oldest);
      this.#keptBytes -= bytes.length;
    }
  }

  /**
   * Fetches `asked` from `address` in its turn, and again after a wait while what failed may pass:
   * no turn is held meanwhile.
   */
  async #tried(asked: ImageAsked, address: URL, as: string | undefined): Promise<LoadedImage> {
    for (const wait of this.#limits.waits) {
      try {
        return await this.#inTurn(() => this.#reached(asked, address, as));
      } catch (error) {
        if (!(error instanceof ImageError) || !error.passing) throw error;
      }
      await new Promise<void>((resolve) => setTimeout(resolve, wait));
    }
    return this.#inTurn(() => this.#reached(asked, address, as));
  }

  /**
   * Fetches `asked` from the address GitHub signed for it, while account `as` has one that's good,
   * or else from `address`, or else from one GitHub signs for it now.
   */
  async #reached(asked: ImageAsked, address: URL, as: string | undefined): Promise<LoadedImage> {
    const signatures = this.#signatures;
    if (as === undefined || signatures === undefined) return this.#fetched(asked, address, as);
    const signed = signatures.find(as, address.href);
    if (signed !== undefined) {
      try {
        return await this.#fetched(asked, signed, as);
      } catch (error) {
        // A post can hold a signature that was never good, or that GitHub no longer takes.
        if (!isMissing(error)) throw error;
        signatures.drop(as, address.href, signed);
      }
    }
    try {
      return await this.#fetched(asked, address, as);
    } catch (error) {
      if (!isMissing(error)) throw error;
      const renewed = await signatures.renew(as, address.href);
      if (renewed === undefined) throw error;
      return this.#fetched(asked, renewed, as);
    }
  }

  /** Fetches `asked`, from `first`, as account `as`, or as nobody. */
  async #fetched(asked: ImageAsked, first: URL, as: string | undefined): Promise<LoadedImage> {
    const deadline = AbortSignal.timeout(this.#limits.deadline);
    let address = first;
    let from: URL | undefined;
    // Only the address the window asked for, when it's an attachment's, is asked with the token:
    // never one a redirect leads to, wherever it is.
    const token =
      as !== undefined && isAttachment(address) ? await this.#accountToken(as) : undefined;
    for (let redirects = 0; ; redirects++) {
      if (!mayFetch(asked, address, from)) {
        throw new ImageError(
          'refused',
          from === undefined
            ? `${address.host} isn’t one of GitHub’s image hosts`
            : `${from.host} redirected to ${address.host}, which isn’t one of GitHub’s image hosts for it`,
        );
      }
      const response = await this.#request(
        address,
        from === undefined ? token : undefined,
        deadline,
      );
      if (response.status !== 200) await response.body?.cancel();
      if (REDIRECTS.has(response.status)) {
        const location = response.headers.get('location');
        const next = location === null ? null : URL.parse(location, address.href);
        if (next === null) {
          throw new ImageError('failed', `${address.host} redirected nowhere Lo can read`);
        }
        if (redirects === this.#limits.redirects) {
          throw new ImageError(
            'refused',
            `${address.host} redirected more than ${redirects} times`,
          );
        }
        from = address;
        address = next;
        continue;
      }
      if (response.status !== 200) {
        // Only an answer that there's nothing there: an error that passes, such as 429 or 503, says
        // nothing of where the picture is.
        if (response.status === 404 || response.status === 410) this.#answeredWithout(asked, first);
        throw new ImageError(
          'failed',
          `${address.host} answered ${response.status}`,
          response.status >= 500,
        );
      }
      const image = this.#checked(asked, await this.#body(address, response, deadline));
      if (typeof image !== 'string') return image;
      this.#answeredWithout(asked, first);
      throw new ImageError('unsafe', `${address.host} served ${image}`);
    }
  }

  /**
   * Tells, for a bot's picture, that the host answered `asked` at `first` without it: it has nothing
   * there (404, 410), or what it sent isn't an image.
   */
  #answeredWithout(asked: ImageAsked, first: URL): void {
    if (asked.kind === 'bot') this.#botMissing(asked.login, first);
  }

  /** The address an image is first asked for at. */
  async #firstAddress(asked: ImageAsked): Promise<URL> {
    switch (asked.kind) {
      case 'post':
        return new URL(asked.address);
      case 'avatar':
        return new URL(`https://${AVATAR_HOST}/${asked.login}?s=${asked.size}`);
      case 'bot':
        return this.#botAddress(asked.login, asked.size);
      default:
        asked satisfies never;
        throw new Error(`An image Lo doesn’t know: ${JSON.stringify(asked)}.`);
    }
  }

  /** Where to fetch bot `login`'s picture, `size` pixels a side. */
  async #botAddress(login: string, size: number): Promise<URL> {
    if (!this.#botPicture) {
      throw new ImageError('refused', `there’s no way to ask GitHub where ${login}’s avatar is`);
    }
    const address = new URL(await this.#botPicture(login));
    address.searchParams.set('s', String(size));
    return address;
  }

  /** Asks for `address`, with `token` when it's given. */
  async #request(address: URL, token: Token | undefined, signal: AbortSignal): Promise<Response> {
    let headers: Headers;
    try {
      headers = new Headers({ accept: ACCEPT });
      if (token !== undefined) headers.set('authorization', `token ${token.expose()}`);
    } catch {
      // What the header said would be in the error, and it may be the token, so the error is left
      // behind.
      throw new ImageError('failed', `${address.host} couldn’t be asked for it`);
    }
    try {
      return await this.#fetch(this.#route(address), {
        headers,
        redirect: 'manual',
        signal,
        cache: 'no-store',
        credentials: 'omit',
      });
    } catch (error) {
      if (error instanceof AnswerTooLarge) throw this.#tooLarge(address);
      // Only what kind of failure it was: an error's message may say what was sent.
      throw this.#unanswered(error, signal, `${address.host} couldn’t be reached`);
    }
  }

  async #accountToken(login: string): Promise<Token | undefined> {
    try {
      return await this.#token(login);
    } catch {
      // An account that's signed out, or whose token can't be read just now, fetches as nobody,
      // which GitHub refuses for an attachment it hides.
      return undefined;
    }
  }

  /** The response's body, up to the most bytes an image may be. */
  async #body(
    address: URL,
    response: Response,
    signal: AbortSignal,
  ): Promise<Uint8Array<ArrayBuffer>> {
    const limit = this.#limits.bytes;
    if (Number(response.headers.get('content-length') ?? 0) > limit) {
      await response.body?.cancel();
      throw this.#tooLarge(address);
    }
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      const reader = response.body?.getReader();
      for (let read = await reader?.read(); read && !read.done; read = await reader?.read()) {
        length += read.value.length;
        if (length > limit) {
          await reader?.cancel();
          throw this.#tooLarge(address);
        }
        chunks.push(read.value);
      }
    } catch (error) {
      if (error instanceof ImageError) throw error;
      throw this.#unanswered(error, signal, `${address.host} stopped partway`);
    }
    const bytes = new Uint8Array(length);
    let at = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, at);
      at += chunk.length;
    }
    return bytes;
  }

  /** Why an image longer than Lo reads wasn't served, which asking again doesn't change. */
  #tooLarge(address: URL): ImageError {
    return new ImageError('unsafe', `${address.host} served more than ${this.#limits.bytes} bytes`);
  }

  /** Why an image whose host didn't answer wasn't served, `said` unless it took too long. */
  #unanswered(error: unknown, signal: AbortSignal, said: string): ImageError {
    const late = isTimeout(error, signal);
    return new ImageError(
      'failed',
      late ? `it took longer than ${this.#limits.deadline / 1000} s` : said,
      true,
    );
  }

  /** `bytes` as an image Lo serves for `asked`, or what they are that stops it. */
  #checked(asked: ImageAsked, bytes: Uint8Array<ArrayBuffer>): LoadedImage | string {
    // An avatar is always pixels.
    if (asked.kind === 'post' && isSvg(bytes)) {
      const made = redraw(bytes, (held) => this.#pixels(held));
      if ('why' in made) return `an SVG that ${made.why}`;
      const contentType = CONTENT_TYPES.svg;
      return { type: 'svg', contentType, bytes: new Uint8Array(Buffer.from(made.svg)) };
    }
    const pixels = this.#pixels(bytes);
    if (typeof pixels === 'string') return pixels;
    return { type: pixels.type, contentType: pixels.contentType, bytes };
  }

  /** What `bytes` are by their header alone, or what stops Lo from serving them. */
  #pixels(bytes: Uint8Array): (Pixels & { type: ImageType }) | string {
    const type = imageType(bytes);
    if (type === undefined) return 'something other than a PNG, JPEG, GIF, WebP or SVG image';
    const header = imageHeader(type, bytes, true);
    if (header.kind !== 'size') return 'an image whose header is damaged';
    const { width, height } = header;
    const { side, pixels } = this.#limits;
    if (width > side || height > side || width * height > pixels) {
      return `an image of ${width} by ${height} pixels, past ${side} a side or ${pixels / 1_000_000} megapixels`;
    }
    return { type, contentType: CONTENT_TYPES[type], count: width * height };
  }
}

/**
 * Whether `asked` may be fetched from `address`, reached by a redirect from `from` unless it's the
 * first: over `https` on the default port, with no user name or password, from one of GitHub's
 * image hosts. On github.com, only an attachment's address. A post's image may come from GitHub's
 * attachment store only as an attachment's redirect, and an avatar, a bot's too, only from the
 * avatars' host.
 */
export function mayFetch(asked: ImageAsked, address: URL, from?: URL): boolean {
  if (address.protocol !== 'https:' || address.port !== '') return false;
  if (address.username !== '' || address.password !== '') return false;
  switch (asked.kind) {
    case 'post':
      if (address.hostname === 'github.com') return isAttachment(address);
      return (
        imageAddress(address.href) !== undefined ||
        (address.hostname === ATTACHMENT_STORE && from !== undefined && isAttachment(from))
      );
    case 'avatar':
    case 'bot':
      return address.hostname === AVATAR_HOST;
    default:
      asked satisfies never;
      return false;
  }
}

/**
 * An attachment's path on github.com: GitHub names each by a lowercase UUID. Nothing else under it
 * is one, an id that steps out of the path (`..%2F`) least of all.
 */
const ATTACHMENT_PATH =
  /^\/user-attachments\/assets\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Whether `address` is an attachment's on github.com, the one address that may get the token. */
export function isAttachment(address: URL): boolean {
  return (
    address.protocol === 'https:' &&
    address.hostname === 'github.com' &&
    address.port === '' &&
    address.username === '' &&
    address.password === '' &&
    ATTACHMENT_PATH.test(address.pathname)
  );
}

/**
 * What an image is kept by. A post's image: the account it's fetched as, or nobody, and its
 * address, all but the fragment. An avatar, fetched as nobody for everyone: its login and size, and
 * a bot's by its slug.
 */
export function keyOf(asked: ImageAsked, as?: string): string {
  const start = startOf(asked, as);
  if (asked.kind !== 'post') return `${start}${asked.size}`;
  const address = new URL(asked.address);
  address.hash = '';
  return `${start}${address.href}`;
}

/** How the key of what `asked` asks for starts: all an account fetched, or one avatar's sizes. */
function startOf(asked: ImageAsked, as?: string): string {
  switch (asked.kind) {
    case 'post':
      return `post ${as === undefined ? 'nobody' : `@${as.toLowerCase()}`} `;
    case 'avatar':
      return `avatar ${asked.login.toLowerCase()} `;
    case 'bot':
      return `bot ${asked.login.toLowerCase()} `;
    default:
      asked satisfies never;
      throw new Error(`An image Lo doesn’t know: ${JSON.stringify(asked)}.`);
  }
}

/**
 * Whether what `asked` asks for is kept from run to run: an avatar, or an attachment. Not a proxied
 * image: a badge says how something is now, at the same address, and no old one shows in its place.
 */
function isKeptOn(asked: ImageAsked): boolean {
  return asked.kind !== 'post' || isAttachment(new URL(asked.address));
}

/** Whether `error` says a host answered that it hasn't got an image, or won't give it. */
function isMissing(error: unknown): boolean {
  return error instanceof ImageError && error.reason === 'failed' && !error.passing;
}

function isTimeout(error: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (error instanceof Error && error.name === 'TimeoutError');
}
