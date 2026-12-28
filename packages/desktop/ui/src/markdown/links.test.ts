import { describe, expect, it } from 'vitest';

import { fileTip, goingTo, linkTip } from './links.ts';

/** What following a link to `url` does, in a line. */
function does(url: string): string {
  const going = goingTo(url);
  if (!going) return 'nothing';
  // What follows it decides again from the address it's given.
  expect(goingTo(going.url)).toEqual(going);
  return `${going.kind} ${going.url}`;
}

describe('goingTo', () => {
  it('opens a page on a public name, a plain http:// one over https', () => {
    for (const [url, opened] of [
      ['https://example.com/a', 'https://example.com/a'],
      ['https://localhost:3000/', 'https://localhost:3000/'],
      ['http://www.example.com/a?b=http://c#d', 'https://www.example.com/a?b=http://c#d'],
      ['HTTP://Example.COM:80/A', 'https://example.com/A'],
      ['http://example.com./', 'https://example.com./'],
      ['http://bücher.example.com/', 'https://xn--bcher-kva.example.com/'],
    ] as const) {
      expect(does(url)).toBe(`opens ${opened}`);
    }
  });

  it('copies any other http:// address, however it’s written', () => {
    for (const [url, copied] of [
      ['http://localhost:3000', 'http://localhost:3000'],
      ['http://localhost./a/', 'http://localhost./a/'],
      ['http://app.localhost/', 'http://app.localhost'],
      ['http://wiki.corp/x?y#z', 'http://wiki.corp/x?y#z'],
      ['http://printer.LOCAL/', 'http://printer.local'],
      ['http://router/', 'http://router'],
      ['http://localhost/@example.com', 'http://localhost/@example.com'],
      ['http://example.com:8080/', 'http://example.com:8080'],
      ['http://example.com:443/', 'http://example.com:443'],
      ['http://example.com../', 'http://example.com..'],
      ['http://192.168.0.1/admin', 'http://192.168.0.1/admin'],
      ['http://2130706433/', 'http://127.0.0.1'],
      ['http://0x7f.1/', 'http://127.0.0.1'],
      ['http://017700000001/', 'http://127.0.0.1'],
      ['http://1.1.1.1./', 'http://1.1.1.1'],
      ['http://[::1]/', 'http://[::1]'],
      ['http://[::ffff:8.8.8.8]/', 'http://[::ffff:808:808]'],
    ] as const) {
      expect(does(url)).toBe(`copies ${copied}`);
    }
  });

  it('leads nowhere from what isn’t a web page’s address, or hides whose it is', () => {
    for (const url of [
      'http://github.com@example.com/',
      'http://user:secret@localhost/',
      'http://foo.0x7f/',
      'http://',
      'mailto:octocat@github.com',
      'javascript:alert(1)',
      'example.com/a',
    ]) {
      expect(does(url)).toBe('nothing');
    }
  });
});

/** What the tooltip of a link to `url` that shows `words` says. */
const tip = (url: string, words?: string) => linkTip(goingTo(url)!, words);

describe('linkTip', () => {
  it('says the address a link opens, or copies', () => {
    expect(tip('https://example.com/a', 'the docs')).toBe('https://example.com/a');
    expect(tip('https://example.com/a')).toBe('https://example.com/a');
    expect(tip('http://localhost:3000/', 'http://localhost:3000')).toBe(
      'Copies http://localhost:3000',
    );
  });

  it('says nothing where the words are that address, but all it can where they only look it', () => {
    for (const words of ['https://example.com/', 'https://example.com', 'example.com']) {
      expect(tip('https://example.com/', words)).toBeUndefined();
    }
    // GitHub writes `http://` for an address with nothing before it.
    expect(tip('http://www.example.com/a', 'www.example.com/a')).toBeUndefined();
    expect(tip('http://example.com/a', 'http://example.com/a')).toBe('https://example.com/a');
    // A Cyrillic letter, and a name that isn't the one it goes to.
    expect(tip('https://gіthub.com/', 'https://gіthub.com/')).toMatch(/^https:\/\/xn--/);
    expect(tip('https://example.com/a', 'https://github.com/a')).toBe('https://example.com/a');
  });

  it('shows a file’s whole path at a short commit, for a link by its name, which can be cut', () => {
    const path = `packages/${'folder/'.repeat(12)}render.tsx#L7-L9`;
    const of = (commit: string) => `https://github.com/rozed-dev/e2e/blob/${commit}/${path}`;
    expect(fileTip(goingTo(of('0123abc'.padEnd(40, 'd')))!)).toBe(of('0123abc'));
  });

  it('shows a host whole, however long, and cuts only what’s after it', () => {
    const host = `https://github.com.${'login.'.repeat(30)}example.com`;
    expect(tip(`${host}/${'a'.repeat(200)}`)).toBe(`${host}/${'a'.repeat(59)}…`);
    expect(tip(`${host}/${'a'.repeat(59)}`)).toBe(`${host}/${'a'.repeat(59)}`);
  });
});
