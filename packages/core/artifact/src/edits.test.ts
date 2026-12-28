import { describe, expect, test } from 'vitest';

import {
  addWaiting,
  aliasesOf,
  changeTerm,
  editTerm,
  editWaiting,
  emptyStore,
  fittedStoreText,
  joinNow,
  parseStore,
  removeTerm,
  removeWaiting,
  sameDefinition,
  STORE_LIMITS,
  storeText,
  termCount,
  withDefinition,
  withoutWaiting,
  withSuggestion,
  withTerm,
  type EditBase,
  type EditResult,
  type StoreDefinition,
  type Store,
  type Suggestion,
  type TermEdit,
  type WaitingTerm,
} from './index.ts';
import { utf8Length } from './source.ts';

const AT = '2026-11-27T10:30:00Z';
const LATER = '2026-11-28T09:00:00Z';

/** A definition from pull request `from`, by octocat. */
function definition(text: string, from: number | 'lo' = 4797, at = AT): StoreDefinition {
  return { definition: text, written: 'agent', by: { login: 'octocat' }, from, at };
}

/** A suggestion from pull request `from`, by octocat, made at `at`. */
function suggestion(text: string, from: number, at = AT): Suggestion {
  return { definition: text, written: 'agent', by: { login: 'octocat' }, from, at };
}

/** The store `text` reads as. Throws if it's refused. */
function read(text: string): Store {
  const got = parseStore(text);
  if (!got.ok) throw new Error(got.problem.message);
  return got.store;
}

/** `store` with `given` suggested for the term `key`, which takes it. */
function suggested(store: Store, key: string, given: Suggestion): Store {
  const next = withSuggestion(store, key, given);
  if (!next) throw new Error(`${key} takes no suggestion.`);
  return next;
}

/** `store` with as many suggestions on the term `key` as it may hold, each a person's. */
function people(store: Store, key: string): Store {
  let next = store;
  for (let n = 1; n <= STORE_LIMITS.suggestions; n++) {
    next = suggested(next, key, { ...suggestion(`${n}.`, 100 + n), written: 'human' });
  }
  return next;
}

/** What's suggested for the term `key`, newest first. */
function offers(store: Store, key: string): string[] {
  return store.terms.get(key)!.suggestions.map((each) => each.definition);
}

/** Two terms that wait, lease and rental. */
const TWO: ReadonlyMap<string, WaitingTerm> = new Map(
  ['lease', 'rental'].map((key, at) => [
    key,
    {
      key,
      term: key,
      definition: `${key[0]!.toUpperCase()}.`,
      aliases: [],
      written: 'human',
      by: { login: 'mona' },
      at: `2026-11-28T10:00:0${at}Z`,
    },
  ]),
);

/**
 * A store of Bucket, with the alias "buckets", a lock earlier versions had, a suggestion and a
 * change, and of Token, and of Lease, waiting for #7.
 */
const FULL = JSON.stringify({
  format: 1,
  terms: {
    bucket: {
      term: 'Bucket',
      definition: 'The tokens a tenant has to spend.',
      aliases: ['buckets'],
      written: 'human',
      by: { login: 'mona' },
      from: 'lo',
      at: LATER,
      locked: { by: { login: 'mona' }, at: LATER },
      suggestions: [
        { definition: 'A tenant’s tokens.', by: { name: 'A. Writer' }, from: '#12', at: LATER },
      ],
      changes: [
        {
          definition: 'The tokens a tenant has.',
          written: 'agent',
          by: { login: 'octocat' },
          from: '#4797',
          at: AT,
        },
      ],
    },
    token: {
      term: 'Token',
      definition: 'What a request spends.',
      written: 'agent',
      by: { login: 'octocat' },
      from: '#4797',
      at: AT,
    },
  },
  waiting: {
    '#7': {
      lease: {
        term: 'Lease',
        definition: 'How long a bucket is held.',
        aliases: ['leases'],
        written: 'human',
        by: { login: 'mona' },
        at: LATER,
      },
    },
  },
});

/** The earlier definitions of Bucket in the store `text` reads as. */
function changesIn(text: string): string[] {
  return read(text)
    .terms.get('bucket')!
    .changes.map((change) => change.definition);
}

/** A long definition, ending in `n`. */
function long(n: number | string): string {
  return `${'Tokens a tenant spends. '.repeat(80)}${n}.`;
}

/** A store of `terms` terms, each with the most changes it keeps, of long definitions. */
function large(terms: number): Store {
  let store = emptyStore();
  for (let term = 0; term < terms; term++) {
    store = withTerm(store, `Term ${term}`, definition(long(0)));
    for (let n = 1; n <= STORE_LIMITS.changes; n++) {
      store = withDefinition(store, `term ${term}`, definition(long(n), n));
    }
  }
  return store;
}

describe('writing the store', () => {
  test('reads back as the store it was', () => {
    const store = read(FULL);
    expect(read(storeText(store))).toEqual(store);
  });

  test('writes each field in the format’s order, and leaves out empty lists', () => {
    const text = storeText(read(FULL));
    expect(Object.keys(JSON.parse(text).terms.bucket)).toEqual([
      'term',
      'definition',
      'aliases',
      'written',
      'by',
      'from',
      'at',
      'suggestions',
      'changes',
    ]);
    expect(Object.keys(JSON.parse(text).terms.token)).toEqual([
      'term',
      'definition',
      'written',
      'by',
      'from',
      'at',
    ]);
    expect(Object.keys(JSON.parse(text).waiting['#7'].lease)).toEqual([
      'term',
      'definition',
      'aliases',
      'written',
      'by',
      'at',
    ]);
    expect(text.startsWith('{\n  "format": 1,\n  "terms": {\n')).toBe(true);
    expect(text.endsWith('}\n')).toBe(true);
    expect(Object.keys(JSON.parse(storeText(withoutWaiting(read(FULL), 7))))).toEqual([
      'format',
      'terms',
    ]);
  });

  test('writes the terms waiting in the order of their pull requests', () => {
    const store = read(FULL);
    const lease = store.waiting.get(7)!;
    const waiting: Store['waiting'] = new Map([
      [12, lease],
      [100, new Map<string, WaitingTerm>()],
      [9, lease],
    ]);
    expect(Object.keys(JSON.parse(storeText({ ...store, waiting })).waiting)).toEqual([
      '#9',
      '#12',
    ]);
  });

  test('writes a term waiting as a person’s, always', () => {
    const [lease] = read(FULL).waiting.get(7)!.values();
    // @ts-expect-error: an agent's is no term that waits.
    const agents: WaitingTerm = { ...lease!, written: 'agent' };
    const waiting = new Map([[7, new Map([['lease', agents]])]]);
    const text = storeText({ ...read(FULL), waiting });
    expect(JSON.parse(text).waiting['#7'].lease.written).toBe('human');
  });

  test('writes the same text for the same terms, whatever order they came in', () => {
    const one = withTerm(
      withTerm(emptyStore(), 'Token', definition('A.')),
      'Bucket',
      definition('B.'),
    );
    const two = withTerm(
      withTerm(emptyStore(), 'Bucket', definition('B.')),
      'Token',
      definition('A.'),
    );
    expect(storeText(one)).toBe(storeText(two));
    expect(Object.keys(JSON.parse(storeText(one)).terms)).toEqual(['bucket', 'token']);
  });

  test('keeps a term named as an object’s own names are', () => {
    const store = withTerm(
      withTerm(emptyStore(), '__proto__', definition('The `__proto__`.')),
      'constructor',
      definition('The `constructor`.'),
    );
    expect([...read(storeText(store)).terms.keys()]).toEqual(['__proto__', 'constructor']);
    expect(Object.keys(Object.prototype)).toEqual([]);
  });

  test('keeps at most as many of each term’s changes as it’s asked to, the newest', () => {
    let store = withTerm(emptyStore(), 'Bucket', definition('One.'));
    store = withDefinition(store, 'bucket', definition('Two.', 2));
    store = withDefinition(store, 'bucket', definition('Three.', 3));
    expect(changesIn(storeText(store))).toEqual(['Two.', 'One.']);
    expect(changesIn(storeText(store, 1))).toEqual(['Two.']);
    expect(changesIn(storeText(store, 0))).toEqual([]);
  });
});

describe('changing the store', () => {
  test('adds a term by its key, with no aliases, suggestions or changes', () => {
    const store = withTerm(emptyStore(), 'Hash  Map', definition('A map.'));
    expect(store.terms.get('hash map')).toEqual({
      key: 'hash map',
      term: 'Hash  Map',
      ...definition('A map.'),
      aliases: [],
      suggestions: [],
      changes: [],
    });
    expect(store.names.get('hash map')).toBe('hash map');
  });

  test('refuses a term whose name another goes by, its own or an alias', () => {
    const store = read(FULL);
    expect(() => withTerm(store, 'BUCKET', definition('B.'))).toThrow('named "bucket"');
    expect(() => withTerm(store, 'Buckets', definition('B.'))).toThrow('named "buckets"');
  });

  test('leaves the store it changes as it was', () => {
    const store = read(FULL);
    const before = storeText(store);
    withTerm(store, 'Tenant', definition('T.'));
    withDefinition(store, 'token', definition('New.', 5));
    withSuggestion(store, 'bucket', suggestion('S.', 6));
    addWaiting(store, 7);
    withoutWaiting(store, 7);
    expect(storeText(store)).toBe(before);
  });

  test('replaces a definition, and keeps the one it had first among its changes', () => {
    const store = withDefinition(read(FULL), 'bucket', {
      definition: 'What a tenant spends from.',
      written: 'agent',
      by: { name: 'A. Writer' },
      from: 31,
      at: LATER,
    });
    const bucket = store.terms.get('bucket')!;
    expect(bucket).toMatchObject({
      term: 'Bucket',
      aliases: ['buckets'],
      definition: 'What a tenant spends from.',
      written: 'agent',
      by: { name: 'A. Writer' },
      from: 31,
      at: LATER,
    });
    expect(bucket.changes.map(({ definition: text, from }) => [text, from])).toEqual([
      ['The tokens a tenant has to spend.', 'lo'],
      ['The tokens a tenant has.', 4797],
    ]);
  });

  test('keeps the newest changes and suggestions, as many as a term holds', () => {
    let store = withTerm(emptyStore(), 'Bucket', definition('0.', 1));
    for (let n = 1; n <= STORE_LIMITS.changes + 5; n++) {
      store = withDefinition(store, 'bucket', definition(`${n}.`, n + 1));
    }
    const { changes } = store.terms.get('bucket')!;
    expect(changes).toHaveLength(STORE_LIMITS.changes);
    expect(changes[0]!.definition).toBe(`${STORE_LIMITS.changes + 4}.`);

    let offering = read(FULL);
    for (let n = 1; n <= STORE_LIMITS.suggestions + 5; n++) {
      offering = suggested(offering, 'bucket', suggestion(`${n}.`, n));
    }
    const { suggestions } = offering.terms.get('bucket')!;
    expect(suggestions).toHaveLength(STORE_LIMITS.suggestions);
    // After the one it had, which is newer.
    expect(suggestions.slice(0, 2).map(({ from }) => from)).toEqual([
      12,
      STORE_LIMITS.suggestions + 5,
    ]);
    expect(parseStore(storeText(offering)).ok).toBe(true);
  });

  test('deletes a term with every name it goes by, and leaves the rest as they were', () => {
    const store = read(FULL);
    const base: EditBase = {
      definition: 'The tokens a tenant has to spend.',
      aliases: ['BUCKETS'],
    };
    const made = removeTerm(store, 'bucket', base);
    if (made.kind !== 'deleted') throw new Error(`The delete came to ${made.kind}.`);
    const without = made.store;
    expect([...without.terms.keys()]).toEqual(['token']);
    expect([...without.names]).toEqual([['token', 'token']]);
    expect(storeText(read(storeText(without)))).toBe(storeText(without));
    expect(storeText(store)).toBe(storeText(read(FULL)));
    // One it doesn't hold, by its own key or an alias's, is gone already.
    expect(removeTerm(store, 'tenant', base)).toEqual({ kind: 'same' });
    expect(removeTerm(store, 'buckets', base)).toEqual({ kind: 'same' });
  });

  test('deletes nothing of a term changed since the delete started, and says what it is now', () => {
    const store = read(FULL);
    const bucket = store.terms.get('bucket');
    const older: EditBase = { definition: 'The tokens a tenant has.', aliases: ['buckets'] };
    expect(removeTerm(store, 'bucket', older)).toEqual({ kind: 'changed', term: bucket });
    const fewer: EditBase = { definition: 'The tokens a tenant has to spend.', aliases: [] };
    expect(removeTerm(store, 'bucket', fewer)).toEqual({ kind: 'changed', term: bucket });
  });

  test('drops an agent’s suggestions past the most, oldest first, and never a person’s', () => {
    const full = people(withTerm(emptyStore(), 'bucket', definition('B.')), 'bucket');
    expect(withSuggestion(full, 'bucket', suggestion('An agent’s.', 6))).toBeUndefined();
    const { suggestions } = full.terms.get('bucket')!;
    const agents = suggestions.map((each, at) =>
      at === 10 || at === 20 ? { ...each, written: 'agent' as const } : each,
    );
    const term = { ...full.terms.get('bucket')!, suggestions: agents };
    const room = { ...full, terms: new Map([['bucket', term]]) };
    const next = suggested(room, 'bucket', { ...suggestion('New.', 6), written: 'human' });
    expect(offers(next, 'bucket')).toEqual(['New.', ...offers(room, 'bucket').toSpliced(20, 1)]);
  });

  test('keeps suggestions newest first, in whatever order they’re made', () => {
    const [first, last] = ['2026-11-01T00:00:00Z', '2026-12-01T00:00:00Z'];
    let store = withTerm(emptyStore(), 'bucket', definition('B.'));
    store = suggested(store, 'bucket', suggestion('Last.', 3, last));
    store = suggested(store, 'bucket', suggestion('First.', 1, first));
    store = suggested(store, 'bucket', suggestion('Between.', 2));
    expect(offers(store, 'bucket')).toEqual(['Last.', 'Between.', 'First.']);

    // One older than all it has room for is refused, and takes no newer one's place.
    let full = store;
    for (let n = 3; n < STORE_LIMITS.suggestions; n++) {
      full = suggested(full, 'bucket', suggestion(`${n}.`, 100 + n));
    }
    const older = suggestion('Before.', 4, '2026-10-01T00:00:00Z');
    expect(withSuggestion(full, 'bucket', older)).toBeUndefined();
    expect(offers(suggested(full, 'bucket', suggestion('Now.', 4)), 'bucket')).not.toContain(
      'First.',
    );
  });

  test('refuses a suggestion of the same pull request and time as another', () => {
    const store = suggested(read(FULL), 'token', suggestion('S.', 6));
    expect(withSuggestion(store, 'token', suggestion('Another.', 6))).toBeUndefined();
    const later = { ...suggestion('Another.', 6), at: LATER };
    expect(offers(suggested(store, 'token', later), 'token')).toEqual(['Another.', 'S.']);
  });

  test('suggests a change to any term, and refuses one the store doesn’t have', () => {
    const store = suggested(read(FULL), 'token', suggestion('S.', 6));
    expect(store.terms.get('token')).toMatchObject({
      definition: 'What a request spends.',
      suggestions: [{ definition: 'S.', from: 6 }],
    });
    expect(read(storeText(store))).toEqual(store);
    expect(() => withSuggestion(read(FULL), 'tenant', suggestion('S.', 6))).toThrow(
      'no term "tenant"',
    );
    expect(() => withDefinition(read(FULL), 'tenant', definition('T.'))).toThrow(
      'no term "tenant"',
    );
  });
});

describe('terms waiting for a pull request', () => {
  test('count among the terms a store holds, so each has room once it merges', () => {
    const store = read(FULL);
    expect(termCount(store)).toBe(3);
    const { store: next } = addWaiting(store, 7);
    expect(next.terms.size).toBe(3);
    expect(termCount(next)).toBe(3);
  });

  test('are added as it merges, from it, as written by whoever added them and when', () => {
    const { store, added } = addWaiting(read(FULL), 7);
    expect(added).toEqual([{ name: 'Lease', kind: 'added', without: [] }]);
    expect(store.terms.get('lease')).toEqual({
      key: 'lease',
      term: 'Lease',
      definition: 'How long a bucket is held.',
      aliases: ['leases'],
      written: 'human',
      by: { login: 'mona' },
      from: 7,
      at: LATER,
      suggestions: [],
      changes: [],
    });
    expect(store.names.get('leases')).toBe('lease');
    expect(store.waiting.size).toBe(0);
    expect(read(storeText(store))).toEqual(store);
  });

  test('stay as they are when another merges, or a term is changed', () => {
    const store = read(FULL);
    expect(addWaiting(store, 8)).toEqual({ store, added: [] });
    expect(withoutWaiting(store, 8)).toBe(store);
    for (const next of [
      withTerm(store, 'Tenant', definition('T.')),
      withDefinition(store, 'token', definition('New.', 5)),
      suggested(store, 'token', suggestion('S.', 6)),
    ]) {
      expect(next.waiting).toEqual(store.waiting);
    }
  });

  test('become suggestions where the store has them by then with another definition, under any name', () => {
    const has = withTerm(read(FULL), 'lease', definition('Something else.'));
    const { store, added } = addWaiting(has, 7);
    expect(added).toEqual([{ name: 'Lease', kind: 'suggested', of: 'lease', replaces: false }]);
    expect(store.terms.get('lease')).toMatchObject({
      definition: 'Something else.',
      aliases: [],
      suggestions: [
        {
          definition: 'How long a bucket is held.',
          written: 'human',
          by: { login: 'mona' },
          from: 7,
          at: LATER,
        },
      ],
    });
    expect(store.waiting.size).toBe(0);
    expect(read(storeText(store))).toEqual(store);

    const named = withTerm(read(FULL), 'hold', definition('A hold.'), ['lease']);
    const other = addWaiting(named, 7);
    expect(other.added).toEqual([
      { name: 'Lease', kind: 'suggested', of: 'hold', replaces: false },
    ]);
    expect(other.store.terms.get('hold')!.suggestions).toHaveLength(1);
  });

  test('change nothing where the store has them by then with the same definition', () => {
    const has = withTerm(read(FULL), 'lease', definition('How long  a bucket is held.'));
    const { store, added } = addWaiting(has, 7);
    expect(added).toEqual([{ name: 'Lease', kind: 'same', of: 'lease' }]);
    expect(store.terms).toEqual(has.terms);
    expect(store.waiting.size).toBe(0);
  });

  test('are added without the forms another term goes by', () => {
    const has = withTerm(read(FULL), 'leases', definition('Holds.'));
    const { store, added } = addWaiting(has, 7);
    expect(added).toEqual([{ name: 'Lease', kind: 'added', without: ['leases'] }]);
    expect(store.terms.get('lease')!.aliases).toEqual([]);
    expect(store.names.get('leases')).toBe('leases');
    expect(read(storeText(store))).toEqual(store);
  });

  test('are each suggested where two name one term, in place of the overview’s', () => {
    const has = suggested(
      suggested(
        withTerm(read(FULL), 'hold', definition('A hold.'), ['lease', 'rental']),
        'hold',
        suggestion('Another’s.', 6),
      ),
      'hold',
      suggestion('The overview’s.', 7),
    );
    const { store, added } = addWaiting({ ...has, waiting: new Map([[7, TWO]]) }, 7);
    expect(added).toEqual([
      { name: 'lease', kind: 'suggested', of: 'hold', replaces: true },
      { name: 'rental', kind: 'suggested', of: 'hold', replaces: false },
    ]);
    expect(offers(store, 'hold')).toEqual(['R.', 'L.', 'Another’s.']);
    expect(store.waiting.size).toBe(0);
    expect(read(storeText(store))).toEqual(store);
  });

  test('wait on where a suggestion has their pull request and time, until it’s settled', () => {
    const has = withTerm(read(FULL), 'hold', definition('A hold.'), ['lease', 'rental']);
    const held = new Map([...TWO].map(([key, each]) => [key, { ...each, at: AT }]));
    const first = addWaiting({ ...has, waiting: new Map([[7, held]]) }, 7);
    expect(first.added.map(({ kind }) => kind)).toEqual(['suggested', 'waits']);
    expect(offers(first.store, 'hold')).toEqual(['L.']);
    expect([...first.store.waiting.get(7)!.keys()]).toEqual(['rental']);
    // Nothing changes while it's there.
    expect(addWaiting(first.store, 7).store).toBe(first.store);

    const name = { from: 7, at: AT };
    const settled = changeTerm(first.store, 'hold', { kind: 'dismiss', suggestion: name });
    const second = addWaiting(changed(settled), 7);
    expect(offers(second.store, 'hold')).toEqual(['R.']);
    expect(second.store.waiting.size).toBe(0);
  });

  test('wait on where people wrote every suggestion a term may hold', () => {
    const most = { ...read(FULL), waiting: new Map([[7, TWO]]) };
    const full = people(withTerm(most, 'lease', definition('A hold.')), 'lease');
    const { store, added } = addWaiting(full, 7);
    expect(added).toEqual([
      { name: 'lease', kind: 'waits', of: 'lease' },
      { name: 'rental', kind: 'added', without: [] },
    ]);
    expect([...store.waiting.get(7)!.keys()]).toEqual(['lease']);
    expect(store.terms.get('lease')).toEqual(full.terms.get('lease'));
    expect(read(storeText(store))).toEqual(store);
  });

  test('keep a person from adding more terms than the store holds', () => {
    let store: Store = { ...emptyStore(), waiting: read(FULL).waiting };
    for (let term = 1; term < STORE_LIMITS.terms; term++) {
      store = withTerm(store, `Term ${term}`, definition('A term.'));
    }
    const pail: TermEdit = {
      term: 'pail',
      definition: 'Mine.',
      aliases: [],
      by: { login: 'mona' },
      at: LATER,
    };
    expect(editTerm(store, 'pail', null, pail)).toMatchObject({ kind: 'refused' });
    expect(editTerm(withoutWaiting(store, 7), 'pail', null, pail).kind).toBe('edited');
    expect(parseStore(storeText(addWaiting(store, 7).store)).ok).toBe(true);
  });
});

test('a store with a lock reads, and is written without it, and nothing else', () => {
  const store = read(FULL);
  const { locked, ...bucket } = JSON.parse(FULL).terms.bucket;
  expect(locked).toBeDefined();
  expect(store.terms.get('bucket')).not.toHaveProperty('locked');
  expect(JSON.parse(storeText(store)).terms.bucket).toEqual({
    ...bucket,
    suggestions: [{ ...bucket.suggestions[0], written: 'agent' }],
  });
});

describe('fitting the store in its size', () => {
  test('writes every change while they fit', () => {
    const store = large(1);
    expect(fittedStoreText(store)).toBe(storeText(store));
  });

  test('keeps fewer of each term’s changes when every change would take it past its size', () => {
    const store = large(25);
    expect(utf8Length(storeText(store))).toBeGreaterThan(STORE_LIMITS.size);
    const text = fittedStoreText(store)!;
    expect(utf8Length(text)).toBeLessThanOrEqual(STORE_LIMITS.size);
    const kept = read(text).terms.get('term 0')!.changes;
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(STORE_LIMITS.changes);
    expect(kept[0]!.from).toBe(STORE_LIMITS.changes - 1);
  });

  test('gives nothing when even no changes are too large', () => {
    let store = emptyStore();
    for (let term = 0; term < 1_200; term++) {
      store = withTerm(store, `Term ${term}`, definition(long(term)));
    }
    expect(fittedStoreText(store)).toBeUndefined();
  });
});

test('definitions are the same but for runs of spaces', () => {
  expect(sameDefinition('The  tokens\ta tenant has. ', 'The tokens a tenant has.')).toBe(true);
  expect(sameDefinition('The tokens.', 'The Tokens.')).toBe(false);
});

/** The store `result` made: throws unless the edit was made. */
function edited(result: EditResult<unknown>): Store {
  if (result.kind !== 'edited') throw new Error(`The edit came to ${result.kind}.`);
  return result.store;
}

/** What's drawn as nothing, and is neither ignorable nor white space. */
const BLANKS = ['\u2800', '\uFFFC', '\u{13441}', '\u{13442}', '\u{16FE4}', '\u{1D159}'];

/** What an edit comes to where no one would see all of what it writes. */
function refused(holds: string) {
  return { kind: 'refused', message: `${holds} holds an invisible character.` };
}

describe('editing a term', () => {
  const by = { login: 'ravi-k' };
  /** An edit of Bucket, by ravi-k, at `LATER`. */
  function edit(text: string, aliases: readonly string[] = ['buckets']): TermEdit {
    return { term: 'Bucket', definition: text, aliases, by, at: LATER };
  }
  /** Bucket as FULL holds it, for an edit to start from. */
  const BASE: EditBase = { definition: 'The tokens a tenant has to spend.', aliases: ['buckets'] };

  test('saves the definition as human-written by the account, from Lo, and keeps the one it replaces first among its changes', () => {
    const store = edited(editTerm(read(FULL), 'bucket', BASE, edit('  What a tenant spends.  ')));
    const bucket = store.terms.get('bucket')!;
    expect(bucket).toMatchObject({
      term: 'Bucket',
      definition: 'What a tenant spends.',
      written: 'human',
      by,
      from: 'lo',
      at: LATER,
      suggestions: [{ definition: 'A tenant’s tokens.' }],
    });
    expect(bucket.changes.map((change) => change.definition)).toEqual([
      'The tokens a tenant has to spend.',
      'The tokens a tenant has.',
    ]);
    expect(read(storeText(store))).toEqual(store);
  });

  test('names the term by the forms the edit gives, and by no other', () => {
    const store = edited(
      editTerm(
        read(FULL),
        'bucket',
        BASE,
        edit('A tenant’s tokens.', [' token bucket ', '', 'BUCKET', 'Token  Bucket', 'pail']),
      ),
    );
    expect(store.terms.get('bucket')!.aliases).toEqual(['token bucket', 'pail']);
    expect(store.names.get('token bucket')).toBe('bucket');
    expect(store.names.get('pail')).toBe('bucket');
    expect(store.names.has('buckets')).toBe(false);
    expect(store.names.get('token')).toBe('token');
    expect(read(storeText(store)).names).toEqual(store.names);
  });

  test('changes only the other forms of an edit of them alone: the definition stays whose it was, with no change kept', () => {
    const before = read(FULL).terms.get('bucket')!;
    const store = edited(
      editTerm(read(FULL), 'bucket', BASE, edit('The tokens  a tenant has to spend.', ['pail'])),
    );
    const bucket = store.terms.get('bucket')!;
    expect(bucket).toEqual({ ...before, aliases: ['pail'] });
    expect(store.names.get('pail')).toBe('bucket');
    expect(store.names.has('buckets')).toBe(false);
  });

  test('changes nothing where the store holds the edit already, but for runs of spaces, however it came to', () => {
    expect(
      editTerm(read(FULL), 'bucket', BASE, edit('The tokens  a tenant has to spend.', ['Buckets'])),
    ).toEqual({ kind: 'same' });
    // Saved meanwhile, as this edit is, from another definition.
    const older: EditBase = { definition: 'The tokens a tenant has.', aliases: [] };
    expect(
      editTerm(read(FULL), 'bucket', older, edit('The tokens a tenant has to spend.')),
    ).toEqual({ kind: 'same' });
  });

  test('says what the term is now when it changed since the edit started', () => {
    const store = read(FULL);
    const bucket = store.terms.get('bucket');
    const older: EditBase = { definition: 'The tokens a tenant has.', aliases: ['buckets'] };
    expect(editTerm(store, 'bucket', older, edit('Mine.'))).toEqual({
      kind: 'changed',
      term: bucket,
    });
    const fewer: EditBase = { ...BASE, aliases: [] };
    expect(editTerm(store, 'bucket', fewer, edit('Mine.'))).toEqual({
      kind: 'changed',
      term: bucket,
    });
    // Whatever the order and case its forms are written in, the term is as it was.
    const same: EditBase = { ...BASE, aliases: ['BUCKETS', 'bucket'] };
    expect(editTerm(store, 'bucket', same, edit('Mine.')).kind).toBe('edited');
  });

  test('says a term deleted since the edit started is gone, and adds it back from a base of none', () => {
    const store = read(FULL);
    expect(editTerm(store, 'tenant', BASE, { ...edit('Mine.'), term: 'Tenant' })).toEqual({
      kind: 'changed',
      term: undefined,
    });
    const added = edited(
      editTerm(store, 'tenant', null, { ...edit('Who spends.', ['tenants']), term: 'Tenant' }),
    );
    expect(added.terms.get('tenant')).toMatchObject({
      term: 'Tenant',
      definition: 'Who spends.',
      aliases: ['tenants'],
      written: 'human',
      from: 'lo',
      changes: [],
    });
    expect(added.names.get('tenants')).toBe('tenant');
    // Back meanwhile, it's changed again.
    expect(editTerm(store, 'bucket', null, edit('Mine.')).kind).toBe('changed');
  });

  test('refuses a form another term goes by, too many forms, and a definition the store can’t hold', () => {
    const store = read(FULL);
    expect(editTerm(store, 'bucket', BASE, edit('Mine.', ['token']))).toEqual({
      kind: 'refused',
      message: '"token" names "token", another term.',
    });
    const many = Array.from({ length: STORE_LIMITS.aliases + 1 }, (_, n) => `pail ${n}`);
    expect(editTerm(store, 'bucket', BASE, edit('Mine.', many)).kind).toBe('refused');
    const bold = editTerm(store, 'bucket', BASE, edit('The **tokens**.'));
    expect(bold).toMatchObject({ kind: 'refused', message: expect.stringMatching(/\bbold\b/) });
    expect(editTerm(store, 'bucket', BASE, edit('   ')).kind).toBe('refused');
    // A term added back can't take a name another goes by.
    const named = editTerm(store, 'buckets', null, { ...edit('Mine.', []), term: 'Buckets' });
    expect(named).toMatchObject({
      kind: 'refused',
      message: expect.stringMatching(/another term/),
    });
  });

  test('refuses what no one would see in it, and reads a store that holds some', () => {
    const store = read(FULL);
    const definitions = [
      `Who pays.${'\u{E0100}'.repeat(32)}`,
      'Who\u034F pays.',
      'Who pays.\uFE0F',
      '❤\uFE0F\uFE0F',
      '1\uFE0F',
      'Who pays.&#xE0041;',
      'Who\u200B pays.',
    ];
    for (const text of definitions) {
      const term = { ...edit(text, []), term: 'Pail' };
      expect(editTerm(store, 'bucket', BASE, edit(text))).toEqual(refused('The definition'));
      expect(editTerm(store, 'pail', null, term)).toEqual(refused('The definition'));
      expect(editWaiting(store, 9, 'pail', null, term)).toEqual(refused('The definition'));
    }
    for (const blank of BLANKS) {
      const text = `Who pays.${blank}`;
      expect(editTerm(store, 'bucket', BASE, edit(text))).toEqual(refused('The definition'));
    }
    const names = ['lease\u3164', 'le\uFE00ase', 'lease\u{E0100}'];
    for (const name of [...names, ...BLANKS, ...BLANKS.map((blank) => `lease${blank}`)]) {
      const term = { ...edit('A hold.', []), term: name };
      expect(editTerm(store, name, null, term)).toEqual(refused('The term'));
      expect(editWaiting(store, 9, name, null, term)).toEqual(refused('The term'));
      const form = edit('A hold.', [name]);
      expect(editTerm(store, 'bucket', BASE, form)).toEqual(refused('Another form'));
    }
    // An emoji's own, and a keycap's.
    const shown = 'What ❤\uFE0F costs, in 1\uFE0F\u20E3.';
    expect(editTerm(store, 'bucket', BASE, edit(shown)).kind).toBe('edited');

    const hidden = JSON.parse(FULL);
    hidden.terms.bucket.definition = 'Who\u034F pays.';
    hidden.waiting['#7'].lease.definition = 'Who holds\u3164 it.';
    hidden.terms.bucket.aliases = ['buckets', ...BLANKS];
    const odd = read(JSON.stringify(hidden));
    expect(odd.terms.get('bucket')?.definition).toBe('Who\u034F pays.');
    // Put right by an edit, and never by one that leaves it so.
    const base = { definition: 'Who\u034F pays.', aliases: ['buckets', ...BLANKS] };
    expect(editTerm(odd, 'bucket', base, edit('Who pays.')).kind).toBe('edited');
    expect(editTerm(odd, 'bucket', base, edit(base.definition, []))).toEqual(
      refused('The definition'),
    );
    expect(
      joinNow(
        odd,
        7,
        'lease',
        { definition: 'Who holds\u3164 it.', aliases: ['leases'] },
        {
          ...edit('Who holds\u3164 it.', ['leases']),
          term: 'Lease',
        },
      ),
    ).toEqual(refused('The definition'));
  });

  test('adds no term to a store that holds as many as it may', () => {
    let store = emptyStore();
    for (let term = 0; term < STORE_LIMITS.terms; term++) {
      store = withTerm(store, `Term ${term}`, definition('A term.'));
    }
    const result = editTerm(store, 'pail', null, { ...edit('Mine.', []), term: 'Pail' });
    expect(result).toMatchObject({ kind: 'refused', message: expect.stringMatching(/the most/) });
  });

  test('leaves the store it edits as it was', () => {
    const store = read(FULL);
    const before = storeText(store);
    editTerm(store, 'bucket', BASE, edit('Mine.', ['pail']));
    expect(storeText(store)).toBe(before);
    expect(store.names.has('pail')).toBe(false);
  });
});

test('an edit’s forms lose their spaces at either end, and those that are empty or name the term or one before', () => {
  expect(
    aliasesOf('Bucket', [' pail ', 'bucket', 'PAIL', '  ', 'token  bucket', 'Token Bucket']),
  ).toEqual(['pail', 'token  bucket']);
});

/** Why an edit of a term that waits was refused, or what it came to instead. */
function refusal(result: ReturnType<typeof editWaiting>): string {
  return result.kind === 'refused' ? result.message : result.kind;
}

describe('editing a term that waits for a pull request', () => {
  const by = { login: 'ravi-k' };
  /** An edit of Lease, by ravi-k, at a time after its own. */
  function edit(text: string, aliases: readonly string[] = ['leases'], term = 'Lease'): TermEdit {
    return { term, definition: text, aliases, by, at: '2026-11-29T09:00:00Z' };
  }
  /** Lease as FULL holds it, waiting for #7, for an edit to start from. */
  const BASE: EditBase = { definition: 'How long a bucket is held.', aliases: ['leases'] };
  /** FULL's lease, which waits. */
  const LEASE = read(FULL).waiting.get(7)!.get('lease')!;
  /** FULL's store with lease its own by now, defined as `text`. */
  const taken = (text: string) => withTerm(read(FULL), 'lease', definition(text));

  test('adds one to those that wait, in a store with none too, and nothing to the store’s own', () => {
    const added = edited(editWaiting(read(FULL), 7, 'pail', null, edit(' A bucket. ', [], 'Pail')));
    expect([...added.waiting.get(7)!.keys()]).toEqual(['lease', 'pail']);
    expect(added.waiting.get(7)!.get('pail')).toEqual({
      key: 'pail',
      term: 'Pail',
      definition: 'A bucket.',
      aliases: [],
      written: 'human',
      by,
      at: '2026-11-29T09:00:00Z',
    });
    expect(added.terms).toEqual(read(FULL).terms);
    expect(added.terms.has('pail')).toBe(false);
    expect(added.names.has('pail')).toBe(false);
    expect(read(storeText(added))).toEqual(added);

    const first = edited(editWaiting(emptyStore(), 9, 'pail', null, edit('A bucket.', [], 'Pail')));
    expect([...first.waiting.keys()]).toEqual([9]);
    expect(read(storeText(first))).toEqual(first);
    // Another pull request's of the same name is its own.
    const other = edited(editWaiting(read(FULL), 8, 'lease', null, edit('Another.')));
    expect(other.waiting.get(7)).toEqual(read(FULL).waiting.get(7));
    expect(other.waiting.get(8)!.get('lease')!.definition).toBe('Another.');
  });

  test('replaces the one that waits, by whoever edits it; its forms alone leave the definition whose it was', () => {
    const next = edited(editWaiting(read(FULL), 7, 'lease', BASE, edit('Mine.', ['rental'])));
    expect(next.waiting.get(7)!.get('lease')).toEqual({
      ...LEASE,
      definition: 'Mine.',
      aliases: ['rental'],
      by,
      at: '2026-11-29T09:00:00Z',
    });
    const forms = edited(
      editWaiting(read(FULL), 7, 'lease', BASE, edit('How long a  bucket is held.', [])),
    );
    expect(forms.waiting.get(7)!.get('lease')).toEqual({ ...LEASE, aliases: [] });
    expect(editWaiting(read(FULL), 7, 'lease', BASE, edit('How long a bucket is held.'))).toEqual({
      kind: 'same',
    });
    // Whether the store has the term by now or not.
    expect(edited(editWaiting(taken('Other.'), 7, 'lease', BASE, edit('Mine.'))).terms).toEqual(
      taken('Other.').terms,
    );
  });

  test('says what it is now when it changed, was added twice, is gone, or the store has it', () => {
    const waiting = { in: 'waiting', pr: 7, term: LEASE };
    const older: EditBase = { definition: 'How long.', aliases: ['leases'] };
    for (const base of [older, null]) {
      expect(editWaiting(read(FULL), 7, 'lease', base, edit('Mine.'))).toEqual({
        kind: 'changed',
        term: waiting,
      });
    }
    expect(editWaiting(read(FULL), 8, 'lease', BASE, edit('Mine.'))).toEqual({
      kind: 'changed',
      term: undefined,
    });
    const joined = addWaiting(read(FULL), 7).store;
    for (const base of [BASE, null]) {
      expect(editWaiting(joined, 7, 'lease', base, edit('Mine.'))).toEqual({
        kind: 'changed',
        term: { in: 'store', term: joined.terms.get('lease') },
      });
      // As the edit has it.
      const own = edit('How long a bucket is held.');
      expect(editWaiting(joined, 7, 'lease', base, own)).toEqual({ kind: 'same' });
    }
  });

  test('refuses a name the store or another that waits for it goes by, and a store with no room', () => {
    const add = (name: string, aliases: string[] = []) =>
      refusal(editWaiting(read(FULL), 7, name, null, edit('New.', aliases, name)));
    expect(add('buckets')).toBe('"buckets" names "bucket", another term.');
    expect(add('leases')).toBe('"leases" names "lease", another term.');
    expect(add('pail', ['Token'])).toBe('"Token" names "token", another term.');
    expect(add('pail', ['leases'])).toBe('"leases" names "lease", another term.');
    expect(refusal(editWaiting(read(FULL), 7, 'pail', null, edit('New.', [], 'Cup')))).toBe(
      '"Cup" isn\'t the term "pail".',
    );
    expect(refusal(editWaiting(read(FULL), 7, 'pail', null, edit('*New*.', [], 'pail')))).toContain(
      'A definition holds only text',
    );
    // A form of its own another has by now is kept: only a new one is refused.
    const has = withTerm(read(FULL), 'Hold', definition('A hold.'), ['leases']);
    expect(editWaiting(has, 7, 'lease', BASE, edit('Mine.')).kind).toBe('edited');

    const full = read(FULL);
    const terms = new Map(full.terms);
    for (let n = 0; terms.size < STORE_LIMITS.terms; n++) terms.set(`n${n}`, terms.get('token')!);
    expect(
      refusal(editWaiting({ ...full, terms }, 7, 'pail', null, edit('New.', [], 'pail'))),
    ).toContain('5,000 terms, the most it may');
  });

  test('joins the store now, waiting no more, its definition whoever’s wrote it', () => {
    const now = edited(joinNow(read(FULL), 7, 'lease', BASE, edit('Mine.', ['rental'])));
    expect(now.waiting.size).toBe(0);
    expect(now.terms.get('lease')).toMatchObject({
      term: 'Lease',
      definition: 'Mine.',
      aliases: ['rental'],
      written: 'human',
      by,
      from: 'lo',
      at: '2026-11-29T09:00:00Z',
      changes: [],
    });
    expect(read(storeText(now))).toEqual(now);
    const asIs = edited(joinNow(read(FULL), 7, 'lease', BASE, edit(LEASE.definition)));
    expect(asIs.terms.get('lease')).toMatchObject({ by: LEASE.by, at: LEASE.at, from: 'lo' });
    // The others that wait, still do.
    const two = { ...read(FULL), waiting: new Map([[7, TWO]]) };
    const left = edited(
      joinNow(two, 7, 'lease', { definition: 'L.', aliases: [] }, edit('L.', [], 'lease')),
    );
    expect([...left.waiting.get(7)!.keys()]).toEqual(['rental']);
  });

  test('joins nothing where it changed, or the store has it with another definition', () => {
    const older: EditBase = { definition: 'How long.', aliases: ['leases'] };
    for (const base of [older, null]) {
      expect(joinNow(read(FULL), 7, 'lease', base, edit('Mine.'))).toEqual({
        kind: 'changed',
        term: { in: 'waiting', pr: 7, term: LEASE },
      });
    }
    const store = taken('Other.');
    expect(joinNow(store, 7, 'lease', BASE, edit('Mine.'))).toEqual({
      kind: 'changed',
      term: { in: 'store', term: store.terms.get('lease') },
    });
    // It waits no more: the store's is edited, as it merged, or nothing is.
    const joined = addWaiting(read(FULL), 7).store;
    expect(
      edited(joinNow(joined, 7, 'lease', BASE, edit('Mine.'))).terms.get('lease'),
    ).toMatchObject({ definition: 'Mine.', changes: [{ definition: LEASE.definition, from: 7 }] });
    expect(joinNow(withoutWaiting(read(FULL), 7), 7, 'lease', BASE, edit('Mine.'))).toEqual({
      kind: 'changed',
      term: undefined,
    });
  });

  test('is deleted only as it was, and once', () => {
    const base = { definition: LEASE.definition, aliases: ['leases'] };
    const gone = removeWaiting(read(FULL), 7, 'lease', base);
    expect(gone).toEqual({ kind: 'deleted', store: withoutWaiting(read(FULL), 7) });
    const two = { ...read(FULL), waiting: new Map([[7, TWO]]) };
    const left = removeWaiting(two, 7, 'lease', { definition: 'L.', aliases: [] });
    expect(left.kind === 'deleted' && [...left.store.waiting.get(7)!.keys()]).toEqual(['rental']);
    expect(removeWaiting(read(FULL), 8, 'lease', base)).toEqual({ kind: 'same' });
    expect(removeWaiting(read(FULL), 7, 'lease', { ...base, definition: 'How long.' })).toEqual({
      kind: 'changed',
      term: LEASE,
    });
  });
});

/** A suggestion pull request `from` offered at `at`. */
function offered(from: number, at: string): Suggestion {
  const text = `Offered by pull request ${from}.`;
  return { definition: text, written: 'agent', by: { login: 'mona' }, from, at };
}

/** The store a change made, as what's written reads back. */
function changed(result: ReturnType<typeof changeTerm>): Store {
  if (result.kind !== 'changed') throw new Error(`It came to ${result.kind}.`);
  return read(storeText(result.store));
}

/** Bucket, with suggestions from #12, the newer, and #10. */
function bucketOffered(): Store {
  const store = withTerm(emptyStore(), 'Bucket', definition('The tokens a tenant has.'));
  const terms = new Map(store.terms);
  terms.set('bucket', {
    ...store.terms.get('bucket')!,
    suggestions: [offered(12, LATER), offered(10, AT)],
  });
  return { ...store, terms };
}

describe('changing a term in Lo', () => {
  test('accepts nothing over a definition changed since the reader saw it', () => {
    const store = bucketOffered();
    const over = { kind: 'accept', suggestion: offered(10, AT), base: 'Theirs.' } as const;
    expect(changeTerm(store, 'bucket', over)).toEqual({
      kind: 'stale',
      term: store.terms.get('bucket'),
    });
    // The same text, but for its runs of spaces, is what the reader saw.
    const spaced = { ...over, base: 'The tokens  a tenant has. ' };
    expect(changeTerm(store, 'bucket', spaced).kind).toBe('changed');
  });

  test('accepts a suggestion as the definition, under its own byline, the old one first among its changes', () => {
    const accepted = changed(
      changeTerm(bucketOffered(), 'bucket', {
        kind: 'accept',
        suggestion: { from: 10, at: AT },
        base: 'The tokens a tenant has.',
      }),
    );
    expect(accepted.terms.get('bucket')).toMatchObject({
      definition: 'Offered by pull request 10.',
      written: 'agent',
      by: { login: 'mona' },
      from: 10,
      at: AT,
      suggestions: [offered(12, LATER)],
      changes: [{ definition: 'The tokens a tenant has.', from: 4797 }],
    });
    // Accepted already, as an answer lost leaves it: nothing to do.
    expect(
      changeTerm(accepted, 'bucket', {
        kind: 'accept',
        suggestion: { from: 10, at: AT },
        base: 'The tokens a tenant has.',
      }),
    ).toEqual({ kind: 'same' });
  });

  test('accepts no suggestion that hides some of its text, which can be dismissed', () => {
    const store = withTerm(emptyStore(), 'bucket', definition('Tokens.'));
    const hides = { ...offered(10, AT), definition: `Tokens.${'\u{E0100}'.repeat(3)}` };
    const odd = suggested(store, 'bucket', hides);
    const named = { from: 10, at: AT };
    expect(
      changeTerm(odd, 'bucket', { kind: 'accept', suggestion: named, base: 'Tokens.' }),
    ).toEqual({ kind: 'refused', message: 'The suggestion holds an invisible character.' });
    expect(changeTerm(odd, 'bucket', { kind: 'dismiss', suggestion: named }).kind).toBe('changed');
  });

  test('accepts a person’s suggestion as human-written', () => {
    const store = withTerm(emptyStore(), 'bucket', definition('Tokens.'));
    const theirs: Suggestion = { ...offered(10, AT), written: 'human' };
    const accepted = changed(
      changeTerm(suggested(store, 'bucket', theirs), 'bucket', {
        kind: 'accept',
        suggestion: { from: 10, at: AT },
        base: 'Tokens.',
      }),
    );
    expect(accepted.terms.get('bucket')).toMatchObject({
      written: 'human',
      by: { login: 'mona' },
      from: 10,
      suggestions: [],
    });
  });

  test('dismisses a suggestion, and one gone already changes nothing', () => {
    const dismissed = changed(
      changeTerm(bucketOffered(), 'bucket', {
        kind: 'dismiss',
        suggestion: { from: 12, at: LATER },
      }),
    );
    expect(dismissed.terms.get('bucket')).toMatchObject({
      definition: 'The tokens a tenant has.',
      suggestions: [offered(10, AT)],
    });
    expect(
      changeTerm(dismissed, 'bucket', { kind: 'dismiss', suggestion: { from: 12, at: LATER } }),
    ).toEqual({ kind: 'same' });
  });

  test('takes the one named of two from one pull request, whichever is newer', () => {
    const store = withTerm(emptyStore(), 'bucket', definition('Tokens.'));
    const older: Suggestion = { ...offered(10, AT), written: 'human' };
    const newer = { ...offered(10, LATER), definition: 'The newer.' };
    const both = suggested(suggested(store, 'bucket', older), 'bucket', newer);
    const left = (change: Parameters<typeof changeTerm>[2]) =>
      changed(changeTerm(both, 'bucket', change)).terms.get('bucket')?.suggestions;
    const named = { from: 10, at: AT };
    expect(left({ kind: 'dismiss', suggestion: named })).toEqual([newer]);
    expect(left({ kind: 'accept', suggestion: named, base: 'Tokens.' })).toEqual([newer]);
  });

  test('says the term isn’t as the reader saw it: deleted, or the suggestion it accepts dismissed', () => {
    expect(
      changeTerm(emptyStore(), 'bucket', { kind: 'dismiss', suggestion: offered(10, AT) }),
    ).toEqual({
      kind: 'stale',
      term: undefined,
    });
    const store = bucketOffered();
    expect(
      changeTerm(store, 'bucket', {
        kind: 'accept',
        suggestion: { from: 11, at: AT },
        base: 'The tokens a tenant has.',
      }),
    ).toEqual({ kind: 'stale', term: store.terms.get('bucket') });
  });
});
