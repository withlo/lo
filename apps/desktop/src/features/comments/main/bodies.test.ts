import { GithubError, PullRef, type Poller, type RenderedBodies } from '@lo/github';
import { describe, expect, it, vi } from 'vitest';

import type { PullTabInfo } from '../../tab/service.ts';
import { Ahead, AHEAD_FOR, AHEAD_WITHIN, keptBodies, readAhead, readBodies } from './bodies.ts';
import { postPlace, type Place } from './kept.ts';
import { Renderings } from './renderings.ts';
import { SIGNED_FOR, Signatures } from './signatures.ts';

function info(change: Partial<PullTabInfo> = {}): PullTabInfo {
  return {
    id: 't1',
    repository: { owner: 'rozed-dev', name: 'e2e' },
    number: 23,
    acting: { kind: 'account', login: 'rozed-bot' },
    head: { fork: null, forked: false },
    state: 'open',
    shown: undefined,
    latest: undefined,
    provisional: false,
    local: { kind: 'waiting' },
    compareFrom: undefined,
    drawn: false,
    run: undefined,
    ...change,
  };
}

const READ: RenderedBodies = { description: '<p>Hi</p>', bodies: new Map(), gone: [] };

const readIt = () => Promise.resolve(READ);

function sourcesOf(tab: PullTabInfo | undefined, read: () => Promise<RenderedBodies>) {
  const renderedBodies = vi.fn<Poller['renderedBodies']>(read);
  const poller = vi.fn<(login: string) => Promise<{ renderedBodies: typeof renderedBodies }>>(() =>
    Promise.resolve({ renderedBodies }),
  );
  const signatures = new Signatures();
  const renderings = new Renderings(files());
  const sources = { pull: () => tab, poller, signatures, renderings, ahead: new Ahead() };
  return { sources, poller, renderedBodies, signatures, renderings };
}

const pathOf = ({ folder, name }: Place) => `${folder}/${name}`;

/** Files kept from run to run, in memory. */
function files(): ConstructorParameters<typeof Renderings>[0] {
  const kept = new Map<string, Uint8Array>();
  return {
    read(place) {
      const bytes = kept.get(pathOf(place));
      return Promise.resolve(bytes && new Uint8Array(bytes));
    },
    keep: (place, bytes) => kept.set(pathOf(place), bytes),
    forget: (place) => kept.delete(pathOf(place)),
    forgetAccount(login) {
      const { folder } = postPlace(login, '');
      for (const path of kept.keys()) if (path.startsWith(folder)) kept.delete(path);
    },
    clear: () => Promise.resolve(kept.clear()),
  };
}

/** What asks for `posts`, each saying its own ID, and the description. */
const asked = (...posts: string[]) => ({
  posts: posts.map((id) => ({ id, markdown: id })),
  description: 'Hi',
});

/** An address GitHub signs that doesn't say where its attachment stays, which is then its own path. */
const signedAt = (number: number, jwt: string) =>
  `https://private-user-images.githubusercontent.com/${number}/a.png?jwt=${jwt}`;

/** Asks for the description on `tab`. */
function ask(tab: PullTabInfo | undefined) {
  return readBodies(sourcesOf(tab, readIt).sources, 't1', asked());
}

describe('readBodies', () => {
  it('reads the posts through the account’s poller', async () => {
    const { sources, poller, renderedBodies } = sourcesOf(info(), readIt);
    await expect(readBodies(sources, 't1', asked('IC_1'))).resolves.toEqual(READ);
    expect(poller).toHaveBeenCalledWith('rozed-bot');
    expect(renderedBodies).toHaveBeenCalledWith(new PullRef('rozed-dev', 'e2e', 23), ['IC_1'], {
      description: true,
    });
  });

  it('gives each post’s attachments at their lasting addresses, and keeps the signed ones for the account', async () => {
    const uuid = '08c730b3-f0b0-4c7d-93a2-95f8d167d0d9';
    const lasting = `https://github.com/user-attachments/assets/${uuid}`;
    const signed = `https://private-user-images.githubusercontent.com/1/761278237-${uuid}.png?jwt=a.b.c`;
    const { sources, signatures } = sourcesOf(info(), () =>
      Promise.resolve({
        description: `<img src="${signed}">`,
        bodies: new Map([['IC_1', `<p><img src="${signed}"></p>`]]),
        gone: ['IC_2'],
      }),
    );
    await expect(readBodies(sources, 't1', asked('IC_1', 'IC_2'))).resolves.toEqual({
      description: `<img src="${lasting}">`,
      bodies: new Map([['IC_1', `<p><img src="${lasting}"></p>`]]),
      gone: ['IC_2'],
    });
    expect(signatures.find('rozed-bot', lasting)?.href).toBe(signed);
  });

  it('reads one post again, or the description, for a new signature', async () => {
    let now = 0;
    const lasting = (number: number) => signedAt(number, '').replace('?jwt=', '');
    let jwt = 'a.b.c';
    const { sources, renderedBodies } = sourcesOf(info(), () =>
      Promise.resolve({
        description: `<img src="${signedAt(1, jwt)}">`,
        bodies: new Map([
          ['IC_1', `<img src="${signedAt(2, jwt)}">`],
          ['IC_2', `<img src="${signedAt(3, jwt)}">`],
        ]),
        gone: [],
      }),
    );
    const signatures = new Signatures(() => now);
    await readBodies({ ...sources, signatures }, 't1', asked('IC_1', 'IC_2'));
    now += SIGNED_FOR;
    jwt = 'd.e.f';
    expect((await signatures.renew('rozed-bot', lasting(1)))?.href).toBe(signedAt(1, jwt));
    expect((await signatures.renew('rozed-bot', lasting(3)))?.href).toBe(signedAt(3, jwt));
    const pull = new PullRef('rozed-dev', 'e2e', 23);
    expect(renderedBodies.mock.calls.slice(1)).toEqual([
      [pull, [], { description: true }],
      [pull, ['IC_2'], { description: false }],
    ]);
  });

  it('refuses a tab that acts as nobody, a run, and no tab', async () => {
    await expect(ask(info({ acting: { kind: 'anonymous' } }))).rejects.toMatchObject({
      code: 'refused',
      message: 'Sign in to see comments.',
    });
    await expect(ask(info({ run: [23, 24] }))).rejects.toMatchObject({ code: 'refused' });
    await expect(ask(undefined)).rejects.toMatchObject({ code: 'missing' });
  });

  it('says what GitHub said when the read fails', async () => {
    const { sources } = sourcesOf(info(), () =>
      Promise.reject(new GithubError({ kind: 'notFound', message: 'Not Found' })),
    );
    await expect(readBodies(sources, 't1', asked('IC_1'))).rejects.toMatchObject({
      code: 'failed',
      message: expect.stringContaining('Couldn’t read the comments'),
    });
  });
});

describe('keptBodies', () => {
  const uuid = '08c730b3-f0b0-4c7d-93a2-95f8d167d0d9';
  const lasting = `<img src="https://github.com/user-attachments/assets/${uuid}">`;
  const read = (): Promise<RenderedBodies> =>
    Promise.resolve({
      description: '<p>Hi</p>',
      bodies: new Map([
        [
          'IC_1',
          `<img src="https://private-user-images.githubusercontent.com/1/761278237-${uuid}.png?jwt=a.b.c">`,
        ],
        ['IC_2', '<p>Two</p>'],
      ]),
      gone: [],
    });

  it('gives what a read kept of each post, at lasting addresses, until it’s edited', async () => {
    const { sources } = sourcesOf(info(), read);
    expect(await keptBodies(sources, 't1', asked('IC_1'))).toEqual({
      description: undefined,
      bodies: new Map(),
    });
    await readBodies(sources, 't1', asked('IC_1', 'IC_2'));
    expect(await keptBodies(sources, 't1', asked('IC_1', 'IC_2'))).toEqual({
      description: '<p>Hi</p>',
      bodies: new Map([
        ['IC_1', lasting],
        ['IC_2', '<p>Two</p>'],
      ]),
    });
    const edited = { posts: [{ id: 'IC_2', markdown: 'Edited' }], description: 'Hi, edited' };
    expect(await keptBodies(sources, 't1', edited)).toEqual({
      description: undefined,
      bodies: new Map(),
    });
  });

  it('gives it to the account that read it alone, until that’s removed', async () => {
    const { sources, renderings } = sourcesOf(info(), read);
    await readBodies(sources, 't1', asked('IC_2'));
    const as = async (acting: PullTabInfo['acting']) => {
      const shown = { ...sources, pull: () => info({ acting }) };
      return (await keptBodies(shown, 't1', asked('IC_2'))).bodies.size;
    };
    expect(await as({ kind: 'account', login: 'Rozed-Bot' })).toBe(1);
    expect(await as({ kind: 'account', login: 'rozed' })).toBe(0);
    expect(await as({ kind: 'anonymous' })).toBe(0);

    // One still being read as the account goes isn't kept either.
    const last = readBodies(sources, 't1', asked('IC_2'));
    renderings.forgetAccount('rozed-bot');
    await last;
    expect(await as({ kind: 'account', login: 'rozed-bot' })).toBe(0);
  });

  it('gives each post its own, and each pull request’s description, though they all say the same', async () => {
    const { sources, renderedBodies } = sourcesOf(undefined, read);
    renderedBodies.mockImplementation((pull, ids) =>
      Promise.resolve({
        description: pull.key,
        bodies: new Map(ids.map((id) => [id, `${pull.key} ${id}`])),
        gone: [],
      }),
    );
    const repository = { owner: 'rozed-dev', name: 'playground' };
    const pulls = [info(), info({ number: 24 }), info({ repository })].map((tab, at) => ({
      from: { ...sources, pull: () => tab },
      same: {
        posts: [`IC_${at}1`, `IC_${at}2`].map((id) => ({ id, markdown: 'Same' })),
        description: 'Same',
      },
    }));
    const were: RenderedBodies[] = [];
    for (const { from, same } of pulls) were.push(await readBodies(from, 't1', same));
    const said = were.flatMap(({ description, bodies }) => [description, ...bodies.values()]);
    expect(new Set(said).size).toBe(9);
    for (const [at, { from, same }] of pulls.entries()) {
      expect({ ...(await keptBodies(from, 't1', same)), gone: [] }).toEqual(were[at]);
    }
  });

  it('keeps none that still holds an address GitHub signed, as in its words', async () => {
    const signed = signedAt(1, 'a.b.c');
    const { sources } = sourcesOf(info(), () =>
      Promise.resolve({
        description: `<p>${signed}</p>`,
        bodies: new Map([
          ['IC_1', `<img alt="${signed}" src="${signed}">`],
          ['IC_2', `<img alt="a" src="${signed}">`],
        ]),
        gone: [],
      }),
    );
    await readBodies(sources, 't1', asked('IC_1', 'IC_2'));
    const { description, bodies } = await keptBodies(sources, 't1', asked('IC_1', 'IC_2'));
    expect([description, [...bodies.keys()]]).toEqual([undefined, ['IC_2']]);
  });

  it('lets go of a post GitHub has none of any more, and of them all once it refuses them', async () => {
    const { sources } = sourcesOf(info(), read);
    const everything = asked('IC_1', 'IC_2');
    const left = async () => {
      const { description, bodies } = await keptBodies(sources, 't1', everything);
      return [description, ...bodies.keys()];
    };
    /** Reads them once more, as `answer` has GitHub say. */
    const again = async (answer: () => Promise<RenderedBodies>) => {
      const { poller } = sourcesOf(info(), answer);
      await readBodies({ ...sources, poller }, 't1', everything);
    };
    await again(read);
    await again(async () => ({ ...(await read()), bodies: new Map(), gone: ['IC_1'] }));
    expect(await left()).toEqual(['<p>Hi</p>', 'IC_2']);
    await again(async () => ({ description: undefined, bodies: new Map(), gone: [] }));
    expect(await left()).toEqual([undefined, 'IC_2']);

    await again(read);
    const failing = (error: GithubError) => again(() => Promise.reject(error));
    await expect(
      failing(new GithubError({ kind: 'api', status: 502, message: 'Bad Gateway', errors: [] })),
    ).rejects.toThrow('Bad Gateway');
    expect(await left()).toHaveLength(3);
    await expect(
      failing(new GithubError({ kind: 'notFound', message: 'Not Found' })),
    ).rejects.toThrow('Not Found');
    expect(await left()).toEqual([undefined]);
  });
});

describe('readAhead', () => {
  const hi = { posts: [], description: 'Hi' };
  const described = async (sources: Parameters<typeof keptBodies>[0]) =>
    (await keptBodies(sources, 't1', hi)).description;

  it('has a description’s HTML to give once its Markdown is in, at lasting addresses, for the first who ask', async () => {
    const uuid = '08c730b3-f0b0-4c7d-93a2-95f8d167d0d9';
    const signed = `https://private-user-images.githubusercontent.com/1/761278237-${uuid}.png?jwt=a.b.c`;
    const { sources, renderedBodies, signatures } = sourcesOf(info(), () =>
      Promise.resolve({ ...READ, description: `<img src="${signed}">` }),
    );
    await readAhead(sources, 't1');
    expect(renderedBodies.mock.calls).toEqual([
      [new PullRef('rozed-dev', 'e2e', 23), [], { description: true }],
    ]);
    const lasting = `https://github.com/user-attachments/assets/${uuid}`;
    expect(await described(sources)).toBe(`<img src="${lasting}">`);
    expect(signatures.find('rozed-bot', lasting)?.href).toBe(signed);
    // By now the window has asked for it as it is.
    expect(await described(sources)).toBeUndefined();
  });

  it('gives it to no other account or pull request', async () => {
    const { sources } = sourcesOf(info(), readIt);
    await readAhead(sources, 't1');
    const on = (tab: PullTabInfo) => described({ ...sources, pull: () => tab });
    expect(await on(info({ number: 24 }))).toBeUndefined();
    expect(await on(info({ acting: { kind: 'account', login: 'rozed' } }))).toBeUndefined();
    expect(await on(info())).toBe('<p>Hi</p>');
  });

  it('reads none that was kept, nor for a tab that acts as nobody or a run', async () => {
    const { sources, renderedBodies } = sourcesOf(info(), readIt);
    await readBodies(sources, 't1', { posts: [], description: 'What it said before' });
    renderedBodies.mockClear();
    await readAhead(sources, 't1');
    for (const tab of [info({ acting: { kind: 'anonymous' } }), info({ run: [23, 24] })]) {
      await readAhead({ ...sources, pull: () => tab }, 't1');
    }
    expect(renderedBodies).not.toHaveBeenCalled();
  });

  it('gives nothing where the read fails', async () => {
    const { sources } = sourcesOf(info(), () => Promise.reject(new Error('Bad Gateway')));
    await readAhead(sources, 't1');
    expect(await described(sources)).toBeUndefined();
  });

  it('is waited for a moment while it’s on its way where the description may hold HTML, and never elsewhere', async () => {
    vi.useFakeTimers();
    try {
      const { sources } = sourcesOf(
        info(),
        () => new Promise((resolve) => setTimeout(() => resolve(READ), 1000)),
      );
      /** What it gives of a description of `markdown` asked for `before` ms before it's in, `after` ms later. */
      const given = async (markdown: string, before: number, after: number) => {
        await readAhead(sources, 't1');
        await vi.advanceTimersByTimeAsync(1000 - before);
        let said: string | undefined = 'nothing yet';
        void keptBodies(sources, 't1', { posts: [], description: markdown }).then((kept) => {
          said = kept.description;
        });
        await vi.advanceTimersByTimeAsync(after);
        return said;
      };
      expect(await given('<b>Hi</b>', AHEAD_WITHIN / 2, AHEAD_WITHIN / 2)).toBe('<p>Hi</p>');
      expect(await given('<b>Hi</b>', 1000, AHEAD_WITHIN)).toBeUndefined();
      expect(await given('Hi', 1000, 0)).toBeUndefined();
      expect(await given('Hi', 0, 0)).toBe('<p>Hi</p>');
    } finally {
      vi.useRealTimers();
    }
  });

  it('is held a minute, since the description may be edited', async () => {
    vi.useFakeTimers();
    try {
      const { sources } = sourcesOf(info(), readIt);
      for (const [after, html] of [
        [AHEAD_FOR, '<p>Hi</p>'],
        [AHEAD_FOR + 1, undefined],
      ] as const) {
        await readAhead(sources, 't1');
        vi.advanceTimersByTime(after);
        expect(await described(sources)).toBe(html);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('holds the last few', async () => {
    const { sources } = sourcesOf(undefined, readIt);
    const on = (number: number) => ({ ...sources, pull: () => info({ number }) });
    for (const number of [1, 2, 3, 4, 5]) await readAhead(on(number), 't1');
    expect(await described(on(1))).toBeUndefined();
    expect(await described(on(2))).toBe('<p>Hi</p>');
    expect(await described(on(5))).toBe('<p>Hi</p>');
  });
});
