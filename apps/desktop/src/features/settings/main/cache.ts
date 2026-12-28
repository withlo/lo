// What Settings asks of the cache: how much room the local copies and comments take, and clearing
// them with the answers Lo saved from GitHub. Nothing here calls Electron, so it runs under unit
// tests.

import type { Cache, GitStatus } from '@lo/git';

import { cacheCleared, cacheUsage, type CacheCleared, type CacheUsage } from '../contract.ts';

/** What these need of git: the cache of local copies once it's open, and what Lo found of git. */
export interface Copies {
  readonly cache: Pick<Cache, 'size' | 'cap' | 'clear'> | undefined;
  readonly status: { readonly status: GitStatus['status'] } | undefined;
}

/**
 * How much room the local copies take against the cap, or why there are none, and how much comments
 * and images take, which is what `rooms` say in all. Before Lo has looked for git, and while it opens
 * the cache once it has found it, the answer is `checking`; with no git that works there is no
 * cache.
 */
export async function measure(
  { cache, status }: Copies,
  rooms: Iterable<() => Promise<number>> = [],
): Promise<CacheUsage> {
  if (!cache && (status === undefined || status.status === 'found')) return { status: 'checking' };
  let comments = 0;
  for (const room of rooms) comments += await room();
  if (!cache) return cacheUsage.parse({ status: 'unavailable', comments });
  return cacheUsage.parse({ status: 'ready', used: await cache.size(), cap: cache.cap, comments });
}

/** What clears the answers Lo saved from GitHub, which are kept with the accounts. */
export interface Answers {
  clearAnswers(): void;
}

/**
 * Clears what Lo keeps to open pull requests fast: the local copies that aren't in use, which it
 * says how many it had to leave, the answers it saved from GitHub, and what `others` clear (what
 * other features keep, such as overviews' files). Accounts, the pull requests opened lately and
 * every mark are elsewhere, and stay. With no cache, there are no copies to clear but the rest goes
 * all the same.
 *
 * The copies go first: they're most of it, and deleting from the database takes room before it gives
 * any back, which a full disk hasn't got until they're gone. Each part goes whether or not the one
 * before could, and it fails once they all had their turn.
 */
export async function clear(
  { cache }: Pick<Copies, 'cache'>,
  answers: Answers,
  others: Iterable<() => void | Promise<void>> = [],
): Promise<CacheCleared> {
  let left: readonly string[] = [];
  const parts = [
    async () => {
      if (cache) left = await cache.clear();
    },
    () => answers.clearAnswers(),
    ...others,
  ];
  const failed: unknown[] = [];
  for (const clearPart of parts) {
    try {
      await clearPart();
    } catch (error) {
      failed.push(error);
    }
  }
  if (failed.length > 0) throw new AggregateError(failed, 'some of the cache wasn’t cleared');
  return cacheCleared.parse({ kept: left.length });
}
