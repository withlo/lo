import { crc32 } from 'node:zlib';

import { Token } from '@lo/github';
import { describe, expect, it } from 'vitest';

import type { ImageAsked } from '../../../ipc/images.ts';
import { AnswerTooLarge } from '../../../main/fetch.ts';
import {
  ATTACHMENT_STORE,
  IMAGE_LIMITS,
  ImageError,
  Images,
  isAttachment,
  keyOf,
  mayFetch,
  type ImageLimits,
} from './images.ts';
import { BotPictures } from './bots.ts';
import type { MeasuredImage } from '../contract.ts';
import { attachmentPlace, avatarPlace, type KeptPictures, type Place } from './pictures.ts';
import { SIGNED_FOR, Signatures } from './signatures.ts';

/** Stand-in tokens, shaped like one: octocat's, and hubot's. */
const TOKEN = 'gho_FAKEVIEWTOKENFAKEVIEWTOKENFAKEVIEWTOK';
const OTHER = 'gho_FAKEOTHERTOKENFAKEOTHERTOKENFAKEOTHE';

/** The account each view acts as. Any other view acts as nobody. */
const ACTING: Readonly<Record<string, string>> = {
  'tab-1': 'octocat',
  'tab-2': 'octocat',
  'tab-3': 'hubot',
  'tab-7:12': 'octocat',
};

const ID = '08c730b3-f0b0-4c7d-93a2-95f8d167d0d9';
const ATTACHMENT = `https://github.com/user-attachments/assets/${ID}`;
const ANOTHER = 'https://github.com/user-attachments/assets/1b0e7c2a-5d4f-4e8a-9c3b-6f2d1a0e9b87';
const SIGNED = `https://${ATTACHMENT_STORE}/1/a.png?X-Amz-Signature=abc&X-Amz-Expires=300`;
const CAMO = 'https://camo.githubusercontent.com/abc/68747470733a2f2f652e636f6d2f612e706e67';
/** The same attachment's address as GitHub signs it in a post's HTML. */
const JWT = `https://private-user-images.githubusercontent.com/1/761278237-${ID}.png?jwt=eyJ.a.b`;

/** The start of a PNG `width` by `height` pixels: its signature and its `IHDR` chunk. */
function png(width = 2, height = 2): Uint8Array<ArrayBuffer> {
  const chunk = Buffer.alloc(17);
  chunk.write('IHDR', 0, 'ascii');
  chunk.writeUInt32BE(width, 4);
  chunk.writeUInt32BE(height, 8);
  chunk.set([8, 6, 0, 0, 0], 12);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(13);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(chunk));
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return new Uint8Array(Buffer.concat([signature, length, chunk, check]));
}

/** `bytes`, a PNG's, as an address that holds it. */
const dataOf = (bytes: Uint8Array) =>
  `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`;

/** A GIF of one frame, `width` by `height`. */
function gif(width = 3, height = 1): Uint8Array<ArrayBuffer> {
  const bytes = Buffer.alloc(25);
  bytes.write('GIF89a', 0, 'ascii');
  bytes.writeUInt16LE(width, 6);
  bytes.writeUInt16LE(height, 8);
  bytes[13] = 0x2c;
  bytes.writeUInt16LE(width, 18);
  bytes.writeUInt16LE(height, 20);
  return new Uint8Array(bytes);
}

const image = (bytes: Uint8Array<ArrayBuffer>, type = 'image/png') =>
  new Response(bytes, { headers: { 'content-type': type } });
/** An SVG file of `inside`, as a host sends it. */
const drawing = (inside: string) =>
  image(
    new Uint8Array(
      Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9">${inside}</svg>`),
    ),
  );
/** An SVG file 9 by 20 of its own units, that says `sizes` of how big it is. */
const svg = (sizes: string) =>
  image(
    new Uint8Array(
      Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" ${sizes} viewBox="0 0 9 20"/>`),
    ),
  );

/** The start of a JPEG `width` by `height` as it's stored, whose Exif data says which way up it is. */
function photo(width: number, height: number, orientation: number): Uint8Array<ArrayBuffer> {
  const exif = Buffer.alloc(36);
  exif.set([0xff, 0xe1, 0, 34]);
  exif.write('Exif\0\0MM\0*', 4, 'latin1');
  exif.writeUInt32BE(8, 14);
  // One entry: the orientation, a short.
  exif.writeUInt16BE(1, 18);
  exif.writeUInt16BE(0x0112, 20);
  exif.writeUInt16BE(3, 22);
  exif.writeUInt32BE(1, 24);
  exif.writeUInt16BE(orientation, 28);
  const frame = Buffer.from([0xff, 0xc0, 0, 11, 8, 0, 0, 0, 0, 1, 1, 0x11, 0]);
  frame.writeUInt16BE(height, 5);
  frame.writeUInt16BE(width, 7);
  return new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8]), exif, frame]));
}

const redirect = (location: string, status = 302) =>
  new Response(null, { status, headers: { location } });

const post = (address: string, view = 'tab-1'): ImageAsked => ({
  kind: 'post',
  view,
  address,
  as: ACTING[view],
});
const avatar = (login: string, size = 56): ImageAsked => ({ kind: 'avatar', login, size });
const bot = (login: string, size = 56): ImageAsked => ({ kind: 'bot', login, size });

interface Sent {
  url: string;
  authorization: string | null;
  accept: string | null;
}

/**
 * `Images` over a GitHub that answers each request as `answer` says, with views acting as
 * {@link ACTING} says, whose accounts have `tokens`; what it was sent; and whose tokens it read.
 */
function images(
  answer: (url: string, sent: Sent) => Response | Promise<Response>,
  options: {
    tokens?: Readonly<Record<string, string | undefined>>;
    limits?: Partial<ImageLimits>;
    /** The addresses GitHub signed for posts' attachments: none without it. */
    signatures?: Signatures;
    /** Where GitHub says each bot's avatar is, by its slug: a bot it has none for, it says nothing. */
    bots?: (login: string) => Promise<string | undefined>;
    /** The pictures kept from run to run: none without it. */
    pictures?: KeptPictures;
  } = {},
) {
  const tokens = options.tokens ?? { octocat: TOKEN, hubot: OTHER };
  const sent: Sent[] = [];
  const missing: [string, string][] = [];
  const read: string[] = [];
  const measured: MeasuredImage[] = [];
  const ask = options.bots;
  const bots =
    ask === undefined
      ? undefined
      : new BotPictures({
          ask: async (login) => {
            const given = await ask(login);
            return given === undefined ? { kind: 'none' } : { kind: 'found', avatar: given };
          },
        });
  const loader = new Images({
    fetch: async (input, init) => {
      // As fetch does, a request past its deadline isn't sent.
      init?.signal?.throwIfAborted();
      const request = new Request(input, init);
      const one = {
        url: request.url,
        authorization: request.headers.get('authorization'),
        accept: request.headers.get('accept'),
      };
      sent.push(one);
      return answer(request.url, one);
    },
    acting: (view) => ACTING[view],
    token: (login) => {
      read.push(login);
      const token = tokens[login];
      return Promise.resolve(token === undefined ? undefined : new Token(token));
    },
    signatures: options.signatures,
    // Nothing is asked for again unless a test says when.
    limits: { waits: [], ...options.limits },
    botPicture: bots === undefined ? undefined : (login) => bots.picture(login),
    botMissing: (login, address) => missing.push([login, address.href]),
    pictures: options.pictures,
    measured: (one) => measured.push(one),
  });
  return { loader, sent, read, missing, measured };
}

/** Where a picture is, as a path. */
const pathOf = ({ folder, name }: Place) => `${folder}/${name}`;

/** Pictures kept from run to run, in memory. */
function keptPictures(): KeptPictures & { kept: Map<string, Uint8Array> } {
  const kept = new Map<string, Uint8Array>();
  const forget = (start: string) => {
    for (const path of kept.keys()) if (path.startsWith(start)) kept.delete(path);
  };
  return {
    kept,
    read(place) {
      const bytes = kept.get(pathOf(place));
      return Promise.resolve(bytes && new Uint8Array(bytes));
    },
    keep: (place, bytes) => kept.set(pathOf(place), bytes),
    forget: (place) => forget(pathOf(place)),
    forgetBot: (slug) => forget(pathOf(avatarPlace('bot', slug, 0)).slice(0, -1)),
    forgetAccount: (login) => forget(attachmentPlace('', login).folder),
    clear: () => Promise.resolve(kept.clear()),
  };
}

/** GitHub's answer to an attachment's address: the signed address to an account, 404 to nobody. */
const attachment = (url: string, { authorization }: Sent) => {
  if (url === ATTACHMENT) {
    return authorization === null ? new Response('Not Found', { status: 404 }) : redirect(SIGNED);
  }
  return image(png());
};

/** Reads a post again that's gone. */
const gone = () => Promise.resolve(undefined);

const NOT_FOUND = { reason: 'failed', message: 'github.com answered 404' };

/**
 * Lets what's under way go on, a turn of the event loop at a time, until `done` says it has, or
 * fails the test after 100 turns.
 */
async function until(done: () => boolean): Promise<void> {
  for (let turns = 0; turns < 100; turns++) {
    await new Promise((resolve) => setImmediate(resolve));
    if (done()) return;
  }
  throw new Error('it never happened');
}

/** Why `loading` failed. */
async function refusal(loading: Promise<unknown>): Promise<{ reason: string; message: string }> {
  const error: unknown = await loading.then(
    () => new Error('it loaded'),
    (thrown: unknown) => thrown,
  );
  if (!(error instanceof ImageError)) throw error;
  return { reason: error.reason, message: error.message };
}

describe('Images', () => {
  it("fetches an avatar from GitHub's avatars by login, without the token", async () => {
    const { loader, sent, read } = images(() => image(png(56, 56)));
    const loaded = await loader.load(avatar('rozed-bot'));
    expect(loaded).toMatchObject({ type: 'png', contentType: 'image/png' });
    expect(sent).toEqual([
      {
        url: 'https://avatars.githubusercontent.com/rozed-bot?s=56',
        authorization: null,
        accept: 'image/png, image/jpeg, image/gif, image/webp, image/svg+xml',
      },
    ]);
    expect(read).toEqual([]);
  });

  it("fetches a bot's avatar where GitHub says its app's picture is, asking once for each bot", async () => {
    const asked: string[] = [];
    const { loader, sent, read } = images(() => image(png(56, 56)), {
      bots: (login) => {
        asked.push(login);
        return Promise.resolve('https://avatars.githubusercontent.com/in/1210556?v=4');
      },
    });
    expect(await loader.load(bot('cursor'))).toMatchObject({ type: 'png' });
    expect(await loader.load(bot('Cursor', 40))).toMatchObject({ type: 'png' });
    expect(asked).toEqual(['cursor']);
    expect(sent.map(({ url, authorization }) => ({ url, authorization }))).toEqual([
      { url: 'https://avatars.githubusercontent.com/in/1210556?s=56', authorization: null },
      { url: 'https://avatars.githubusercontent.com/in/1210556?s=40', authorization: null },
    ]);
    expect(read).toEqual([]);
  });

  it("refuses a bot's avatar GitHub has no picture for on the avatars' host", async () => {
    for (const given of [undefined, 'https://example.com/in/12']) {
      const { loader, sent } = images(() => image(png()), {
        bots: () => Promise.resolve(given),
      });
      expect(await refusal(loader.load(bot('cursor')))).toMatchObject({ reason: 'refused' });
      expect(sent).toEqual([]);
    }
    // Without a way to ask GitHub, there's no bot's avatar.
    const { loader } = images(() => image(png()));
    expect(await refusal(loader.load(bot('cursor')))).toMatchObject({ reason: 'refused' });
  });

  it("asks GitHub where a bot's picture is before the picture's turn, which starts its time", async () => {
    const answers: ((avatar: string) => void)[] = [];
    const held: ((response: Response) => void)[] = [];
    const { loader, sent } = images(() => new Promise<Response>((resolve) => held.push(resolve)), {
      limits: { fetching: 1 },
      bots: () => new Promise((resolve) => answers.push(resolve)),
    });
    // A post's image holds the one turn there is, and GitHub is asked about the bot meanwhile.
    const first = loader.load(post(CAMO));
    const cursor = loader.load(bot('cursor'));
    await until(() => held.length === 1 && answers.length === 1);
    answers[0]?.('https://avatars.githubusercontent.com/in/1210556');
    await until(() => true);
    // The picture's address is known, and the picture still waits its turn.
    expect(sent.map(({ url }) => url)).toEqual([CAMO]);
    held[0]?.(image(png()));
    await first;
    await until(() => held.length === 2);
    expect(sent.map(({ url }) => url)).toEqual([
      CAMO,
      'https://avatars.githubusercontent.com/in/1210556?s=56',
    ]);
    held[1]?.(image(png()));
    expect(await cursor).toMatchObject({ type: 'png' });
  });

  it("says when the avatars' host has no bot's picture where it was, and not for an error that passes", async () => {
    let answer: number | 'text' | 'down' = 404;
    const { loader, missing } = images(
      () => {
        if (typeof answer === 'number') return new Response('', { status: answer });
        if (answer === 'text') return new Response('not an image');
        return Promise.reject(new TypeError('fetch failed'));
      },
      { bots: () => Promise.resolve('https://avatars.githubusercontent.com/in/1') },
    );
    const sizes = [56, 40, 24, 20, 16, 12, 8];
    for (const [at, given] of ([404, 410, 'text', 429, 403, 503, 'down'] as const).entries()) {
      answer = given;
      await refusal(loader.load(bot('cursor', sizes[at])));
    }
    expect(missing).toEqual([
      ['cursor', 'https://avatars.githubusercontent.com/in/1?s=56'],
      ['cursor', 'https://avatars.githubusercontent.com/in/1?s=40'],
      ['cursor', 'https://avatars.githubusercontent.com/in/1?s=24'],
    ]);
  });

  it("fetches a bot's picture from where it is now once it's let go of, keeping nothing of the old fetch", async () => {
    let where = 'https://avatars.githubusercontent.com/in/1';
    const held: ((response: Response) => void)[] = [];
    const sent: string[] = [];
    const loader = new Images({
      fetch: (input) => {
        const { url } = new Request(input);
        sent.push(url);
        if (url.includes('/in/1?')) return new Promise((resolve) => held.push(resolve));
        return Promise.resolve(image(gif(3, 3), 'image/gif'));
      },
      acting: () => undefined,
      token: () => Promise.resolve(undefined),
      botPicture: () => Promise.resolve(new URL(where)),
    });
    const old = loader.load(bot('cursor'));
    await until(() => held.length === 1);
    // It moved while its old picture was being fetched.
    where = 'https://avatars.githubusercontent.com/in/2';
    loader.forgetBot('Cursor');
    held[0]?.(image(png(56, 56)));
    // Whoever asked before still gets what they asked for.
    expect(await old).toMatchObject({ type: 'png' });
    expect(await loader.load(bot('cursor'))).toMatchObject({ type: 'gif' });
    expect(await loader.load(bot('cursor'))).toMatchObject({ type: 'gif' });
    expect(sent).toEqual([
      'https://avatars.githubusercontent.com/in/1?s=56',
      'https://avatars.githubusercontent.com/in/2?s=56',
    ]);
  });

  it("joins the fetch of a bot's new picture once the old one ends, rather than fetching it again", async () => {
    let where = 'https://avatars.githubusercontent.com/in/1';
    const held: ((response: Response) => void)[] = [];
    const sent: string[] = [];
    const loader = new Images({
      fetch: (input) => {
        const { url } = new Request(input);
        sent.push(url);
        return new Promise((resolve) => held.push(resolve));
      },
      acting: () => undefined,
      token: () => Promise.resolve(undefined),
      botPicture: () => Promise.resolve(new URL(where)),
    });
    const old = loader.load(bot('cursor'));
    await until(() => held.length === 1);
    where = 'https://avatars.githubusercontent.com/in/2';
    loader.forgetBot('cursor');
    const now = loader.load(bot('cursor'));
    await until(() => held.length === 2);
    // The old fetch ends while the new one is under way: asked for again, it's the new one's.
    held[0]?.(image(png(56, 56)));
    expect(await old).toMatchObject({ type: 'png' });
    const again = loader.load(bot('cursor'));
    await until(() => true);
    expect(sent).toHaveLength(2);
    held[1]?.(image(gif(3, 3), 'image/gif'));
    expect(await now).toMatchObject({ type: 'gif' });
    expect(await again).toMatchObject({ type: 'gif' });
    expect(sent).toEqual([
      'https://avatars.githubusercontent.com/in/1?s=56',
      'https://avatars.githubusercontent.com/in/2?s=56',
    ]);
  });

  it("doesn't join a fetch of a bot's old picture asked for before it was let go of", async () => {
    let where = 'https://avatars.githubusercontent.com/in/1';
    const held: ((response: Response) => void)[] = [];
    const sent: string[] = [];
    const loader = new Images({
      fetch: (input) => {
        const { url } = new Request(input);
        sent.push(url);
        return new Promise((resolve) => held.push(resolve));
      },
      acting: () => undefined,
      token: () => Promise.resolve(undefined),
      botPicture: () => Promise.resolve(new URL(where)),
    });
    const old = loader.load(bot('cursor'));
    await until(() => held.length === 1);
    where = 'https://avatars.githubusercontent.com/in/2';
    loader.forgetBot('cursor');
    const now = loader.load(bot('cursor'));
    await until(() => held.length === 2);
    // The new fetch ends first, then the old one: what's kept is the new picture.
    held[1]?.(image(gif(3, 3), 'image/gif'));
    expect(await now).toMatchObject({ type: 'gif' });
    held[0]?.(new Response('Not Found', { status: 404 }));
    await refusal(old);
    expect(await loader.load(bot('cursor'))).toMatchObject({ type: 'gif' });
    expect(sent).toEqual([
      'https://avatars.githubusercontent.com/in/1?s=56',
      'https://avatars.githubusercontent.com/in/2?s=56',
    ]);
  });

  it("fetches a bot's picture anew, at every size, once it's forgotten", async () => {
    const { loader, sent } = images(() => image(png(56, 56)), {
      bots: () => Promise.resolve('https://avatars.githubusercontent.com/in/1210556'),
    });
    const all = async () => {
      await loader.load(bot('cursor'));
      await loader.load(bot('cursor', 40));
      await loader.load(avatar('cursor'));
    };
    await all();
    await all();
    expect(sent).toHaveLength(3);
    loader.forgetBot('Cursor');
    await all();
    // A person's avatar by the same name is kept apart, and stays.
    expect(sent.map(({ url }) => url).slice(3)).toEqual([
      'https://avatars.githubusercontent.com/in/1210556?s=56',
      'https://avatars.githubusercontent.com/in/1210556?s=40',
    ]);
  });

  it("follows a bot's avatar's redirects only on the avatars' host", async () => {
    const { loader } = images(
      (url) =>
        url.includes('/in/') ? redirect('https://camo.githubusercontent.com/a') : image(png()),
      { bots: () => Promise.resolve('https://avatars.githubusercontent.com/in/15368') },
    );
    expect(await refusal(loader.load(bot('github-actions')))).toMatchObject({
      reason: 'refused',
    });
  });

  it("sends the view's account's token to an attachment's address alone, and follows it to the store without", async () => {
    const { loader, sent, read } = images(attachment);
    const loaded = await loader.load(post(ATTACHMENT, 'tab-7:12'));
    expect(loaded.bytes).toEqual(png());
    expect(sent.map(({ url, authorization }) => [url, authorization])).toEqual([
      [ATTACHMENT, `token ${TOKEN}`],
      [SIGNED, null],
    ]);
    expect(read).toEqual(['octocat']);
  });

  it('asks for an attachment without a token in a view acting as nobody', async () => {
    const { loader, sent, read } = images(attachment);
    expect(await refusal(loader.load(post(ATTACHMENT, 'tab-9')))).toEqual(NOT_FOUND);
    expect(sent.map(({ authorization }) => authorization)).toEqual([null]);
    expect(read).toEqual([]);
  });

  it("asks without a token for an account whose token isn't there", async () => {
    const { loader, sent } = images(attachment, { tokens: {} });
    expect(await refusal(loader.load(post(ATTACHMENT)))).toEqual(NOT_FOUND);
    expect(sent.map(({ authorization }) => authorization)).toEqual([null]);
  });

  it('fetches proxied images, and attachments up to May 2023, without the token', async () => {
    const { loader, sent, read } = images(() => image(png()));
    for (const address of [CAMO, 'https://user-images.githubusercontent.com/1/a.png']) {
      await loader.load(post(address));
    }
    expect(sent.map(({ authorization }) => authorization)).toEqual([null, null]);
    expect(read).toEqual([]);
  });

  it('gives the token to the address asked for alone, never to an attachment a redirect leads to', async () => {
    // The store, or the proxy, sending Lo back to github.com for another attachment.
    const viaStore = images((url) => {
      if (url === ATTACHMENT) return redirect(SIGNED);
      if (url === SIGNED) return redirect(ANOTHER);
      if (url === ANOTHER) return redirect(`${SIGNED}&second`);
      return image(png());
    });
    await viaStore.loader.load(post(ATTACHMENT));
    expect(viaStore.sent.map(({ url, authorization }) => [url, authorization])).toEqual([
      [ATTACHMENT, `token ${TOKEN}`],
      [SIGNED, null],
      [ANOTHER, null],
      [`${SIGNED}&second`, null],
    ]);
    const viaCamo = images((url) => {
      if (url === CAMO) return redirect(ATTACHMENT);
      if (url === ATTACHMENT) return redirect(SIGNED);
      return image(png());
    });
    await viaCamo.loader.load(post(CAMO));
    expect(viaCamo.sent.map(({ authorization }) => authorization)).toEqual([null, null, null]);
    expect(viaCamo.read).toEqual([]);
  });

  it.each([
    ['an id that steps out of its path', '..%2F..%2Fsettings%2Ftokens'],
    ['a path that steps out', '../../settings/tokens'],
    ["an id that isn't a UUID", 'a'],
    ['a UUID in capitals', ID.toUpperCase()],
    ['a UUID and more', `${ID}/..%2F..`],
  ])("refuses an attachment's address with %s, and sends nothing", async (_what, id) => {
    const { loader, sent, read } = images(attachment);
    const address = new URL(`https://github.com/user-attachments/assets/${id}`).href;
    expect(await refusal(loader.load(post(address)))).toMatchObject({ reason: 'refused' });
    expect(sent).toEqual([]);
    expect(read).toEqual([]);
  });

  it.each([
    ['another host', 'https://example.com/a.png'],
    ['http', 'http://camo.githubusercontent.com/a'],
    ['another port', 'https://camo.githubusercontent.com:8443/a'],
    ['a user name', 'https://me@camo.githubusercontent.com/a'],
    ['a password', 'https://me:secret@camo.githubusercontent.com/a'],
    ['a lookalike host', 'https://camo.githubusercontent.com.example.com/a'],
    ['github.com outside attachments', 'https://github.com/rozed-dev/e2e/raw/main/a.png'],
    ['the attachment store, but from camo', SIGNED],
  ])('refuses a redirect to %s, and never asks it', async (_what, location) => {
    const { loader, sent } = images((url) => (url === CAMO ? redirect(location) : image(png())));
    expect(await refusal(loader.load(post(CAMO)))).toMatchObject({ reason: 'refused' });
    expect(sent.map(({ url }) => url)).toEqual([CAMO]);
  });

  it("refuses an avatar from anywhere but the avatars' host", async () => {
    const { loader, sent } = images(() => redirect(CAMO));
    expect(await refusal(loader.load(avatar('octocat')))).toMatchObject({ reason: 'refused' });
    expect(sent).toHaveLength(1);
  });

  it('reaches the attachment store only as an attachment redirects there', () => {
    const store = new URL(SIGNED);
    expect(mayFetch(post(ATTACHMENT), store, new URL(ATTACHMENT))).toBe(true);
    expect(mayFetch(post(ATTACHMENT), store)).toBe(false);
    expect(mayFetch(post(CAMO), store, new URL(CAMO))).toBe(false);
    expect(mayFetch(post(ATTACHMENT), store, store)).toBe(false);
    expect(mayFetch(avatar('octocat'), store, new URL(ATTACHMENT))).toBe(false);
  });

  it("gives the token only to an attachment's address on github.com", () => {
    expect(isAttachment(new URL(ATTACHMENT))).toBe(true);
    for (const address of [
      `http://github.com/user-attachments/assets/${ID}`,
      `https://github.com:444/user-attachments/assets/${ID}`,
      `https://me@github.com/user-attachments/assets/${ID}`,
      'https://github.com/user-attachments/assets/',
      'https://github.com/user-attachments/assets/a',
      `https://github.com/user-attachments/assets/${ID}/b`,
      `https://github.com/user-attachments/assets/${ID}%2F..%2F..%2Fsettings`,
      `https://github.com/user-attachments/files/${ID}`,
      `https://api.github.com/user-attachments/assets/${ID}`,
      SIGNED,
      CAMO,
    ]) {
      expect(isAttachment(new URL(address))).toBe(false);
    }
  });

  it('follows 5 redirects, and refuses a sixth', async () => {
    const hops = (count: number) => {
      const chain = Array.from({ length: count + 1 }, (_, at) => `${CAMO}/${at}`);
      return images((url) => {
        const at = chain.indexOf(url);
        return at < count ? redirect(chain[at + 1] ?? '') : image(png());
      });
    };
    const five = hops(5);
    await five.loader.load(post(`${CAMO}/0`));
    expect(five.sent).toHaveLength(6);
    const six = hops(6);
    expect(await refusal(six.loader.load(post(`${CAMO}/0`)))).toEqual({
      reason: 'refused',
      message: 'camo.githubusercontent.com redirected more than 5 times',
    });
    expect(six.sent).toHaveLength(6);
  });

  it('serves a PNG, JPEG, GIF or WebP by its bytes alone, whatever the host said it was', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x02, 0x00, 0x03]);
    const webp = new Uint8Array(
      Buffer.from('RIFF\x16\0\0\0WEBPVP8X\x0a\0\0\0\0\0\0\0\x01\0\0\x02\0\0', 'latin1'),
    );
    const served = new Map<string, Uint8Array<ArrayBuffer>>([
      [`${CAMO}/png`, png()],
      [`${CAMO}/jpeg`, jpeg],
      [`${CAMO}/gif`, gif()],
      [`${CAMO}/webp`, webp],
    ]);
    const { loader } = images((url) => image(served.get(url) ?? png(), 'text/html'));
    const types = [];
    for (const kind of served.keys()) types.push((await loader.load(post(kind))).contentType);
    expect(types).toEqual(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
  });

  it.each([
    ['a page', '<!doctype html><title>Sign in</title>'],
    ['a video', '\0\0\0\x18ftypmp42'],
    ['nothing', ''],
  ])('refuses %s, even served as an image', async (_what, body) => {
    const { loader } = images(() => image(new Uint8Array(Buffer.from(body, 'latin1'))));
    expect(await refusal(loader.load(post(CAMO)))).toEqual({
      reason: 'unsafe',
      message:
        'camo.githubusercontent.com served something other than a PNG, JPEG, GIF, WebP or SVG image',
    });
  });

  it('serves a post’s SVG drawn anew, and no avatar’s', async () => {
    const { loader } = images((url) => {
      if (url.endsWith('/html')) return drawing('<foreignObject><p>x</p></foreignObject>');
      const address = dataOf(url.endsWith('/large') ? png(16_385, 1) : png());
      return drawing(`<title>x</title><image width="9" height="9" href="${address}"/>`);
    });
    const { bytes, ...badge } = await loader.load(post(`${CAMO}/badge`));
    expect(badge).toEqual({ type: 'svg', contentType: 'image/svg+xml' });
    expect(Buffer.from(bytes).toString()).toBe(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><image width="9" height="9" href="${dataOf(png())}"/></svg>`,
    );
    const refused = async (asked: ImageAsked) => (await refusal(loader.load(asked))).message;
    expect(await refused(post(`${CAMO}/html`))).toBe(
      'camo.githubusercontent.com served an SVG that holds HTML',
    );
    expect(await refused(post(`${CAMO}/large`))).toContain(
      'served an SVG that holds an image of 16385 by 1 pixels',
    );
    expect(await refused(avatar('octocat'))).toContain('something other than a PNG');
  });

  it('refuses an image whose header is damaged', async () => {
    const damaged = png();
    damaged[29] = (damaged[29] ?? 0) ^ 0xff;
    const { loader } = images(() => image(damaged));
    expect(await refusal(loader.load(post(CAMO)))).toMatchObject({ reason: 'unsafe' });
  });

  it('refuses an image past 16,384 pixels a side or 40 megapixels', async () => {
    expect([IMAGE_LIMITS.side, IMAGE_LIMITS.pixels]).toEqual([16_384, 40_000_000]);
    const sizes = new Map([
      [`${CAMO}/wide`, png(16_385, 1)],
      [`${CAMO}/tall`, gif(1, 16_385)],
      [`${CAMO}/many`, png(8_000, 5_001)],
      [`${CAMO}/most`, png(8_000, 5_000)],
    ]);
    const { loader } = images((url) => image(sizes.get(url) ?? png()));
    const outcomes = [];
    for (const address of sizes.keys()) {
      outcomes.push(
        await loader.load(post(address)).then(
          () => 'served',
          (error: unknown) => (error instanceof ImageError ? error.reason : 'thrown'),
        ),
      );
    }
    expect(outcomes).toEqual(['unsafe', 'unsafe', 'unsafe', 'served']);
  });

  it('refuses an image past 16 MiB, by the length it says or the bytes it sends', async () => {
    expect(IMAGE_LIMITS.bytes).toBe(16 * 1024 * 1024);
    const limits = { bytes: 64 };
    const said = images(
      () =>
        new Response(png(), { headers: { 'content-length': '65', 'content-type': 'image/png' } }),
      { limits },
    );
    expect(await refusal(said.loader.load(post(CAMO)))).toEqual({
      reason: 'unsafe',
      message: 'camo.githubusercontent.com served more than 64 bytes',
    });
    const long = new Uint8Array(65);
    long.set(png());
    const sent = images(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(long.slice(0, 40));
              controller.enqueue(long.slice(40));
              controller.close();
            },
          }),
        ),
      { limits },
    );
    expect(await refusal(sent.loader.load(post(CAMO)))).toMatchObject({ reason: 'unsafe' });
    // What fetches it may stop there itself. Too long now, it's too long again.
    const stopped = images(() => Promise.reject(new AnswerTooLarge('too long')), {
      limits: { ...limits, waits: [1] },
    });
    expect(await refusal(stopped.loader.load(post(CAMO)))).toMatchObject({ reason: 'unsafe' });
    expect(stopped.sent).toHaveLength(1);
    const within = images(() => image(png()), { limits });
    await within.loader.load(post(CAMO));
  });

  it('gives up on an image that takes longer than its deadline, each time it’s asked for', async () => {
    expect(IMAGE_LIMITS.deadline).toBe(30_000);
    let asked = 0;
    const loader = new Images({
      fetch: (_input, init) =>
        new Promise((_resolve, reject) => {
          asked += 1;
          const signal = init?.signal;
          signal?.addEventListener('abort', () => reject(new Error(String(signal.reason))));
        }),
      acting: () => undefined,
      token: () => Promise.resolve(undefined),
      limits: { deadline: 10, waits: [1, 1] },
    });
    expect(await refusal(loader.load(post(CAMO, 'tab-9')))).toEqual({
      reason: 'failed',
      message: 'it took longer than 0.01 s',
    });
    expect(asked).toBe(3);
  });

  it('never says the token, whatever went wrong', async () => {
    const { loader } = images(() => {
      throw new Error(`refused authorization: token ${TOKEN}`);
    });
    const { message } = await refusal(loader.load(post(ATTACHMENT)));
    expect(message).toBe('github.com couldn’t be reached');
    expect(message).not.toContain(TOKEN);
  });

  it('keeps an image for the account it was fetched as alone, never for another or nobody', async () => {
    const { loader, sent } = images(attachment);
    const first = await loader.load(post(ATTACHMENT, 'tab-1'));
    // Another view acting as the same account finds it.
    expect(await loader.load(post(ATTACHMENT, 'tab-2'))).toBe(first);
    expect(sent).toHaveLength(2);
    // A view acting as nobody asks GitHub, without a token, and GitHub refuses.
    expect(await refusal(loader.load(post(ATTACHMENT, 'tab-9')))).toEqual(NOT_FOUND);
    // A view acting as another account asks GitHub with that account's token.
    await loader.load(post(ATTACHMENT, 'tab-3'));
    expect(sent.slice(2).map(({ url, authorization }) => [url, authorization])).toEqual([
      [ATTACHMENT, null],
      [ATTACHMENT, `token ${OTHER}`],
      [SIGNED, null],
    ]);
  });

  it('serves none in a tab that acts as another account than its address names', async () => {
    const { loader, sent } = images(attachment);
    const asked = { kind: 'post', view: 'tab-1', address: ATTACHMENT } as const;
    for (const as of ['hubot', undefined]) {
      expect(await refusal(loader.load({ ...asked, as }))).toEqual({
        reason: 'refused',
        message: 'the tab it’s in acts as another account now',
      });
    }
    expect(sent).toEqual([]);
    await loader.load({ ...asked, as: 'Octocat' });
  });

  it('fetches apart for an account and nobody asking at once', async () => {
    const answers: (() => void)[] = [];
    const { loader, sent } = images(
      (url, one) =>
        new Promise<Response>((resolve) => answers.push(() => resolve(attachment(url, one)))),
    );
    const both = Promise.allSettled([
      loader.load(post(ATTACHMENT, 'tab-1')),
      loader.load(post(ATTACHMENT, 'tab-9')),
    ]);
    await expect.poll(() => sent.length).toBe(2);
    while (answers.length > 0) {
      answers.shift()?.();
      await new Promise((resolve) => setTimeout(resolve));
    }
    expect((await both).map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
    const asked = sent.map(({ url, authorization }) => `${url} ${authorization ?? 'nobody'}`);
    expect(asked.toSorted()).toEqual(
      [`${ATTACHMENT} nobody`, `${ATTACHMENT} token ${TOKEN}`, `${SIGNED} nobody`].toSorted(),
    );
  });

  it('fetches an attachment from the address signed for it, in one request without the token', async () => {
    const signatures = new Signatures();
    signatures.take('octocat', `<img src="${JWT}">`, gone);
    const { loader, sent, read } = images(() => image(png()), { signatures });
    const first = await loader.load(post(ATTACHMENT));
    expect(sent.map(({ url, authorization }) => [url, authorization])).toEqual([[JWT, null]]);
    expect(read).toEqual([]);
    // Signed anew, it's the same image, and another account has no signature of octocat's.
    signatures.take('octocat', `<img src="${JWT}2">`, gone);
    expect(await loader.load(post(`${ATTACHMENT}#again`, 'tab-2'))).toBe(first);
    await loader.load(post(ATTACHMENT, 'tab-3'));
    expect(sent.slice(1).map(({ url }) => url)).toEqual([ATTACHMENT]);
  });

  it('fetches an attachment from its lasting address once its signature isn’t taken, and drops that', async () => {
    const signatures = new Signatures();
    signatures.take('octocat', `<img src="${JWT}">`, gone);
    const { loader, sent } = images(
      (url, one) => (url === JWT ? new Response('', { status: 404 }) : attachment(url, one)),
      { signatures },
    );
    await loader.load(post(ATTACHMENT));
    expect(sent.map(({ url, authorization }) => [url, authorization])).toEqual([
      [JWT, null],
      [ATTACHMENT, `token ${TOKEN}`],
      [SIGNED, null],
    ]);
    expect(signatures.find('octocat', ATTACHMENT)).toBeUndefined();
  });

  it('fetches an attachment its lasting address doesn’t open from one signed anew, for the account that had one', async () => {
    let now = 0;
    const signatures = new Signatures(() => now);
    let reads = 0;
    signatures.take('octocat', `<img src="${JWT}">`, () => {
      reads += 1;
      return Promise.resolve(`<img src="${JWT}2">`);
    });
    now += SIGNED_FOR;
    const { loader, sent } = images(
      (url) => (url === `${JWT}2` ? image(png()) : new Response('', { status: 404 })),
      { signatures },
    );
    await loader.load(post(ATTACHMENT));
    expect(sent.map(({ url, authorization }) => [url, authorization])).toEqual([
      [ATTACHMENT, `token ${TOKEN}`],
      [`${JWT}2`, null],
    ]);
    // GitHub signed none for hubot, who can't open it.
    expect(await refusal(loader.load(post(ATTACHMENT, 'tab-3')))).toEqual(NOT_FOUND);
    expect(reads).toBe(1);
  });

  it('asks a host that can’t answer now again, after each wait, and then says it failed', async () => {
    const answers: (Response | 'down')[] = ['down', new Response(null, { status: 503 })];
    const { loader, sent } = images(
      () => {
        const answer = answers.shift();
        if (answer === 'down') return Promise.reject(new TypeError('fetch failed'));
        return answer ?? image(png());
      },
      { limits: { waits: [1, 1] } },
    );
    expect(await loader.load(post(CAMO))).toMatchObject({ type: 'png' });
    expect(sent).toHaveLength(3);
    answers.push('down', 'down', new Response(null, { status: 502 }));
    expect(await refusal(loader.load(post(`${CAMO}2`)))).toMatchObject({ reason: 'failed' });
    expect(sent).toHaveLength(6);
    // One that says it has nothing there, or serves something else, is asked once.
    answers.push(new Response(null, { status: 404 }), new Response('text'));
    expect(await refusal(loader.load(post(`${CAMO}3`)))).toMatchObject({ reason: 'failed' });
    expect(await refusal(loader.load(post(`${CAMO}4`)))).toMatchObject({ reason: 'unsafe' });
    expect(sent).toHaveLength(8);
    expect(IMAGE_LIMITS.waits).toEqual([1_000, 2_000, 4_000]);
  });

  it('keeps an image by its account and its address, and an avatar by its login and size', () => {
    expect(keyOf(post(`${ATTACHMENT}#again`), 'octocat')).toBe(`post @octocat ${ATTACHMENT}`);
    expect(keyOf(post(ATTACHMENT), 'Octocat')).toBe(keyOf(post(ATTACHMENT), 'octocat'));
    expect(keyOf(post(ATTACHMENT))).toBe(`post nobody ${ATTACHMENT}`);
    expect(keyOf(avatar('Rozed-Bot'))).toBe(keyOf(avatar('rozed-bot')));
    expect(keyOf(avatar('rozed-bot', 40))).not.toBe(keyOf(avatar('rozed-bot', 56)));
    // A bot's slug can be a person's login: their pictures are kept apart.
    expect(keyOf(bot('cursor'))).not.toBe(keyOf(avatar('cursor')));
    expect(keyOf(bot('Cursor'))).toBe(keyOf(bot('cursor')));
  });

  it('keeps at most its limit of bytes, dropping the image served longest ago', async () => {
    const size = png().length;
    const { loader, sent } = images(() => image(png()), { limits: { kept: size * 2 } });
    for (const at of [1, 2, 1, 3, 1, 2]) await loader.load(post(`${CAMO}/${at}`));
    // 1 and 2 are kept; 3 drops 2, which was served longest ago; 2 is fetched again.
    expect(sent.map(({ url }) => url.at(-1))).toEqual(['1', '2', '3', '2']);
    expect(IMAGE_LIMITS.kept).toBe(64 * 1024 * 1024);
  });

  it('fetches 6 images at once at most, and the rest in turn', async () => {
    expect(IMAGE_LIMITS.fetching).toBe(6);
    const answers: (() => void)[] = [];
    const { loader, sent } = images(
      () => new Promise<Response>((resolve) => answers.push(() => resolve(image(png())))),
    );
    const all = Promise.all(
      Array.from({ length: 8 }, (_, at) => loader.load(post(`${CAMO}/${at}`))),
    );
    await expect.poll(() => sent.length).toBe(6);
    answers.shift()?.();
    await expect.poll(() => sent.length).toBe(7);
    while (sent.length < 8 || answers.length > 0) {
      answers.shift()?.();
      await new Promise((resolve) => setTimeout(resolve));
    }
    expect(await all).toHaveLength(8);
  });

  it('fetches once for two asks at once, and keeps nothing that failed', async () => {
    let failing = true;
    const { loader, sent } = images(() =>
      failing ? new Response(null, { status: 502 }) : image(png()),
    );
    const both = await Promise.allSettled([loader.load(post(CAMO)), loader.load(post(CAMO))]);
    expect(both.map(({ status }) => status)).toEqual(['rejected', 'rejected']);
    expect(sent).toHaveLength(1);
    failing = false;
    await loader.load(post(CAMO));
    expect(sent).toHaveLength(2);
  });

  it('serves an attachment kept by an earlier run without asking GitHub, to the account that fetched it alone', async () => {
    const pictures = keptPictures();
    const first = await images(attachment, { pictures }).loader.load(post(ATTACHMENT));
    const { loader, sent } = images(attachment, { pictures });
    expect(await loader.load(post(ATTACHMENT, 'tab-2'))).toEqual(first);
    expect(sent).toEqual([]);
    expect(await refusal(loader.load(post(ATTACHMENT, 'tab-9')))).toEqual(NOT_FOUND);
    await loader.load(post(ATTACHMENT, 'tab-3'));
    expect(sent.map(({ authorization }) => authorization)).toEqual([null, `token ${OTHER}`, null]);
  });

  it('keeps an SVG as it came, and draws it anew each time it’s read', async () => {
    const pictures = keptPictures();
    const inside = '<path d="M0 0h9v9z" fill="red"/><title>as it came</title>';
    const answer = (url: string, one: Sent) =>
      url === SIGNED ? drawing(inside) : attachment(url, one);
    const first = await images(answer, { pictures }).loader.load(post(ATTACHMENT));
    const place = pathOf(attachmentPlace(ATTACHMENT, 'octocat'));
    expect(Buffer.from(pictures.kept.get(place) ?? []).toString()).toContain(inside);
    const { loader, sent } = images(answer, { pictures });
    const again = await loader.load(post(ATTACHMENT));
    expect(again).toEqual(first);
    expect(Buffer.from(again.bytes).toString()).not.toContain('as it came');
    expect(sent).toEqual([]);
  });

  it('shows an earlier run’s avatar at once, for the whole of this run, and fetches it for the next', async () => {
    const pictures = keptPictures();
    const old = png(56, 56);
    const now = png(56, 55);
    await images(() => image(old), { pictures }).loader.load(avatar('rozed-bot'));
    let answer: ((response: Response) => void) | undefined;
    const { loader, sent } = images(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
      { pictures },
    );
    // GitHub hasn't answered.
    expect((await loader.load(avatar('rozed-bot'))).bytes).toEqual(old);
    await until(() => sent.length === 1);
    answer?.(image(now));
    const place = pathOf(avatarPlace('avatar', 'rozed-bot', 56));
    await until(() => pictures.kept.get(place)?.[23] === 55);
    expect((await loader.load(avatar('rozed-bot'))).bytes).toEqual(old);
    expect(sent).toHaveLength(1);
    const next = images(() => new Promise(() => {}), { pictures });
    expect((await next.loader.load(avatar('rozed-bot'))).bytes).toEqual(now);
  });

  it('keeps an earlier run’s avatar whatever GitHub answers but that there’s none', async () => {
    const pictures = keptPictures();
    await images(() => image(png()), { pictures }).loader.load(avatar('rozed-bot'));
    for (const [status, kept] of [
      [503, 1],
      [429, 1],
      [403, 1],
      [404, 0],
    ] as const) {
      const { loader, sent } = images(() => new Response(null, { status }), { pictures });
      await loader.load(avatar('rozed-bot'));
      await until(() => sent.length === 1);
      // What it answered is taken in before a turn of the event loop is over.
      await until(() => true);
      expect(pictures.kept.size).toBe(kept);
    }
  });

  it('keeps an earlier run’s picture of a bot while GitHub can’t say where it is', async () => {
    const pictures = keptPictures();
    const bots = () => Promise.resolve('https://avatars.githubusercontent.com/in/1210556');
    await images(() => image(png()), { pictures, bots }).loader.load(bot('cursor'));
    let asked = false;
    const { loader } = images(() => image(png()), {
      pictures,
      bots() {
        asked = true;
        return Promise.reject(new Error('GitHub is down'));
      },
    });
    await loader.load(bot('cursor'));
    await until(() => asked);
    await until(() => true);
    expect(pictures.kept.size).toBe(1);
  });

  it('keeps no proxied image for the next run, since a badge changes at its address', async () => {
    const pictures = keptPictures();
    await images(() => image(png()), { pictures }).loader.load(post(CAMO));
    expect(pictures.kept.size).toBe(0);
  });

  it('fetches a picture kept by an earlier run again when it isn’t an image any more', async () => {
    const pictures = keptPictures();
    pictures.keep(attachmentPlace(ATTACHMENT, 'octocat'), new Uint8Array([1, 2, 3]));
    const { loader, sent } = images(attachment, { pictures });
    expect((await loader.load(post(ATTACHMENT))).bytes).toEqual(png());
    expect(sent).toHaveLength(2);
  });

  it('lets go of what an account fetched as it’s removed, and keeps nothing it’s still fetching', async () => {
    const pictures = keptPictures();
    let answer: (() => void) | undefined;
    const { loader, sent } = images(
      (url, one) =>
        url === ANOTHER
          ? new Promise((resolve) => {
              answer = () => resolve(image(png()));
            })
          : attachment(url, one),
      { pictures },
    );
    await loader.load(post(ATTACHMENT, 'tab-1'));
    await loader.load(post(ATTACHMENT, 'tab-3'));
    await loader.load(avatar('octocat'));
    const late = loader.load(post(ANOTHER, 'tab-1'));
    await until(() => answer !== undefined);
    loader.forgetAccount('Octocat');
    answer?.();
    await late;
    const others = [attachmentPlace(ATTACHMENT, 'hubot'), avatarPlace('avatar', 'octocat', 56)];
    expect([...pictures.kept.keys()]).toEqual(others.map(pathOf));
    // Signed in again, it asks GitHub for each.
    const before = sent.length;
    await loader.load(post(ATTACHMENT, 'tab-1'));
    expect(sent.length).toBe(before + 2);
  });

  it('lets go of the pictures an earlier run kept of a bot as it moves', async () => {
    const pictures = keptPictures();
    const options = {
      bots: () => Promise.resolve('https://avatars.githubusercontent.com/in/1210556'),
      pictures,
    };
    await images(() => image(png()), options).loader.load(bot('cursor'));
    const { loader } = images(() => image(png()), options);
    loader.forgetBot('Cursor');
    expect(pictures.kept.size).toBe(0);
  });

  it('lets go of everything as the cache is cleared, and keeps nothing it’s still fetching', async () => {
    const pictures = keptPictures();
    let answer: (() => void) | undefined;
    const { loader, sent, measured } = images(
      (url, one) =>
        url === ANOTHER
          ? new Promise((resolve) => {
              answer = () => resolve(image(png()));
            })
          : attachment(url, one),
      { pictures },
    );
    await loader.load(post(ATTACHMENT));
    const late = loader.load(post(ANOTHER));
    await until(() => answer !== undefined);
    const before = measured.length;
    await loader.clear();
    answer?.();
    await late;
    expect(pictures.kept.size).toBe(0);
    expect(measured).toHaveLength(before);
    // So how big it is is learned again, and it's kept again.
    sent.length = 0;
    await loader.load(post(ATTACHMENT));
    expect(sent).toHaveLength(2);
    expect(measured).toHaveLength(before + 1);
    expect(pictures.kept.size).toBe(1);
  });

  it('measures each image in a post by its own bytes and says so of its own address alone', async () => {
    const pictures = keptPictures();
    // A post that gives an attachment as an image, and one of its own to draw in its place.
    const mine = 'https://camo.githubusercontent.com/mine';
    const answer = (url: string, one: Sent) => {
      if (url === mine) return image(png(1, 1));
      return url === SIGNED ? image(png(1_600, 900)) : attachment(url, one);
    };
    const first = images(answer, { pictures });
    await first.loader.load(post(mine));
    await first.loader.load(post(ATTACHMENT));
    await first.loader.load(avatar('octocat'));
    const attached = { address: ATTACHMENT, width: 1_600, height: 900 };
    expect(first.measured).toEqual([{ address: mine, width: 1, height: 1 }, attached]);
    // One an earlier run kept is measured as it's read.
    const { loader, measured } = images(answer, { pictures });
    await loader.load(post(ATTACHMENT));
    expect(measured).toEqual([attached]);
  });

  it.each([
    [
      'a photo taken with the camera on its side',
      () => image(photo(4_032, 3_024, 6)),
      [3_024, 4_032],
    ],
    ['a photo taken upright', () => image(photo(4_032, 3_024, 1)), [4_032, 3_024]],
    ['an SVG that says how big it is', () => svg('width="90.4" height="20"'), [90, 20]],
    ['an SVG that says how wide it is', () => svg('width="18"'), [18, 40]],
  ])('measures %s as it’s drawn', async (_what, answer, [width, height]) => {
    const { loader, measured } = images(answer);
    await loader.load(post(CAMO));
    expect(measured).toEqual([{ address: CAMO, width, height }]);
  });

  it('says nothing of the size of an SVG that gives none, which is as wide as it’s let', async () => {
    const { loader, measured } = images(() => svg('width="100%"'));
    expect((await loader.load(post(CAMO))).type).toBe('svg');
    expect(measured).toEqual([]);
  });
});
