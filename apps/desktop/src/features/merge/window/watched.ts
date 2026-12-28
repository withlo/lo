// What the auto-merge watch says of a push after your approval, in the window: a banner on the pull
// request's tab says it, and a toast does while another tab is on screen, until it's dismissed or
// over.

import { notify } from '../../../window/commands/notices.tsx';
import { revisionLabel, revisionsOf } from '../../revisions/window/shared.ts';
import { activeTab, withoutBidi } from '../../tab/window/shared.ts';
import type { Watched, WatchedOver } from '../contract.ts';
import { main } from './main.ts';
import { pullKey, watches } from './store.ts';
import { watchedWords, type Label } from './watchedWords.ts';

/** The labels of view `id`'s revisions, "r2", by head. */
export function labelsOf(id: string): Label {
  return (head) => revisionLabel(revisionsOf(id), head);
}

/**
 * Takes what the auto-merge watch says of a push after your approval: the pull request's tab shows
 * it in a banner, and a toast says it while another tab is on screen.
 */
export function heardWatched(watched: Watched): void {
  const key = pullKey(watched.owner, watched.repo, watched.number);
  watches.setState(new Map(watches.getState()).set(key, watched), true);
  const tab = activeTab();
  const here =
    tab?.kind === 'pull' && pullKey(tab.owner, tab.repo, tab.number) === key ? tab : undefined;
  if (here) return;
  const words = watchedWords(watched, undefined, undefined, () => undefined);
  // Auto-merge left on is a failure; the rest is news that wants a look.
  notify(withoutBidi(`#${watched.number}: ${words.title}`), withoutBidi(words.detail ?? ''), {
    tone: words.tone === 'danger' ? 'danger' : 'warning',
  });
}

/** Forgets what the auto-merge watch said of the pull request `key` names, if anything, and returns it. */
function forgetWatched(key: string): Watched | undefined {
  const kept = new Map(watches.getState());
  const watched = kept.get(key);
  if (watched === undefined) return undefined;
  kept.delete(key);
  watches.setState(kept, true);
  return watched;
}

/** What the auto-merge watch said of a pull request is over, as once another watch of it starts. */
export function watchedOver({ owner, repo, number }: WatchedOver): void {
  forgetWatched(pullKey(owner, repo, number));
}

/** Dismisses what the auto-merge watch said of the pull request `key` names, here and in main. */
export function dismissWatched(key: string): void {
  const watched = forgetWatched(key);
  if (!watched) return;
  main()
    .dismissWatched({ key: watched.key })
    .catch((error: unknown) =>
      console.error('Lo couldn’t keep that a banner was dismissed:', error),
    );
}
