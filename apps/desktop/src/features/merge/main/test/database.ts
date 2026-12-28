/** A new database in memory, with the merge feature's tables, as main has them. */

import { openDatabase, type Database } from '../../../../main/database.ts';
import { migrate } from '../../../../main/migrations.ts';

// The feature's migrations, named by their paths in the app, as main finds them.
const migrations = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('../../migrations/*.sql', {
      eager: true,
      query: '?raw',
      import: 'default',
    }),
  ).map(([path, sql]) => [path.replace(/^\.\.\/\.\.\//, '/src/features/merge/'), sql]),
);

export function database(): Database {
  const opened = openDatabase(':memory:');
  migrate(opened, migrations);
  return opened;
}
