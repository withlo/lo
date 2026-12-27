// The addresses the window plays videos from, which main serves: its only way to play one from
// outside Lo. The window builds them and main reads them, and main's request filter lets through
// only those this reads, so both sides hold the same rules.
//
//   lo-media://post/<view>/<address>?as=<login>
//
// It's made as a post's image's is (`images.ts`), but isn't on the image scheme, so that what the
// window may load as an image it can't load as a video, nor the other way round. The address is a
// video's attached to GitHub (`videoAddress`), checked again here and by main.

import { videoAddress } from '@lo/markdown';

import {
  postAddress,
  readPostAddress,
  readServed,
  type PostAsked,
  type ShownIn,
} from './images.ts';

/** The scheme main serves videos on. */
export const mediaScheme = 'lo-media';

/** What the window asks main for: a video at an address `videoAddress` accepts. */
export type VideoAsked = PostAsked;

/**
 * The address the window plays a post's video from, for `address` shown in `shown`, or nothing for
 * an address that isn't one a video is attached at or a view that isn't one.
 */
export function postVideoAddress(shown: ShownIn, address: string): string | undefined {
  return postAddress(mediaScheme, shown, videoAddress(address));
}

/**
 * What `address`, an address the window asked for, asks for, or nothing for one that isn't exactly
 * of the form above: no user name, port, fragment or anything else in it.
 */
export function readVideoAddress(address: string): VideoAsked | undefined {
  const url = readServed(address, mediaScheme);
  const post = url === undefined ? undefined : readPostAddress(url);
  if (post === undefined) return undefined;
  const checked = videoAddress(post.address);
  return checked === undefined ? undefined : { ...post, address: checked };
}
