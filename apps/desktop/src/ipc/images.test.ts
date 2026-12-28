import { describe, expect, it } from 'vitest';

import {
  avatarImageAddress,
  botImageAddress,
  isLogin,
  MAX_AVATAR,
  postImageAddress,
  readImageAddress,
} from './images.ts';

const ATTACHMENT =
  'https://github.com/user-attachments/assets/08c730b3-f0b0-4c7d-93a2-95f8d167d0d9';
const PRIVATE = 'https://private-user-images.githubusercontent.com/1/2-a.png';
const VIEW = '5b2a0f6e-0d4c-4d8e-9f3c-1d2e3f4a5b6c:84';
const SHOWN = { view: VIEW, as: 'octo_corp' };

describe('image addresses', () => {
  it("names a post's image by its view, its address and who sees it, which read back as they were", () => {
    for (const address of [ATTACHMENT, PRIVATE, 'https://camo.githubusercontent.com/a/b#c']) {
      const built = postImageAddress(SHOWN, address);
      expect(built).toMatch(/^lo-image:\/\/post\/[^/]+\/[^/?#]+\?as=octo_corp$/);
      const asked = { kind: 'post', view: VIEW, address: new URL(address).href };
      expect(readImageAddress(built ?? '')).toEqual({ ...asked, as: 'octo_corp' });
      // Seen as nobody, it's at another address.
      const nobodys = postImageAddress({ view: VIEW }, address);
      expect(nobodys).toBe(built?.replace('?as=octo_corp', ''));
      expect(readImageAddress(nobodys ?? '')).toEqual(asked);
    }
    // Never with a signature.
    expect(postImageAddress(SHOWN, `${PRIVATE}?jwt=a.b.c`)).toBe(postImageAddress(SHOWN, PRIVATE));
  });

  it('names an avatar by its login and size, which read back as they were', () => {
    expect(avatarImageAddress('rozed-bot', 56)).toBe('lo-image://avatar/rozed-bot?s=56');
    expect(readImageAddress('lo-image://avatar/rozed-bot?s=56')).toEqual({
      kind: 'avatar',
      login: 'rozed-bot',
      size: 56,
    });
  });

  it.each([
    ['another host', 'https://example.com/a.png'],
    ['http', 'http://camo.githubusercontent.com/a'],
    ['another port', 'https://camo.githubusercontent.com:8443/a'],
    ['a user name', 'https://me@camo.githubusercontent.com/a'],
    ['data', 'data:image/png;base64,iVBORw0KGgo='],
    ['javascript', 'javascript:alert(1)'],
    ['github.com outside attachments', 'https://github.com/rozed-dev/e2e/raw/main/a.png'],
    ['the avatars host', 'https://avatars.githubusercontent.com/u/1'],
    ['the attachment store', 'https://github-production-user-asset-6210df.s3.amazonaws.com/a.png'],
  ])('makes no address for an image on %s, and reads none', (_what, address) => {
    expect(postImageAddress(SHOWN, address)).toBeUndefined();
    const forged = `lo-image://post/${encodeURIComponent(VIEW)}/${encodeURIComponent(address)}`;
    expect(readImageAddress(forged)).toBeUndefined();
  });

  it('takes only a GitHub login, and a size GitHub serves', () => {
    for (const login of ['octocat', 'a', 'Mona-Lisa-1', 'x'.repeat(39)]) {
      expect(isLogin(login)).toBe(true);
    }
    for (const login of [
      '',
      'x'.repeat(40),
      'dependabot[bot]',
      'org/team',
      '../user',
      'a b',
      'é',
    ]) {
      expect(isLogin(login)).toBe(false);
      expect(avatarImageAddress(login, 56)).toBeUndefined();
    }
    for (const size of [0, -1, 1.5, MAX_AVATAR + 1, Number.NaN]) {
      expect(avatarImageAddress('octocat', size)).toBeUndefined();
    }
    expect(avatarImageAddress('octocat', MAX_AVATAR)).toBe(
      `lo-image://avatar/octocat?s=${MAX_AVATAR}`,
    );
  });

  it("names a bot's avatar by its app's slug and size, which read back as they were", () => {
    expect(botImageAddress('cursor', 56)).toBe('lo-image://bot/cursor?s=56');
    // REST's login for the same bot names the same avatar.
    expect(botImageAddress('dependabot[bot]', 40)).toBe('lo-image://bot/dependabot?s=40');
    expect(readImageAddress('lo-image://bot/cursor?s=56')).toEqual({
      kind: 'bot',
      login: 'cursor',
      size: 56,
    });
    for (const login of ['', 'a/b', 'cursor[bot][bot]', '[bot]', 'x'.repeat(40)]) {
      expect(botImageAddress(login, 56)).toBeUndefined();
    }
    expect(botImageAddress('cursor', MAX_AVATAR + 1)).toBeUndefined();
  });

  it("names a bot's avatar anew once its picture has changed, as the same picture", () => {
    expect(botImageAddress('cursor', 56, 0)).toBe('lo-image://bot/cursor?s=56');
    expect(botImageAddress('cursor[bot]', 56, 2)).toBe('lo-image://bot/cursor?s=56&r=2');
    expect(readImageAddress('lo-image://bot/cursor?s=56&r=2')).toEqual({
      kind: 'bot',
      login: 'cursor',
      size: 56,
    });
    for (const changes of [-1, 1.5, Number.NaN]) {
      expect(botImageAddress('cursor', 56, changes)).toBeUndefined();
    }
  });

  it.each([
    'lo-image://bot/cursor%5Bbot%5D?s=56',
    'lo-image://bot/cursor',
    'lo-image://bot/cursor?s=56&v=4',
    'lo-image://bot/cursor?r=2&s=56',
    'lo-image://bot/cursor?s=56&r=0',
    'lo-image://bot/cursor?s=56&r=02',
    'lo-image://bot/cursor?s=56&r=2&r=3',
    'lo-image://bot/cursor?s=56&r=1234567890',
    'lo-image://avatar/octocat?s=56&r=2',
    'lo-image://bot/in/1210556?s=56',
    'lo-image://avatar/dependabot%5Bbot%5D?s=56',
    'lo-image://avatar/..%2Fu%2F1?s=56',
    'lo-image://avatar/octocat/more?s=56',
    'lo-image://avatar/octocat',
    'lo-image://avatar/octocat?s=0',
    'lo-image://avatar/octocat?s=056',
    'lo-image://avatar/octocat?s=461',
    'lo-image://avatar/octocat?s=56&s=40',
    'lo-image://avatar/octocat?s=56&v=4',
    'lo-image://avatar/octocat?s=56#x',
    'lo-image://me@avatar/octocat?s=56',
    'lo-image://avatar:8080/octocat?s=56',
    'lo-image://elsewhere/octocat?s=56',
    `lo-image://post/${encodeURIComponent(VIEW)}`,
    `lo-image://post/${encodeURIComponent(VIEW)}/${encodeURIComponent(ATTACHMENT)}/more`,
    `lo-image://post/${encodeURIComponent(VIEW)}/${encodeURIComponent(ATTACHMENT)}?x=1`,
    `lo-image://post/a%20b/${encodeURIComponent(ATTACHMENT)}`,
    `lo-image://post/${encodeURIComponent(VIEW)}/%E0%A4%A`,
    `lo-app://post/${encodeURIComponent(VIEW)}/${encodeURIComponent(ATTACHMENT)}`,
    'not an address',
  ])('reads nothing from %s', (address) => {
    expect(readImageAddress(address)).toBeUndefined();
  });
});
