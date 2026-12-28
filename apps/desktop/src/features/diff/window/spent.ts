// What `]c` and kin say when there's nowhere further to go: the cursor stays, and a note says what
// there's no more of, and which way.

import type { JumpTo } from '@lo/ui/code';

/** What each of them goes to, as a note says it. */
export const STOPS: Readonly<Record<JumpTo, string>> = {
  change: 'changes',
  file: 'files',
  thread: 'threads',
  note: 'overview notes',
};

/** Says there's no more of `what` that way: "No more changes below". */
export function noMore(what: string, forward: boolean): string {
  return `No more ${what} ${forward ? 'below' : 'above'}`;
}
