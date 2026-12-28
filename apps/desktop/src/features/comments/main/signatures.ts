// The addresses GitHub signs for posts' attachments, which stay in main. GitHub's rendering of a
// post holds one for each image and video attached to it, signed for 5 minutes and new at every
// read. Each is taken out of the HTML as it's read, and the attachment's lasting address
// (`imageAddress`) goes in its place: so a post's HTML is the same however often it's read, the
// window's trees and main's images are found again by it, and a signature never leaves main. A
// signed address reaches an attachment with one request, where its lasting one takes the account's
// token and a redirect, so it's kept while it's good, for the account whose read brought it. An
// attachment its lasting address doesn't open is found through its post, read again for a new one.

import { imageAddress } from '@lo/markdown';

/** How long a signed address is used for: GitHub signs them for 5 minutes. */
export const SIGNED_FOR = 4.5 * 60_000;

/** The most attachments a signed address is kept of, the newest: each is about a kilobyte. */
export const SIGNED_KEPT = 2_000;

/** How far ahead no signature of GitHub's lapses, by a computer's clock that's hours behind. */
const CLAIMED = 24 * 60 * 60_000;

/** How long a post that couldn't be read again isn't asked for, whatever of it is wanted. */
export const READ_WAIT = 60_000;

/** The longest signed address kept, several times as long as GitHub's are. */
const MOST = 4_000;

/** A tag, as GitHub writes one: its attributes' values are quoted, and may hold `<` and `>`. */
const TAG = /<[a-z](?:[^<>"']|"[^"]*"|'[^']*')*>/gi;

/** An attribute in a tag, up to its value, and its value. */
const ATTRIBUTE = /(?<=\s)([^\s"'<>/=]+)(\s*=\s*)("[^"]*"|'[^']*')/g;

/** The attributes that say where something is. Any other's value is the post's own words. */
const PLACES: ReadonlySet<string> = new Set(['src', 'srcset', 'href', 'data-canonical-src']);

/** An address GitHub signs, quoted as one of those attributes' value: never inside another's. */
const SIGNED = /(?<=^["']\s*)https:\/\/private-user-images\.githubusercontent\.com\/[^\s"'<>]+/i;

/** One of the several a `srcset` holds, whose other addresses are all GitHub's own. */
const SIGNED_IN_SET =
  /(?<=^["']|[\s,])https:\/\/private-user-images\.githubusercontent\.com\/[^\s"'<>,]+/gi;

/** What's written without a space, a quote or a tag in it, as an address is, in words or in a tag. */
const RUN = /[^\s"'<>]+/g;

/** Where a host GitHub signs addresses on starts, its own or its storage's. */
const HOST = /\bgithub(?:usercontent)?\.com\b|\bgithub-[\w.-]{1,100}\.amazonaws\.com\b/i;

/** What a signed address has in its query. */
const SIGNATURE = /[?&;](?:jwt|token|x-amz-signature)=/i;

/**
 * Whether `html` holds an address GitHub signed, wherever it is and whoever wrote it: one a post's
 * words say, copied there from a page, is as good as GitHub's own while it lasts.
 */
export function holdsSigned(html: string): boolean {
  // Most hold none, whatever addresses they have.
  if (!SIGNATURE.test(html)) return false;
  return (html.match(RUN) ?? []).some((run) => {
    const host = run.search(HOST);
    return host >= 0 && SIGNATURE.test(run.slice(host));
  });
}

/** Reads a post's HTML again, as GitHub renders it now, or nothing when it's gone. */
export type ReadAgain = () => Promise<string | undefined>;

/** One read of a post, which brought signed addresses. */
interface Read {
  readonly again: ReadAgain;
  /** When its signed addresses lapse. */
  readonly until: number;
  /** When it may be read again. */
  next: number;
  /** The post being read again, or done with it: once, whatever it was for. */
  renewed?: Promise<void>;
}

interface Signed {
  readonly address: URL;
  /** Whether it didn't answer with its attachment. */
  readonly dropped: boolean;
  readonly read: Read;
}

export class Signatures {
  readonly #now: () => number;
  /** Signed addresses, by their account and the attachment's lasting address, oldest first. */
  readonly #kept = new Map<string, Signed>();

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /**
   * `html`, a post's as account `login` just read it, with each attachment at its lasting address.
   * The signed ones are kept for the account, and `again` reads the post once more, for when one is
   * wanted after it lapsed.
   */
  take(login: string, html: string, again: ReadAgain): string {
    if (!html.includes('private-user-images')) return html;
    // GitHub wouldn't sign others while these are good.
    const until = this.#now() + SIGNED_FOR;
    const read: Read = { again, until, next: until };
    return html.replace(TAG, (tag) =>
      tag.replace(ATTRIBUTE, (written: string, name: string, is: string, value: string) => {
        const place = name.toLowerCase();
        if (!PLACES.has(place)) return written;
        const lasting = value.replace(place === 'srcset' ? SIGNED_IN_SET : SIGNED, (signed) =>
          this.#keep(login, signed, read),
        );
        return `${name}${is}${lasting}`;
      }),
    );
  }

  /** Keeps `written`, a signed address as an attribute writes it, and gives the lasting one so. */
  #keep(login: string, written: string, read: Read): string {
    const address = URL.parse(written.replaceAll('&amp;', '&'));
    const lasting = address === null ? undefined : imageAddress(address.href);
    // Never left as it is, whatever it is.
    if (address === null || lasting === undefined) return '';
    const key = keyOf(login, lasting);
    const last = this.#kept.get(key);
    const isBehind = last?.dropped === false && this.#isBefore(address, last.address);
    if (lasting !== address.href && address.href.length <= MOST && !isBehind) {
      this.#kept.delete(key);
      this.#kept.set(key, { address, dropped: false, read });
      for (const oldest of this.#kept.keys()) {
        if (this.#kept.size <= SIGNED_KEPT) break;
        this.#kept.delete(oldest);
      }
    }
    return lasting.replaceAll('&', '&amp;');
  }

  /**
   * Whether `address` was signed before `other`, as one copied into a post from another was, so that
   * it never takes its place. That's told by GitHub's clock alone, since the computer's may be wrong.
   * But one that claims to last for days, as GitHub signs none, comes before any that doesn't.
   */
  #isBefore(address: URL, other: URL): boolean {
    const at = lapsesAt(address);
    const than = lapsesAt(other);
    const claimed = this.#now() + CLAIMED;
    return at > claimed === than > claimed ? at < than : at > claimed;
  }

  /** The signed address account `login` has for the attachment at `lasting`, while it's good. */
  find(login: string, lasting: string): URL | undefined {
    const signed = this.#kept.get(keyOf(login, lasting));
    return signed !== undefined && !signed.dropped && signed.read.until > this.#now()
      ? signed.address
      : undefined;
  }

  /** Lets go of `address`, which didn't answer with the attachment at `lasting`. */
  drop(login: string, lasting: string, address: URL): void {
    const key = keyOf(login, lasting);
    const signed = this.#kept.get(key);
    if (signed?.address === address) this.#kept.set(key, { ...signed, dropped: true });
  }

  /**
   * A new signed address for the attachment at `lasting`, which its lasting address didn't open for
   * account `login`: from its post, read again once its signatures have lapsed, and once for all of
   * them. Nothing when no post the account read had one, or it has none now.
   */
  async renew(login: string, lasting: string): Promise<URL | undefined> {
    const read = this.#kept.get(keyOf(login, lasting))?.read;
    if (read === undefined || read.next > this.#now()) return undefined;
    read.renewed ??= read.again().then(
      (html) => {
        if (html !== undefined) this.take(login, html, read.again);
      },
      () => {
        // It couldn't be read just now.
        read.next = this.#now() + READ_WAIT;
        delete read.renewed;
      },
    );
    await read.renewed;
    return this.find(login, lasting);
  }
}

/** When GitHub says the signature in `address` lapses, or `NaN` where it can't be read. */
function lapsesAt(address: URL): number {
  const [, payload = ''] = address.searchParams.get('jwt')?.split('.') ?? [];
  const [, seconds] =
    /"exp":(\d{1,12})\b/.exec(Buffer.from(payload, 'base64url').toString('latin1')) ?? [];
  return Number(seconds ?? Number.NaN) * 1_000;
}

function keyOf(login: string, lasting: string): string {
  return `${login.toLowerCase()} ${lasting}`;
}
