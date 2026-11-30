// Which definition an overview shows for each term and what it is there: the repository's for every
// term they hold, the overview's own for one they don't and one it suggests another definition of,
// what waits for the pull request, or didn't join as it merged, over both, and the overview's own
// for everything while there are none or Lo can't read them; and what the line at its top counts.

import { definitionBlocks, parseArtifact, type ParsedArtifact } from '@lo/artifact';
import { describe, expect, it } from 'vitest';

import type { StoredTerm, WaitingTerm } from '../jobs.ts';
import {
  addsTerm,
  definitionsOf,
  glossaryOf,
  ignoredBy,
  namesOf,
  sameDefinition,
  waitingFor,
  type Subject,
} from './definitions.ts';
import type { RepoTerms, Terms } from './terms.ts';

const REPO = { owner: 'rozed-dev', name: 'e2e' };

/** An overview of pull request #264 whose glossary holds `items`, each linked from its text. */
function overviewOf(...items: string[]): ParsedArtifact {
  const links = items.map((item) => {
    const name = /^- \*\*(.+?)\*\*/.exec(item)?.[1] ?? '';
    return `[${name}](term:${name.toLowerCase()})`;
  });
  return parseArtifact(
    `---\nformat: 1\npr: 264\ncommit: ${'c'.repeat(40)}\n---\n\n## tl;dr\n\n${links.join(' ')}\n\n## Glossary\n\n${items.join('\n')}\n`,
  );
}

/** A term the repository's definitions hold, written by `from`, with `more`. */
function stored(term: string, definition: string, more: Partial<StoredTerm> = {}): StoredTerm {
  return {
    key: term.toLowerCase(),
    term,
    definition,
    blocks: definitionBlocks(definition) ?? [],
    aliases: [],
    written: 'agent',
    by: { login: 'ravi-k' },
    from: 200,
    at: '2026-11-20T10:00:00Z',
    suggestions: [],
    changes: [],
    ...more,
  };
}

/** A term that waits for a pull request, added by a person, with `more`. */
function waits(term: string, definition: string, more: Partial<WaitingTerm> = {}): WaitingTerm {
  return {
    key: term.toLowerCase(),
    term,
    definition,
    blocks: definitionBlocks(definition) ?? [],
    aliases: [],
    written: 'human',
    by: { login: 'elle-kzn' },
    at: '2026-11-21T10:00:00Z',
    ...more,
  };
}

/** The repository's definitions, read, holding `held`. */
function read(...held: StoredTerm[]): RepoTerms {
  return readWith({}, ...held);
}

/** `known`, read long enough since pull request #264 merged to say what didn't join. */
function late(known: RepoTerms): RepoTerms {
  return known.kind === 'read' ? { ...known, merged: 264 } : known;
}

/** The repository's definitions, read, holding `held`, with what waits for each pull request. */
function readWith(waiting: Record<number, WaitingTerm[]>, ...held: StoredTerm[]): RepoTerms {
  const terms: Terms = {
    format: 1,
    terms: new Map(held.map((term) => [term.key, term])),
    names: new Map(
      held.flatMap((term) => [
        [term.key, term.key],
        ...term.aliases.map((alias): [string, string] => [alias.toLowerCase(), term.key]),
      ]),
    ),
    waiting: new Map(Object.entries(waiting).map(([pr, list]) => [Number(pr), list])),
  };
  return {
    kind: 'read',
    repository: REPO,
    terms,
    saved: false,
    checkedAt: 0,
    problem: null,
    readable: true,
  };
}

const OPEN: Subject = { kind: 'pull', number: 264, state: 'open' };
const DRAFT: Subject = { kind: 'pull', number: 264, state: 'draft' };
const MERGED: Subject = { kind: 'pull', number: 264, state: 'merged' };
const CLOSED: Subject = { kind: 'pull', number: 264, state: 'closed' };
/** A stack's, read at its layer #264. */
const STACK: Subject = { kind: 'stack', number: 264, state: 'open' };

function shown(parsed: ParsedArtifact, terms: RepoTerms, subject: Subject = OPEN) {
  return definitionsOf(glossaryOf(parsed.tree.blocks), parsed.glossary, terms, subject);
}

/** The text a term shows. */
function textOf(definitions: ReturnType<typeof shown>, key: string): string {
  const blocks = definitions.of(key)?.blocks ?? [];
  return (
    JSON.stringify(blocks)
      .match(/"value":"[^"]*"/g)
      ?.join('') ?? ''
  );
}

describe('which definition shows', () => {
  it("is the repository's for every term they hold, the overview's own for the rest", () => {
    const parsed = overviewOf('- **Bucket**: An old definition.', '- **Tenant**: Whoever pays.');
    const definitions = shown(
      parsed,
      read(stored('Bucket', 'The tokens a tenant has.'), stored('Tenant', 'Whoever pays.')),
      MERGED,
    );
    expect(definitions.of('bucket')?.kind).toBe('glossary');
    expect(textOf(definitions, 'bucket')).toContain('The tokens a tenant has.');
    expect(definitions.of('tenant')?.kind).toBe('glossary');
    expect(definitions.of('bucket')?.own?.name).toBe('Bucket');
    expect(definitions.of('bucket')?.stored?.by).toEqual({ login: 'ravi-k' });
  });

  it("is the overview's own for one they don't hold, marked or not", () => {
    const parsed = overviewOf(
      '- **Limit** (changed): The most a tenant may take.',
      // Read as unmarked, as an earlier version marked it.
      '- **Quota** (new): How much a tenant may take.',
    );
    for (const subject of [OPEN, DRAFT, STACK, MERGED, CLOSED]) {
      const definitions = shown(parsed, read(stored('Bucket', 'The tokens.')), subject);
      expect(definitions.of('limit')).toMatchObject({ kind: 'own', byline: undefined });
      expect(textOf(definitions, 'limit')).toContain('The most');
      expect(definitions.of('quota')?.kind).toBe('own');
      expect(definitions.marked).toEqual([]);
      expect(definitions.suggests).toBe(0);
    }
  });

  it("is the overview's own for every term while the repository has none, or Lo can't read them", () => {
    const parsed = overviewOf('- **Bucket** (changed): The tokens.', '- **Tenant**: Whoever pays.');
    const none: RepoTerms[] = [
      { kind: 'none', repository: REPO, problem: null },
      { kind: 'unreadable', repository: REPO, why: { kind: 'tooMany' } },
    ];
    for (const terms of none) {
      const definitions = shown(parsed, terms);
      expect(definitions.of('bucket')).toMatchObject({ kind: 'own', stored: undefined });
      expect(definitions.of('tenant')?.kind).toBe('own');
      expect(definitions.suggests).toBe(0);
      expect(definitions.terms).toBe(terms);
    }
  });

  it('is its own while they’re read, one it marks as a suggestion, so it needn’t move once they are', () => {
    const parsed = overviewOf('- **Bucket** (changed): The tokens.', '- **Tenant**: Whoever pays.');
    for (const subject of [OPEN, DRAFT, MERGED]) {
      const definitions = shown(parsed, { kind: 'reading' }, subject);
      expect(definitions.of('bucket')).toMatchObject({ kind: 'suggestion', stored: undefined });
      expect(definitions.of('tenant')?.kind).toBe('own');
      expect(definitions.suggests).toBe(1);
    }
    // One that closed suggests nothing, nor does a stack's.
    for (const subject of [CLOSED, STACK]) {
      expect(shown(parsed, { kind: 'reading' }, subject).of('bucket')?.kind).toBe('own');
    }
  });

  it("is the repository's for a term the text links that only they hold, else none", () => {
    const parsed = parseArtifact(
      `---\nformat: 1\npr: 264\ncommit: ${'c'.repeat(40)}\n---\n\n## tl;dr\n\nA [quota](term:quota) and a [limit](term:limit).\n`,
    );
    const definitions = shown(parsed, read(stored('Quota', 'How much.')));
    expect(definitions.of('quota')).toMatchObject({
      name: 'Quota',
      kind: 'glossary',
      own: undefined,
    });
    expect(definitions.of('limit')).toBeUndefined();
    expect(definitions.marked).toEqual([]);
    expect(definitions.rest).toEqual([]);
  });

  it('finds a term by one of its aliases', () => {
    const parsed = overviewOf('- **Buckets**: Old words.');
    const definitions = shown(
      parsed,
      read(stored('Bucket', 'The tokens.', { aliases: ['buckets'] })),
      MERGED,
    );
    expect(definitions.of('buckets')).toMatchObject({
      name: 'Buckets',
      kind: 'glossary',
      stored: { key: 'bucket' },
    });
  });
});

/** Bucket in the repository's definitions, with a suggestion from pull request `from`. */
function offered(from: number, written: 'agent' | 'human' = 'agent'): StoredTerm {
  return stored('Bucket', 'The tokens a tenant has.', {
    suggestions: [
      {
        definition: 'The tokens a tenant holds.',
        blocks: [],
        written,
        by: { login: 'mona' },
        from,
        at: '2026-11-22T10:00:00Z',
      },
    ],
  });
}

describe('a suggestion', () => {
  const parsed = overviewOf(
    // In them with another definition.
    '- **Bucket** (changed): The tokens a tenant holds.',
    // Unmarked, and in them with another definition, as after an edit in Lo: theirs.
    '- **Tenant**: Whoever   pays.\n  Monthly.',
    // In them with this definition, but for its spaces: theirs.
    '- **Token** (changed): One   request.',
  );
  const terms = read(
    stored('Bucket', 'The tokens a tenant has.'),
    stored('Tenant', 'Whoever pays.'),
    stored('Token', 'One request.'),
  );

  it('is a term the overview marks, open, where theirs is another, over theirs and who that’s by', () => {
    for (const subject of [OPEN, DRAFT, { ...OPEN, state: undefined }]) {
      const definitions = shown(parsed, terms, subject);
      expect(definitions.of('bucket')).toMatchObject({
        kind: 'suggestion',
        stored: { definition: 'The tokens a tenant has.' },
        byline: { by: { login: 'ravi-k' }, from: 200 },
      });
      expect(textOf(definitions, 'bucket')).toContain('holds.');
      expect(definitions.of('tenant')?.kind).toBe('glossary');
      expect(textOf(definitions, 'tenant')).toBe('"value":"Whoever pays."');
      expect(definitions.of('token')?.kind).toBe('glossary');
      expect(definitions.marked.map(({ name }) => name)).toEqual(['Bucket']);
      expect(definitions.rest.map(({ name }) => name)).toEqual(['Tenant', 'Token']);
      expect(definitions.suggests).toBe(1);
    }
  });

  it('merged, shows while they still hold it; closed, or in a stack’s overview, not at all', () => {
    const held = shown(parsed, read(offered(264)), MERGED);
    expect(held.of('bucket')?.kind).toBe('suggestion');
    expect(textOf(held, 'bucket')).toContain('holds.');
    expect(held.suggests).toBe(1);
    // Accepted, dismissed, another's, or a person's, not the overview's.
    for (const left of [terms, read(offered(265)), read(offered(264, 'human'))]) {
      const gone = shown(parsed, left, MERGED);
      expect(gone.of('bucket')?.kind).toBe('glossary');
      expect(textOf(gone, 'bucket')).toContain('has.');
      expect(gone.suggests).toBe(0);
    }
    for (const subject of [CLOSED, STACK]) {
      expect(shown(parsed, read(offered(264)), subject).of('bucket')?.kind).toBe('glossary');
    }
  });

  it('counts once for a term marked under its name and an alias alike', () => {
    const both = overviewOf(
      '- **Bucket** (changed): The tokens a tenant holds.',
      '- **Buckets** (changed): The tokens a tenant holds.',
    );
    const definitions = shown(
      both,
      read(stored('Bucket', 'The tokens.', { aliases: ['buckets'] })),
    );
    expect(definitions.marked.map(({ name }) => name)).toEqual(['Bucket', 'Buckets']);
    expect(definitions.suggests).toBe(1);
  });

  it('is listed with what waits first, each group by name', () => {
    const list = overviewOf(
      '- **zeta** (changed): Z.',
      '- **Alpha**: A.',
      '- **beta**: B.',
      '- **Gamma**: G.',
      '- **item10** (changed): Ten.',
      '- **item9** (changed): Nine.',
    );
    const definitions = shown(
      list,
      readWith(
        { 264: [waits('beta', 'Bee.')] },
        ...['zeta', 'item10', 'item9'].map((name) => stored(name, 'Another.')),
      ),
    );
    expect(definitions.marked.map(({ name }) => name)).toEqual(['beta', 'item9', 'item10', 'zeta']);
    expect(definitions.rest.map(({ name }) => name)).toEqual(['Alpha', 'Gamma']);
  });
});

describe('what waits for the pull request', () => {
  const parsed = overviewOf('- **Bucket**: The tokens a tenant holds.');
  const bucket = waits('Bucket', 'A pool of tokens.', { aliases: ['token pool'] });

  it('shows over the overview’s own while the pull request is open, by any of its names', () => {
    const terms = readWith({ 264: [bucket], 265: [waits('Lease', 'How long.')] });
    for (const subject of [OPEN, DRAFT, STACK]) {
      const definitions = shown(parsed, terms, subject);
      expect(definitions.of('bucket')).toMatchObject({
        kind: 'waiting',
        waiting: { by: { login: 'elle-kzn' } },
        own: { name: 'Bucket' },
        byline: undefined,
      });
      expect(textOf(definitions, 'bucket')).toContain('A pool of tokens.');
      expect(definitions.of('token pool')).toMatchObject({ kind: 'waiting', name: 'Bucket' });
      // Another pull request's.
      expect(definitions.of('lease')).toBeUndefined();
      expect(definitions.waits).toBe(1);
      expect(definitions.waiting).toEqual([bucket]);
    }
  });

  it('waits for nothing on one closed or not known yet', () => {
    const terms = readWith({ 264: [bucket] });
    const closed: Subject = { ...STACK, state: 'closed' };
    for (const subject of [CLOSED, closed, { ...OPEN, state: undefined }]) {
      const definitions = shown(parsed, terms, subject);
      expect(definitions.of('bucket')?.kind).toBe('own');
      expect(definitions.waiting).toEqual([]);
      expect(definitions.waits).toBe(0);
    }
  });

  it('may have joined once it merges, until a read since says what didn’t, and for nothing kept from before', () => {
    const terms = readWith({ 264: [bucket] });
    const other: RepoTerms = terms.kind === 'read' ? { ...terms, merged: 265 } : terms;
    for (const known of [terms, other]) {
      const definitions = shown(parsed, known, MERGED);
      expect(definitions.of('token pool')).toMatchObject({
        kind: 'unsettled',
        waiting: { by: { login: 'elle-kzn' } },
      });
      // In its place, and nothing to add.
      expect(definitions.marked.map(({ name }) => name)).toEqual(['Bucket']);
      expect(addsTerm(definitions.of('bucket')!)).toBe(false);
      expect([definitions.waits, definitions.late]).toEqual([1, 0]);
      expect(definitions.waiting).toBe(waitingFor(known, OPEN));
    }
    const kept: RepoTerms = terms.kind === 'read' ? { ...terms, saved: true, merged: 264 } : terms;
    const saved = shown(parsed, kept, MERGED);
    expect(saved.of('bucket')?.kind).toBe('own');
    expect([saved.waits, saved.late, saved.waiting]).toEqual([0, 0, []]);
  });

  it('shows what didn’t join as it merged, first in the list, by any of its names, and counts it', () => {
    const list = overviewOf('- **Bucket**: The tokens a tenant holds.', '- **Alpha**: A.');
    const terms = late(readWith({ 264: [bucket], 265: [waits('Lease', 'How long.')] }));
    for (const subject of [MERGED, { ...STACK, state: 'merged' as const }]) {
      const definitions = shown(list, terms, subject);
      expect(definitions.of('token pool')).toMatchObject({
        kind: 'late',
        waiting: { by: { login: 'elle-kzn' } },
        stored: undefined,
      });
      expect(textOf(definitions, 'bucket')).toContain('A pool of tokens.');
      expect(definitions.marked.map(({ name }) => name)).toEqual(['Bucket']);
      expect(addsTerm(definitions.of('bucket')!)).toBe(true);
      expect(definitions.of('lease')).toBeUndefined();
      expect([definitions.waits, definitions.late]).toEqual([0, 1]);
      expect(definitions.waiting).toEqual([bucket]);
    }
  });

  it('shows one that didn’t join over the definition they have by then, and nothing of the same one', () => {
    const own = overviewOf('- **Bucket** (changed): The tokens a tenant holds.');
    const lease = waits('Lease', 'How long.');
    const held = [stored('Bucket', 'The tokens.'), stored('Lease', 'How  long.')];
    const terms = late(readWith({ 264: [bucket, lease] }, ...held));
    const definitions = shown(own, terms, MERGED);
    expect(definitions.of('bucket')).toMatchObject({
      kind: 'late',
      stored: { definition: 'The tokens.' },
    });
    expect(textOf(definitions, 'bucket')).toContain('A pool of tokens.');
    // The glossary has it: there's nothing to add.
    expect(addsTerm(definitions.of('bucket')!)).toBe(false);
    expect(definitions.of('lease')?.kind).toBe('glossary');
    expect([definitions.waits, definitions.late, definitions.suggests]).toEqual([0, 1, 0]);
    // The same list for the same definitions, and theirs where it's all of it.
    expect(waitingFor(terms, MERGED)).toBe(definitions.waiting);
    const alone = late(readWith({ 264: [bucket] }));
    expect(waitingFor(alone, MERGED)).toBe(waitingFor(alone, OPEN));
  });

  it('is a suggestion where they hold another definition by then, and nothing where it’s the same', () => {
    const other = shown(parsed, readWith({ 264: [bucket] }, stored('Bucket', 'The tokens.')));
    expect(other.of('bucket')).toMatchObject({
      kind: 'suggestion',
      stored: { definition: 'The tokens.' },
    });
    expect(textOf(other, 'bucket')).toContain('A pool of tokens.');
    expect([other.suggests, other.waits]).toEqual([1, 0]);
    const same = shown(parsed, readWith({ 264: [bucket] }, stored('Bucket', 'A pool  of tokens.')));
    expect(same.of('bucket')?.kind).toBe('glossary');
    expect([same.suggests, same.waits]).toEqual([0, 0]);
  });

  it('counts what joined as the pull request merged: first defined from it, by a person', () => {
    const old = {
      definition: 'Tokens.',
      blocks: [],
      written: 'human' as const,
      by: { login: 'elle-kzn' },
      from: 264,
      at: '2026-11-01T10:00:00Z',
    };
    const terms = read(
      stored('Bucket', 'A pool.', { from: 264, written: 'human' }),
      // Edited since.
      stored('Lease', 'How long, now.', { from: 'lo', written: 'human', changes: [old] }),
      // An accepted suggestion of it, another pull request's, and one of an overview's.
      stored('Tenant', 'Who.', { from: 264, changes: [{ ...old, from: 200 }] }),
      stored('Quota', 'How much.', { from: 265, written: 'human' }),
      stored('Limit', 'The most.', { from: 264, written: 'agent' }),
    );
    expect(shown(parsed, terms, MERGED).joined).toBe(2);
    for (const subject of [OPEN, CLOSED, STACK]) {
      expect(shown(parsed, terms, subject).joined).toBe(0);
    }
    // The first may be one they no longer keep.
    const full = stored('Lease', 'Now.', { changes: Array.from({ length: 50 }, () => old) });
    expect(shown(parsed, read(full), MERGED).joined).toBe(0);
  });
});

/** The keys of a list of the terms ignored that holds `entries`. */
const keys = (...entries: string[]) => new Set(entries.map((each) => each.toLowerCase()));

describe('the terms the reader ignores', () => {
  it('go by the repository’s name for the term, with its aliases and the overview’s own as others', () => {
    const parsed = overviewOf('- **Buckets**: Old words.', '- **Lease**: How long.');
    const definitions = shown(
      parsed,
      read(stored('Bucket', 'The tokens.', { aliases: ['buckets', 'token bucket'] })),
    );
    expect(namesOf(definitions.of('buckets')!)).toEqual({
      name: 'Bucket',
      also: ['Buckets', 'token bucket'],
    });
    expect(namesOf(definitions.of('lease')!)).toEqual({ name: 'Lease', also: [] });
  });

  it('are matched by any of those names, and still listed and counted, plain', () => {
    const parsed = overviewOf('- **Buckets** (changed): Other words.', '- **Lease**: How long.');
    const terms = read(stored('Bucket', 'The tokens.', { aliases: ['buckets', 'token bucket'] }));
    for (const entry of ['bucket', 'BUCKETS', 'token  bucket']) {
      const definitions = definitionsOf(
        glossaryOf(parsed.tree.blocks),
        parsed.glossary,
        terms,
        OPEN,
        keys(entry.replace(/\s+/gu, ' ')),
      );
      expect(definitions.of('buckets')?.ignored).toBe(true);
      expect(definitions.of('lease')?.ignored).toBe(false);
      expect(definitions.marked.map(({ name }) => name)).toEqual(['Buckets']);
    }
    expect(shown(parsed, terms).of('buckets')?.ignored).toBe(false);
    expect(ignoredBy(keys('lease'), { name: 'Lease', also: [] })).toBe(true);
  });

  it('take in a term only the repository’s definitions hold, as the text links it', () => {
    const parsed = parseArtifact(
      `---\nformat: 1\npr: 264\ncommit: ${'c'.repeat(40)}\n---\n\n## tl;dr\n\nA [quota](term:quota).\n`,
    );
    const definitions = definitionsOf(
      [],
      parsed.glossary,
      read(stored('Quota', 'How much.')),
      OPEN,
      keys('quota'),
    );
    expect(definitions.of('quota')?.ignored).toBe(true);
  });
});

describe('two definitions', () => {
  it('are the same but for the runs of spaces in them', () => {
    expect(sameDefinition('One  request.', ' One request. ')).toBe(true);
    expect(sameDefinition('One request.', 'One request')).toBe(false);
  });
});
