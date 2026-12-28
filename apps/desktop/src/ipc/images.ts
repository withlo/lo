// The addresses the window loads images from, which main serves: its only way to show an image
// from outside Lo. The window builds them and main reads them, and main's request filter lets
// through only those this reads, so both sides hold the same rules.
//
//   lo-image://post/<view>/<address>?as=<login>
//                                      an image in a post, shown in a pull request's tab's view,
//                                      which acts as `login`: as nobody, there's no `as`
//   lo-image://avatar/<login>?s=<px>   an account's avatar, `px` pixels a side
//   lo-image://bot/<slug>?s=<px>       a GitHub App's bot's avatar, by the app's slug
//   lo-image://bot/<slug>?s=<px>&r=<n> the same, once its picture has changed `n` times while the
//                                      window was open: a new address, which the window loads anew
//
// A post's address is one of GitHub's image hosts' (`imageAddress`), checked again here and by
// main. The view says which account main fetches it as, and main serves it only while that's the one
// the address names. The window shows again what it has shown at an address without asking main, so
// one account's image never shows as another's.

import { imageAddress } from '@lo/markdown';

/** The scheme main serves images on. */
export const imageScheme = 'lo-image';

/** Where what's in a post is shown: a view, and the login of the account it acts as, if any. */
export interface ShownIn {
  view: string;
  as?: string | undefined;
}

/** What the window asks for of a post: what's at `address`, shown there. */
export interface PostAsked extends ShownIn {
  address: string;
}

/** What the window asks main for. */
export type ImageAsked =
  /** An image in a post, at an address `imageAddress` accepts. */
  | ({ kind: 'post' } & PostAsked)
  /** An account's avatar, `size` pixels a side. */
  | { kind: 'avatar'; login: string; size: number }
  /**
   * A bot's avatar, `size` pixels a side, by its app's slug, as GraphQL names a bot: the app's
   * picture, which GitHub keeps at an address the slug doesn't name.
   */
  | { kind: 'bot'; login: string; size: number };

/** A GitHub login: letters, digits and hyphens, 39 at most. */
const LOGIN = /^[A-Za-z0-9-]{1,39}$/;

/**
 * A view of a pull request's tab, by its id: a tab's own, `<tab>:<number>` for another layer, or
 * `<tab>:<bottom>-<top>` for a run of layers.
 */
const VIEW = /^[A-Za-z0-9_:-]{1,100}$/;

/** The largest avatar the window asks for, in pixels a side: GitHub serves up to 460. */
export const MAX_AVATAR = 460;

/** Whether `login` is a GitHub login. */
export function isLogin(login: string): boolean {
  return LOGIN.test(login);
}

/**
 * The address the window loads a post's image from, for `address` shown in `shown`, or nothing for
 * an address that isn't on one of GitHub's image hosts or a view that isn't one.
 */
export function postImageAddress(shown: ShownIn, address: string): string | undefined {
  return postAddress(imageScheme, shown, imageAddress(address));
}

/**
 * The address on `scheme` of what's at `address`, checked, in a post shown in `shown`, or nothing
 * for a view that isn't one or an address that was refused.
 */
export function postAddress(
  scheme: string,
  { view, as }: ShownIn,
  address: string | undefined,
): string | undefined {
  if (address === undefined || !VIEW.test(view)) return undefined;
  const who = as === undefined ? '' : `?as=${encodeURIComponent(as)}`;
  return `${scheme}://post/${encodeURIComponent(view)}/${encodeURIComponent(address)}${who}`;
}

/** What `url`, one that `postAddress` makes, asks for, its address not checked yet. */
export function readPostAddress(url: URL): PostAsked | undefined {
  const parts = url.pathname.split('/').slice(1);
  const [view, address] = parts.map(decoded);
  const [who, ...others] = url.searchParams;
  if (url.hostname !== 'post' || parts.length !== 2 || others.length > 0) return undefined;
  if (view === undefined || !VIEW.test(view) || address === undefined) return undefined;
  if (who === undefined) return url.search === '' ? { view, address } : undefined;
  const [name, as] = who;
  return name === 'as' && as !== '' ? { view, address, as } : undefined;
}

/**
 * `address` as one on `scheme`, one of Lo's own that main serves, with no user name, port or
 * fragment in it, or nothing.
 */
export function readServed(address: string, scheme: string): URL | undefined {
  const url = URL.parse(address);
  if (!url || url.protocol !== `${scheme}:`) return undefined;
  const plain = url.username === '' && url.password === '' && url.port === '' && url.hash === '';
  return plain ? url : undefined;
}

/**
 * The address the window loads `login`'s avatar from, `size` pixels a side, or nothing for a login
 * that isn't one or a size GitHub doesn't serve.
 */
export function avatarImageAddress(login: string, size: number): string | undefined {
  if (!isLogin(login) || !isSize(size)) return undefined;
  return `${imageScheme}://avatar/${login}?s=${size}`;
}

/**
 * The address the window loads bot `login`'s avatar from, `size` pixels a side, once its picture
 * has changed `changes` times while the window was open: `login` is the app's slug, as GraphQL
 * gives it, or the bot's login as REST does, with `[bot]` after it. Nothing for a login that isn't
 * one or a size GitHub doesn't serve.
 */
export function botImageAddress(login: string, size: number, changes = 0): string | undefined {
  const slug = login.endsWith('[bot]') ? login.slice(0, -'[bot]'.length) : login;
  if (!isLogin(slug) || !isSize(size) || !Number.isSafeInteger(changes) || changes < 0) {
    return undefined;
  }
  return `${imageScheme}://bot/${slug}?s=${size}${changes === 0 ? '' : `&r=${changes}`}`;
}

function isSize(size: number): boolean {
  return Number.isSafeInteger(size) && size >= 1 && size <= MAX_AVATAR;
}

/**
 * What `address`, an address the window asked for, asks for, or nothing for one that isn't exactly
 * one of the forms above: no user name, port, fragment or anything else in it.
 */
export function readImageAddress(address: string): ImageAsked | undefined {
  const url = readServed(address, imageScheme);
  if (!url) return undefined;
  switch (url.hostname) {
    case 'post': {
      const post = readPostAddress(url);
      if (post === undefined) return undefined;
      const checked = imageAddress(post.address);
      return checked === undefined ? undefined : { ...post, kind: 'post', address: checked };
    }
    case 'avatar':
    case 'bot': {
      const parts = url.pathname.split('/').slice(1);
      const [login] = parts;
      const params = [...url.searchParams];
      const [size, changes] = params;
      if (parts.length !== 1 || login === undefined || !isLogin(login)) return undefined;
      if (size?.[0] !== 's' || !/^[1-9]\d*$/.test(size[1])) return undefined;
      // How many times a bot's picture changed says only that it's a new address: main serves
      // the picture as it is now, whatever it says.
      const changed =
        url.hostname === 'bot' &&
        changes?.[0] === 'r' &&
        /^[1-9]\d{0,8}$/.test(changes[1]) &&
        params.length === 2;
      if (params.length !== 1 && !changed) return undefined;
      const pixels = Number(size[1]);
      if (!isSize(pixels)) return undefined;
      return { kind: url.hostname === 'bot' ? 'bot' : 'avatar', login, size: pixels };
    }
    default:
      return undefined;
  }
}

/** A part of a path, decoded, or nothing when it isn't encoded right. */
function decoded(part: string): string | undefined {
  try {
    return decodeURIComponent(part);
  } catch {
    return undefined;
  }
}
