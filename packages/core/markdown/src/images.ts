/**
 * Where images may load from: GitHub's own image hosts. Loading an image from anywhere else would
 * tell whoever runs that server the reader's address and when they read the post, which is what
 * GitHub's image proxy prevents on its own pages. Main's image handler, the window's only way to
 * load an image, checks every address against the same list again.
 */

import { isAttachment, isSignedAddress, lastingAddress, OLD_HOST } from './attachments.ts';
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

/**
 * `src` as an address an image may load from, normalized by `URL`, or undefined when it isn't
 * one: `https:` on the default port, with no user name or password, on one of `imageSources`'
 * hosts and under its path, with something after the path. An attachment's address is the one it
 * keeps, whichever of its addresses `src` is, and never holds a signature: where Lo can't tell the
 * one it keeps, it's the signed one's without that. A relative `src` resolves against `base`.
 * Nothing else about an image is read: GitHub's `data-canonical-src`, say, is whatever a post says
 * it is.
 */
export function imageAddress(src: string, base?: string): string | undefined {
  const url = parse(src, base);
  if (!url) return undefined;
  if (url.protocol !== 'https:' || url.port !== '') return undefined;
  if (url.username !== '' || url.password !== '') return undefined;
  const lasting = lastingAddress(url);
  if (lasting !== undefined) return lasting;
  if (isSignedAddress(url)) url.search = url.hash = '';
  const allowed = imageSources.some(
    (source) =>
      url.hostname === source.host &&
      (source.path === undefined ||
        (url.pathname.startsWith(source.path) && url.pathname.length > source.path.length)),
  );
  return allowed ? url.href : undefined;
}

/** What a video's file is called, where its address says. */
const VIDEO_FILE = /\.(?:mp4|mov|webm)$/i;

/**
 * `src` as an address a video may load from: an image's ({@link imageAddress}) that's an
 * attachment's, and undefined for any other, such as a proxied one, since GitHub shows only videos
 * attached to it. One on github.com may still turn out to be an image, as nothing in it says.
 */
export function videoAddress(src: string, base?: string): string | undefined {
  const given = parse(src, base);
  const address = parse(imageAddress(src, base) ?? '');
  if (!given || !address || address.search !== '' || address.hash !== '') return undefined;
  if (isAttachment(address)) {
    return isSignedAddress(given) && !VIDEO_FILE.test(given.pathname) ? undefined : address.href;
  }
  const named = isSignedAddress(address) || address.hostname === OLD_HOST;
  return named && VIDEO_FILE.test(address.pathname) ? address.href : undefined;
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
