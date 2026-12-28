import { describe, expect, it } from 'vitest';

import { openDatabase } from '../../../main/database.ts';
import { migrate } from '../../../main/migrations.ts';
import { contract } from '../contract.ts';
import { SizeTable } from './sizes.ts';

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

describe('SizeTable', () => {
  it('keeps each image’s last size for the next run, the newest at most', () => {
    const db = database();
    const clock = { now: 1 };
    const table = new SizeTable(db, () => clock.now, 2);
    table.keep([{ address: 'a', width: 1, height: 1 }]);
    clock.now = 2;
    table.keep([{ address: 'b', width: 2, height: 2 }]);
    clock.now = 3;
    table.keep([{ address: 'a', width: 3, height: 4 }]);
    clock.now = 4;
    table.keep([{ address: 'c', width: 5, height: 6 }]);
    const kept = [
      { address: 'c', width: 5, height: 6 },
      { address: 'a', width: 3, height: 4 },
    ];
    expect(new SizeTable(db).all()).toEqual(kept);
    table.clear();
    expect(table.all()).toEqual([]);
  });
});

describe('measured', () => {
  it('takes the sizes of images on GitHub’s hosts alone, in whole pixels an image can have', () => {
    const { input } = contract.requests.measured;
    const image = { address: 'https://camo.githubusercontent.com/a', width: 90, height: 20 };
    const takes = (...images: unknown[]) => input.safeParse({ images }).success;
    expect(takes(image)).toBe(true);
    expect(takes({ ...image, address: 'https://example.com/a.png' })).toBe(false);
    expect(takes({ ...image, address: `${image.address}${'a'.repeat(1_000)}` })).toBe(false);
    for (const width of [0, 1.5, 1e9, '90']) expect(takes({ ...image, width })).toBe(false);
    expect(takes(...Array.from({ length: 101 }, () => image))).toBe(false);
  });
});
