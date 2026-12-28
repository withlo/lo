import { expect, test } from 'vitest';

import {
  imageAddress,
  imageSize,
  imageSources,
  isImageAddress,
  MAX_IMAGE_SIZE,
  videoAddress,
} from './images.ts';

test("images load only from GitHub's image hosts", () => {
  const kept = [
    'https://camo.githubusercontent.com/4d1c/68747470733a2f2f652e636f6d2f612e706e67',
    'https://private-user-images.githubusercontent.com/1/2-abc.png?jwt=x',
    'https://user-images.githubusercontent.com/1/2-abc.png',
    'https://github.com/user-attachments/assets/cbe34088-7125-49ac-b6ed-ce17762af48a',
    'HTTPS://CAMO.GITHUBUSERCONTENT.COM/a',
  ];
  expect(kept.filter((src) => !isImageAddress(src))).toEqual([]);
  const refused = [
    'https://example.com/a.png',
    'http://camo.githubusercontent.com/a',
    'https://camo.githubusercontent.com:443x/a',
    'https://camo.githubusercontent.com:8443/a',
    'https://camo.githubusercontent.com./a',
    'https://evil.camo.githubusercontent.com/a',
    'https://camo.githubusercontent.com.evil.example/a',
    'https://camo.githubusercontent.com@evil.example/a',
    'https://u:p@camo.githubusercontent.com/a',
    'https://raw.githubusercontent.com/o/r/main/a.png',
    'https://avatars.githubusercontent.com/u/1',
    'https://github.com/o/r/raw/main/a.png',
    'https://github.com/user-attachments/assets/',
    'https://github.com/user-attachments/assetsx/1',
    'https://github.com/user-attachments/assets/../../evil/a.png',
    'https://github.com/user-attachments/assets/%2e%2e/%2e%2e/evil/a.png',
    'data:image/png;base64,iVBORw0KGgo=',
    'data:image/svg+xml;base64,PHN2Zz4=',
    'blob:https://github.com/1',
    'file:///etc/passwd',
    '//camo.githubusercontent.com/a',
    'a.png',
  ];
  expect(refused.filter((src) => isImageAddress(src))).toEqual([]);
});

test('an image address is normalized, and a relative one reads from its page', () => {
  expect(imageAddress('https://github.com/user-attachments/assets/a/../b')).toBe(
    'https://github.com/user-attachments/assets/b',
  );
  expect(imageAddress('//camo.githubusercontent.com/a', 'https://github.com/o/r/pull/1')).toBe(
    'https://camo.githubusercontent.com/a',
  );
  expect(imageAddress('a.png', 'https://github.com/o/r/pull/1')).toBe(undefined);
});

test('an attachment goes by the one address it keeps, whichever of its addresses it was given at', () => {
  const uuid = '10f5a79c-9ad3-477f-8012-74f2521d8193';
  const lasting = `https://github.com/user-attachments/assets/${uuid}`;
  const signed = `https://private-user-images.githubusercontent.com/353226052/761278237-${uuid}.mp4`;
  expect(imageAddress(`${signed}?jwt=a.b.c`)).toBe(lasting);
  expect(imageAddress(signed)).toBe(lasting);
  expect(imageAddress(lasting)).toBe(lasting);
  expect(imageAddress(`https://github.com/o/r.js/assets/353226052/${uuid}`)).toBe(lasting);
  // Its file's name ends in whatever was attached, in capitals or not.
  const named = `https://private-user-images.githubusercontent.com/1/761278237-${uuid}`;
  for (const end of ['.PNG', '.MOV', '.tar.gz', '.x%20y', '']) {
    expect(imageAddress(`${named}${end}?jwt=a.b.c`)).toBe(lasting);
  }
  expect(imageAddress(`${named.replace(uuid, uuid.toUpperCase())}.png?jwt=a.b.c`)).toBe(lasting);
  // One attached before GitHub moved them is where it was, which needs no signature.
  const moved = `https://private-user-images.githubusercontent.com/1/236959102-${uuid}.png?jwt=x`;
  expect(imageAddress(moved)).toBe(lasting);
  const old = `353226052/208657448-${uuid}.MP4`;
  expect(imageAddress(`https://private-user-images.githubusercontent.com/${old}?jwt=a.b.c`)).toBe(
    `https://user-images.githubusercontent.com/${old}`,
  );
  // Only an address that is an attachment's is read as one.
  for (const other of [
    `https://github.com/o/r/assets/x/${uuid}`,
    `https://github.com/o/r/tree/assets/1/${uuid}`,
    `https://github.com/o/r/assets/1/${uuid}/more`,
  ]) {
    expect(imageAddress(other)).toBeUndefined();
  }
  // A signed one that doesn't say where it stays goes without its signature.
  for (const path of ['1/2-abc.png', `new/1/${uuid}`, `1/2-${uuid}/thumb`]) {
    const strange = `https://private-user-images.githubusercontent.com/${path}`;
    expect(imageAddress(`${strange}?jwt=x#y`)).toBe(strange);
    expect(imageAddress(strange)).toBe(strange);
  }
});

test('a video loads only from an address of an attachment that may be one', () => {
  const uuid = '10f5a79c-9ad3-477f-8012-74f2521d8193';
  const lasting = `https://github.com/user-attachments/assets/${uuid}`;
  const old = `https://user-images.githubusercontent.com/1/2-${uuid}`;
  expect(videoAddress(lasting)).toBe(lasting);
  expect(videoAddress(`https://github.com/o/r/assets/1/${uuid}`)).toBe(lasting);
  expect(
    videoAddress(`https://private-user-images.githubusercontent.com/1/761278237-${uuid}.mp4?jwt=x`),
  ).toBe(lasting);
  for (const end of ['.mp4', '.MOV', '.webm']) expect(videoAddress(old + end)).toBe(old + end);
  // One Lo can't tell the lasting address of goes without its signature.
  const strange = 'https://private-user-images.githubusercontent.com/new/a.mp4';
  expect(videoAddress(`${strange}?jwt=x`)).toBe(strange);
  const refused = [
    `${old}.png`,
    `${lasting}/more`,
    `${lasting}?x=1`,
    `${lasting}#t=5`,
    'https://github.com/user-attachments/assets/a',
    'https://camo.githubusercontent.com/a.mp4',
    'https://private-user-images.githubusercontent.com/1/2-a.png?jwt=x',
    // GitHub's name for it, signed, says it's an image.
    `https://private-user-images.githubusercontent.com/1/761278237-${uuid}.png?jwt=x`,
    `http://github.com/user-attachments/assets/${uuid}`,
    'https://example.com/a.mp4',
    'data:video/mp4;base64,AAAA',
  ];
  expect(refused.filter((src) => videoAddress(src) !== undefined)).toEqual([]);
});

test('the host list is fixed', () => {
  expect(Object.isFrozen(imageSources)).toBe(true);
  expect(imageSources.every((source) => Object.isFrozen(source))).toBe(true);
});

test("an image's size reads as a browser reads one, within bounds", () => {
  expect(imageSize('115')).toBe('115');
  expect(imageSize(115)).toBe('115');
  expect(imageSize(' 28px')).toBe('28');
  expect(imageSize('012.50')).toBe('12.5');
  expect(imageSize('50%')).toBe('50%');
  expect(imageSize('100%')).toBe('100%');
  expect(imageSize(String(MAX_IMAGE_SIZE))).toBe(String(MAX_IMAGE_SIZE));
  for (const refused of ['', '0', '0%', '-5', 'wide', 'px20', '101%', '16385', undefined, null]) {
    expect(imageSize(refused)).toBeUndefined();
  }
});
