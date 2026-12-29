import { describe, expect, it } from 'vitest';

import { explain } from '../../../window/explain.ts';
import type { Blocked } from '../contract.ts';
import { blockedLine, blockedWords, wayLabel, webWords } from './words.ts';

const pull = { owner: 'rozed-dev', repo: 'e2e', number: 9999 };

/** What the rows that help with `why` say. */
function labels(why: Blocked): string[] {
  return blockedWords(why, pull).ways.map(wayLabel);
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
      ways: [],
    });
    expect(blockedWords({ kind: 'unchecked', cause }, pull)).toEqual({
      title: 'Couldn’t check rozed-dev/e2e#9999',
      reason,
      ways: [],
    });
    // Any other cause GitHub didn't answer for leaves opening anyway.
    expect(labels({ kind: 'unchecked', cause: { kind: 'github' } })).toEqual(['Open anyway']);
  });

  it('names a pull request a repository doesn’t have by its number alone', () => {
    expect(blockedWords({ kind: 'missing' }, pull)).toEqual({
      title: 'Can’t open rozed-dev/e2e#9999',
      reason: 'rozed-dev/e2e has no #9999.',
      ways: [],
    });
  });

  it('says an issue’s number is one', () => {
    expect(blockedLine({ kind: 'issue' }, 'e2e', 9999)).toBe('e2e #9999 is an issue');
    expect(blockedWords({ kind: 'issue' }, pull).title).toBe('rozed-dev/e2e#9999 is an issue');
  });

  it('has the ways on for each reason, as their rows name them', () => {
    const ask = { label: 'Request approval on GitHub', url: 'https://github.com/settings' };
    const signedOut = { kind: 'signedOut', login: 'rozed-bot' } as const;
    const unreadable = { kind: 'unreadable', login: 'rozed-bot' } as const;
    expect(labels(refused({ links: [ask], openAnyway: true }))).toEqual([ask.label]);
    expect(labels(refused({ openAnyway: true }))).toEqual(['Open anyway']);
    expect(labels(refused({ cause: signedOut }))).toEqual(['Sign in again']);
    expect(labels(refused({ cause: unreadable }))).toEqual(['Try again']);
    expect(labels(refused({}))).toEqual([]);
    const page = 'Open on GitHub';
    expect(labels({ kind: 'hidden', signedIn: false })).toEqual(['Sign in with GitHub…', page]);
    // With an account that can't see it, the way is another account.
    expect(labels({ kind: 'hidden', signedIn: true })).toEqual(['Add account…', page]);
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
