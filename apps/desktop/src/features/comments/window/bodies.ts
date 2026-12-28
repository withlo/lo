// Posts' HTML in the window, as main has it for each view of a pull request's tab. Posts are asked
// for as they come on screen or near it, a hundred at most an ask. Main is first asked what it kept
// of them, which it says at once, and that's held until GitHub's own answer: a read of them all, one
// at a time for each view, so posts that come on screen together go in one, which as a rule says the
// same, and changes nothing. HTML is held for the version of the post it was asked for, its Markdown
// as the window has it: once the post is edited, its HTML is no longer the post's, so it shows from
// its new Markdown, and is asked for again. An ask that fails is tried again after a wait that
// doubles each time, as long as the posts are still wanted. Meanwhile every post that came near the
// screen and that it holds no HTML of is missing, as those GitHub gave nothing for are, the ones not
// asked for yet too.

import { POSTS_AN_ASK, type AskedPosts, type Bodies, type KeptBodies } from '../contract.ts';

/** A post: a comment's, a review's or a review comment's, by its node ID, or the description. */
export type PostRef =
  { readonly kind: 'description' } | { readonly kind: 'post'; readonly id: string };

/**
 * A post's HTML as main read it, and the version of the post it was asked for: its Markdown, as the
 * window had it then.
 */
export interface Held {
  readonly html: string;
  readonly version: string;
}

/** The first wait after an ask fails, which doubles each time, up to {@link LONGEST_WAIT}. */
export const FIRST_WAIT = 5_000;
export const LONGEST_WAIT = 2 * 60_000;

/** The key a post goes by: its node ID, or a key no node ID can be for the description. */
function keyOf(post: PostRef): string {
  return post.kind === 'description' ? '#description' : post.id;
}

/** Whether `bodies` has what GitHub gave for post `key` at `version`: its HTML, or nothing. */
function has(bodies: ViewBodies, key: string, version: string): boolean {
  return bodies.held.get(key)?.version === version || bodies.gone.get(key) === version;
}

export interface BodyStoreOptions {
  /** Asks main for posts' HTML as GitHub renders it now. */
  readonly ask: (asked: AskedPosts) => Promise<Bodies>;
  /** Asks main for what it kept of the same. */
  readonly kept: (asked: AskedPosts) => Promise<KeptBodies>;
  /** Runs `run` after `wait` milliseconds, and returns what cancels it. */
  readonly later?: ((run: () => void, wait: number) => () => void) | undefined;
  readonly log?: ((line: string) => void) | undefined;
}

/** What the window has of one view's posts. */
interface ViewBodies {
  readonly held: Map<string, Held>;
  /**
   * Posts GitHub gave nothing for, deleted since or not ones the account can see, with the version
   * each was asked for.
   */
  readonly gone: Map<string, string>;
  /** Posts whose last ask failed, with the version each was asked for, until one brings them. */
  readonly failed: Map<string, string>;
  /** Posts main is asked what it kept of, with the version of each, until it says. */
  readonly sought: Map<string, string>;
  /** What waits for main to say, called each time it has. */
  readonly seekers: (() => void)[];
  /** Posts to ask for at the next ask, with the version of each. */
  readonly wanted: Map<string, string>;
  /**
   * The version of each post last wanted: what it shows now. An answer that comes for another, as
   * when the post was edited back while it was read, leaves it wanted at this one.
   */
  readonly shown: Map<string, string>;
  readonly listeners: Map<string, Set<() => void>>;
  /** Whether an ask is under way. */
  asking: boolean;
  /** Cancels the next ask's wait, while one is waiting. */
  waiting: (() => void) | undefined;
  /** How many asks failed in a row. */
  failures: number;
}

export class BodyStore {
  readonly #views = new Map<string, ViewBodies>();
  readonly #ask: BodyStoreOptions['ask'];
  readonly #kept: BodyStoreOptions['kept'];
  readonly #later: (run: () => void, wait: number) => () => void;
  readonly #log: (line: string) => void;

  constructor({ ask, kept, later, log }: BodyStoreOptions) {
    this.#ask = ask;
    this.#kept = kept;
    this.#later =
      later ??
      ((run, wait) => {
        const timer = setTimeout(run, wait);
        return () => clearTimeout(timer);
      });
    this.#log = log ?? ((line) => console.error(line));
  }

  /**
   * The HTML the window holds of `post` on view `view` at `version`, its Markdown as the window has
   * it now, if any: HTML read for another version is of a post since edited, and isn't its own.
   */
  held(view: string, post: PostRef, version: string): Held | undefined {
    const held = this.#views.get(view)?.held.get(keyOf(post));
    return held?.version === version ? held : undefined;
  }

  /** Whether GitHub gave nothing for `post` at `version`, so it shows from its Markdown. */
  gone(view: string, post: PostRef, version: string): boolean {
    return this.#views.get(view)?.gone.get(keyOf(post)) === version;
  }

  /**
   * Whether no HTML of `post` at `version` is on its way for now, so it shows from its Markdown:
   * GitHub gave none for it, or the last ask for it failed, until it's asked for again and comes,
   * or, while asks fail, it was wanted and isn't held, though it wasn't asked for yet. One never
   * wanted, off screen, isn't missing: its HTML comes once it's wanted, when asks work again. Nor is
   * one main hasn't said yet whether it kept, which takes it a moment.
   */
  missing(view: string, post: PostRef, version: string): boolean {
    const bodies = this.#views.get(view);
    if (!bodies) return false;
    const key = keyOf(post);
    if (bodies.held.get(key)?.version === version || bodies.sought.get(key) === version) {
      return false;
    }
    if (bodies.gone.get(key) === version || bodies.failed.get(key) === version) return true;
    return bodies.failures > 0 && bodies.shown.has(key);
  }

  /**
   * Asks for `post`'s HTML at `version` soon, unless the window holds it for that version, or GitHub
   * gave none for it.
   */
  want(view: string, post: PostRef, version: string): void {
    const bodies = this.#viewOf(view);
    const key = keyOf(post);
    bodies.shown.set(key, version);
    if (has(bodies, key, version)) return;
    const seeking = bodies.sought.size > 0;
    bodies.sought.set(key, version);
    // A moment later, so posts shown together go together.
    if (!seeking) this.#later(() => this.#seek(view, bodies), 0);
  }

  /**
   * Settles once main has said what it kept of `post` at `version`, wanted on view `view`: from then
   * it's held, if it kept it.
   */
  async sought(view: string, post: PostRef, version: string): Promise<void> {
    for (;;) {
      const bodies = this.#views.get(view);
      if (bodies?.sought.get(keyOf(post)) !== version) return;
      await new Promise<void>((resolve) => bodies.seekers.push(resolve));
    }
  }

  /** Calls `listener` each time what the window has of `post` changes, until the returned function. */
  subscribe(view: string, post: PostRef, listener: () => void): () => void {
    const { listeners } = this.#viewOf(view);
    const key = keyOf(post);
    const own = listeners.get(key) ?? new Set();
    listeners.set(key, own);
    own.add(listener);
    return () => {
      own.delete(listener);
      if (own.size === 0 && listeners.get(key) === own) listeners.delete(key);
    };
  }

  /** Forgets every view but those in `kept`, as their tabs close. */
  keepOnly(kept: ReadonlySet<string>): void {
    for (const [view, bodies] of this.#views) {
      if (kept.has(view)) continue;
      bodies.waiting?.();
      this.#views.delete(view);
    }
  }

  #viewOf(view: string): ViewBodies {
    let bodies = this.#views.get(view);
    if (!bodies) {
      bodies = {
        held: new Map(),
        gone: new Map(),
        failed: new Map(),
        sought: new Map(),
        seekers: [],
        wanted: new Map(),
        shown: new Map(),
        listeners: new Map(),
        asking: false,
        waiting: undefined,
        failures: 0,
      };
      this.#views.set(view, bodies);
    }
    return bodies;
  }

  /**
   * Asks main what it kept of the posts sought, a hundred at most, and then of the rest. Each is
   * asked for of GitHub after, whether or not main kept it.
   */
  #seek(view: string, bodies: ViewBodies): void {
    if (this.#views.get(view) !== bodies) return;
    const sought = firstOf(bodies.sought);
    if (sought.size === 0) return;
    void this.#kept(askedOf(view, sought))
      .catch((error: unknown): KeptBodies => {
        this.#log(`Lo couldn't look for posts' HTML it kept: ${why(error)}`);
        return { description: null, posts: [] };
      })
      .then(({ description, posts }) => {
        if (description !== null) this.#hold(bodies, sought, '#description', description);
        for (const { id, html } of posts) this.#hold(bodies, sought, id, html);
        const told: string[] = [];
        for (const [key, version] of sought) {
          // While asks fail, one main didn't keep is missing from now on.
          if (bodies.failures > 0 || has(bodies, key, version)) told.push(key);
          // One edited meanwhile is sought again as it is now.
          if (bodies.sought.get(key) !== version) continue;
          bodies.sought.delete(key);
          bodies.wanted.set(key, version);
        }
        for (const seeker of bodies.seekers.splice(0)) seeker();
        this.#tell(bodies, told);
        if (!bodies.waiting) this.#send(view, bodies);
        this.#seek(view, bodies);
      });
  }

  /** Asks for what's wanted, a hundred posts at most, and then for the rest. */
  #send(view: string, bodies: ViewBodies): void {
    if (bodies.asking || this.#views.get(view) !== bodies) return;
    const asked = firstOf(bodies.wanted);
    if (asked.size === 0) return;
    for (const key of asked.keys()) bodies.wanted.delete(key);
    bodies.asking = true;
    this.#ask(askedOf(view, asked)).then(
      (answer) => {
        bodies.asking = false;
        const failing = bodies.failures > 0;
        bodies.failures = 0;
        this.#took(bodies, asked, answer);
        // Those still to be asked for aren't missing anymore.
        if (failing) this.#tell(bodies, [...bodies.wanted.keys()]);
        if (this.#views.get(view) === bodies && bodies.wanted.size > 0) this.#send(view, bodies);
      },
      (error: unknown) => {
        bodies.asking = false;
        bodies.failures += 1;
        // What was asked is wanted still, unless a newer version of it is wanted since, and
        // missing meanwhile.
        for (const [key, version] of asked) {
          if (!bodies.wanted.has(key)) bodies.wanted.set(key, version);
          bodies.failed.set(key, version);
        }
        const wait = Math.min(LONGEST_WAIT, FIRST_WAIT * 2 ** (bodies.failures - 1));
        this.#log(
          `Lo couldn't read posts' HTML, and tries again in ${wait / 1000} s: ${why(error)}`,
        );
        if (this.#views.get(view) !== bodies) return;
        // Every post wanted and not held is missing now, those still to be asked for too.
        this.#tell(bodies, [...bodies.shown.keys()]);
        bodies.waiting = this.#later(() => {
          bodies.waiting = undefined;
          this.#send(view, bodies);
        }, wait);
      },
    );
  }

  /** Takes main's answer to an ask for `asked`, each post at the version it was asked for. */
  #took(bodies: ViewBodies, asked: ReadonlyMap<string, string>, answer: Bodies): void {
    const changed = new Set<string>();
    const hold = (key: string, html: string | null) => {
      if (this.#hold(bodies, asked, key, html)) changed.add(key);
    };
    if (asked.has('#description')) hold('#description', answer.description);
    for (const { id, html } of answer.posts) if (id !== '#description') hold(id, html);
    for (const id of answer.gone) if (id !== '#description') hold(id, null);
    for (const key of changed) {
      // What came is for a version the post no longer shows: it's wanted again at the one it does.
      const shown = bodies.shown.get(key);
      if (shown !== undefined && !has(bodies, key, shown) && !bodies.wanted.has(key)) {
        bodies.wanted.set(key, shown);
      }
    }
    this.#tell(bodies, changed);
  }

  /**
   * Holds `html` of post `key`, or that there's none, at the version it was `asked` for. Says whether
   * it was asked for. What's held already stays the same object when it says the same.
   */
  #hold(
    bodies: ViewBodies,
    asked: ReadonlyMap<string, string>,
    key: string,
    html: string | null,
  ): boolean {
    const version = asked.get(key);
    if (version === undefined) return false;
    bodies.failed.delete(key);
    if (html === null) {
      bodies.held.delete(key);
      bodies.gone.set(key, version);
      return true;
    }
    const held = bodies.held.get(key);
    if (held?.html !== html || held.version !== version) bodies.held.set(key, { html, version });
    bodies.gone.delete(key);
    return true;
  }

  /** Tells what listens to each post in `keys` that what the window has of it changed. */
  #tell(bodies: ViewBodies, keys: Iterable<string>): void {
    for (const key of keys) {
      for (const listener of bodies.listeners.get(key) ?? []) {
        try {
          listener();
        } catch (error) {
          this.#log(`A post's listener failed: ${String(error)}`);
        }
      }
    }
  }
}

/** The first of `posts`, each with its version, that one ask may name. */
function firstOf(posts: ReadonlyMap<string, string>): Map<string, string> {
  const first = new Map<string, string>();
  for (const [key, version] of posts) {
    const taken = first.size - (first.has('#description') ? 1 : 0);
    if (key === '#description' || taken < POSTS_AN_ASK) first.set(key, version);
  }
  return first;
}

/** What asks for `posts`, each with its version, on view `view`. */
function askedOf(view: string, posts: ReadonlyMap<string, string>): AskedPosts {
  return {
    id: view,
    posts: [...posts].flatMap(([id, markdown]) =>
      id === '#description' ? [] : [{ id, markdown }],
    ),
    description: posts.get('#description') ?? null,
  };
}

function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
