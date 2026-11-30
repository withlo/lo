// The terms Lo finds in an overview's text: whole words in any case, by a term or its other forms,
// the longest first, the first mention in each section, and none in code, a link, a heading, a
// figure, a table's head or the Glossary section; nor where the writer linked the term.

import { parseArtifact } from '@lo/artifact';
import type { Text } from '@lo/markdown';
import { describe, expect, it } from 'vitest';

import { mentionsIn, termNames, type TermName } from './mentions.ts';

/** The blocks of an overview whose body is `body`. */
function blocksOf(body: string) {
  return parseArtifact(`---\nformat: 1\npr: 264\ncommit: ${'c'.repeat(40)}\n---\n\n${body}\n`).tree
    .blocks;
}

/** The mentions of `names` in `body`, each as it's written there with its key, in order. */
function found(body: string, names: readonly TermName[]): string[] {
  const { in: texts } = mentionsIn(blocksOf(body), termNames(names));
  return [...texts].flatMap(
    ([node, list]: [Text, readonly { start: number; end: number; key: string }[]]) =>
      list.map(({ start, end, key }) => `${node.value.slice(start, end)} → ${key}`),
  );
}

const NAMES: TermName[] = [
  ['bucket', 'bucket'],
  ['buckets', 'bucket'],
  ['token bucket', 'token bucket'],
  ['lease', 'lease'],
  ['React.createContext', 'react.createcontext'],
];

describe('the terms found in an overview’s text', () => {
  it('are whole words in any case, by a term or its other forms', () => {
    expect(found('A Bucket and a LEASE.', NAMES)).toEqual(['Bucket → bucket', 'LEASE → lease']);
    expect(found('Two buckets.', NAMES)).toEqual(['buckets → bucket']);
    expect(found('Bucketed leases release a subbucket, bucket_size, bücket.', NAMES)).toEqual([]);
    // What only touches it isn't part of it.
    expect(found('(bucket), “lease”.', NAMES)).toEqual(['bucket → bucket', 'lease → lease']);
    expect(found('A per-bucket lease’s end.', NAMES)).toEqual(['bucket → bucket', 'lease → lease']);
    expect(found('Uses React.createContext.', NAMES)).toEqual([
      'React.createContext → react.createcontext',
    ]);
  });

  it('are no part of a word with an apostrophe, but for a name’s “’s”', () => {
    const names: TermName[] = [
      ...NAMES,
      ['can', 'can'],
      ['don', 'don'],
      ['re', 're'],
      ['s', 's'],
      ['t', 't'],
      ['buckets’ owner', 'owner'],
    ];
    for (const apostrophe of ["'", '’']) {
      const text = (body: string) => found(body.replaceAll("'", apostrophe), names);
      expect(text("You're sure it don't, can't, d'lease, or bucket'll.")).toEqual([]);
      expect(text("A bucket's, a LEASE'S.")).toEqual(['bucket → bucket', 'LEASE → lease']);
      expect(text("Of 'bucket' and 'lease's end.")).toEqual(['bucket → bucket', 'lease → lease']);
      expect(text("The buckets' end.")).toEqual(['buckets → bucket']);
      expect(text("A buckets' owner.")).toHaveLength(1);
      expect(text("A bucket'sort.")).toEqual([]);
      expect(text("A *bucket*'s *lease*'d.")).toEqual(['bucket → bucket']);
    }
  });

  it('take the longest, whose words are then its own', () => {
    expect(found('A token bucket, then a bucket.', NAMES)).toEqual([
      'token bucket → token bucket',
      'bucket → bucket',
    ]);
    // Written over a line's end, as Markdown wraps it.
    expect(found('A token\nbucket.', NAMES)).toEqual(['token bucket → token bucket']);
    // A second mention of it leaves its words alone.
    expect(found('A token bucket, a token bucket.', NAMES)).toEqual([
      'token bucket → token bucket',
    ]);
  });

  it('are the first mention in each section', () => {
    const body = [
      'A bucket, a bucket.',
      '',
      '## One',
      '',
      'A bucket and buckets.',
      '',
      '> Quoted bucket.',
      '',
      '## Two',
      '',
      '- A lease.',
      '- A bucket, a lease.',
    ].join('\n');
    const keys = mentionsIn(blocksOf(body), termNames(NAMES)).keys;
    expect(found(body, NAMES)).toEqual([
      'bucket → bucket',
      'bucket → bucket',
      'lease → lease',
      'bucket → bucket',
    ]);
    // By the block of the overview's own each is in.
    expect([...keys].map(([block, terms]) => [block, ...terms])).toEqual([
      [0, 'bucket'],
      [2, 'bucket'],
      [5, 'lease', 'bucket'],
    ]);
  });

  it('leave out a term in a section where the writer linked it, by any of its names', () => {
    expect(found('A bucket, then a [bucket](term:bucket), and a lease.', NAMES)).toEqual([
      'lease → lease',
    ]);
    expect(found('A bucket, then [two](term:buckets).', NAMES)).toEqual([]);
    expect(found('## One\n\nA [bucket](term:bucket).\n\n## Two\n\nA bucket.', NAMES)).toEqual([
      'bucket → bucket',
    ]);
    // Linked to a term only the overview defines, it's nothing to the glossary's.
    expect(found('A [pail](term:pail) and a bucket.', NAMES)).toEqual(['bucket → bucket']);
  });

  it('are never in code, a link, a heading, a figure or its words, a table’s head or the glossary', () => {
    const body = [
      '## The bucket',
      '',
      'Code `bucket`, a [bucket](https://example.com), a [bucket](code:src/bucket.ts).',
      '',
      '```ts',
      'bucket',
      '```',
      '',
      ':::code src/bucket.ts#L1-L2',
      ':::',
      '',
      ':::figure figures/flow.svg',
      'How a bucket fills.',
      ':::',
      '',
      '| Bucket |',
      '| --- |',
      '| none |',
      '',
      '## Glossary',
      '',
      '- **bucket**: What a lease is of.',
    ].join('\n');
    expect(found(body, NAMES)).toEqual([]);
  });

  it('are in quotes, lists, tables, walkthroughs, tabs, folds and footnotes', () => {
    const body = [
      '> A bucket.',
      '',
      '## Table',
      '',
      '| Name |',
      '| --- |',
      '| **bucket** |',
      '',
      '## Tabs',
      '',
      ':::tabs',
      ':::tab One',
      'A lease.',
      ':::',
      ':::tab Two',
      'A bucket.',
      ':::',
      ':::',
      '',
      '## Notes',
      '',
      'A note.[^1]',
      '',
      '[^1]: Of a bucket.',
    ].join('\n');
    expect(found(body, NAMES)).toEqual([
      'bucket → bucket',
      'bucket → bucket',
      'lease → lease',
      'bucket → bucket',
      'bucket → bucket',
    ]);
  });

  it('are none in a file’s name, an address or a longer name of code', () => {
    const texts = [
      'See bucket.ts.',
      'In src/bucket now.',
      'At @bucket now.',
      'In bucket/lease now.',
      'A bucket:lease now.',
      'Issue #bucket.',
      'C:\\bucket now.',
    ];
    expect(texts.map((text) => found(text, NAMES))).toEqual(texts.map(() => []));
    // A sentence's end, or a colon before what it says, is neither.
    expect(found('A bucket. A lease: short.', NAMES)).toEqual(['bucket → bucket', 'lease → lease']);
  });

  it('join a word to what’s drawn beside it as other text: bold, code or a break', () => {
    expect(found('**buck**et and `a`bucket, **lease**.', NAMES)).toEqual(['lease → lease']);
  });

  it('are found in scripts written without spaces between words', () => {
    expect(found('これは令牌桶です。', [['令牌桶', 'tb']])).toEqual(['令牌桶 → tb']);
    expect(found('用bucket装', NAMES)).toEqual(['bucket → bucket']);
  });

  it('name the row the overview’s glossary has for the term, by whichever name', () => {
    const names = { ...termNames(NAMES), rows: new Map([['bucket', 'buckets']]) };
    const mentions = mentionsIn(blocksOf('A bucket.'), names);
    expect([...mentions.in.values()].flat().map(({ key }) => key)).toEqual(['buckets']);
    expect([...(mentions.keys.get(0) ?? [])]).toEqual(['buckets']);
  });

  it('take the first term a name is given to, and no name without a letter or past what’s looked for', () => {
    expect(
      found('A pail.', [
        ['pail', 'one'],
        ['Pail', 'two'],
      ]),
    ).toEqual(['pail → one']);
    expect(found('A -- here.', [['--', 'dashes']])).toEqual([]);
    const long = Array.from({ length: 30 }, () => 'bucket').join(' ');
    expect(found(long, [[long, 'long']])).toEqual([]);
  });
});
