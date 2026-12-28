import { describe, expect, it } from 'vitest';

import { openDatabase } from '../../../main/database.ts';
import { migrate } from '../../../main/migrations.ts';
import { MAX_PICTURE, PICTURES_CAP, PictureTable } from './pictures.ts';

const migrations = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('../migrations/*.sql', {
      query: '?raw',
      import: 'default',
      eager: true,
    }),
  ).map(([path, sql]) => [path.replace(/^\.\.\//, '/src/features/comments/'), sql]),
);

function database() {
  const opened = openDatabase(':memory:');
  migrate(opened, migrations);
  return opened;
}

/** `length` bytes, each `value`. */
const bytes = (length: number, value = 0) => new Uint8Array(length).fill(value);

describe('PictureTable', () => {
  it('keeps each picture by its name, the last one kept, for the next run', () => {
    const db = database();
    const table = new PictureTable(db);
    table.keep('a', bytes(3, 1));
    table.keep('a', bytes(2, 2));
    expect(new PictureTable(db).read('a')).toEqual(bytes(2, 2));
    expect(table.read('b')).toBeUndefined();
  });

  it('lets go of those used least recently past its cap, and keeps none too large', () => {
    const clock = { now: 0 };
    const table = new PictureTable(database(), { cap: 10, now: () => clock.now++ });
    table.keep('a', bytes(4));
    table.keep('b', bytes(4));
    table.read('a');
    table.keep('c', bytes(4));
    table.keep('d', bytes(11));
    const kept = ['a', 'b', 'c', 'd'].filter((name) => table.read(name) !== undefined);
    expect(kept).toEqual(['a', 'c']);

    const roomy = new PictureTable(database());
    roomy.keep('most', bytes(MAX_PICTURE));
    roomy.keep('more', bytes(MAX_PICTURE + 1));
    expect(roomy.read('most')).toHaveLength(MAX_PICTURE);
    expect(roomy.read('more')).toBeUndefined();
    expect(PICTURES_CAP).toBe(128 * 1024 * 1024);
  });

  it('forgets those whose name starts as said, to the letter, and all as the cache is cleared', () => {
    const table = new PictureTable(database());
    const names = ['post @a_b 1', 'post @a_b 2', 'post @acb 1', 'post @a% 1'];
    for (const name of names) table.keep(name, bytes(1));
    const kept = () => names.filter((name) => table.read(name) !== undefined);
    table.forget('post @a_b ');
    expect(kept()).toEqual(['post @acb 1', 'post @a% 1']);
    table.clear();
    expect(kept()).toEqual([]);
  });

  it('says that the database can’t give or take a picture, and goes on without', () => {
    const db = database();
    const said: string[] = [];
    const table = new PictureTable(db, { log: (line) => said.push(line) });
    db.exec('DROP TABLE comments_pictures');
    table.keep('a', bytes(1));
    expect(table.read('a')).toBeUndefined();
    table.forget('a');
    expect(said).toHaveLength(3);
  });
});
