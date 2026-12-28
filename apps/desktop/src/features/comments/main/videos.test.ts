import { Token } from '@lo/github';
import { describe, expect, it } from 'vitest';

import type { VideoAsked } from '../../../ipc/media.ts';
import { ATTACHMENT_STORE } from './images.ts';
import { SIGNED_FOR, Signatures } from './signatures.ts';
import { readRange, VIDEO_LIMITS, VideoError, Videos, type VideoLimits } from './videos.ts';

/** Stand-in tokens, shaped like one: octocat's, and hubot's. */
const TOKEN = 'gho_FAKEVIEWTOKENFAKEVIEWTOKENFAKEVIEWTOK';
const OTHER = 'gho_FAKEOTHERTOKENFAKEOTHERTOKENFAKEOTHE';
const TOKENS: Readonly<Record<string, string>> = { octocat: TOKEN, hubot: OTHER };

/** The account each view acts as. Any other view acts as nobody. */
const ACTING: Readonly<Record<string, string>> = { 'tab-1': 'octocat', 'tab-3': 'hubot' };

const ID = '08c730b3-f0b0-4c7d-93a2-95f8d167d0d9';
const LASTING = `https://github.com/user-attachments/assets/${ID}`;
const STORED = `https://${ATTACHMENT_STORE}/1/a.mp4?X-Amz-Signature=`;
const JWT = `https://private-user-images.githubusercontent.com/1/761278237-${ID}.mp4?jwt=`;
const OLD = `https://user-images.githubusercontent.com/1/2-${ID}.mov`;

/** What a file of each kind starts with, or of no kind Lo plays. */
const STARTS = {
  mp4: [0, 0, 0, 32, ...Buffer.from('ftypisom')],
  mov: [0, 0, 0, 20, ...Buffer.from('moov....')],
  // A newer MOV, which is an MP4 but for its brand.
  qt: [0, 0, 0, 20, ...Buffer.from('ftypqt  ')],
  webm: [0x1a, 0x45, 0xdf, 0xa3, ...Buffer.from('....webm')],
  html: [...Buffer.from('<!doctype html><script>')],
};

/** A file of `size` bytes, each saying where it is, after what its kind starts with. */
function file(size = 1_000, kind: keyof typeof STARTS = 'mp4'): Uint8Array<ArrayBuffer> {
  const bytes = Uint8Array.from({ length: size }, (_, at) => at % 251);
  bytes.set(STARTS[kind]);
  return bytes;
}

/** A host's answer to a request for `range` of `bytes`, as S3 gives one, 300 bytes at a time. */
function part(bytes: Uint8Array<ArrayBuffer>, range: string | null): Response {
  const [first, last] = readRange(range ?? 'bytes=0-', bytes.length) ?? [0, bytes.length - 1];
  let at = first;
  const body = new ReadableStream({
    pull(controller) {
      controller.enqueue(bytes.slice(at, Math.min(at + 300, last + 1)));
      at += 300;
      if (at > last) controller.close();
    },
  });
  return new Response(body, {
    status: 206,
    headers: { 'content-range': `bytes ${first}-${last}/${bytes.length}` },
  });
}

const found = (address: string) =>
  new Response(null, { status: 302, headers: { location: address } });
const status = (code: number) => new Response('', { status: code });

interface Sent {
  url: string;
  authorization: string | null;
  range: string | null;
  signal: AbortSignal;
}

/** Small enough that a file of a kilobyte has a start, an end and a middle. */
const SMALL: Partial<VideoLimits> = { head: 100, tail: 50, waits: [], idle: 60_000 };

/** How many redirects `fetch` follows by itself before it gives up. */
const REDIRECTS = 20;

/**
 * `Videos` over a GitHub that answers each request as `answer` says, on a clock the test moves. A
 * redirect is followed as `fetch` follows one, with all that was sent, unless it's asked not to.
 */
function videos(
  answer: (url: string, sent: Sent) => Response | Promise<Response>,
  options: { limits?: Partial<VideoLimits>; signatures?: Signatures } = {},
) {
  let now = 0;
  const sent: Sent[] = [];
  const stopped: unknown[] = [];
  const loader = new Videos({
    fetch: async (input, init) => {
      const { url, headers, signal, redirect } = new Request(input, init);
      let at = url;
      for (let redirects = 0; redirects <= REDIRECTS; redirects += 1) {
        signal.throwIfAborted();
        const one = {
          url: at,
          authorization: headers.get('authorization'),
          range: headers.get('range'),
          signal,
        };
        sent.push(one);
        const answered = await answer(at, one);
        const location = answered.headers.get('location');
        if (location === null || redirect === 'manual') return answered;
        at = location;
      }
      throw new TypeError('redirect count exceeded');
    },
    acting: (view) => ACTING[view],
    token: (login) => Promise.resolve(new Token(TOKENS[login] ?? '')),
    signatures: options.signatures,
    stopped: (error) => stopped.push(error),
    now: () => now,
    limits: { ...SMALL, ...options.limits },
  });
  /** What was sent, from the `from`th request on: where, for which part, and as whom. */
  const asked = (from = 0) =>
    sent
      .slice(from)
      .map(({ url, range, authorization }) =>
        [url, range, authorization].filter((said) => said !== null).join(' '),
      );
  return { loader, sent, asked, stopped, pass: (ms: number) => (now += ms) };
}

/** Where video `at` of many is. */
const numbered = (at: number) => `${OLD.slice(0, -5)}${at}.mov`;

const video = (address = LASTING, view = 'tab-1'): VideoAsked => ({
  view,
  address,
  as: ACTING[view],
});

/** Every byte of `body`. */
const all = async (body: ReadableStream<Uint8Array<ArrayBuffer>>) =>
  new Uint8Array(await new Response(body).arrayBuffer());

/** GitHub with `bytes` at {@link LASTING}, whose store's addresses are numbered as they're given. */
function github(bytes = file()) {
  let given = 0;
  /** The numbers the store takes no more. */
  const lapsed = new Set<number>();
  const answer = (url: string, { authorization, range }: Sent) => {
    if (url === LASTING) return authorization === null ? status(404) : found(`${STORED}${++given}`);
    if (!url.startsWith(STORED)) return status(404);
    return lapsed.has(Number(url.slice(STORED.length))) ? status(403) : part(bytes, range);
  };
  return { answer, lapsed };
}

/** Why `opening` failed. */
async function refusal(opening: Promise<unknown>): Promise<string> {
  const error: unknown = await opening.then(
    () => new Error('it opened'),
    (thrown: unknown) => thrown,
  );
  if (!(error instanceof VideoError)) throw error;
  return error.message;
}

describe('Videos', () => {
  it('serves the parts a player asks for: its start and end kept, and the rest from its host', async () => {
    const bytes = file();
    const { loader, asked } = videos(github(bytes).answer);
    const whole = await loader.open(video(), 'bytes=0-');
    expect(whole).toMatchObject({ contentType: 'video/mp4', size: 1_000, range: [0, 999] });
    expect(asked()).toEqual([
      `${LASTING} token ${TOKEN}`,
      `${STORED}1 bytes=0-99`,
      `${STORED}1 bytes=-50`,
    ]);
    // Nothing more is asked of its host until what's kept has been read.
    const reader = whole.body.getReader();
    expect((await reader.read()).value).toEqual(bytes.slice(0, 100));
    expect(asked()).toHaveLength(3);
    await reader.cancel();
    const end = await loader.open(video(), 'bytes=960-');
    expect(await all(end.body)).toEqual(bytes.slice(960));
    expect(asked()).toHaveLength(3);
    // Between them, its host sends only what isn't kept.
    expect(await all((await loader.open(video(), 'bytes=90-')).body)).toEqual(bytes.slice(90));
    expect(await all((await loader.open(video(), 'bytes=200-299')).body)).toEqual(
      bytes.slice(200, 300),
    );
    expect(await all((await loader.open(video())).body)).toEqual(bytes);
    expect(asked(3)).toEqual([
      `${STORED}1 bytes=100-949`,
      `${STORED}1 bytes=200-299`,
      `${STORED}1 bytes=100-949`,
    ]);
    expect(await refusal(loader.open(video(), 'bytes=1000-'))).toContain('a part');
  });

  it('gives the token to an attachment’s address alone, never to where that leads', async () => {
    const { loader, sent } = videos(github().answer);
    await all((await loader.open(video())).body);
    expect(sent.filter(({ url }) => url === LASTING).map((one) => one.authorization)).toEqual([
      `token ${TOKEN}`,
    ]);
    const elsewhere = sent.filter(({ url }) => url !== LASTING);
    expect(elsewhere.length).toBeGreaterThan(1);
    expect(elsewhere.every(({ authorization }) => authorization === null)).toBe(true);
    // Nor to where videos were before, or as nobody.
    const old = videos((_url, { range }) => part(file(1_000, 'mov'), range));
    expect(await old.loader.open(video(OLD))).toMatchObject({ contentType: 'video/quicktime' });
    expect(old.sent.every(({ authorization }) => authorization === null)).toBe(true);
    const nobody = videos(github().answer);
    expect(await refusal(nobody.loader.open(video(LASTING, 'tab-9')))).toBe(
      'github.com answered 404',
    );
    expect(nobody.asked()).toEqual([LASTING, LASTING].slice(0, nobody.sent.length));
    expect(nobody.sent.every(({ authorization }) => authorization === null)).toBe(true);
  });

  it.each([
    ['anyone else’s host', 'https://evil.example/a.mp4'],
    ['another store', 'https://evil.s3.amazonaws.com/a.mp4'],
    ['another attachment', `${LASTING.slice(0, -1)}0`.replace('user-attachments/assets', 'o/r/x')],
    ['http', STORED.replace('https', 'http')],
    ['a file', 'file:///etc/passwd'],
  ])('follows no redirect to %s', async (_what, address) => {
    const { loader, sent } = videos((url) => (url === LASTING ? found(address) : status(500)));
    expect(await refusal(loader.open(video()))).toContain('github.com');
    expect(sent.every(({ url }) => url === LASTING)).toBe(true);
  });

  it('follows none from the store', async () => {
    const { loader, sent } = videos((url) =>
      found(url === LASTING ? `${STORED}1` : 'https://evil.example/a.mp4'),
    );
    expect(await refusal(loader.open(video()))).toBe(`${ATTACHMENT_STORE} answered 302`);
    expect(sent.some(({ url }) => url.includes('evil'))).toBe(false);
  });

  it('keeps what it read for the account that read it', async () => {
    const { loader, asked } = videos(github().answer);
    await loader.open(video());
    await loader.open(video());
    expect(asked()).toHaveLength(3);
    await loader.open(video(LASTING, 'tab-3'));
    expect(asked(3)).toEqual([
      `${LASTING} token ${OTHER}`,
      `${STORED}2 bytes=0-99`,
      `${STORED}2 bytes=-50`,
    ]);
    expect(await refusal(loader.open(video(LASTING, 'tab-9')))).toBe('github.com answered 404');
  });

  it('plays none in a tab that acts as another account than its address names', async () => {
    const { loader, sent } = videos(github().answer);
    for (const as of ['hubot', undefined]) {
      expect(await refusal(loader.open({ ...video(), as }))).toBe(
        'the tab it’s in acts as another account now',
      );
    }
    expect(await refusal(loader.open({ ...video(LASTING, 'tab-9'), as: 'octocat' }))).toContain(
      'another account',
    );
    expect(sent).toEqual([]);
    await loader.open({ ...video(), as: 'Octocat' });
  });

  it('plays on past the end of a signature, from the byte it had got to', async () => {
    const bytes = file();
    const { answer, lapsed } = github(bytes);
    const { loader, asked, pass } = videos(answer, { limits: { idle: 1 } });
    const { body } = await loader.open(video(), 'bytes=100-');
    const reader = body.getReader();
    const first = (await reader.read()).value ?? new Uint8Array();
    // Paused for so long that its request is let go, and its signature runs out.
    await new Promise((resolve) => setTimeout(resolve, 20));
    pass(SIGNED_FOR);
    lapsed.add(1);
    const rest: number[] = [...first];
    for (let read = await reader.read(); !read.done; read = await reader.read()) {
      rest.push(...read.value);
    }
    expect(Uint8Array.from(rest)).toEqual(bytes.slice(100));
    expect(asked(3)).toEqual([
      `${STORED}1 bytes=100-949`,
      `${LASTING} token ${TOKEN}`,
      `${STORED}2 bytes=400-949`,
    ]);
    // One the store takes no more before then is found again too, and the same part asked for.
    lapsed.add(2);
    const before = asked().length;
    expect(await all((await loader.open(video(), 'bytes=300-399')).body)).toEqual(
      bytes.slice(300, 400),
    );
    expect(asked(before)).toEqual([
      `${STORED}2 bytes=300-399`,
      `${LASTING} token ${TOKEN}`,
      `${STORED}3 bytes=300-399`,
    ]);
  });

  it('plays from the address signed with its post, else from its own, else from one signed anew', async () => {
    let now = 0;
    const signatures = new Signatures(() => now);
    let reads = 0;
    signatures.take('octocat', `<video src="${JWT}1"></video>`, () => {
      reads += 1;
      return Promise.resolve(`<video src="${JWT}2"></video>`);
    });
    const taken = new Set([`${JWT}1`]);
    const { loader, asked } = videos(
      (url, { range }) => (taken.has(url) ? part(file(), range) : status(404)),
      { signatures },
    );
    await loader.open(video());
    expect(asked()).toEqual([`${JWT}1 bytes=0-99`, `${JWT}1 bytes=-50`]);
    // GitHub takes it no more, and github.com doesn't open it either, for this account or another.
    taken.clear();
    expect(await refusal(loader.open(video(LASTING, 'tab-3')))).toBe('github.com answered 404');
    expect(reads).toBe(0);
    now += SIGNED_FOR;
    taken.add(`${JWT}2`);
    const before = asked().length;
    await all((await loader.open(video(), 'bytes=200-299')).body);
    expect(asked(before)).toEqual([`${LASTING} token ${TOKEN}`, `${JWT}2 bytes=200-299`]);
    expect(reads).toBe(1);
  });

  it('serves an MP4, MOV or WebM by its first bytes, whatever its host said it was', async () => {
    for (const [kind, contentType] of [
      ['mp4', 'video/mp4'],
      ['mov', 'video/quicktime'],
      ['qt', 'video/mp4'],
      ['webm', 'video/webm'],
    ] as const) {
      const { loader } = videos(github(file(1_000, kind)).answer);
      expect(await loader.open(video())).toMatchObject({ contentType });
    }
    const { loader } = videos(github(file(1_000, 'html')).answer);
    expect(await refusal(loader.open(video()))).toContain('something other');
  });

  it('refuses one past 100 MiB, and one whose host changes it or doesn’t say what it sent', async () => {
    expect(VIDEO_LIMITS.bytes).toBe(100 * 1024 * 1024);
    const large = videos(github().answer, { limits: { bytes: 999 } });
    expect(await refusal(large.loader.open(video()))).toContain('more than 999 bytes');
    const silent = videos((url) => (url === LASTING ? found(`${STORED}1`) : new Response('a')));
    expect(await refusal(silent.loader.open(video()))).toContain('which part');
    let bytes = file();
    const changed = videos((url, sent) => github(bytes).answer(url, sent));
    const { body } = await changed.loader.open(video(), 'bytes=100-');
    bytes = file(2_000);
    await expect(all(body)).rejects.toThrow('another video');
    expect(changed.stopped).toHaveLength(1);
  });

  it('asks again from where its host stopped, and says it failed when it goes on stopping', async () => {
    const bytes = file();
    const { answer } = github(bytes);
    let stops = 2;
    const { loader, asked, stopped } = videos(
      (url, sent) => {
        const said = answer(url, sent);
        if (!sent.range?.startsWith('bytes=1') || stops-- <= 0) return said;
        const [first = 0] = readRange(sent.range, bytes.length) ?? [];
        // Ten bytes of what it said it would send, then nothing.
        return new Response(bytes.slice(first, first + 10), said);
      },
      { limits: { waits: [1, 1] } },
    );
    expect(await all((await loader.open(video(), 'bytes=100-')).body)).toEqual(bytes.slice(100));
    expect(asked(3)).toEqual([
      `${STORED}1 bytes=100-949`,
      `${STORED}1 bytes=110-949`,
      `${STORED}1 bytes=120-949`,
    ]);
    const down = videos(() => Promise.reject(new TypeError(`refused ${TOKEN}`)), {
      limits: { waits: [1, 1] },
    });
    expect(await refusal(down.loader.open(video()))).toBe('github.com couldn’t be reached');
    expect(stopped).toEqual([]);
  });

  it('gives up on a host that sends nothing for a while, and never waits on one while it’s paused', async () => {
    expect(VIDEO_LIMITS).toMatchObject({ patience: 15_000, idle: 3_000 });
    const silent = videos(
      (url) => (url === LASTING ? found(`${STORED}1`) : new Promise(() => {})),
      {
        limits: { patience: 10 },
      },
    );
    expect(await refusal(silent.loader.open(video()))).toBe(
      `${ATTACHMENT_STORE} sent nothing for 0.01 s`,
    );
    await expect.poll(() => silent.sent.slice(-2).every(({ signal }) => signal.aborted)).toBe(true);
    // One that's not read from for a while holds no connection.
    const { answer } = github();
    const paused = videos(answer, { limits: { idle: 5, patience: 10 } });
    const reader = (await paused.loader.open(video(), 'bytes=100-')).body.getReader();
    await reader.read();
    await expect.poll(() => paused.sent.at(-1)?.signal.aborted).toBe(true);
    expect(paused.stopped).toEqual([]);
    // Nor does one the player let go of.
    const left = videos(answer);
    const { body } = await left.loader.open(video(), 'bytes=100-');
    const leaving = body.getReader();
    await leaving.read();
    await leaving.cancel();
    expect(left.sent.at(-1)?.signal.aborted).toBe(true);
  });

  it('keeps at most its limit of starts and ends, dropping the one served longest ago', async () => {
    const { loader, asked } = videos((_url, { range }) => part(file(), range), {
      limits: { kept: 300 },
    });
    await loader.open(video(numbered(1)));
    await loader.open(video(numbered(2)));
    await loader.open(video(numbered(1)));
    await loader.open(video(numbered(3)));
    const before = asked().length;
    await loader.open(video(numbered(1)));
    expect(asked(before)).toEqual([]);
    await loader.open(video(numbered(2)));
    expect(asked(before)).toHaveLength(2);
  });
});

describe('readRange', () => {
  it('reads the one part a player asks for, and nothing else', () => {
    expect(readRange('bytes=0-', 10)).toEqual([0, 9]);
    expect(readRange('bytes=2-5', 10)).toEqual([2, 5]);
    expect(readRange('bytes=2-50', 10)).toEqual([2, 9]);
    expect(readRange('bytes=-3', 10)).toEqual([7, 9]);
    expect(readRange('bytes=-30', 10)).toEqual([0, 9]);
    for (const range of [
      'bytes=10-',
      'bytes=5-2',
      'bytes=-',
      'bytes=0-1,3-4',
      'items=0-1',
      '',
      'bytes=-0',
    ]) {
      expect(readRange(range, 10)).toBeUndefined();
    }
  });
});
