import { describe, expect, it, vi } from 'vitest';

import { POSTS_AN_ASK, type AskedPosts, type Bodies, type KeptBodies } from '../contract.ts';
import { BodyStore, FIRST_WAIT } from './bodies.ts';

const DESCRIPTION = { kind: 'description' } as const;
const post = (id: string) => ({ kind: 'post', id }) as const;

/** A post's Markdown, the version of it its HTML is read for. */
const TEXT = 'Some text';

const NOTHING: KeptBodies = { description: null, posts: [] };

/** A store whose waits run when a test says, and the asks it made, with main keeping nothing. */
function storeOf(
  answer: (posts: string[], description: boolean) => Promise<Bodies>,
  kept: (asked: AskedPosts) => Promise<KeptBodies> = async () => NOTHING,
) {
  const waits: { run: () => void; wait: number }[] = [];
  const asks: { view: string; posts: string[]; description: boolean }[] = [];
  const store = new BodyStore({
    ask: (asked) => {
      const posts = asked.posts.map(({ id }) => id);
      const description = asked.description !== null;
      asks.push({ view: asked.id, posts, description });
      return answer(posts, description);
    },
    kept,
    later: (run, wait) => {
      const entry = { run, wait };
      waits.push(entry);
      return () => waits.splice(waits.indexOf(entry), 1);
    },
    log: () => undefined,
  });
  return {
    store,
    asks,
    waits,
    /** Asks main what it kept of the posts wanted, and nothing of GitHub while asks fail. */
    seek: async () => {
      const due = waits.filter(({ wait }) => wait === 0);
      for (const entry of due) waits.splice(waits.indexOf(entry), 1);
      for (const { run } of due) run();
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
    /** Runs the waits due, and lets their asks answer. */
    tick: async () => {
      for (const { run } of waits.splice(0)) run();
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

const answered = (posts: string[], description: boolean): Promise<Bodies> =>
  Promise.resolve({
    description: description ? '<p>Description</p>' : null,
    posts: posts.filter((id) => id !== 'gone').map((id) => ({ id, html: `<p>${id}</p>` })),
    gone: posts.filter((id) => id === 'gone'),
  });

describe('BodyStore', () => {
  it('asks for the posts wanted together in one ask, and holds what came back', async () => {
    const { store, asks, tick } = storeOf(answered);
    const heard = vi.fn<() => void>();
    store.subscribe('v1', post('a'), heard);
    store.want('v1', post('a'), TEXT);
    store.want('v1', post('gone'), TEXT);
    store.want('v1', DESCRIPTION, TEXT);
    await tick();
    expect(asks).toEqual([{ view: 'v1', posts: ['a', 'gone'], description: true }]);
    expect(store.held('v1', post('a'), TEXT)).toEqual({
      html: '<p>a</p>',
      version: TEXT,
    });
    expect(store.held('v1', DESCRIPTION, TEXT)?.html).toBe('<p>Description</p>');
    expect(store.gone('v1', post('gone'), TEXT)).toBe(true);
    expect(store.missing('v1', post('gone'), TEXT)).toBe(true);
    expect(store.missing('v1', post('a'), TEXT)).toBe(false);
    expect(heard).toHaveBeenCalledTimes(1);

    store.want('v1', post('a'), TEXT);
    store.want('v1', post('gone'), TEXT);
    await tick();
    expect(asks).toHaveLength(1);
  });

  it('shows an edited post from its new Markdown, and asks for its HTML again', async () => {
    const { store, asks, tick } = storeOf(answered);
    const heard = vi.fn<() => void>();
    store.subscribe('v1', post('a'), heard);
    store.want('v1', post('a'), 'Old text');
    await tick();
    expect(store.held('v1', post('a'), 'Old text')?.html).toBe('<p>a</p>');
    // Edited: the HTML read for the old text isn't the post's.
    expect(store.held('v1', post('a'), 'Edited text')).toBeUndefined();
    store.want('v1', post('a'), 'Edited text');
    await tick();
    expect(asks.map((ask) => ask.posts)).toEqual([['a'], ['a']]);
    expect(store.held('v1', post('a'), 'Edited text')?.version).toBe('Edited text');
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('holds what an ask brought for the version it asked for, when the post was edited meanwhile', async () => {
    let answer: (() => void) | undefined;
    const { store, asks, tick } = storeOf(
      (posts, description) =>
        new Promise((resolve) => {
          answer = () => resolve(answered(posts, description));
        }),
    );
    store.want('v1', post('a'), 'Old text');
    await tick();
    store.want('v1', post('a'), 'Edited text');
    answer?.();
    await vi.waitFor(() => expect(asks).toHaveLength(2));
    expect(store.held('v1', post('a'), 'Edited text')).toBeUndefined();
    answer?.();
    await vi.waitFor(() =>
      expect(store.held('v1', post('a'), 'Edited text')?.version).toBe('Edited text'),
    );
  });

  it('asks again for the text a post shows when it was edited back while it was read', async () => {
    let answer: (() => void) | undefined;
    const { store, asks, tick } = storeOf((posts, description) => {
      const ready = answered(posts, description);
      return asks.length === 1
        ? ready
        : new Promise((resolve) => {
            answer = () => resolve(ready);
          });
    });
    store.want('v1', post('a'), 'Old text');
    await tick();
    store.want('v1', post('a'), 'Edited text');
    await tick();
    // Edited back while the edit's HTML is read: what's held is the old text's still.
    store.want('v1', post('a'), 'Old text');
    expect(store.held('v1', post('a'), 'Old text')).toBeDefined();
    answer?.();
    await vi.waitFor(() => expect(asks).toHaveLength(3));
    expect(store.held('v1', post('a'), 'Old text')).toBeUndefined();
    answer?.();
    await vi.waitFor(() =>
      expect(store.held('v1', post('a'), 'Old text')?.version).toBe('Old text'),
    );
  });

  it('asks a hundred at a time, one ask at a time', async () => {
    const { store, asks, tick } = storeOf(answered);
    for (let at = 0; at < 150; at += 1) store.want('v1', post(`p${at}`), TEXT);
    await tick();
    await vi.waitFor(() => expect(asks).toHaveLength(2));
    expect(asks.map((ask) => ask.posts.length)).toEqual([100, 50]);
    expect(store.held('v1', post('p149'), TEXT)).toBeDefined();
  });

  it('tries a failed ask again after a wait that doubles', async () => {
    let fail = 2;
    const { store, asks, waits, tick } = storeOf((posts, description) =>
      fail-- > 0 ? Promise.reject(new Error('offline')) : answered(posts, description),
    );
    store.want('v1', post('a'), TEXT);
    await tick();
    expect(waits.map(({ wait }) => wait)).toEqual([FIRST_WAIT]);
    await tick();
    expect(waits.map(({ wait }) => wait)).toEqual([2 * FIRST_WAIT]);
    await tick();
    expect(asks).toHaveLength(3);
    expect(store.held('v1', post('a'), TEXT)).toBeDefined();
  });

  it('says a post is missing while its last ask failed, and not once an ask brings it', async () => {
    let fail = 1;
    const { store, tick } = storeOf((posts, description) =>
      fail-- > 0 ? Promise.reject(new Error('offline')) : answered(posts, description),
    );
    const heard = vi.fn<() => void>();
    store.subscribe('v1', post('a'), heard);
    store.want('v1', post('a'), TEXT);
    expect(store.missing('v1', post('a'), TEXT)).toBe(false);
    await tick();
    expect(store.missing('v1', post('a'), TEXT)).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);
    // Edited meanwhile: nothing is held of its new text either, so it's missing too.
    expect(store.missing('v1', post('a'), 'Edited text')).toBe(true);
    await tick();
    expect(store.missing('v1', post('a'), TEXT)).toBe(false);
    expect(store.held('v1', post('a'), TEXT)).toBeDefined();
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('counts a post wanted while asks fail as missing, though not asked for yet, and one never wanted not', async () => {
    let fail = 1;
    const { store, seek, tick } = storeOf((posts, description) =>
      fail-- > 0 ? Promise.reject(new Error('offline')) : answered(posts, description),
    );
    const heard = vi.fn<() => void>();
    store.subscribe('v1', post('b'), heard);
    store.want('v1', post('a'), TEXT);
    await tick();
    // The ask for another post failed: this one, never wanted, as off screen, isn't missing.
    expect(store.missing('v1', post('b'), TEXT)).toBe(false);
    expect(heard).not.toHaveBeenCalled();
    // Wanted now, it waits for main to say what it kept, and then for an ask that works: it's told
    // it's missing, until a read brings it.
    store.want('v1', post('b'), TEXT);
    expect(store.missing('v1', post('b'), TEXT)).toBe(false);
    await seek();
    expect(heard).toHaveBeenCalledTimes(1);
    expect(store.missing('v1', post('b'), TEXT)).toBe(true);
    await tick();
    expect(store.held('v1', post('b'), TEXT)).toBeDefined();
    expect(store.missing('v1', post('b'), TEXT)).toBe(false);
  });

  it('tells a post wanted while asks failed, left for a later ask, once one works that it isn’t missing', async () => {
    let asked = 0;
    const { store, seek, tick } = storeOf((posts, description) => {
      asked += 1;
      if (asked === 1) return Promise.reject(new Error('offline'));
      // The ask after is never answered.
      return asked === 2 ? answered(posts, description) : new Promise<Bodies>(() => undefined);
    });
    store.want('v1', post('first'), TEXT);
    await tick();
    for (let n = 0; n < POSTS_AN_ASK; n += 1) store.want('v1', post(`p${n}`), TEXT);
    const heard = vi.fn<() => void>();
    store.subscribe('v1', post('last'), heard);
    store.want('v1', post('last'), TEXT);
    await seek();
    expect(store.missing('v1', post('last'), TEXT)).toBe(true);
    await tick();
    // The ask that worked had no room for it: it's asked for next, and on its way again.
    expect(store.held('v1', post('first'), TEXT)).toBeDefined();
    expect(store.held('v1', post('last'), TEXT)).toBeUndefined();
    expect(store.missing('v1', post('last'), TEXT)).toBe(false);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('forgets a closed tab’s views, and asks nothing more for them', async () => {
    const kept = vi.fn<(asked: AskedPosts) => Promise<KeptBodies>>(async () => NOTHING);
    const { store, asks, tick } = storeOf(answered, kept);
    store.want('v1', post('a'), TEXT);
    store.want('v2', post('b'), TEXT);
    store.keepOnly(new Set(['v2']));
    await tick();
    expect(kept.mock.calls.map(([{ id }]) => id)).toEqual(['v2']);
    expect(asks.map((ask) => ask.view)).toEqual(['v2']);
    expect(store.held('v1', post('a'), TEXT)).toBeUndefined();
  });

  it('holds what main kept until GitHub’s answer, which changes nothing when it says the same', async () => {
    let answer: (() => void) | undefined;
    const { store, asks, tick } = storeOf(
      (posts, description) =>
        new Promise((resolve) => {
          answer = () => resolve(answered(posts, description));
        }),
      async () => ({
        description: '<p>Description</p>',
        posts: [{ id: 'a', html: '<p>Before</p>' }],
      }),
    );
    store.want('v1', DESCRIPTION, TEXT);
    store.want('v1', post('a'), TEXT);
    store.want('v1', post('b'), TEXT);
    const sought = store.sought('v1', post('b'), TEXT);
    await tick();
    await sought;
    const kept = store.held('v1', DESCRIPTION, TEXT);
    expect(kept?.html).toBe('<p>Description</p>');
    expect(store.held('v1', post('a'), TEXT)?.html).toBe('<p>Before</p>');
    expect(store.held('v1', post('b'), TEXT)).toBeUndefined();
    expect(asks).toEqual([{ view: 'v1', posts: ['a', 'b'], description: true }]);
    answer?.();
    await vi.waitFor(() => expect(store.held('v1', post('b'), TEXT)).toBeDefined());
    expect(store.held('v1', DESCRIPTION, TEXT)).toBe(kept);
    expect(store.held('v1', post('a'), TEXT)?.html).toBe('<p>a</p>');
  });

  it('keeps what main kept while GitHub can’t be read, and asks for it again all the same', async () => {
    let fail = 1;
    const { store, asks, tick } = storeOf(
      (posts, description) =>
        fail-- > 0 ? Promise.reject(new Error('offline')) : answered(posts, description),
      async () => ({ description: null, posts: [{ id: 'a', html: '<p>Kept</p>' }] }),
    );
    store.want('v1', post('a'), TEXT);
    store.want('v1', post('b'), TEXT);
    await tick();
    expect(store.held('v1', post('a'), TEXT)?.html).toBe('<p>Kept</p>');
    expect(store.missing('v1', post('a'), TEXT)).toBe(false);
    expect(store.missing('v1', post('b'), TEXT)).toBe(true);
    await tick();
    expect(asks.map(({ posts }) => posts)).toEqual([
      ['a', 'b'],
      ['a', 'b'],
    ]);
    expect(store.held('v1', post('a'), TEXT)?.html).toBe('<p>a</p>');
  });
});
