// A permalink to code in a post, as Lo follows it: to its lines in the diff on screen, where that has
// them.

import type { DiffState } from '../../diff/contract.ts';

/** A file's page on GitHub at a commit, by its whole ID, with the lines its address picks out. */
const PERMALINK =
  /^https:\/\/github\.com\/[^/?#]+\/[^/?#]+\/blob\/([\da-f]{40})\/([^?#]+)(?:\?[^#]*)?#L(\d{1,9})(?:C\d+)?(?:-L(\d{1,9})(?:C\d+)?)?$/;

/** Lines of a file, by its path at the head on screen. */
export interface LinkedLines {
  readonly path: string;
  readonly from: number;
  readonly to: number;
}

/**
 * The lines `url` is a permalink to, where `diff`, on screen, has them: at the head it shows, in a
 * file it has. At any other commit the same lines can say something else, so those are GitHub's to
 * show.
 */
export function linesIn(diff: DiffState | undefined, url: string): LinkedLines | undefined {
  const [, commit, address, first, last = first] = PERMALINK.exec(url) ?? [];
  if (address === undefined || !diff || diff.at !== commit) return undefined;
  const path = decoded(address);
  if (path === undefined || !diff.files?.some((file) => file.path.text === path)) return undefined;
  const [from, to] = [Number(first), Number(last)].toSorted((a, b) => a - b);
  return from && to ? { path, from, to } : undefined;
}

function decoded(address: string): string | undefined {
  try {
    return decodeURIComponent(address);
  } catch {
    return undefined;
  }
}
