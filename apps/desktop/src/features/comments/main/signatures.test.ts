import { describe, expect, it } from 'vitest';

import { holdsSigned, READ_WAIT, SIGNED_FOR, SIGNED_KEPT, Signatures } from './signatures.ts';

const UUID = '08c730b3-f0b0-4c7d-93a2-95f8d167d0d9';
const LASTING = `https://github.com/user-attachments/assets/${UUID}`;
const signedAt = (jwt: string, uuid = UUID) =>
  `https://private-user-images.githubusercontent.com/353226052/761278237-${uuid}.png?jwt=${jwt}`;

/** One whose signature says when it lapses, in seconds. */
const lapsing = (exp: number) =>
  signedAt(`a.${Buffer.from(JSON.stringify({ iss: 'github.com', exp })).toString('base64url')}.c`);

/** The UUID of attachment `at`, of many. */
const numbered = (at: number) => `08c730b3-f0b0-4c7d-93a2-${String(at).padStart(12, '0')}`;

/** A post's HTML that shows an image and a video at `address`. */
const shown = (address: string) =>
  `<p><a href="${address}"><img src="${address}" alt="shot"></a></p><video src="${address}"></video>`;

/** A picture for each theme and a video, at `one` and `two`, in every attribute that says where. */
const placed = (one: string, two: string) =>
  `<picture><source media="(prefers-color-scheme: dark)" srcset="${one} 1x, ${two} 2x"><img alt="a > b" SRC='${one}'></picture><video src="${two}" data-canonical-src="${two}"></video>`;

/** Reads a post again that's gone. */
const gone = () => Promise.resolve(undefined);

/** Signatures on a clock the test moves. */
function signatures() {
  let now = 1_000;
  const kept = new Signatures(() => now);
  const take = (login: string, html: string) => kept.take(login, html, gone);
  return { kept, take, pass: (ms: number) => (now += ms) };
}

describe('holdsSigned', () => {
  it('finds an address GitHub signed wherever a post’s HTML has one, and no other address', () => {
    const signed = signedAt('a.b.c');
    const signing = [
      shown(signed),
      `<p>From ${signed}, copied</p>`,
      `<img alt="${signed}" src="${LASTING}">`,
      `<a title='${signed.replace('?', '?x=1&amp;')}'>x</a>`,
      '<img src="https://raw.githubusercontent.com/rozed-dev/e2e/main/a.png?token=ABC">',
      '<p>https://github-production-user-asset-6210df.s3.amazonaws.com/1/a.png?X-Amz-Date=1&amp;X-Amz-Signature=ab</p>',
    ];
    expect(signing.filter((html) => !holdsSigned(html))).toEqual([]);
    const others = [
      shown(LASTING),
      '<p>Pass <code>?token=abc</code> to https://github.com/rozed-dev/e2e</p>',
      '<a href="https://example.com/?token=abc">example</a>',
      '<a href="https://github.com/rozed-dev/e2e?tab=token">e2e</a>',
    ];
    expect(others.filter((html) => holdsSigned(html))).toEqual([]);
  });
});

describe('Signatures', () => {
  it('puts each attachment’s lasting address in a post’s HTML, and keeps the signed one', () => {
    const { kept, take } = signatures();
    const first = take('octocat', shown(signedAt('a.b.c')));
    expect(first).toBe(shown(LASTING));
    // Read again, signed anew, it's the same HTML.
    expect(take('octocat', shown(signedAt('d.e.f')))).toBe(first);
    expect(kept.find('Octocat', LASTING)?.href).toBe(signedAt('d.e.f'));
  });

  it('reads an address’s & as an attribute writes it, in each attribute that says where something is', () => {
    const { kept, take } = signatures();
    take('octocat', `<img src="${signedAt('a.b.c')}&amp;x=1">`);
    expect(kept.find('octocat', LASTING)?.href).toBe(`${signedAt('a.b.c')}&x=1`);
    const other = LASTING.replace(UUID, numbered(1));
    expect(take('octocat', placed(signedAt('a.b.c'), signedAt('d.e.f', numbered(1))))).toBe(
      placed(LASTING, other),
    );
  });

  it('leaves the words of a post, wherever they are, and other addresses', () => {
    const { kept, take } = signatures();
    const html = [
      `<p>${signedAt('a.b.c')}</p>`,
      // GitHub leaves `"` as it is in text.
      `<pre><code>&lt;img src="${signedAt('a.b.c')}"&gt;</code></pre>`,
      `<img alt="${signedAt('a.b.c')}" title='src="${signedAt('a.b.c')}"' src="a.png">`,
      '<img src="https://camo.githubusercontent.com/abc/def">',
      `<a href="https://example.com/?url=${signedAt('a.b.c')}">a</a>`,
      `<a href="https://example.com/?u=1,${signedAt('a.b.c')}">a</a>`,
      `<img src="https://private-user-images.githubusercontent.com.example.com/1/2-${UUID}.png?jwt=x">`,
    ].join('');
    expect(take('octocat', html)).toBe(html);
    expect(kept.find('octocat', LASTING)).toBeUndefined();
  });

  it('never gives a signature away, whatever GitHub calls the file', () => {
    const { kept, take } = signatures();
    const named = signedAt('a.b.c').replace('.png', '.PNG');
    expect(take('octocat', shown(named))).toBe(shown(LASTING));
    // One at an address that doesn't say where it stays goes by that, less its signature.
    const bare = 'https://private-user-images.githubusercontent.com/new/&amp;/a.png';
    const strange = `${bare}?jwt=a.b.c`;
    expect(take('octocat', shown(strange))).toBe(shown(bare));
    expect(kept.find('octocat', bare.replace('&amp;', '&'))?.href).toBe(
      strange.replace('&amp;', '&'),
    );
    // Nor one too long to keep.
    const long = signedAt('a'.repeat(5_000), numbered(2));
    expect(take('octocat', shown(long))).not.toContain('jwt');
    expect(kept.find('octocat', LASTING.replace(UUID, numbered(2)))).toBeUndefined();
  });

  it('has a signed address for the account that read it alone, while it’s good, until it’s dropped', () => {
    const { kept, take, pass } = signatures();
    const read = () => take('octocat', `<img src="${signedAt('a.b.c')}">`);
    read();
    expect(kept.find('hubot', LASTING)).toBeUndefined();
    pass(SIGNED_FOR - 1);
    const signed = kept.find('octocat', LASTING);
    expect(signed).toBeDefined();
    pass(1);
    expect(kept.find('octocat', LASTING)).toBeUndefined();
    read();
    // One dropped after a newer came leaves the newer.
    kept.drop('octocat', LASTING, signed!);
    const newer = kept.find('octocat', LASTING);
    expect(newer).toBeDefined();
    kept.drop('octocat', LASTING, newer!);
    expect(kept.find('octocat', LASTING)).toBeUndefined();
  });

  it('keeps the one GitHub signed last, so one copied from another post never takes its place', () => {
    const { kept, take, pass } = signatures();
    const [copied, good, next] = [lapsing(1_000), lapsing(1_300), lapsing(1_600)];
    const found = () => kept.find('octocat', LASTING)?.href;
    // Whatever the computer's clock says, which may be far ahead of GitHub's.
    pass(1_000_000_000);
    take('octocat', shown(copied));
    expect(found()).toBe(copied);
    take('octocat', shown(good));
    expect(take('octocat', shown(copied))).toBe(shown(LASTING));
    expect(found()).toBe(good);
    take('octocat', shown(next));
    expect(found()).toBe(next);
    // Once it hasn't opened its attachment, any other may.
    kept.drop('octocat', LASTING, kept.find('octocat', LASTING)!);
    take('octocat', shown(good));
    expect(found()).toBe(good);
  });

  it('keeps a real one over one that claims to last for days, whichever was read first', () => {
    const forged = shown(lapsing(9_999_999_999));
    for (const posts of [
      [forged, shown(lapsing(300))],
      [shown(lapsing(300)), forged],
    ]) {
      const { kept, take } = signatures();
      for (const post of posts) expect(take('octocat', post)).toBe(shown(LASTING));
      expect(kept.find('octocat', LASTING)?.href).toBe(lapsing(300));
    }
    // Where the computer's clock is days behind, they're all the same to it, and GitHub's says.
    const { kept, take } = signatures();
    const [older, newer] = [lapsing(1_000_000), lapsing(1_000_300)];
    take('octocat', shown(newer));
    take('octocat', shown(older));
    expect(kept.find('octocat', LASTING)?.href).toBe(newer);
  });

  it('keeps the newest, so many at most', () => {
    const { kept, take } = signatures();
    for (let at = 0; at <= SIGNED_KEPT; at++) {
      take('octocat', `<img src="${signedAt('a.b.c', numbered(at))}">`);
    }
    const found = (at: number) =>
      kept.find('octocat', `https://github.com/user-attachments/assets/${numbered(at)}`);
    expect(found(0)).toBeUndefined();
    expect(found(1)).toBeDefined();
    expect(found(SIGNED_KEPT)).toBeDefined();
  });

  it('reads a post again for a new signature, once its own have lapsed', async () => {
    const { kept, pass } = signatures();
    const other = LASTING.replace(UUID, numbered(1));
    const both = (jwt: string) =>
      `<img src="${signedAt(jwt)}"><img src="${signedAt(jwt, numbered(1))}">`;
    let reads = 0;
    let html = Promise.resolve<string | undefined>(undefined);
    const again = () => {
      reads += 1;
      return html;
    };
    kept.take('octocat', both('a.b.c'), again);
    kept.drop('octocat', LASTING, kept.find('octocat', LASTING)!);
    // GitHub wouldn't sign another yet, nor for an account that read none.
    expect(await kept.renew('octocat', LASTING)).toBeUndefined();
    pass(SIGNED_FOR);
    expect(await kept.renew('hubot', LASTING)).toBeUndefined();
    expect(reads).toBe(0);
    // One that fails is read again only after a wait, and one serves every attachment in the post.
    html = Promise.reject(new Error('offline'));
    expect(await kept.renew('octocat', LASTING)).toBeUndefined();
    expect(await kept.renew('octocat', other)).toBeUndefined();
    expect(reads).toBe(1);
    pass(READ_WAIT);
    html = Promise.resolve(`<img src="${signedAt('d.e.f')}">`);
    const [renewed, removed] = await Promise.all([
      kept.renew('octocat', LASTING),
      kept.renew('octocat', other),
    ]);
    expect(renewed?.href).toBe(signedAt('d.e.f'));
    expect(removed).toBeUndefined();
    expect(reads).toBe(2);
    // The one it still has lapses again; the one it hasn't isn't looked for anymore.
    pass(SIGNED_FOR);
    expect((await kept.renew('octocat', LASTING))?.href).toBe(signedAt('d.e.f'));
    expect(await kept.renew('octocat', other)).toBeUndefined();
    expect(reads).toBe(3);
  });
});
