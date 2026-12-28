// The banner on a pull request's tab once the auto-merge watch acted on a push after your approval:
// it turned auto-merge off, couldn't, or can't tell yet whether the push would merge with your
// approval; or once it can't watch any more. One line names who pushed which revision, and its one
// button acts: "Show r5", the push, once auto-merge is off or the pull request merged or closed;
// "Turn off auto-merge", busy while it's turned off; or the merge panel, where nothing's known.
// Dismissing it forgets what the watch said.

import { Banner, type BannerAction } from '@lo/ui';
import { keyLabels } from '@lo/ui/commands';
import { useStore } from 'zustand';

import { registry } from '../../../window/commands/registry.ts';
import { onRevisions, revisionsOf, useRevisions } from '../../revisions/window/shared.ts';
import {
  onPullView,
  pullOf,
  usePull,
  withoutBidi,
  type BannerSwitch,
  type PullTab,
} from '../../tab/window/shared.ts';
import type { Watched } from '../contract.ts';
import { openPanel } from './actions.ts';
import { newerLabel, seeChanges, turnOffAutoMerge, turningOff } from './merging.ts';
import { dismissWatched, labelsOf } from './shipping.ts';
import { watchedWords, type WatchedWords } from './shipWords.ts';
import { merging, pullKey, shipping, statuses } from './store.ts';

/** What the auto-merge watch last said of `tab`'s pull request, if anything. */
function watchedOf(tab: PullTab): Watched | undefined {
  return shipping.getState().watched.get(pullKey(tab.owner, tab.repo, tab.number));
}

/** What `watched` says on `tab`. */
function wordsOf(tab: PullTab, watched: Watched): WatchedWords {
  const state = pullOf(tab.id)?.header?.state;
  const ended = state === 'merged' || state === 'closed' ? state : undefined;
  return watchedWords(watched, ended, revisionsOf(tab.id)?.revisions, labelsOf(tab.id));
}

/** The banner's button that opens `tab`'s merge panel, which says how its merge stands. */
function panelAction(tab: PullTab): BannerAction {
  const [first] = registry().keysOf('merge.panel');
  return {
    label: 'Merge panel',
    keys: first && keyLabels(first, registry().system),
    onClick: () => openPanel(tab.id, tab.number),
  };
}

export function WatchedBanner({ tab }: { tab: PullTab }) {
  // Read for their changes: what the watch said, who pushed what, whether it merged, and auto-merge
  // being turned off, which lasts until the tab's status says it's off.
  useStore(shipping, (state) => state.watched);
  useStore(merging);
  useStore(statuses, (state) => state.views.get(tab.id));
  useRevisions(tab.id);
  usePull(tab.id);
  const watched = watchedOf(tab);
  if (!watched) return null;
  const words = wordsOf(tab, watched);
  const key = pullKey(tab.owner, tab.repo, tab.number);
  const newer = { from: watched.approved, to: watched.head };
  const actions: Record<typeof words.action, BannerAction> = {
    show: { label: newerLabel(tab.id, newer), onClick: () => seeChanges(tab.id, newer) },
    turnOff: {
      label: 'Turn off auto-merge',
      busy: turningOff(tab),
      working: 'Turning off…',
      onClick: () => {
        void turnOffAutoMerge(tab).then((sent) => {
          if (sent) dismissWatched(key);
        });
      },
    },
    panel: panelAction(tab),
  };
  return (
    <Banner
      tone={words.tone}
      title={withoutBidi(words.title)}
      detail={words.detail === undefined ? undefined : withoutBidi(words.detail)}
      action={actions[words.action]}
      onDismiss={() => dismissWatched(key)}
    />
  );
}

/** What a tab's banner says: while the watch's word on its pull request isn't dismissed. */
export const watchedSwitch: BannerSwitch = {
  said(tab) {
    const watched = watchedOf(tab);
    if (!watched) return undefined;
    const words = wordsOf(tab, watched);
    return { tone: words.tone, title: withoutBidi(words.title) };
  },
  subscribe(tab, listener) {
    // Everything `said` reads: what the watch said, who pushed which revision, and whether it merged.
    const stops = [
      shipping.subscribe(listener),
      onRevisions(listener),
      onPullView(tab.id, listener),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  },
};
