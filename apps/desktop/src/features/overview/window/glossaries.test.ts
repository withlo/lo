// A repo's glossary's tab in the window: what it lists, by name, the terms ignored in their group,
// as its filter matches them by term, alias or definition, with its counts, and when it lists
// nothing it has; the row the keyboard is on, which stays where a row leaves; moving it; and the
// next term with a suggestion.

import { describe, expect, it } from 'vitest';

import { readTerms } from '../background/index.ts';
import {
  cursorIn,
  failureOf,
  listOf,
  matches,
  nextWithSuggestion,
  reachable,
  stepIn,
} from './glossaries.ts';
import { listable, type Terms } from './terms.ts';

/** A term of `terms.json`, as an agent defined it, with what else `extra` gives it. */
function agents(name: string, definition: string, extra: Record<string, unknown> = {}) {
  return {
    term: name,
    definition,
    written: 'agent',
    by: { login: 'elle-kzn' },
    from: '#80',
    at: '2026-11-11T09:30:00Z',
    ...extra,
  };
}

const SUGGESTION = {
  definition: 'What a tenant may spend.',
  by: { login: 'ravi-k' },
  from: '#90',
  at: '2026-11-20T09:30:00Z',
};

/** `terms.json` of four terms, two locked, one with two suggestions and one with one, read. */
function terms(): Terms {
  const read = readTerms(
    new TextEncoder().encode(
      JSON.stringify({
        format: 1,
        terms: {
          tenant: agents('tenant', 'Who pays.'),
          bucket: agents('bucket', 'The tokens a `tenant` has.', {
            aliases: ['buckets', 'token bucket'],
            locked: { by: { login: 'rozed-bot' }, at: '2026-11-12T09:30:00Z' },
            suggestions: [SUGGESTION, { ...SUGGESTION, from: '#91' }],
          }),
          quota: agents('Quota', 'How much a tenant may use.', {
            locked: { by: { login: 'rozed-bot' }, at: '2026-11-12T09:30:00Z' },
            suggestions: [SUGGESTION],
          }),
          lease: agents('lease', 'A hold on a bucket for a while.'),
        },
      }),
    ),
  );
  if (!read.ok) throw new Error(read.problem.message);
  return {
    format: read.format,
    terms: new Map(read.terms.map((term) => [term.key, term])),
    names: new Map(read.names),
  };
}

const NONE: ReadonlySet<string> = new Set();

describe('what a glossary’s tab lists', () => {
  it('every term by name, with how many there are, how many are locked and their suggestions', () => {
    const list = listOf(terms(), NONE, '');
    expect(list.listed.map((term) => term.name)).toEqual(['bucket', 'lease', 'Quota', 'tenant']);
    expect(list.ignored).toEqual([]);
    expect(list).toMatchObject({ count: 4, locked: 2, suggestions: 3 });
  });

  it('those ignored, by any name they go by, in their group, their suggestions not counted', () => {
    const list = listOf(terms(), new Set(['token bucket']), '');
    expect(list.listed.map((term) => term.name)).toEqual(['lease', 'Quota', 'tenant']);
    expect(list.ignored.map((term) => term.name)).toEqual(['bucket']);
    expect(list).toMatchObject({ count: 4, suggestions: 1 });
  });

  it('filters by term, alias and definition, ignoring case and runs of spaces, the group too', () => {
    const names = (filter: string, ignored = NONE) => {
      const list = listOf(terms(), ignored, filter);
      return [...list.listed, ...list.ignored].map((term) => term.name);
    };
    expect(names('QUOTA')).toEqual(['Quota']);
    expect(names('token   bucket')).toEqual(['bucket']);
    expect(names('tenant')).toEqual(['bucket', 'Quota', 'tenant']);
    expect(names('buket')).toEqual([]);
    expect(names('  ')).toHaveLength(4);
    expect(names('bucket', new Set(['bucket']))).toEqual(['lease', 'bucket']);
    const bucket = terms().terms.get('bucket');
    if (!bucket) throw new Error('No bucket.');
    expect(matches(bucket, 'Buckets')).toBe(true);
  });
});

describe('a copy kept from before', () => {
  it('is listed offline, and not where the last read failed for what the account can read, which says why', () => {
    const read = {
      kind: 'read',
      repository: { owner: 'rozed-dev', name: 'e2e' },
      terms: terms(),
      saved: true,
      checkedAt: 1,
      problem: null,
    } as const;
    expect(listable(read)).toBe(read.terms);
    expect(failureOf(read)).toBeUndefined();
    const offline = {
      ...read,
      problem: { kind: 'offline', cause: { kind: 'offline' }, message: 'down', retryAt: 5 },
    } as const;
    expect(listable(offline)).toBe(read.terms);
    expect(failureOf(offline)).toBeUndefined();
    const problem = {
      kind: 'failed',
      cause: { kind: 'hidden', login: 'rozed-bot' },
      message: 'Not Found',
      retryAt: 5,
    } as const;
    const failed = { ...read, problem };
    expect(listable(failed)).toBeUndefined();
    expect(failureOf(failed)).toEqual({ kind: 'problem', problem });
    const signedOut = {
      ...read,
      problem: { kind: 'signedOut', login: 'rozed-bot', retryAt: 5 },
    } as const;
    expect(listable(signedOut)).toBeUndefined();
  });

  it('is listed through an error of GitHub’s own and the rate limit, once GitHub has listed it to the account', () => {
    const read = {
      kind: 'read',
      repository: { owner: 'rozed-dev', name: 'e2e' },
      terms: terms(),
      saved: false,
      checkedAt: 1,
    } as const;
    for (const problem of [
      { kind: 'failed', cause: { kind: 'github' }, message: 'HTTP 502', retryAt: 5 },
      { kind: 'rateLimited', secondary: false, retryAt: 5 },
    ] as const) {
      expect(listable({ ...read, problem })).toBe(read.terms);
      expect(failureOf({ ...read, problem })).toBeUndefined();
      // Kept from before Lo started, it may be another account's.
      const kept = { ...read, problem, saved: true, checkedAt: null };
      expect(listable(kept)).toBeUndefined();
      expect(failureOf(kept)).toEqual({ kind: 'problem', problem });
    }
  });
});

describe('the row the keyboard is on', () => {
  const keys = ['bucket', 'lease', 'quota', 'tenant'];

  it('is the first until one is put, and stays on its row as rows come and go', () => {
    expect(cursorIn(keys, undefined)).toBe('bucket');
    expect(cursorIn(keys, { key: 'quota', at: 2 })).toBe('quota');
    expect(cursorIn(['lease', 'quota'], { key: 'quota', at: 2 })).toBe('quota');
  });

  it('goes to the row that took its place where its own leaves, or the last', () => {
    expect(cursorIn(['bucket', 'lease', 'tenant'], { key: 'quota', at: 2 })).toBe('tenant');
    expect(cursorIn(['bucket', 'lease'], { key: 'quota', at: 2 })).toBe('lease');
    expect(cursorIn([], { key: 'quota', at: 2 })).toBeUndefined();
  });

  it('moves by rows and pages, staying put at the ends', () => {
    expect(stepIn(keys, 'bucket', 1)).toBe('lease');
    expect(stepIn(keys, 'bucket', -1)).toBe('bucket');
    expect(stepIn(keys, 'lease', 10)).toBe('tenant');
    expect(stepIn(keys, undefined, 1)).toBe('bucket');
    expect(stepIn(keys, undefined, -1)).toBe('tenant');
  });

  it('reaches the Ignored group’s rows only while it’s open', () => {
    const list = listOf(terms(), new Set(['bucket']), '');
    expect(reachable(list, false)).toEqual(['lease', 'quota', 'tenant']);
    expect(reachable(list, true)).toEqual(['lease', 'quota', 'tenant', 'bucket']);
  });
});

describe('the next term with a suggestion', () => {
  it('is the next after the keyboard’s, round the end, never one ignored', () => {
    const { listed } = listOf(terms(), NONE, '');
    expect(nextWithSuggestion(listed, undefined)).toBe('bucket');
    expect(nextWithSuggestion(listed, 'bucket')).toBe('quota');
    expect(nextWithSuggestion(listed, 'quota')).toBe('bucket');
    const without = listOf(terms(), new Set(['bucket']), '').listed;
    expect(nextWithSuggestion(without, 'quota')).toBe('quota');
    expect(
      nextWithSuggestion(listOf(terms(), new Set(['bucket', 'quota']), '').listed, 'lease'),
    ).toBe(undefined);
  });
});
