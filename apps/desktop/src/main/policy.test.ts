import { describe, expect, it } from 'vitest';

import {
  contentSecurityPolicy,
  deadProxy,
  isAllowedNavigation,
  isAllowedPermission,
  isAllowedRequest,
  isAppPage,
  newNonce,
} from './policy.ts';

const dev = new URL('http://localhost:5173');

describe('contentSecurityPolicy', () => {
  it("allows only Lo's own files, and images and videos main serves, with no inline code but style elements with the nonce", () => {
    expect(contentSecurityPolicy('bm9uY2U=')).toBe(
      "default-src 'none'; script-src 'self'; style-src 'self' 'nonce-bm9uY2U='; " +
        "img-src 'self' lo-image:; media-src lo-media:; font-src 'self'; connect-src 'self'; " +
        "object-src 'none'; " +
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
  });

  it('lets nothing load by an address but its own files, and images and videos from main: no blob:, data: or other scheme', () => {
    // Overviews' figures are drawn from their bytes, on canvases and as SVG elements, so they
    // need no source of their own.
    const policy = contentSecurityPolicy('bm9uY2U=');
    const sources = policy.split('; ').flatMap((directive) =>
      directive
        .split(' ')
        .slice(1)
        .map((source) => [directive, source]),
    );
    expect(
      sources.filter(
        ([, source]) => !["'self'", "'none'", "'nonce-bm9uY2U='"].includes(source ?? ''),
      ),
    ).toEqual([
      ["img-src 'self' lo-image:", 'lo-image:'],
      ['media-src lo-media:', 'lo-media:'],
    ]);
    expect(policy).not.toMatch(/blob:|data:|filesystem:|lo-app:|https?:|\*/);
  });

  it("loosens only what Vite's dev server needs, with no nonce to turn inline styles off", () => {
    const policy = contentSecurityPolicy('bm9uY2U=', dev);
    expect(policy).toContain("script-src 'self' 'unsafe-inline';");
    expect(policy).toContain("style-src 'self' 'unsafe-inline';");
    expect(policy).toContain("connect-src 'self' ws://localhost:5173;");
    expect(policy).toContain("default-src 'none';");
    expect(policy).toContain("img-src 'self' lo-image:;");
    expect(policy).not.toContain('nonce');
  });
});

describe('newNonce', () => {
  it('is 18 random bytes in base64, new each time', () => {
    const nonces = Array.from({ length: 100 }, () => newNonce());
    for (const nonce of nonces) {
      expect(nonce).toMatch(/^[A-Za-z0-9+/]{24}$/);
      expect(Buffer.from(nonce, 'base64')).toHaveLength(18);
    }
    expect(new Set(nonces).size).toBe(nonces.length);
  });
});

describe('isAllowedRequest', () => {
  it("allows Lo's own files", () => {
    expect(isAllowedRequest('lo-app://app/index.html')).toBe(true);
    expect(isAllowedRequest('lo-app://app/assets/index.js')).toBe(true);
  });

  it.each([
    'lo-app://elsewhere/index.html',
    'https://example.com/',
    'http://localhost:5173/',
    'file:///etc/hosts',
    'wss://example.com/',
    'not a url',
  ])('refuses %s', (address) => {
    expect(isAllowedRequest(address)).toBe(false);
  });

  it('allows an image main serves, as an image only', () => {
    const view = '5b2a0f6e-0d4c-4d8e-9f3c-1d2e3f4a5b6c';
    const attachment = encodeURIComponent('https://github.com/user-attachments/assets/a1');
    for (const address of [
      'lo-image://avatar/octocat?s=56',
      `lo-image://post/${view}/${attachment}`,
    ]) {
      expect(isAllowedRequest(address, undefined, 'image')).toBe(true);
      expect(isAllowedRequest(address, dev, 'image')).toBe(true);
      for (const kind of ['xhr', 'mainFrame', 'subFrame', 'script', 'media', 'other', undefined]) {
        expect(isAllowedRequest(address, undefined, kind)).toBe(false);
      }
    }
  });

  it.each([
    'lo-image://elsewhere/octocat?s=56',
    'lo-image://avatar/octocat',
    'lo-image://avatar/dependabot%5Bbot%5D?s=56',
    `lo-image://post/tab/${encodeURIComponent('https://example.com/a.png')}`,
    `lo-image://post/tab/${encodeURIComponent('http://camo.githubusercontent.com/a')}`,
    'lo-image:avatar',
    'https://avatars.githubusercontent.com/octocat?s=56',
    'https://camo.githubusercontent.com/a',
  ])('refuses %s, even as an image', (address) => {
    expect(isAllowedRequest(address, undefined, 'image')).toBe(false);
  });

  it('allows a video main serves, as a video only', () => {
    const attachment =
      'https://github.com/user-attachments/assets/10f5a79c-9ad3-477f-8012-74f2521d8193';
    const address = `lo-media://post/tab/${encodeURIComponent(attachment)}`;
    expect(isAllowedRequest(address, undefined, 'media')).toBe(true);
    for (const kind of ['image', 'xhr', 'mainFrame', 'subFrame', 'script', 'other', undefined]) {
      expect(isAllowedRequest(address, undefined, kind)).toBe(false);
    }
    // Neither scheme stands in for the other.
    const picture = `lo-image://post/tab/${encodeURIComponent(attachment)}`;
    expect(isAllowedRequest(picture, undefined, 'media')).toBe(false);
  });

  it.each([
    `lo-media://elsewhere/tab/a`,
    `lo-media://post/tab/${encodeURIComponent('https://example.com/a.mp4')}`,
    `lo-media://post/tab/${encodeURIComponent('https://camo.githubusercontent.com/a')}`,
    `lo-media://post/tab/${encodeURIComponent('https://github.com/user-attachments/assets/..%2Fa')}`,
    'https://user-images.githubusercontent.com/1/2-a.mp4',
    'blob:lo-app://app/a',
  ])('refuses %s, even as a video', (address) => {
    expect(isAllowedRequest(address, undefined, 'media')).toBe(false);
  });

  it('allows the dev server and its WebSocket under electron-vite dev only', () => {
    expect(isAllowedRequest('http://localhost:5173/src/index.tsx', dev)).toBe(true);
    expect(isAllowedRequest('ws://localhost:5173/', dev)).toBe(true);
    expect(isAllowedRequest('http://localhost:5174/', dev)).toBe(false);
    expect(isAllowedRequest('https://example.com/', dev)).toBe(false);
  });
});

describe('isAllowedPermission', () => {
  const page = 'lo-app://app/index.html';

  it("allows Lo's own page to fill the screen, and nothing else", () => {
    expect(isAllowedPermission('fullscreen', page, true)).toBe(true);
    for (const permission of [
      'automatic-fullscreen',
      'media',
      'display-capture',
      'clipboard-read',
      'clipboard-sanitized-write',
      'notifications',
      'openExternal',
      'pointerLock',
      'keyboardLock',
      'unknown',
    ]) {
      expect(isAllowedPermission(permission, page, true)).toBe(false);
    }
  });

  it('allows no other page to, nor a frame in Lo’s', () => {
    expect(isAllowedPermission('fullscreen', page, false)).toBe(false);
    for (const address of ['https://example.com/', 'lo-media://post/a/b', 'lo-app://other/', '']) {
      expect(isAllowedPermission('fullscreen', address, true)).toBe(false);
    }
    expect(isAllowedPermission('fullscreen', 'http://localhost:5173/', true)).toBe(false);
    expect(isAllowedPermission('fullscreen', 'http://localhost:5173/', true, dev)).toBe(true);
  });
});

describe('isAllowedNavigation', () => {
  it.each([
    'https://example.com/',
    'lo-app://app/index.html',
    'lo-image://avatar/octocat?s=56',
    'file:///',
  ])('refuses %s', (address) => {
    expect(isAllowedNavigation(address)).toBe(false);
  });

  it("allows the dev server's own pages under electron-vite dev", () => {
    expect(isAllowedNavigation('http://localhost:5173/', dev)).toBe(true);
    expect(isAllowedNavigation('https://example.com/', dev)).toBe(false);
  });
});

describe('deadProxy', () => {
  it('sends everything to a port nothing can listen on, this machine included', () => {
    expect(deadProxy()).toEqual({ proxyRules: '127.0.0.1:0', proxyBypassRules: '<-loopback>' });
  });

  it('lets the dev server through under electron-vite dev', () => {
    expect(deadProxy(dev).proxyBypassRules).toBe('<-loopback>;localhost:5173');
  });
});

describe('isAppPage', () => {
  it("accepts Lo's own page", () => {
    expect(isAppPage('lo-app://app/index.html')).toBe(true);
  });

  it.each(['lo-app://elsewhere/index.html', 'https://example.com/', 'about:blank', 'file:///', ''])(
    'refuses %s',
    (address) => {
      expect(isAppPage(address)).toBe(false);
    },
  );

  it("accepts the dev server's pages under electron-vite dev only", () => {
    expect(isAppPage('http://localhost:5173/', dev)).toBe(true);
    expect(isAppPage('http://localhost:5173/')).toBe(false);
    expect(isAppPage('http://localhost:5174/', dev)).toBe(false);
  });
});
