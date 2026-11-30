// Whether the repo's glossary holds a term, so its row expands and its history shows, or why not.

import { definitionBlocks, parseArtifact } from '@lo/artifact';
import { describe, expect, it } from 'vitest';

import type { StoredTerm } from '../jobs.ts';
import { definitionsOf, glossaryOf } from './definitions.ts';
import { GLOSSARY_READING, NO_GLOSSARY, NOTHING_ON_TERM, STORE_TITLE } from './says.ts';
import { heldBy, rowReady } from './termRows.ts';
import type { RepoTerms } from './terms.ts';

const REPO = { owner: 'rozed-dev', name: 'e2e' };

/** An overview of pull request #264 that marks Bucket and defines Credit, unmarked. */
const PARSED = parseArtifact(
  `---\nformat: 1\npr: 264\ncommit: ${'c'.repeat(40)}\n---\n\n## tl;dr\n\n[Bucket](term:bucket) [Credit](term:credit)\n\n## Glossary\n\n- **Bucket** (changed): The tokens a tenant has.\n- **Credit**: What a request spends.\n`,
);

const CREDIT: StoredTerm = {
  key: 'credit',
  term: 'Credit',
  definition: 'What a request spends.',
  blocks: definitionBlocks('What a request spends.') ?? [],
  aliases: [],
  written: 'agent',
  by: { login: 'ravi-k' },
  from: 200,
  at: '2026-11-20T10:00:00Z',
  suggestions: [],
  changes: [],
};

/** The repo's definitions, read, holding Credit. */
const READ: RepoTerms = {
  kind: 'read',
  repository: REPO,
  terms: {
    format: 1,
    terms: new Map([['credit', CREDIT]]),
    names: new Map([['credit', 'credit']]),
    waiting: new Map(),
  },
  saved: false,
  checkedAt: 0,
  problem: null,
  readable: true,
};

/** What the overview shows for the term `key` names, with `terms` and the terms `ignored`. */
function termOf(key: string, terms: RepoTerms, ignored: ReadonlySet<string> = new Set()) {
  const subject = { kind: 'pull', number: 264, state: 'open' } as const;
  const glossary = glossaryOf(PARSED.tree.blocks);
  const term = definitionsOf(glossary, PARSED.glossary, terms, subject, ignored).of(key);
  if (!term) throw new Error(`The overview doesn’t define ${key}.`);
  return term;
}

const NONE: RepoTerms = { kind: 'none', repository: REPO, problem: null };
const UNREADABLE: RepoTerms = { kind: 'unreadable', repository: REPO, why: { kind: 'tooMany' } };

const held = (key: string, terms: RepoTerms) => heldBy(terms, termOf(key, terms));

const ready = (key: string, terms: RepoTerms, ignored?: ReadonlySet<string>) =>
  rowReady({ term: termOf(key, terms, ignored), terms });

describe('what the repo’s glossary holds of a term', () => {
  it('holds a term it has, and has nothing to say of one it doesn’t', () => {
    expect(held('credit', READ)).toBe(true);
    expect(held('bucket', READ)).toBe('');
  });

  it('says why while it’s read, missing, or can’t be read', () => {
    expect(held('credit', { kind: 'reading' })).toBe(GLOSSARY_READING);
    expect(held('credit', NONE)).toBe(NO_GLOSSARY);
    expect(held('credit', UNREADABLE)).toBe(STORE_TITLE);
  });
});

describe('whether a term’s row expands', () => {
  it('does in the list, whether the glossary holds it or not, once that’s known', () => {
    expect(ready('credit', READ)).toBe(true);
    expect(ready('bucket', READ)).toBe(true);
    expect(ready('bucket', NONE)).toBe(true);
    expect(ready('bucket', UNREADABLE)).toBe(true);
    expect(ready('bucket', { kind: 'reading' })).toBe(GLOSSARY_READING);
  });

  it('says there’s nothing to open on a term in the Ignored group', () => {
    expect(ready('credit', READ, new Set(['credit']))).toBe(NOTHING_ON_TERM);
  });
});
