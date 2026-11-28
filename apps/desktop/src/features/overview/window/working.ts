// What's at work on each term of a tab's repository's definitions, besides an edit Edit term is
// saving: a lock, an unlock, or a suggestion accepted or dismissed, as main writes it, until the
// definitions the tab shows hold it. Every change to the term is refused meanwhile with its verb,
// "Locking…", and its control says it.

import { createStore } from 'zustand/vanilla';

/** A change at work on a term: which, its verb, and for a suggestion, the pull request it's from. */
export interface Working {
  readonly kind: 'lock' | 'unlock' | 'accept' | 'dismiss';
  readonly verb: string;
  readonly from?: number | undefined;
}

/** The changes at work, by the tab and the term's key ({@link workKey}). */
export const working = createStore<{ at: ReadonlyMap<string, Working> }>()(() => ({
  at: new Map(),
}));

/** What names term `key` of tab `tab` among the changes at work. */
export function workKey(tab: string, key: string): string {
  return `${tab}\n${key}`;
}

/** The change at work on term `key` of tab `tab`'s definitions, if one is. */
export function workingOn(tab: string, key: string): Working | undefined {
  return working.getState().at.get(workKey(tab, key));
}

/** Puts `work` at work on term `key` of tab `tab`'s definitions, or, undefined, ends it. */
export function setWorking(tab: string, key: string, work: Working | undefined): void {
  const at = new Map(working.getState().at);
  if (work) at.set(workKey(tab, key), work);
  else at.delete(workKey(tab, key));
  working.setState({ at });
}
