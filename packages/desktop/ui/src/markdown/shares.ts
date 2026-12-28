// How much of its code a document draws as pieces of their own: a diff's lines, a color's stretches
// and the characters nobody sees. Anyone can write tens of thousands in one comment, so they're
// counted over the whole document, and what's past the count is drawn as text.

import { useMemo } from 'react';

import type { Code, Suggestion } from '@lo/markdown';

import { splitFormat } from '../controls.ts';
import { linesOf } from './diffLines.ts';

/**
 * The most of a document's diffs' lines, and of its code's hidden characters, drawn as pieces of
 * their own. Its stretches of color have a limit already, in its tree (`MAX_CODE_TOKENS`).
 */
export const MOST_PIECES = 4_000;

/**
 * The most pieces a document draws in the frame it first shows in. More take a while to draw, so
 * their code comes first, as it will stay, and its color in place after it.
 */
const AT_ONCE = 400;

/** What a block of code may draw as pieces. */
export interface Share {
  /** The most of its lines, for a diff, and of its hidden characters. */
  readonly most: number;
  /** Whether they're few enough to be there in the first frame. */
  readonly atOnce: boolean;
}

/** Whether `node` is drawn as a diff: a row for each line, by the sign it starts with. */
export function isDiff({ language }: Code): boolean {
  return language === 'diff' || language === 'patch';
}

/** How many characters `text` holds that show as a mark each. */
function marksIn(text: string): number {
  return splitFormat(text).filter((piece) => typeof piece !== 'string').length;
}

/**
 * The share of each block of code and suggested change in `blocks`, by its node, in the order
 * they're read. `replaced` are the lines a suggested change replaces where its tree doesn't say.
 */
export function sharesOf(blocks: readonly unknown[], replaced = ''): ReadonlyMap<object, Share> {
  const shares = new Map<object, Share>();
  let left = MOST_PIECES;
  let first = AT_ONCE;
  const grant = (node: object, pieces: number, stretches = 0) => {
    const atOnce = pieces + stretches <= first;
    if (atOnce) first -= pieces + stretches;
    shares.set(node, { most: left, atOnce });
    left -= Math.min(left, pieces);
  };
  for (const node of nodesIn(blocks)) {
    if (isWritten<Code>(node, 'code')) {
      const lines = isDiff(node) ? linesOf(node.text).length : 0;
      grant(node, lines + marksIn(node.text), (node.tokens?.length ?? 0) / 3);
    } else if (isWritten<Suggestion>(node, 'suggestion')) {
      grant(node, marksIn(node.text) + marksIn(node.removed ?? replaced));
    }
  }
  return shares;
}

/** `share`, or `node`'s own where the document it's in says none, as one that isn't a post. */
export function useShare(
  node: Code | Suggestion,
  share: Share | undefined,
  replaced?: string,
): Share {
  return useMemo(
    () => share ?? sharesOf([node], replaced).get(node) ?? NONE,
    [node, share, replaced],
  );
}

const NONE: Share = { most: 0, atOnce: false };

/**
 * Whether `node` is a block of `kind`, by the text it holds too: a link's target can be of the same
 * kind, as one to code in an overview is.
 */
function isWritten<Node extends Code | Suggestion>(node: object, kind: Node['kind']): node is Node {
  return 'kind' in node && node.kind === kind && 'text' in node && typeof node.text === 'string';
}

/**
 * Every node and list in `blocks`, in the order they're read, an extension's own included. It walks
 * with an explicit stack, so no tree can overflow it.
 */
export function* nodesIn(blocks: readonly unknown[]): Generator<object> {
  const stack: unknown[] = [blocks];
  while (stack.length > 0) {
    const node = stack.pop();
    if (typeof node !== 'object' || node === null) continue;
    yield node;
    // Code holds no node, and can hold thousands of numbers (`tokens`).
    if ('kind' in node && node.kind === 'code') continue;
    // What's inside, last first, so the stack gives it back in order.
    const inside: unknown[] = Object.values(node);
    for (let at = inside.length - 1; at >= 0; at--) stack.push(inside[at]);
  }
}
