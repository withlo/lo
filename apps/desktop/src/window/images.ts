// The addresses features give `<img>` and `<video>` for images and videos from GitHub: the window
// loads each only from main, on the image and media schemes, never from its host. Main fetches each
// from GitHub's hosts and serves it once it has checked it's what it's asked for as.

import { redrawPictures, type AvatarSize } from '@lo/ui';
import type { ImageSize, ImageSizes } from '@lo/ui/markdown';
import { useMemo } from 'react';

import {
  avatarImageAddress,
  botImageAddress,
  postImageAddress,
  readImageAddress,
} from '../ipc/images.ts';
import { postVideoAddress } from '../ipc/media.ts';

/** How big each image turned out, by its lasting address. */
const measured = new Map<string, ImageSize>();
let keepSize: ((address: string, size: ImageSize) => void) | undefined;

/** What serves other sites' images on GitHub: badges and icons, more often than not. */
const PROXY = 'camo.githubusercontent.com';

/**
 * How big an image attached on GitHub is taken to be until it's been seen: most are screenshots at
 * least as wide as the text, and the screen's own shape.
 */
const ATTACHED: ImageSize = { width: 853, height: 480 };

/** What's known of how big images in texts are, as {@link useServedMedia} gives it to them. */
export const imageSizes: ImageSizes = {
  of: (address) =>
    measured.get(address) ?? (URL.parse(address)?.host === PROXY ? undefined : ATTACHED),
  keep(address, size) {
    const last = measured.get(address);
    if (last?.width === size.width && last.height === size.height) return;
    measured.set(address, size);
    keepSize?.(address, size);
  },
};

/** Takes the sizes kept from an earlier run, but for images measured in this one. */
export function knowSizes(known: Iterable<readonly [address: string, size: ImageSize]>): void {
  for (const [address, size] of known) if (!measured.has(address)) measured.set(address, size);
}

/** Calls `keep` with each image that turns out another size than the one known. */
export function onSized(keep: (address: string, size: ImageSize) => void): void {
  keepSize = keep;
}

/**
 * Where to load the images and videos in a text from, as `Markdown` takes them, by the address the
 * text's tree gives each: in view `view` of a pull request's tab. Main fetches them as account `as`,
 * which it acts as, or as nobody. Nothing for an address that isn't on one of GitHub's hosts for it,
 * which shows as a link instead. And how big its images were the last time each was shown.
 */
export function useServedMedia(view: string, as: string | undefined) {
  return useMemo(
    () => ({
      images: (address: string) => postImageAddress({ view, as }, address),
      videos: (address: string) => postVideoAddress({ view, as }, address),
      sizes: imageSizes,
    }),
    [view, as],
  );
}

/**
 * An account, as GitHub names it: its login, and the type of account it is (`__typename`, as
 * `@lo/github`'s `ActorType` gives it).
 */
export interface Account {
  readonly login: string;
  readonly type: string;
}

/**
 * How many pixels a side an avatar is at each of `Avatar`'s sizes. One inside a line of small text
 * takes the picture of one beside it, so what draws both has one picture to load.
 */
const SIDES: Readonly<Record<AvatarSize, number>> = { xl: 32, lg: 28, sm: 20, xs: 20 };

/**
 * Where to load an account's avatar from, drawn at `size`: twice that, for screens with two pixels
 * to one. A person's or an organization's login names its avatar on GitHub; a bot's is its app's
 * picture, which main finds through GitHub. For a team or anything else, it's nothing, and the
 * avatar stays its initials, without asking.
 */
export function avatarImage(account: Account, size: AvatarSize): string | undefined {
  const pixels = SIDES[size] * 2;
  if (account.type === 'User' || account.type === 'Organization') {
    return avatarImageAddress(account.login, pixels);
  }
  if (account.type === 'Bot') {
    const slug = account.login.replace(/\[bot\]$/, '').toLowerCase();
    return botImageAddress(account.login, pixels, botChanges.get(slug));
  }
  return undefined;
}

/**
 * Where to load the avatar of the account with login `login` from, drawn at `size`, where only its
 * login is known: an account signed in to, or one as a commit or a glossary names it. There, an
 * app's bot's login ends in `[bot]`.
 */
export function loginImage(login: string, size: AvatarSize): string | undefined {
  return avatarImage({ login, type: login.endsWith('[bot]') ? 'Bot' : 'User' }, size);
}

/**
 * How many times each bot's picture changed while the window was open, by its slug in lowercase:
 * its avatars' addresses say so, since the window keeps a picture it has drawn by its address.
 */
const botChanges = new Map<string, number>();

/**
 * Draws again each avatar of bot `slug`'s, its app's slug in lowercase, whose picture changed from
 * the one drawn: at a new address, which loads it anew from main, which fetches it from where it is
 * now. Its avatars drawn later have the new address too.
 */
export function redrawBot(slug: string): void {
  const changes = (botChanges.get(slug) ?? 0) + 1;
  botChanges.set(slug, changes);
  redrawPictures((address) => {
    const asked = readImageAddress(address);
    if (asked?.kind !== 'bot' || asked.login.toLowerCase() !== slug) return undefined;
    return botImageAddress(asked.login, asked.size, changes);
  });
}
