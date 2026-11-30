// The terms that wait for a pull request to merge, in its overview's Glossary section: rows of it,
// with the overview's own, for those it doesn't list by another name; an overview without the section
// gets one, last, after which only its footnotes come. Its tree is made again with them, sharing
// every other block, so what's drawn of those stays as it is as a term is added.

import type { Definition, OverviewBlock, OverviewTree } from '@lo/artifact';
import { sameGeneration } from '@lo/ui/markdown';

import type { WaitingTerm } from '../jobs.ts';
import type { Standing } from './facts.ts';
import { nameKey } from './terms.ts';

/** The trees last made with what waits, by the tree as it was. */
const made = new WeakMap<
  OverviewTree,
  { readonly waiting: readonly WaitingTerm[]; readonly tree: OverviewTree }
>();

/** An anchor for `name` that no heading of `blocks`' own has. */
export function freeAnchor(blocks: readonly OverviewBlock[], name: string): string {
  const taken = new Set(
    blocks.flatMap((block) => (block.kind === 'heading' ? [block.anchor] : [])),
  );
  let anchor = name;
  for (let count = 1; taken.has(anchor); count++) anchor = `${name}-${count}`;
  return anchor;
}

/**
 * `tree`, an overview's, with `waiting` in its Glossary section: itself where nothing waits that it
 * doesn't list. The same tree each time for the same ones, in the same generation as `tree`.
 */
export function withWaiting(tree: OverviewTree, waiting: readonly WaitingTerm[]): OverviewTree {
  if (waiting.length === 0) return tree;
  const kept = made.get(tree);
  if (kept?.waiting === waiting) return kept.tree;
  const { blocks } = tree;
  const at = blocks.findIndex((block) => block.kind === 'glossary');
  const glossary = blocks[at];
  const listed = glossary?.kind === 'glossary' ? glossary.terms : [];
  const keys = new Set(listed.map((term) => term.key));
  const added = waiting
    .filter((term) => ![term.key, ...term.aliases.map(nameKey)].some((key) => keys.has(key)))
    .map(({ term, key, blocks: children }): Definition => ({ name: term, key, children }));
  let next = tree;
  if (added.length > 0) {
    next = { ...tree, blocks: withTerms(blocks, at, [...listed, ...added]) };
    sameGeneration(next, tree);
  }
  made.set(tree, { waiting, tree: next });
  return next;
}

/** `blocks` with `terms` in its glossary, block `at`, or in a section of its own, last. */
function withTerms(
  blocks: readonly OverviewBlock[],
  at: number,
  terms: Definition[],
): OverviewBlock[] {
  const glossary: OverviewBlock = { kind: 'glossary', terms };
  if (at !== -1) return blocks.toSpliced(at, 1, glossary);
  const heading: OverviewBlock = {
    kind: 'heading',
    level: 2,
    anchor: freeAnchor(blocks, 'glossary'),
    children: [{ kind: 'text', value: 'Glossary' }],
  };
  const end = blocks.at(-1)?.kind === 'footnotes' ? blocks.length - 1 : blocks.length;
  return blocks.toSpliced(end, 0, heading, glossary);
}

/** `standing` with `waiting` in its tree once it shows ({@link withWaiting}). */
export function withWaitingShown(standing: Standing, waiting: readonly WaitingTerm[]): Standing {
  if (standing.kind !== 'shown') return standing;
  const tree = withWaiting(standing.parsed.tree, waiting);
  return tree === standing.parsed.tree
    ? standing
    : { ...standing, parsed: { ...standing.parsed, tree } };
}
