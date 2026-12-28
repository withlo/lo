// Placing for tests where nothing asks where a pull request sits.

import type { Placing } from '../placing.ts';

export const UNPLACED: Pick<Placing, 'known' | 'of' | 'again'> = {
  known: () => undefined,
  of: () => Promise.reject(new Error('not here')),
  again: () => undefined,
};
