import { describe, expect, it } from 'vitest';

import { SIGNED_FOR, SIGNED_KEPT, Signatures } from './signatures.ts';

const UUID = '08c730b3-f0b0-4c7d-93a2-95f8d167d0d9';
const LASTING = `https://github.com/user-attachments/assets/${UUID}`;
const signedAt = (jwt: string, uuid = UUID) =>
  `https://private-user-images.githubusercontent.com/353226052/761278237-${uuid}.png?jwt=${jwt}`;

/** The UUID of attachment `at`, of many. */
const numbered = (at: number) => `08c730b3-f0b0-4c7d-93a2-${String(at).padStart(12, '0')}`;

/** A post's HTML that shows an image and a video at `address`. */
const shown = (address: string) =>
  `<p><a href="${address}"><img src="${address}" alt="shot"></a></p><video src="${address}"></video>`;

/** Signatures on a clock the test moves. */
function signatures() {
  let now = 1_000;
  const kept = new Signatures(() => now);
  return { kept, pass: (ms: number) => (now += ms) };
}

describe('Signatures', () => {
  it('puts each attachment’s lasting address in a post’s HTML, and keeps the signed one', () => {
    const { kept } = signatures();
    const first = kept.take('octocat', shown(signedAt('a.b.c')));
    expect(first).toBe(shown(LASTING));
    // Read again, signed anew, it's the same HTML.
    expect(kept.take('octocat', shown(signedAt('d.e.f')))).toBe(first);
    expect(kept.find('Octocat', LASTING)?.href).toBe(signedAt('d.e.f'));
  });

  it('reads an address’s & as an attribute writes it', () => {
    const { kept } = signatures();
    kept.take('octocat', `<img src="${signedAt('a.b.c')}&amp;x=1">`);
    expect(kept.find('octocat', LASTING)?.href).toBe(`${signedAt('a.b.c')}&x=1`);
  });

  it('leaves the words of a post, other addresses, and those it can’t read', () => {
    const { kept } = signatures();
    const html = [
      `<p>${signedAt('a.b.c')}</p>`,
      '<img src="https://camo.githubusercontent.com/abc/def">',
      '<img src="https://private-user-images.githubusercontent.com/1/2-a.png?jwt=x">',
      `<img src="https://private-user-images.githubusercontent.com.example.com/1/2-${UUID}.png?jwt=x">`,
    ].join('');
    expect(kept.take('octocat', html)).toBe(html);
    expect(kept.find('octocat', LASTING)).toBeUndefined();
  });

  it('has a signed address for the account that read it alone, while it’s good, until it’s dropped', () => {
    const { kept, pass } = signatures();
    const read = () => kept.take('octocat', `<img src="${signedAt('a.b.c')}">`);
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

  it('keeps the newest, so many at most', () => {
    const { kept } = signatures();
    for (let at = 0; at <= SIGNED_KEPT; at++) {
      kept.take('octocat', `<img src="${signedAt('a.b.c', numbered(at))}">`);
    }
    const found = (at: number) =>
      kept.find('octocat', `https://github.com/user-attachments/assets/${numbered(at)}`);
    expect(found(0)).toBeUndefined();
    expect(found(1)).toBeDefined();
    expect(found(SIGNED_KEPT)).toBeDefined();
  });
});
