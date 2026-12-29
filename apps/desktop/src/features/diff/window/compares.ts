// What a diff compares, by name: two revisions, or the whole pull request at a head, from where it
// starts. And whether one takes up where another leaves off, as a newer push of the same does, so the
// reader goes on in it where they were, with what they have in hand and what they opened. Another
// comparison is another diff.

import type { Ready } from './loader.ts';

type Compared = Pick<Ready, 'at' | 'comparison' | 'compareFrom' | 'first'>;

/** What `ready` compares, as a place in it is kept with. */
export function comparisonOf({ at, comparison, compareFrom, first }: Compared): string {
  return comparison ?? `head:${at}:${first ?? ''}:${compareFrom ?? ''}`;
}

/**
 * What `comparison`, as {@link comparisonOf} has it, compares with: for the whole pull request its
 * base branch, or the commit a stack's layer starts from, and for two revisions, which the revisions
 * feature names `base:head..base:head`, the head of the older.
 */
function comparedWith(comparison: string): string | undefined {
  const whole = /^head:[^:]*:[^:]*:(.*)$/.exec(comparison);
  return whole ? `head:${whole[1]}` : comparison.split('..')[0]!.split(':')[1];
}

/**
 * Whether `next` goes on from `last`, each as {@link comparisonOf} has it: the same, or the same up to
 * another push, or from where its base branch has it start now.
 */
export function goesOnFrom(last: string, next: string): boolean {
  return last === next || comparedWith(last) === comparedWith(next);
}
