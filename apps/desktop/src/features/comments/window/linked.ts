// A permalink to code in a post, as Lo follows it: to its lines in the diff on screen, where that has
// them.

import { permalink, type Permalink } from '@lo/markdown';

import type { DiffState } from '../../diff/contract.ts';

/**
 * The lines `url` is a permalink to, where `diff`, on screen, has them: at the head it shows, in a
 * file it has. At any other commit the same lines can say something else, so those are GitHub's to
 * show.
 */
export function linesIn(diff: DiffState | undefined, url: string): Permalink | undefined {
  const lines = permalink(url);
  if (!lines || !diff || diff.at !== lines.commit) return undefined;
  return diff.files?.some((file) => file.path.text === lines.path) ? lines : undefined;
}
