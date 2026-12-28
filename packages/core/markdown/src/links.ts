/**
 * Which links a reader can follow. Only web pages open, in the browser: `file:`, an app's scheme
 * or a path would hand a file or an app to the system, which may run it, and `javascript:` and
 * `data:` run in whatever opens them. Main checks every link again before it opens one.
 */

import { isSignedAddress, lastingAddress } from './attachments.ts';

/**
 * `link` as a web page's address, normalized by `URL` (so a lookalike host reads as punycode), or
 * undefined when it isn't one: an `http:` or `https:` address with a host and no user name or
 * password, which can make `https://github.com@evil.example/` read as GitHub. An attachment's signed
 * address, which opens for a few minutes only, is the one it keeps, or none. A relative link resolves
 * against `base`, the page it's on, as a browser would read it there.
 */
export function webLink(link: string, base?: string): string | undefined {
  const url = parse(link, base);
  if (!url) return undefined;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  if (url.hostname === '' || url.username !== '' || url.password !== '') return undefined;
  return isSignedAddress(url) ? lastingAddress(url) : url.href;
}

/** Whether `link` is a web page's address ({@link webLink}), as it stands. */
export function isWebLink(link: string): boolean {
  return webLink(link) !== undefined;
}

/** Lines of a file at a commit, as the address of their page on GitHub says them. */
export interface Permalink {
  /** The commit's ID, whole or short, as the address has it. */
  readonly commit: string;
  readonly path: string;
  readonly from: number;
  readonly to: number;
}

const PERMALINK =
  /^https:\/\/github\.com\/[^/?#]+\/[^/?#]+\/blob\/([\da-f]{7,40})\/([^?#]+)(?:\?[^#]*)?#L(\d{1,9})(?:C\d+)?(?:-L(\d{1,9})(?:C\d+)?)?$/;

/**
 * The lines `url` picks out, when it's the page of a file at a commit, as {@link webLink} writes it.
 */
export function permalink(url: string): Permalink | undefined {
  const [, commit, address, first, last = first] = PERMALINK.exec(url) ?? [];
  if (commit === undefined || address === undefined) return undefined;
  const [from, to] = [Number(first), Number(last)].toSorted((a, b) => a - b);
  if (!from || !to) return undefined;
  try {
    return { commit, path: decodeURIComponent(address), from, to };
  } catch {
    return undefined;
  }
}

/** `link` read as a URL against `base`, or undefined when it isn't one. */
export function parse(link: string, base?: string): URL | undefined {
  try {
    return base === undefined ? new URL(link) : new URL(link, base);
  } catch {
    return undefined;
  }
}

/**
 * The name a link to `#fragment` points at, when `link` is one: the fragment decoded, less the
 * `user-content-` prefix GitHub puts on the ids of a post's own anchors.
 */
export function fragmentName(link: string): string | undefined {
  if (!link.startsWith('#')) return undefined;
  let name = link.slice(1);
  try {
    name = decodeURIComponent(name);
  } catch {
    // Not percent-encoded as a whole, so it's taken as written.
  }
  return name.startsWith('user-content-') ? name.slice('user-content-'.length) : name;
}
