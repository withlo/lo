/**
 * Where a link to a web page leads, decided here from its address as `URL` reads it, never from its
 * text, so a lookalike, an address written as one number or a name with a dot after it all come out
 * as what they are. The tree keeps `http:` and `https:` pages, but the window hands main only
 * `https://` ones: main can't tell a link the reader chose from one a page made up, and a plain
 * `http://` page can be changed on its way. Main checks again.
 */

import { webLink } from '@lo/markdown';

/** `url` when it's an `https://` page Lo may open, as `webLink` normalizes it; else undefined. */
export function secureLink(url: string): string | undefined {
  const link = webLink(url);
  return link !== undefined && link.startsWith('https://') ? link : undefined;
}

/** What following a link does: opens an `https://` page, or copies the address of an `http://` one. */
export interface Going {
  readonly kind: 'opens' | 'copies';
  /** The address it opens or copies. */
  readonly url: string;
}

/**
 * Where a link to `url` leads, or nothing when it isn't a web page's address. A plain `http://` page
 * on a public name opens over `https`: GitHub itself puts `http://` before an address written with
 * neither. At any other, `localhost`, an IP address, one with a port or a name in a private network,
 * `https` would rarely answer, so its address is copied, for the reader to open. Asked again of the
 * address it gives, it says the same.
 */
export function goingTo(url: string): Going | undefined {
  const link = webLink(url);
  if (link === undefined) return undefined;
  if (link.startsWith('https://')) return { kind: 'opens', url: link };
  const page = new URL(link);
  if (page.port === '' && isPublic(page.hostname)) {
    page.protocol = 'https:';
    return { kind: 'opens', url: page.href };
  }
  // The slash `URL` puts after a host alone is no part of what's copied.
  return { kind: 'copies', url: link === `${page.origin}/` ? page.origin : link };
}

/** The names, by their last part, that are never on the public internet, or never over `https`. */
const PRIVATE = new Set([
  'alt',
  'arpa',
  'corp',
  'example',
  'home',
  'internal',
  'intranet',
  'invalid',
  'lan',
  'local',
  'localdomain',
  'localhost',
  'onion',
  'private',
  'test',
]);

/**
 * Whether `host`, as `URL` writes it, is a name anyone can look up: more than one part, and neither
 * an IP address, however it was written, nor a private network's.
 */
function isPublic(host: string): boolean {
  const parts = host.replace(/\.$/, '').split('.');
  const last = parts.at(-1);
  if (last === undefined || parts.length < 2 || parts.includes('')) return false;
  return !/^\d+$/.test(last) && !PRIVATE.has(last);
}

/** The most characters shown of an address after its host. */
const REST = 60;

/** The most shown of a file's page after its host: its path is a name the reader looks for. */
const FILE_REST = 240;

/** `url` with its host whole and no more than `most` characters after it. */
function shortened(url: string, most: number): string {
  const slash = url.indexOf('/', url.indexOf('//') + 2);
  const host = slash === -1 ? url : url.slice(0, slash);
  const rest = url.slice(host.length);
  return rest.length > most ? `${host}${rest.slice(0, most)}…` : url;
}

/**
 * What a link's tooltip says: the address it opens, or that it copies one. Nothing where `words`,
 * what the link shows, are that address already. Its host is always whole, as `URL` writes it, so one
 * that imitates another reads as punycode, and only what's after it is cut.
 */
export function linkTip({ kind, url }: Going, words?: string): string | undefined {
  const shown = shortened(url, REST);
  if (kind === 'copies') return `Copies ${shown}`;
  return words !== undefined && bare(words) === bare(url) ? undefined : shown;
}

/**
 * What the tooltip of a link by a file's name, which can be cut, says: as `linkTip` does, with the
 * file's path whole, and its commit's ID short.
 */
export function fileTip(going: Going): string | undefined {
  if (going.kind === 'copies') return linkTip(going);
  return shortened(going.url.replace(/(?<=\/blob\/[\da-f]{7})[\da-f]{33}(?=\/)/, ''), FILE_REST);
}

/** `address` as people write one: with no `https://`, and no slash at its end. */
const bare = (address: string) => address.replace(/^https:\/\//, '').replace(/\/$/, '');
