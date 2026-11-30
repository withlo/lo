// The merge feature in the window: the header's merge status and the merge panel it opens, with
// the panel's keys; the dialog that confirms a merge and follows it, and the banners for one that
// needs the reader and for a pull request that left its merge queue. Main sends each view's
// status, its place in a merge queue, and each merge it sent, as they change; a closed view's
// status and place are forgotten. And approve and ship, `⌘⇧⏎`: its dialog, and the banner for what
// the auto-merge watch did about a push after your approval.

import { handlers } from '@lo/ui/commands';
import { createElement } from 'react';

import type { WindowFeature } from '../../../window/features.ts';
import { defineView } from '../../../window/slots.tsx';
import {
  activeTab,
  banners,
  dialogs,
  headerStatus,
  onClosed,
  onSwitch,
} from '../../tab/window/shared.ts';
import keys from '../keys.ts';
import {
  canEdit,
  canOpen,
  canStep,
  closePanel,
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
import { MergeConfirm } from './MergeConfirm.tsx';
import { MergeHeader } from './MergeHeader.tsx';
import {
  askAgain,
  autoMergeFromPanel,
  canAutoMerge,
  canMerge,
  canOverride,
  catchUpJobs,
  heardJob,
  leaveMerging,
  mergeFromPanel,
  overrideFromPanel,
} from './merging.ts';
import { OutcomeBanner, outcomeSwitch } from './OutcomeBanner.tsx';
import { followStacks } from './placing.ts';
import { forgetQueued, takeQueued } from './queued.ts';
import { ShipDialog } from './ShipDialog.tsx';
import {
  canShip,
  followShipJobs,
  heardShip,
  heardWatched,
  leaveShipping,
  shipFromTab,
  watchedOver,
} from './shipping.ts';
import { forgetStatus, jobOf, takeStatus } from './store.ts';
import { WatchedBanner, watchedSwitch } from './WatchedBanner.tsx';

/** The merge of the pull request on screen whose end Lo can't tell, or why there's none. */
function unsure(): { key: string } | string {
  const tab = activeTab();
  const job = tab?.kind === 'pull' ? jobOf(tab) : undefined;
  return job?.state.kind === 'unknown' ? job : 'No merge to check';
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
    merge: { run: mergeFromPanel, enabled: canMerge },
    autoMerge: { run: autoMergeFromPanel, enabled: canAutoMerge },
    override: { run: overrideFromPanel, enabled: canOverride },
    ship: { run: shipFromTab, enabled: canShip, listed: onStatus },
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
    close: { run: () => closePanel() },
    leaveCommit: { run: leaveCommit },
  }),
  views: [
    defineView(headerStatus, {
      id: 'merge.status',
      order: 10,
      render: ({ tab }) => createElement(MergeHeader, { tab }),
    }),
    // With the other dialogs that write: submit, delete.
    defineView(dialogs, {
      id: 'merge.confirm',
      order: 40,
      render: () => createElement(MergeConfirm),
    }),
    defineView(dialogs, {
      id: 'merge.ship',
      order: 41,
      render: () => createElement(ShipDialog),
    }),
    // Before the other features' banners: a merge that failed matters more than any of them.
    defineView(banners, {
      id: 'merge.outcome',
      order: 5,
      render: ({ tab }) => createElement(OutcomeBanner, { tab }),
      ...outcomeSwitch,
    }),
    // After a merge's outcome, before the other features' banners: the reader learns it won't
    // merge as they expected.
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
    main().subscribe('ships', heardShip);
    main().subscribe('watched', heardWatched);
    main().subscribe('watchedOver', watchedOver);
    // Where a pull request sits among its stack's layers, which the merge panel asks again as they
    // move.
    followStacks();
    followShipJobs();
    onClosed(forgetStatus);
    onClosed(forgetQueued);
    onSwitch({
      leave(view) {
        leaveMerging(view);
        leaveShipping(view);
      },
    });
    catchUpJobs();
  },
} satisfies WindowFeature;
