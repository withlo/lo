// The merge feature in the window: the header's merge status and the merge panel it opens, with
// the panel's keys, and the banner for a pull request that left its merge queue. Main sends each
// view's status, its place in a merge queue, and each merge it sent, as they change; a closed view's
// status and place are forgotten. And the banner for what the auto-merge watch did about a push after
// your approval.

import { handlers } from '@lo/ui/commands';
import { createElement } from 'react';

import type { WindowFeature } from '../../../window/features.ts';
import { defineView } from '../../../window/slots.tsx';
import {
  activeTab,
  banners,
  headerStatus,
  onClosed,
  onRefresh,
  onSwitch,
} from '../../tab/window/shared.ts';
import keys from '../keys.ts';
import {
  canEdit,
  canOpen,
  canStep,
  edit,
  hasConversation,
  hasPage,
  isOpen,
  leaveCommit,
  move,
  nextConversation,
  onStatus,
  openPanel,
  openReason,
  reasonHasPage,
  stepMethod,
} from './actions.ts';
import { LeftBanner, leftSwitch } from './LeftBanner.tsx';
import { main } from './main.ts';
import { MergeHeader } from './MergeHeader.tsx';
import {
  askAgain,
  autoMergeFromPanel,
  canAutoMerge,
  canShip,
  catchUpJobs,
  heardJob,
  leaveMerging,
  refreshed,
  ship,
} from './merging.ts';
import { forgetQueued, takeQueued } from './queued.ts';
import { forgetStatus, jobOf, takeStatus } from './store.ts';
import { heardWatched, watchedOver } from './watched.ts';
import { WatchedBanner, watchedSwitch } from './WatchedBanner.tsx';
import { canCheck } from './words.ts';

/** The merge of the pull request on screen whose end Lo can't tell, or why there's none. */
function unsure(): { key: string } | string {
  const tab = activeTab();
  const job = tab?.kind === 'pull' ? jobOf(tab) : undefined;
  return job && canCheck(job.state) ? job : 'No merge to check';
}

export default {
  commands: handlers(keys, {
    panel: { run: () => openPanel(), enabled: canOpen, listed: onStatus },
    down: { run: () => move(1), enabled: isOpen },
    up: { run: () => move(-1), enabled: isOpen },
    open: { run: openReason, enabled: hasPage, listed: reasonHasPage },
    nextMethod: { run: () => stepMethod(1), enabled: canStep },
    previousMethod: { run: () => stepMethod(-1), enabled: canStep },
    edit: { run: edit, enabled: canEdit },
    nextThread: { run: nextConversation, enabled: hasConversation },
    autoMerge: { run: autoMergeFromPanel, enabled: canAutoMerge },
    ship: { run: ship, enabled: canShip, listed: onStatus },
    askAgain: {
      run: () => {
        const job = unsure();
        if (typeof job !== 'string') void askAgain(job.key);
      },
      enabled: () => {
        const job = unsure();
        return typeof job === 'string' ? job : true;
      },
      listed: (target) => onStatus(target) && typeof unsure() !== 'string',
    },
    leaveCommit: { run: leaveCommit },
  }),
  views: [
    defineView(headerStatus, {
      id: 'merge.status',
      order: 10,
      render: ({ tab }) => createElement(MergeHeader, { tab }),
    }),
    // Before the other features' banners: the reader learns it won't merge as they expected.
    defineView(banners, {
      id: 'merge.left',
      order: 6,
      render: ({ tab }) => createElement(LeftBanner, { tab }),
      ...leftSwitch,
    }),
    // After those: a push that would have merged with your approval, and what Lo did about it.
    defineView(banners, {
      id: 'merge.watched',
      order: 7,
      render: ({ tab }) => createElement(WatchedBanner, { tab }),
      ...watchedSwitch,
    }),
  ],
  start() {
    main().subscribe('status', takeStatus);
    main().subscribe('jobs', (job) => heardJob(job));
    main().subscribe('queued', takeQueued);
    main().subscribe('watched', heardWatched);
    main().subscribe('watchedOver', watchedOver);
    onClosed(forgetStatus);
    onClosed(forgetQueued);
    onSwitch({ leave: leaveMerging });
    onRefresh(refreshed);
    catchUpJobs();
  },
} satisfies WindowFeature;
