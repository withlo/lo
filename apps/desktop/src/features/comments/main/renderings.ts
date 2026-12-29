// The HTML GitHub rendered for posts, kept from run to run (`kept.ts`), so a pull request opened
// before shows its posts as GitHub does from the first frame, and while GitHub is silent. Each is
// kept for the account that read it, with the Markdown it's the rendering of, by its hash: once a
// post is edited, what's kept of it isn't its rendering, and isn't given. Once GitHub gives none for
// it, as for one deleted, it's let go of. Its attachments are at their lasting addresses, and one
// that holds an address GitHub signed all the same isn't kept, so none is ever on disk.

import { createHash } from 'node:crypto';

import { postPlace, type KeptFiles } from './kept.ts';
import { holdsSigned } from './signatures.ts';

/** A post and its Markdown now. */
export interface PostNow {
  /** Its node ID, or for a pull request's description, the pull request. */
  readonly post: string;
  readonly markdown: string;
}

/** A post's HTML, and the Markdown it's the rendering of. */
export interface Rendering extends PostNow {
  readonly html: string;
}

/** How long a hash is, in bytes, which goes ahead of the HTML it's kept with. */
const HASH = 32;

const hashOf = (markdown: string) => createHash('sha256').update(markdown).digest();

/** What keeps them. */
type Files = Pick<KeptFiles, 'read' | 'keep' | 'forget' | 'forgetAccount' | 'clear'>;

export class Renderings {
  readonly #files: Files;
  /** How many times each account was forgotten, by its login in lowercase, and `''` for them all. */
  readonly #forgotten = new Map<string, number>();

  constructor(files: Files) {
    this.#files = files;
  }

  /** The HTML account `login` read for a post, if it's kept and the post still says the same. */
  async read(login: string, { post, markdown }: PostNow): Promise<string | undefined> {
    const bytes = await this.#files.read(postPlace(login, post));
    if (bytes === undefined || !hashOf(markdown).equals(bytes.subarray(0, HASH))) return undefined;
    return new TextDecoder().decode(bytes.subarray(HASH));
  }

  /** Whether any HTML account `login` read for `post` is kept, whatever the post says now. */
  async has(login: string, post: string): Promise<boolean> {
    return (await this.#files.read(postPlace(login, post))) !== undefined;
  }

  /**
   * What keeps the HTML a read as account `login`, begun now, brings for each of its posts: nothing,
   * if the account has been removed by then, or the cache cleared.
   */
  keeping(login: string): (posts: readonly Rendering[]) => void {
    const counts = () =>
      [login.toLowerCase(), ''].map((each) => this.#forgotten.get(each) ?? 0).join();
    const now = counts();
    return (posts) => {
      if (counts() !== now) return;
      for (const { post, markdown, html } of posts) {
        if (holdsSigned(html)) continue;
        this.#files.keep(
          postPlace(login, post),
          Buffer.concat([hashOf(markdown), Buffer.from(html)]),
        );
      }
    };
  }

  /** Lets go of what account `login` read for `posts`, by the ID of each: GitHub has none now. */
  forget(login: string, posts: readonly string[]): void {
    for (const post of posts) this.#files.forget(postPlace(login, post));
  }

  /** Lets go of all account `login` read, as it's removed. */
  forgetAccount(login: string): void {
    this.#forget(login.toLowerCase());
    this.#files.forgetAccount(login);
  }

  /** Lets go of everything, as the cache is cleared. Rejects when some of it couldn't be deleted. */
  async clear(): Promise<void> {
    this.#forget('');
    await this.#files.clear();
  }

  #forget(who: string): void {
    this.#forgotten.set(who, (this.#forgotten.get(who) ?? 0) + 1);
  }
}
