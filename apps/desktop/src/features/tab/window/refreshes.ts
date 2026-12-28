// What's open over a view of a pull request's tab may do something else for the reader's refresh
// than read it all again, as the merge panel does on a revision that's out of date: other features
// say so through `shared.ts`, and `refresh.ts` asks here first.

/** Does view `view`'s refresh in its place, or says it doesn't. */
export type TakesRefresh = (view: string) => boolean;

const listeners = new Set<TakesRefresh>();

/** Has `takes` asked first each time the reader refreshes, until the function it returns is called. */
export function onRefresh(takes: TakesRefresh): () => void {
  listeners.add(takes);
  return () => {
    listeners.delete(takes);
  };
}

/** Whether something open over view `view` did its refresh in its place. */
export function refreshTaken(view: string): boolean {
  return [...listeners].some((takes) => takes(view));
}
