// The addresses GitHub signs for posts' attachments, which stay in main. GitHub's rendering of a
// post holds one for each image and video attached to it, signed for 5 minutes and new at every
// read. Each is taken out of the HTML as it's read, and the attachment's lasting address
// (`imageAddress`) goes in its place: so a post's HTML is the same however often it's read, the
// window's trees and main's images are found again by it, and a signature never leaves main. A
// signed address reaches an attachment with one request, where its lasting one takes the account's
// token and a redirect, so it's kept while it's good, for the account whose read brought it.

import { imageAddress } from '@lo/markdown';

/** How long a signed address is used for: GitHub signs them for 5 minutes. */
export const SIGNED_FOR = 4.5 * 60_000;

/** The most signed addresses kept, the newest: each is about a kilobyte. */
export const SIGNED_KEPT = 2_000;

/** An address GitHub signs, as an attribute gives it. */
const SIGNED =
  /(?<=")https:\/\/private-user-images\.githubusercontent\.com\/[^\s"<>]{1,4000}(?=")/g;

interface Signed {
  readonly address: URL;
  readonly until: number;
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
   * The signed ones are kept for the account.
   */
  take(login: string, html: string): string {
    if (!html.includes('private-user-images')) return html;
    const until = this.#now() + SIGNED_FOR;
    return html.replace(SIGNED, (written) => {
      // An attribute writes `&` as a reference.
      const address = URL.parse(written.replaceAll('&amp;', '&'));
      const lasting = address === null ? undefined : imageAddress(address.href);
      if (address === null || lasting === undefined || lasting === address.href) return written;
      const key = keyOf(login, lasting);
      this.#kept.delete(key);
      this.#kept.set(key, { address, until });
      for (const [oldest, { until: end }] of this.#kept) {
        if (this.#kept.size <= SIGNED_KEPT && end > this.#now()) break;
        this.#kept.delete(oldest);
      }
      return lasting;
    });
  }

  /** The signed address account `login` has for the attachment at `lasting`, while it's good. */
  find(login: string, lasting: string): URL | undefined {
    const signed = this.#kept.get(keyOf(login, lasting));
    return signed !== undefined && signed.until > this.#now() ? signed.address : undefined;
  }

  /** Lets go of `address`, which didn't answer with the attachment at `lasting`. */
  drop(login: string, lasting: string, address: URL): void {
    const key = keyOf(login, lasting);
    if (this.#kept.get(key)?.address === address) this.#kept.delete(key);
  }
}

function keyOf(login: string, lasting: string): string {
  return `${login.toLowerCase()} ${lasting}`;
}
