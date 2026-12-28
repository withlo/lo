// The threads you wrote that GitHub may have put on other code, as its answer said: on a newer push
// than the one you wrote it on, or on a removed line once the base branch changed. Each view's, in the
// window's memory, until its tab closes. Their cards say so.

import { tabState } from '../../tab/window/shared.ts';

/** What changed as each view's threads were sent, by their ids: the pull request's head, or its base. */
export const landed = tabState<ReadonlyMap<string, 'head' | 'base'>>(() => new Map());
