/**
 * What a write's own answer changes in the reads the poller keeps, so what's on screen follows the
 * answer and not the reads after it. A change is laid over what a read holds, and over what a run
 * of it that started before the answer brings, which may be from before the write: so each says the
 * same of a value it was laid over already.
 */

import { unchecked } from '../json.ts';
import type { ReadKind } from './reads.ts';

/** A change to what the read named `name` holds. */
export interface Took {
  readonly name: string;
  readonly change: (value: unknown) => unknown;
  /** Whether it says the pull request merged, which nothing Lo asked for before then takes back. */
  readonly merged?: true;
}

/** `change`, to what the read of `kind` holds. */
export function took<T>(kind: ReadKind<T>, change: (value: T) => T): Took {
  return { name: kind.name, change: (value) => change(unchecked<T>(value)) };
}
