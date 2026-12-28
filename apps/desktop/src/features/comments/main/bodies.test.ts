import { GithubError, PullRef, type Poller, type RenderedBodies } from '@lo/github';
import { describe, expect, it, vi } from 'vitest';

import type { PullTabInfo } from '../../tab/service.ts';
import { readBodies } from './bodies.ts';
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
  const sources = { pull: () => tab, poller, signatures };
  return { sources, poller, renderedBodies, signatures };
}

/** An address GitHub signs that doesn't say where its attachment stays, which is then its own path. */
const signedAt = (number: number, jwt: string) =>
  `https://private-user-images.githubusercontent.com/${number}/a.png?jwt=${jwt}`;

/** Asks for the description on `tab`. */
function ask(tab: PullTabInfo | undefined) {
  return readBodies(sourcesOf(tab, readIt).sources, 't1', [], { description: true });
}

describe('readBodies', () => {
  it('reads the posts through the account’s poller', async () => {
    const { sources, poller, renderedBodies } = sourcesOf(info(), readIt);
    await expect(readBodies(sources, 't1', ['IC_1'], { description: true })).resolves.toEqual(READ);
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
    await expect(
      readBodies(sources, 't1', ['IC_1', 'IC_2'], { description: true }),
    ).resolves.toEqual({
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
    await readBodies({ ...sources, signatures }, 't1', ['IC_1', 'IC_2'], { description: true });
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
    await expect(readBodies(sources, 't1', ['IC_1'], { description: false })).rejects.toMatchObject(
      { code: 'failed', message: expect.stringContaining('Couldn’t read the comments') },
    );
  });
});
