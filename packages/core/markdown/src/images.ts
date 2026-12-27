/**
 * Where images may load from: GitHub's own image hosts. Loading an image from anywhere else would
 * tell whoever runs that server the reader's address and when they read the post, which is what
 * GitHub's image proxy prevents on its own pages. Main's image handler, the window's only way to
 * load an image, checks every address against the same list again.
 */

import { parse } from './links.ts';

export interface ImageSource {
  /** The host, exactly: no other subdomain or port. */
  readonly host: string;
  /** The start of the path, when only part of the host serves images. */
  readonly path?: string;
}

export const imageSources: readonly ImageSource[] = Object.freeze([
  // GitHub's image proxy, which serves every other host's images in GitHub's rendering of a post.
  Object.freeze({ host: 'camo.githubusercontent.com' }),
  // Attachments, at addresses signed for a few minutes (`lastingAddress` says where each stays).
  Object.freeze({ host: 'private-user-images.githubusercontent.com' }),
  // Attachments up to May 2023.
  Object.freeze({ host: 'user-images.githubusercontent.com' }),
  // Attachments since, whose address redirects to a signed one.
  Object.freeze({ host: 'github.com', path: '/user-attachments/assets/' }),
]);

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** A signed address's path: who attached it, its number and its UUID, and its file's extension. */
const SIGNED_PATH = new RegExp(`^/(\\d{1,19})/(\\d{1,19})-(${UUID})(\\.[a-z0-9]{1,10})$`);

/** The address an attachment had from May 2023, under the repo it was attached in. */
const REPO_PATH = new RegExp(`^/[\\w.-]+/[\\w.-]+/assets/\\d{1,19}/(${UUID})$`);

/**
 * The number of GitHub's first attachment at an address on github.com, about: they count up, and
 * those before stay on `user-images.githubusercontent.com`. Of the attachments looked at, the last
 * of the old ones was 236,993,656, on 2023-05-09, and the first of the new 237,748,834, on
 * 2023-05-11.
 */
const FIRST_ON_GITHUB = 237_400_000;

/**
 * Where the attachment at `url` stays for good, when `url` is an address of one that doesn't, or
 * that GitHub has since moved: GitHub signs an attachment's address anew in each rendering of a
 * post, for 5 minutes, and its path holds what its lasting address is made of. So an attachment
 * goes by one address however often its post is read. Undefined for any other address.
 */
function lastingAddress(url: URL): string | undefined {
  if (url.hostname === 'private-user-images.githubusercontent.com') {
    const match = SIGNED_PATH.exec(url.pathname);
    if (!match) return undefined;
    const [, by, number, uuid, extension] = match;
    return Number(number) < FIRST_ON_GITHUB
      ? `https://user-images.githubusercontent.com/${by}/${number}-${uuid}${extension}`
      : `https://github.com/user-attachments/assets/${uuid}`;
  }
  const uuid = url.hostname === 'github.com' ? REPO_PATH.exec(url.pathname)?.[1] : undefined;
  return uuid === undefined ? undefined : `https://github.com/user-attachments/assets/${uuid}`;
}

/**
 * `src` as an address an image may load from, normalized by `URL`, or undefined when it isn't
 * one: `https:` on the default port, with no user name or password, on one of `imageSources`'
 * hosts and under its path, with something after the path. An attachment's address is the one it
 * keeps, whichever of its addresses `src` is. A relative `src` resolves against `base`. Nothing
 * else about an image is read: GitHub's `data-canonical-src`, say, is whatever a post says it is.
 */
export function imageAddress(src: string, base?: string): string | undefined {
  const url = parse(src, base);
  if (!url) return undefined;
  if (url.protocol !== 'https:' || url.port !== '') return undefined;
  if (url.username !== '' || url.password !== '') return undefined;
  const lasting = lastingAddress(url);
  if (lasting !== undefined) return lasting;
  const allowed = imageSources.some(
    (source) =>
      url.hostname === source.host &&
      (source.path === undefined ||
        (url.pathname.startsWith(source.path) && url.pathname.length > source.path.length)),
  );
  return allowed ? url.href : undefined;
}

/** Whether `src` is an address an image may load from ({@link imageAddress}), as it stands. */
export function isImageAddress(src: string): boolean {
  return imageAddress(src) !== undefined;
}

/** The most CSS pixels a side `imageSize` keeps: as many as an image may have. */
export const MAX_IMAGE_SIZE = 16_384;

/**
 * An `<img>`'s `width` or `height` as `Image` keeps it, read as a browser reads one: a number of
 * CSS pixels (anything after its digits, as `px`, left aside), or a percentage, written with `%`.
 * Nothing for one that isn't more than 0, a percentage over 100, or a size over
 * {@link MAX_IMAGE_SIZE}.
 */
export function imageSize(value: unknown): string | undefined {
  const written = typeof value === 'number' ? String(value) : value;
  if (typeof written !== 'string') return undefined;
  const match = /^[\t\n\f\r ]*(\d{1,6}(?:\.\d{1,4})?)(%?)/.exec(written);
  if (!match) return undefined;
  const size = Number(match[1]);
  const percent = match[2] === '%';
  if (!(size > 0) || size > (percent ? 100 : MAX_IMAGE_SIZE)) return undefined;
  return percent ? `${size}%` : String(size);
}
