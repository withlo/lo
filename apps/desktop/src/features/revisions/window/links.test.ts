// GitHub's links to a file, whatever its path holds. Which page has a line on screen is tested with the
// keys that link to it, in `links.test.ts` beside the features.

import { describe, expect, it } from 'vitest';

import { fileLink, linkOn } from './links.ts';

const HEAD = 'a'.repeat(40);

describe('a file’s page on GitHub', () => {
  const pull = { owner: 'rozed-dev', repo: 'e2e', number: 78 };

  it('is at a commit, at a line if given, with each byte an address can’t hold escaped', () => {
    expect(fileLink(pull, HEAD, { text: 'README.md' })).toBe(
      `https://github.com/rozed-dev/e2e/blob/${HEAD}/README.md`,
    );
    expect(fileLink(pull, HEAD, { text: 'docs/a b#c.md' }, 12)).toBe(
      `https://github.com/rozed-dev/e2e/blob/${HEAD}/docs/a%20b%23c.md#L12`,
    );
    // A path that isn't UTF-8, by its bytes.
    expect(fileLink(pull, HEAD, { text: 'd�/caf�.txt', hex: '64e92f636166e92e747874' })).toBe(
      `https://github.com/rozed-dev/e2e/blob/${HEAD}/d%E9/caf%E9.txt`,
    );
  });

  it('is the changes as a whole for a path that isn’t UTF-8, which GitHub finds none by there', async () => {
    const file = {
      path: { text: 'caf�', hex: '636166e9' },
      previous: null,
      change: 'modified',
    } as const;
    const link = linkOn({ kind: 'changes', range: '' }, pull, file, { side: 'new', line: 2 });
    expect(await link).toBe('https://github.com/rozed-dev/e2e/pull/78/files');
  });
});
