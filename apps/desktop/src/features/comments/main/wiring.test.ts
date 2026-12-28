import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';

import { Token } from '@lo/github';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { ImageAsked } from '../../../ipc/images.ts';
import { openDatabase } from '../../../main/database.ts';
import { migrate } from '../../../main/migrations.ts';
import type { GithubEvent } from '../../accounts/service.ts';
import { measuredImage, type BotPicture, type MeasuredImage } from '../contract.ts';
import { BotTable } from './bots.ts';
import { ATTACHMENT_STORE } from './images.ts';
import { startImages } from './wiring.ts';

const migrations = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('../migrations/*.sql', {
      query: '?raw',
      import: 'default',
      eager: true,
    }),
  ).map(([path, sql]) => [path.replace(/^\.\.\//, '/src/features/comments/'), sql]),
);

const attachment = (at: number) =>
  `https://github.com/user-attachments/assets/08c730b3-f0b0-4c7d-93a2-95f8d167d0d${at}`;
const BADGE = 'https://camo.githubusercontent.com/abc/68747470733a2f2f652e636f6d2f612e706e67';

/** The start of a PNG 2 by 3 pixels. */
function png(): Uint8Array<ArrayBuffer> {
  const chunk = Buffer.from([73, 72, 68, 82, 0, 0, 0, 2, 0, 0, 0, 3, 8, 6, 0, 0, 0]);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(chunk));
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return new Uint8Array(Buffer.concat([Buffer.from([...signature, 0, 0, 0, 13]), chunk, check]));
}

/** The image at `address` in a post, asked for from a tab that acts as `login`. */
const post = (login: string, address: string): ImageAsked => ({
  kind: 'post',
  view: login,
  as: login,
  address,
});

/** Images as main starts them, over a folder and a database of their own. */
async function started() {
  const folder = await mkdtemp(join(tmpdir(), 'lo-images-'));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));
  const database = openDatabase(':memory:');
  migrate(database, migrations);
  const accounts = ['octocat', 'hubot'];
  /** What the hosts have for every address, and whether Lo can say who its accounts are. */
  const now = { file: png(), unread: false };
  const drawnAgain: BotPicture[] = [];
  const measured: MeasuredImage[] = [];
  const said: string[] = [];
  /** A run of Lo's: its images, and what happens in it. */
  const run = () => {
    const heard: ((event: GithubEvent) => void)[] = [];
    const clears: (() => void | Promise<void>)[] = [];
    const served = startImages({
      asking: {
        fetch: (input) => {
          const { url } = new Request(input);
          return Promise.resolve(
            url.startsWith('https://github.com/')
              ? Response.redirect(`https://${ATTACHMENT_STORE}/1/a.png`)
              : new Response(now.file),
          );
        },
        // Each tab acts as the account it's named after.
        acting: (view) => view,
        token: () => Promise.resolve(new Token('gho_FAKEVIEWTOKENFAKEVIEWTOKENFAKEVIEWTOK')),
      },
      database,
      folder: join(folder, 'images'),
      github: {
        accounts: () =>
          now.unread
            ? Promise.reject(new Error('the keyring is locked'))
            : Promise.resolve(
                accounts.map((login) => ({
                  account: { login },
                  signedOut: undefined,
                  needsKeyring: false,
                })),
              ),
        poller: () => Promise.reject(new Error('GitHub isn’t asked here')),
        onEvent: (listener) => {
          heard.push(listener);
          return () => heard.splice(heard.indexOf(listener), 1);
        },
      },
      clearing: {
        onClear: (clear) => {
          clears.push(clear);
          return () => clears.splice(clears.indexOf(clear), 1);
        },
      },
      changed: (bot) => drawnAgain.push(bot),
      // As a topic does, it refuses what the contract does.
      measured: (image) => measured.push(measuredImage.parse(image)),
      log: (line) => said.push(line),
    });
    return {
      served,
      heard,
      clears,
      async load(login: string, address: string) {
        await served.images.load(post(login, address));
      },
      avatar: () => served.images.load({ kind: 'avatar', login: 'rozed-bot', size: 56 }),
      remove(login: string) {
        accounts.splice(accounts.indexOf(login), 1);
        for (const listener of heard) listener({ kind: 'removed', login });
      },
      async clear() {
        for (const clear of clears) await clear();
      },
    };
  };
  return {
    run,
    database,
    accounts,
    now,
    measured,
    said,
    /** What kind of folder each picture is in: an account's, or avatars'. */
    held: async () => {
      const names = await readdir(join(folder, 'images'), { recursive: true });
      const files = names.filter((name) => name.includes('/'));
      return files.map((name) => name.replace(/[-/].*/, '')).toSorted();
    },
  };
}

describe('startImages', () => {
  it('keeps nothing an account fetched once it’s removed, but what others did, and its size', async () => {
    const { run, held } = await started();
    const lo = run();
    await lo.load('octocat', attachment(1));
    await lo.load('octocat', attachment(2));
    await lo.load('hubot', attachment(1));
    await lo.avatar();
    expect(lo.served.sizes()).toHaveLength(2);
    lo.remove('octocat');
    // What's deleted is before Lo has stopped.
    await lo.served.stop();
    expect(await held()).toEqual(['account', 'avatars']);
    expect(lo.served.sizes()).toEqual([{ address: attachment(1), width: 2, height: 3 }]);
    expect([lo.heard, lo.clears]).toEqual([[], []]);
  });

  it('keeps nothing of accounts that went while Lo wasn’t there to hear it', async () => {
    const { run, held, accounts } = await started();
    const lo = run();
    await lo.load('octocat', attachment(1));
    await lo.load('hubot', attachment(1));
    await lo.served.stop();
    accounts.splice(accounts.indexOf('octocat'), 1);
    const next = run();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await next.served.stop();
    expect(await held()).toEqual(['account']);
  });

  it('keeps what every account fetched when it can’t tell which are there', async () => {
    const { run, held, now, said } = await started();
    const lo = run();
    await lo.load('octocat', attachment(1));
    await lo.served.stop();
    now.unread = true;
    const next = run();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await next.served.stop();
    expect(await held()).toEqual(['account']);
    expect(said).toEqual(["Lo's accounts weren't read: Error: the keyring is locked"]);
  });

  it('shows and keeps an image longer than any the window takes a size for, and says none', async () => {
    const { run, held, now, measured, said } = await started();
    const lo = run();
    now.file = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" width="800" viewBox="0 0 800 20000"><path d="M0 0h800v20000H0z"/></svg>',
    );
    await lo.load('octocat', attachment(1));
    await lo.served.stop();
    expect(await held()).toEqual(['account']);
    expect([measured, lo.served.sizes(), said]).toEqual([[], [], []]);
  });

  it('keeps nothing as the cache is cleared, and measures each image again after', async () => {
    const { run, held, database, measured, said } = await started();
    const lo = run();
    new BotTable(database).keep('cursor', '/in/1210556');
    const size = { address: attachment(1), width: 2, height: 3 };
    await lo.load('octocat', attachment(1));
    await lo.load('octocat', BADGE);
    await lo.avatar();
    expect(lo.served.sizes()).toContainEqual(size);
    await lo.clear();
    expect(await held()).toEqual([]);
    expect(lo.served.sizes()).toEqual([]);
    expect(new BotTable(database).read('cursor')).toBeUndefined();
    measured.length = 0;
    await lo.load('octocat', attachment(1));
    expect(measured).toEqual([size]);
    expect(lo.served.sizes()).toEqual([size]);
    await lo.served.stop();
    expect(await held()).toEqual(['account']);
    expect(said).toEqual([]);
  });

  it('shows an image whose size can’t be kept, and clears the pictures though the database can’t', async () => {
    const { run, held, database, said } = await started();
    const lo = run();
    database.exec('DROP TABLE comments_sizes');
    await lo.load('octocat', attachment(1));
    expect(said).toHaveLength(1);
    await expect(lo.clear()).rejects.toThrow('comments_sizes');
    expect(await held()).toEqual([]);
    await lo.served.stop();
  });
});
