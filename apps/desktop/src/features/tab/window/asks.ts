// What the reader asks a pull request's tab to show in place of the diff on screen: its newest push,
// another comparison, or where the diff starts now that its base branch changed. Every way to ask
// says so here as it's pressed, so the diff can tell what they had in hand then, which what they asked
// for doesn't wait for, from what they take up while it loads. Other features say so and hear it
// through `shared.ts`.

const listeners = new Set<(view: string) => void>();

/** The reader asks view `view` for another diff than the one on screen, now. */
export function asksForDiff(view: string): void {
  for (const listener of listeners) listener(view);
}

/**
 * Calls `listener` with the view each time the reader {@link asksForDiff asks one for another diff},
 * before main hears of it. Returns a function that stops it.
 */
export function onAsksForDiff(listener: (view: string) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
