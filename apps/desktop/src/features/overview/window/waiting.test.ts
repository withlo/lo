// The terms that wait for a pull request, as rows of its overview's Glossary section: with the
// overview's own, for those it doesn't list, or in a section of their own, last; and the names Lo
// finds them by, with the repo's, each naming the row the glossary has for it.

import { definitionBlocks, parseArtifact, type OverviewTree } from '@lo/artifact';
import { anchorNames, generationOf } from '@lo/ui/markdown';
import { mentionsIn } from '@lo/ui/overview';
import { describe, expect, it } from 'vitest';

import type { StoredTerm, WaitingTerm } from '../jobs.ts';
import { definitionsOf, glossaryOf } from './definitions.ts';
import { namesIn } from './mentions.ts';
import type { RepoTerms, Terms } from './terms.ts';
import { withWaiting } from './waiting.ts';

function overviewOf(body: string) {
  return parseArtifact(`---\nformat: 1\npr: 264\ncommit: ${'c'.repeat(40)}\n---\n\n${body}\n`);
}

function treeOf(body: string): OverviewTree {
  return overviewOf(body).tree;
}

function waits(term: string, aliases: string[] = []): WaitingTerm {
  const definition = `What ${term} is.`;
  return {
    key: term.toLowerCase(),
    term,
    definition,
    blocks: definitionBlocks(definition) ?? [],
    aliases,
    written: 'human',
    by: { login: 'elle-kzn' },
    at: '2026-11-21T10:00:00Z',
  };
}

/** The last heading of `tree` and the names its glossary lists after it. */
function section(tree: OverviewTree) {
  const heading = tree.blocks.findLast((block) => block.kind === 'heading');
  return {
    anchor: heading?.kind === 'heading' ? heading.anchor : undefined,
    kinds: tree.blocks.slice(heading ? tree.blocks.indexOf(heading) : 0).map(({ kind }) => kind),
    terms: glossaryOf(tree.blocks).map(({ name }) => name),
  };
}

const BODY = '## tl;dr\n\nA cost.\n';

describe('the terms that wait, in an overview’s tree', () => {
  it('are with the overview’s own, for those it doesn’t list by a name of theirs, all else as it was', () => {
    const tree = treeOf(`${BODY}\n## Glossary\n\n- **cost**: What it costs.\n- **buckets**: Them.`);
    const shown = withWaiting(tree, [waits('lease'), waits('Cost'), waits('bucket', ['Buckets'])]);
    expect(section(shown).terms).toEqual(['cost', 'buckets', 'lease']);
    expect(shown.blocks).toHaveLength(tree.blocks.length);
    expect(shown.blocks.slice(0, -1)).toEqual(tree.blocks.slice(0, -1));
    for (const [at, block] of tree.blocks.slice(0, -1).entries()) {
      expect(shown.blocks[at]).toBe(block);
    }
    // What's drawn of the rest stays as it is.
    expect(generationOf(shown)).toBe(generationOf(tree));
  });

  it('have a section of their own, after every block it has, where there’s none', () => {
    expect(section(withWaiting(treeOf(BODY), [waits('lease')]))).toEqual({
      anchor: 'glossary',
      kinds: ['heading', 'glossary'],
      terms: ['lease'],
    });
    // Each by the number it had, the footnotes too, which are drawn under it.
    const noted = treeOf(`## tl;dr\n\nA cost.[^1]\n\n[^1]: A note.`);
    const shown = withWaiting(noted, [waits('lease')]).blocks;
    expect(shown.slice(0, noted.blocks.length)).toEqual(noted.blocks);
    expect(shown.slice(noted.blocks.length).map(({ kind }) => kind)).toEqual([
      'heading',
      'glossary',
    ]);
    // Its heading goes by an anchor no other has, however deep.
    for (const taken of [
      `${BODY}\n### Glossary\n\nOf words.`,
      `${BODY}\n> ### Glossary\n>\n> Of words.`,
    ]) {
      const tree = treeOf(taken);
      expect(anchorNames(tree.blocks)).toContain('glossary');
      expect(section(withWaiting(tree, [waits('lease')])).anchor).toBe('glossary-1');
    }
  });

  it('are the same tree each time for the same ones, and its own where nothing’s added', () => {
    const tree = treeOf(BODY);
    const waiting = [waits('lease')];
    const shown = withWaiting(tree, waiting);
    expect(withWaiting(tree, waiting)).toBe(shown);
    expect(withWaiting(tree, [])).toBe(tree);
    const listing = treeOf(`${BODY}\n## Glossary\n\n- **lease**: Own.`);
    expect(withWaiting(listing, waiting)).toBe(listing);
    // Another term added: the tree follows.
    expect(section(withWaiting(tree, [...waiting, waits('pail')])).terms).toEqual([
      'lease',
      'pail',
    ]);
  });
});

const BUCKET: StoredTerm = {
  ...waits('bucket', ['token bucket']),
  written: 'agent',
  from: 200,
  suggestions: [],
  changes: [],
};
const TERMS: Terms = {
  format: 1,
  terms: new Map([['bucket', BUCKET]]),
  names: new Map([
    ['bucket', 'bucket'],
    ['token bucket', 'bucket'],
  ]),
  waiting: new Map([[264, [waits('lease', ['leases'])]]]),
};
const READ: RepoTerms = {
  kind: 'read',
  repository: { owner: 'rozed-dev', name: 'e2e' },
  terms: TERMS,
  saved: false,
  checkedAt: 0,
  problem: null,
  readable: true,
};

/** The names Lo finds in the text of an overview of #264 in `state`, with {@link READ}. */
const namesOf = (state: 'open' | 'merged' | 'closed') =>
  namesIn(definitionsOf([], [], READ, { kind: 'pull', number: 264, state }));

/** The keys of the terms found in an overview whose body is `body`, with `terms`. */
const found = (
  body: string,
  terms: RepoTerms = READ,
  state: 'open' | 'merged' | 'closed' = 'open',
) => {
  const { tree, glossary } = overviewOf(body);
  const subject = { kind: 'pull', number: 264, state } as const;
  const names = namesIn(definitionsOf(glossaryOf(tree.blocks), glossary, terms, subject));
  if (!names) return undefined;
  return [...mentionsIn(tree.blocks, names).in.values()].flat().map(({ key }) => key);
};

describe('the names Lo finds in the text', () => {
  it('are the repo’s terms’ and those that wait for this pull request, or didn’t join, by each of their names', () => {
    expect(found('## One\n\nTwo leases of a token bucket.')).toEqual(['lease', 'bucket']);
    const merged = found('## One\n\nTwo leases of a token bucket.', READ, 'merged');
    expect(merged).toEqual(['lease', 'bucket']);
    expect(found('## One\n\nTwo leases of a token bucket.', READ, 'closed')).toEqual(['bucket']);
    expect(found('## One\n\nA bucket.', { kind: 'reading' })).toBeUndefined();
  });

  it('are made once for the definitions, and for what waits in them', () => {
    expect(namesOf('open')).toBe(namesOf('open'));
    // As it merges, what waited is the same.
    expect(namesOf('merged')).toBe(namesOf('open'));
    expect(namesOf('closed')).toBe(namesOf('closed'));
    expect(namesOf('open')).not.toBe(namesOf('closed'));
  });

  it('name the row the overview’s glossary has for the term by another of its names', () => {
    const body = '## One\n\nA bucket.\n\n## Glossary\n\n- **token bucket**: Own.';
    expect(found(body)).toEqual(['token bucket']);
  });
});
