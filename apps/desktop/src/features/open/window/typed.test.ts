// What's typed in the open box, read as a pull request, another link or words.

import { describe, expect, it } from 'vitest';

import { readTyped, type RepoName, type Typed } from './typed.ts';

const E2E: RepoName = { owner: 'rozed-dev', repo: 'e2e' };
const FD: RepoName = { owner: 'sharkdp', repo: 'fd' };
const BAT: RepoName = { owner: 'sharkdp', repo: 'bat' };

/** What `text` is, with e2e on screen unless said, and fd and bat opened lately. */
function read(text: string, here: RepoName | undefined = E2E): Typed {
  return readTyped(text, here, [FD, BAT]);
}

/** The pull request `text` names, as `owner/repo#number`. */
function named(text: string, here?: RepoName): string | undefined {
  const typed = readTyped(text, here, [FD, BAT]);
  return typed.kind === 'pull'
    ? `${typed.pull.owner}/${typed.pull.repo}#${typed.pull.number}`
    : undefined;
}

describe('what’s typed in the open box', () => {
  it('is a pull request by its link, in any of its forms', () => {
    for (const link of [
      'https://github.com/rozed-dev/e2e/pull/80',
      ' https://github.com/rozed-dev/e2e/pull/80/files#diff-1 ',
      'github.com/rozed-dev/e2e/pull/80',
      'lo://github.com/rozed-dev/e2e/pull/80',
      'rozed-dev/e2e/pull/80',
      'rozed-dev/e2e#80',
    ]) {
      expect(named(link)).toBe('rozed-dev/e2e#80');
    }
    expect(read('rozed-dev/e2e#80')).toMatchObject({
      link: 'https://github.com/rozed-dev/e2e/pull/80',
      bare: false,
    });
  });

  it('is one of the repository on screen by a number, or of the last one opened with none there', () => {
    expect(named('#80', E2E)).toBe('rozed-dev/e2e#80');
    expect(named('80', E2E)).toBe('rozed-dev/e2e#80');
    expect(named('80')).toBe('sharkdp/fd#80');
    expect(read('80')).toMatchObject({ kind: 'pull', bare: true });
    expect(readTyped('80', undefined, [])).toEqual({ kind: 'words', words: '80' });
  });

  it('is one of a repository known by its name alone', () => {
    expect(named('e2e#80', E2E)).toBe('rozed-dev/e2e#80');
    expect(named('BAT#7', E2E)).toBe('sharkdp/bat#7');
    expect(read('unheard#7')).toEqual({ kind: 'words', words: 'unheard#7' });
  });

  it('is a link main reads when it’s to anything else, and words when it’s neither', () => {
    const issue = 'https://github.com/rozed-dev/e2e/issues/12';
    expect(read(issue)).toEqual({ kind: 'link', link: issue });
    expect(read('http://example.com')).toMatchObject({ kind: 'link' });
    // Without its scheme too, as from an address bar, or as Git writes one.
    for (const link of ['docs.example.com/document/d/1', 'git@github.com:acme/app.git']) {
      expect(read(link)).toEqual({ kind: 'link', link });
    }
    expect(read(' retry backoff ')).toEqual({ kind: 'words', words: 'retry backoff' });
    // Numbers GitHub gives no pull request.
    expect(read('0')).toEqual({ kind: 'words', words: '0' });
    expect(read('   ')).toEqual({ kind: 'empty' });
  });
});
