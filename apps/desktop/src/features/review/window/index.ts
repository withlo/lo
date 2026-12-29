// The review feature in the window: `A` and `⌘⏎`, which open the submit dialog on the pull request
// on screen, the dialog, the header's "Approve…" and "Submit review…" beside the merge status, the
// status bar's item for your pending review, and the banner that says when it sits on another
// revision than the one on screen. What it knows of each view comes from main:
// your pending review from the comments feature, its revisions from the revisions feature, and how
// submitting stands from this one.

import { handlers } from '@lo/ui/commands';
import { createElement } from 'react';

import type { WindowFeature } from '../../../window/features.ts';
import { defineView } from '../../../window/slots.tsx';
import { onPendingReview } from '../../comments/window/shared.ts';
import {
  banners,
  dialogs,
  headerStatus,
  onActiveTab,
  onClosed,
  onClosing,
  onSwitch,
  status,
} from '../../tab/window/shared.ts';
import keys from '../keys.ts';
import {
  approvable,
  followDialog,
  handingFrom,
  heard,
  leaveAccount,
  leaveSummary,
  leaveWindow,
  leftScreen,
  openDialog,
  pullOnScreen,
  sayUnsaid,
  summariesIn,
} from './actions.ts';
import { main, revisions } from './main.ts';
import { pendingDetail } from './model.ts';
import { OtherRevisionBanner, otherRevisionSwitch } from './OtherRevision.tsx';
import { readNonce } from './page.ts';
import { PendingItem, ReviewButtons } from './Status.tsx';
import { pendings, takeReview, takeRevisions } from './store.ts';
import { SubmitDialog } from './SubmitDialog.tsx';

export default {
  commands: handlers(keys, {
    approve: {
      run: () => {
        const tab = approvable();
        if (typeof tab !== 'string') openDialog(tab, 'APPROVE');
      },
      enabled: () => {
        const tab = approvable();
        return typeof tab === 'string' ? tab : true;
      },
    },
    submit: {
      run: () => {
        const tab = pullOnScreen();
        if (typeof tab !== 'string') openDialog(tab, 'COMMENT');
      },
      enabled: () => {
        const tab = pullOnScreen();
        return typeof tab === 'string' ? tab : true;
      },
      // "Submit review · 3 pending", while your pending review holds comments.
      detail: () => {
        const tab = pullOnScreen();
        return typeof tab === 'string' ? undefined : pendingDetail(pendings.get(tab.id));
      },
    },
  }),
  views: [
    // After the accounts' dialogs, the open box, the file finder and the stack's.
    defineView(dialogs, {
      id: 'review.submit',
      order: 40,
      render: () => createElement(SubmitDialog),
    }),
    // After the merge status.
    defineView(headerStatus, {
      id: 'review.button',
      order: 20,
      render: ({ tab }) => createElement(ReviewButtons, { tab }),
    }),
    defineView(status, {
      id: 'review.pending',
      order: 40,
      render: ({ tab }) => createElement(PendingItem, { tab }),
    }),
    defineView(banners, {
      id: 'review.otherRevision',
      order: 20,
      render: ({ tab }) => createElement(OtherRevisionBanner, { tab }),
      ...otherRevisionSwitch,
    }),
  ],
  start() {
    onPendingReview(takeReview);
    revisions().subscribe('comparison', takeRevisions);
    main().subscribe('submitted', heard);
    main().subscribe('refused', sayUnsaid);
    sayUnsaid();
    onSwitch({
      async left(view, from) {
        return { drafts: await summariesIn(view, from), pending: 0 };
      },
      leave: leaveAccount,
    });
    onClosed(leaveSummary);
    onClosing(handingFrom);
    onActiveTab(leftScreen);
    followDialog();
    void readNonce();
    // What waits to be saved is saved as the window goes, and what was pressed goes.
    window.addEventListener('pagehide', leaveWindow);
  },
} satisfies WindowFeature;
