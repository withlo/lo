// How many times each command was run from the palette, kept in the database.

import { expect, it } from 'vitest';

import { openDatabase } from '../../../main/database.ts';
import { migrate } from '../../../main/migrations.ts';
import { countUse, usesIn } from './uses.ts';

// The feature's migrations, named by their paths in the app, as main finds them.
const migrations = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('../migrations/*.sql', {
      eager: true,
      query: '?raw',
      import: 'default',
    }),
  ).map(([path, sql]) => [path.replace(/^\.\.\//, '/src/features/keys/'), sql]),
);

it('counts each command’s runs apart, for a Lo started again', () => {
  const database = openDatabase(':memory:');
  migrate(database, migrations);
  expect(usesIn(database)).toEqual({});
  for (const id of ['diff.toggle', 'keys.back', 'diff.toggle']) countUse(database, id);
  expect(usesIn(database)).toEqual({ 'diff.toggle': 2, 'keys.back': 1 });
});
