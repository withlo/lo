// A repo's glossary's tab in the window: what it lists, by name, the terms ignored in their group,
// as its filter matches them by term, alias or definition, with its counts, and when it lists
// nothing it has; the row the keyboard is on, which stays where a row leaves; moving it; and the
// next term with a suggestion.

import { describe, expect, it } from 'vitest';

import { readTerms } from '../background/index.ts';
import type { Problem, StoreState } from '../contract.ts';
import {
  cursorIn,
  failureOf,
  hasNone,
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
  const read = {
    kind: 'read',
    repository: { owner: 'rozed-dev', name: 'e2e' },
    terms: terms(),
    saved: true,
    checkedAt: null,
    readable: null,
    problem: null,
  } as const;
  const offline: Problem = {
    kind: 'offline',
    cause: { kind: 'offline' },
    message: 'down',
    retryAt: 5,
  };
  const passing: readonly Problem[] = [
    { kind: 'failed', message: 'HTTP 502', retryAt: 5 },
    { kind: 'rateLimited', secondary: false, retryAt: 5 },
  ];

  it('is listed until it’s checked, and offline, and not where the check failed for anything else, which says why', () => {
    expect(listable(read)).toBe(read.terms);
    expect(failureOf(read, undefined)).toBeUndefined();
    expect(listable({ ...read, problem: offline })).toBe(read.terms);
    expect(failureOf({ ...read, problem: offline }, undefined)).toBeUndefined();
    for (const problem of passing) {
      // Not heard to be the account's: it may be another's.
      expect(listable({ ...read, problem })).toBeUndefined();
      expect(failureOf({ ...read, problem }, undefined)).toEqual({ kind: 'problem', problem });
    }
  });

  it('is listed through a failed check once GitHub gives it to the account, and not once it refuses, whatever failed since', () => {
    for (const problem of [offline, ...passing]) {
      const given = { ...read, saved: false, checkedAt: 1, readable: true, problem };
      expect(listable(given)).toBe(read.terms);
      expect(failureOf(given, undefined)).toBeUndefined();
      const refused = { ...given, readable: false };
      expect(listable(refused)).toBeUndefined();
      expect(failureOf(refused, undefined)).toEqual({ kind: 'problem', problem });
    }
    // Refused, with nothing failed yet, as one heard while they're being read is.
    const reading = { ...read, saved: false, checkedAt: 1, readable: false };
    expect(listable(reading)).toBeUndefined();
    expect(failureOf(reading, undefined)).toBeUndefined();
  });

  it('isn’t the account’s to hear of where it isn’t its to list: neither that there are none, nor what’s wrong with them', () => {
    const { repository } = read;
    const why = { kind: 'tooLarge' } as const;
    const none = { kind: 'none', repository, problem: null } as const;
    const unreadable = { kind: 'unreadable', repository, why } as const;
    const state = (readable: boolean | null, problem: Problem | null): StoreState => ({
      id: 'g1',
      repository,
      found: { kind: 'none' },
      saved: true,
      checkedAt: null,
      problem,
      readable,
      push: null,
    });
    const [failed] = passing;
    if (!failed) throw new Error('No problem.');
    // Before main has said, and as it says it's the account's.
    for (const said of [undefined, state(true, null), state(true, failed), state(null, offline)]) {
      expect(hasNone(none, said)).toBe(true);
      expect(failureOf(none, said)).toBeUndefined();
      expect(failureOf(unreadable, said)).toBe(why);
    }
    for (const said of [state(false, failed), state(null, failed), state(false, offline)]) {
      expect(hasNone(none, said)).toBe(false);
      for (const known of [none, unreadable]) {
        expect(failureOf(known, said)).toEqual({ kind: 'problem', problem: said.problem });
      }
    }
    // Being read: it waits.
    expect(hasNone(none, state(false, null))).toBe(false);
    for (const known of [none, unreadable]) {
      expect(failureOf(known, state(false, null))).toBeUndefined();
    }
    expect(hasNone({ kind: 'reading' }, state(true, null))).toBe(false);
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
