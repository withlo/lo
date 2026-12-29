// How many times each command has been run from the command palette, kept in the database
// (`keys_uses`), so those run most stay near its top once Lo starts again.

import type { Database } from '../../../main/database.ts';

/** The counts kept, by the commands' ids. */
export function usesIn(database: Database): Record<string, number> {
  const rows = database.prepare('SELECT command, uses FROM keys_uses').all();
  return Object.fromEntries(
    rows.flatMap(({ command, uses }) =>
      typeof command === 'string' && typeof uses === 'number' ? [[command, uses]] : [],
    ),
  );
}

/** Counts one more run of command `id`. */
export function countUse(database: Database, id: string): void {
  database
    .prepare(
      'INSERT INTO keys_uses (command, uses) VALUES (?, 1) ON CONFLICT (command) DO UPDATE SET uses = uses + 1',
    )
    .run(id);
}
