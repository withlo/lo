// How many times each command has been run from the command palette, which lists those run most near
// its top. The window counts them, and the keys feature has main keep the counts for the next run.

let uses: ReadonlyMap<string, number> = new Map();

/** Keeps that command `id` was run once more: nothing does until {@link startUses}. */
let keep: (id: string) => void = () => undefined;

/** How many times each command has been run from the palette, by its id: none for one never run. */
export function paletteUses(): ReadonlyMap<string, number> {
  return uses;
}

/** Starts from the counts `kept` before this run, and has `keeper` keep each run from now on. */
export function startUses(
  kept: Readonly<Record<string, number>>,
  keeper: (id: string) => void,
): void {
  uses = new Map(Object.entries(kept));
  keep = keeper;
}

/** The palette ran command `id`. */
export function countUse(id: string): void {
  uses = new Map(uses).set(id, (uses.get(id) ?? 0) + 1);
  keep(id);
}
