import { describe, expect, it } from 'vitest';

import { explain } from '../../../window/explain.ts';
import type { Blocked } from '../contract.ts';
import { blockedWords, wayLabel, webWords } from './words.ts';

const pull = { owner: 'rozed-dev', repo: 'e2e', number: 9999 };

/** What the button for `why` says, if it has one. */
function label(why: Blocked): string | undefined {
  const { way } = blockedWords(why, pull);
  return way && wayLabel(way);
}

/** A pull request its organization hasn't approved Lo for, or as `more` says. */
function refused(more: Partial<Extract<Blocked, { kind: 'refused' }>>): Blocked {
  return {
    kind: 'refused',
    cause: { kind: 'unapproved', org: 'rozed-dev' },
    links: [],
    openAnyway: false,
    ...more,
  };
}

describe('blockedWords', () => {
  it('says when GitHub’s rate limit resets, with nothing to press, however it stopped the box', () => {
    const resets = new Date(2026, 10, 22, 14, 5).getTime();
    const cause = { kind: 'rateLimit', resets } as const;
    const reason = explain(cause);
    expect(reason).toMatch(/^GitHub’s rate limit resets at /);
    expect(blockedWords({ kind: 'refused', cause, links: [], openAnyway: true }, pull)).toEqual({
      title: 'Can’t open rozed-dev/e2e#9999',
      reason,
      way: undefined,
    });
    expect(blockedWords({ kind: 'unchecked', cause }, pull)).toEqual({
      title: 'Couldn’t check rozed-dev/e2e#9999',
      reason,
      way: undefined,
    });
    // Any other cause GitHub didn't answer for leaves opening anyway.
    expect(blockedWords({ kind: 'unchecked', cause: { kind: 'github' } }, pull).way).toEqual({
      kind: 'openAnyway',
    });
  });

  it('names a pull request a repository doesn’t have by its number alone', () => {
    expect(blockedWords({ kind: 'missing' }, pull)).toEqual({
      title: 'Can’t open rozed-dev/e2e#9999',
      reason: 'rozed-dev/e2e has no #9999.',
      way: undefined,
    });
  });

  it('has the way on for each reason, as its button names it', () => {
    const ask = { label: 'Request approval on GitHub', url: 'https://github.com/settings' };
    expect(label(refused({ links: [ask], openAnyway: true }))).toBe('Request approval on GitHub');
    expect(label(refused({ openAnyway: true }))).toBe('Open anyway');
    expect(label(refused({ cause: { kind: 'signedOut', login: 'rozed-bot' } }))).toBe(
      'Sign in again',
    );
    expect(label(refused({ cause: { kind: 'unreadable', login: 'rozed-bot' } }))).toBe('Try again');
    expect(label(refused({}))).toBeUndefined();
    expect(label({ kind: 'hidden', signedIn: false })).toBe('Sign in with GitHub…');
    // With an account that can't see it, the way is another account.
    expect(label({ kind: 'hidden', signedIn: true })).toBe('Add account…');
  });
});

describe('a link that isn’t a pull request’s', () => {
  it('goes to GitHub or the browser, or is only copied when it isn’t secure', () => {
    const web = { github: true, page: 'issue', secure: true } as const;
    expect(webWords(web)).toMatchObject({
      title: 'This link is to an issue',
      action: 'Open on GitHub',
    });
    expect(webWords({ ...web, github: false, page: null }).action).toBe('Open in browser');
    expect(webWords({ ...web, secure: false }).action).toBe('Copy link');
  });
});
