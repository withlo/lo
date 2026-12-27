import { describe, expect, it } from 'vitest';

import { postVideoAddress, readVideoAddress } from './media.ts';

const UUID = '10f5a79c-9ad3-477f-8012-74f2521d8193';
const ATTACHMENT = `https://github.com/user-attachments/assets/${UUID}`;
const OLD = 'https://user-images.githubusercontent.com/353226052/208657448-a.mov';
const VIEW = '5b2a0f6e-0d4c-4d8e-9f3c-1d2e3f4a5b6c:84';

describe('video addresses', () => {
  it("names a post's video by its view and address, which read back as they were", () => {
    for (const address of [ATTACHMENT, OLD]) {
      const built = postVideoAddress(VIEW, address);
      expect(built).toMatch(/^lo-media:\/\/post\/[^/]+\/[^/?#]+$/);
      expect(readVideoAddress(built ?? '')).toEqual({ view: VIEW, address });
    }
  });

  it('goes by the lasting address of one GitHub signed', () => {
    const signed = `https://private-user-images.githubusercontent.com/353226052/761278237-${UUID}.mp4?jwt=a.b.c`;
    expect(postVideoAddress(VIEW, signed)).toBe(postVideoAddress(VIEW, ATTACHMENT));
  });

  it.each([
    ['another host', 'https://example.com/a.mp4'],
    ['http', ATTACHMENT.replace('https', 'http')],
    ['a user name', ATTACHMENT.replace('https://', 'https://me@')],
    ['GitHub’s image proxy', 'https://camo.githubusercontent.com/a.mp4'],
    ['an image attached before', OLD.replace('.mov', '.png')],
    ['github.com outside attachments', 'https://github.com/rozed-dev/e2e/raw/main/a.mp4'],
    ['something else attached', `${ATTACHMENT}/more`],
    ['a query', `${ATTACHMENT}?a=1`],
    ['data', 'data:video/mp4;base64,AAAA'],
  ])('makes no address for a video at %s, and reads none', (_what, address) => {
    expect(postVideoAddress(VIEW, address)).toBeUndefined();
    const forged = `lo-media://post/${encodeURIComponent(VIEW)}/${encodeURIComponent(address)}`;
    expect(readVideoAddress(forged)).toBeUndefined();
  });

  it('reads only its own form', () => {
    const good = postVideoAddress(VIEW, ATTACHMENT) ?? '';
    for (const address of [
      good.replace('lo-media', 'lo-image'),
      good.replace('//post/', '//avatar/'),
      good.replace('//post/', '//me@post/'),
      good.replace('//post/', '//post:80/'),
      `${good}?a=1`,
      `${good}#a`,
      `${good}/more`,
      good.replace(encodeURIComponent(VIEW), 'a%2Fb'),
      good.replace(encodeURIComponent(VIEW), '%'),
    ]) {
      expect(readVideoAddress(address)).toBeUndefined();
    }
    expect(postVideoAddress('a view', ATTACHMENT)).toBeUndefined();
  });
});
