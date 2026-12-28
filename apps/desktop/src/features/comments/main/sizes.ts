// How big the images in posts turned out, as the window measured them, kept from run to run, so that
// each has its box from the first frame the next time it's shown. It's the same for every account:
// an image is found by its address alone, and its size says nothing else of it. Clearing the cache
// clears the table, and so does removing an account, since nothing says which one saw an address.

import type { Database } from '../../../main/database.ts';
import type { MeasuredImage } from '../contract.ts';

/** The most images whose sizes are kept: those measured last. */
export const KEPT_SIZES = 2_000;

export class SizeTable {
  readonly #database: Database;
  readonly #now: () => number;
  readonly #most: number;

  constructor(database: Database, now: () => number = Date.now, most = KEPT_SIZES) {
    this.#database = database;
    this.#now = now;
    this.#most = most;
  }

  /** Every size kept, the newest first. */
  all(): MeasuredImage[] {
    return this.#database
      .prepare('SELECT address, width, height FROM comments_sizes ORDER BY at DESC, address')
      .all()
      .map(({ address, width, height }) => ({
        address: String(address),
        width: Number(width),
        height: Number(height),
      }));
  }

  keep(images: readonly MeasuredImage[]): void {
    this.#database.transaction(() => {
      const row = this.#database.prepare(
        'INSERT INTO comments_sizes (address, width, height, at) VALUES (?, ?, ?, ?) ON CONFLICT (address) DO UPDATE SET width = excluded.width, height = excluded.height, at = excluded.at',
      );
      for (const { address, width, height } of images) row.run(address, width, height, this.#now());
      this.#database
        .prepare(
          'DELETE FROM comments_sizes WHERE address NOT IN (SELECT address FROM comments_sizes ORDER BY at DESC, address LIMIT ?)',
        )
        .run(this.#most);
    });
  }

  /** Keeps no size, as clearing the cache and removing an account do. */
  clear(): void {
    this.#database.prepare('DELETE FROM comments_sizes').run();
  }
}
