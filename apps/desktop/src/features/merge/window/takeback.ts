// Cancelling an approve and merge that main has: in the submit dialog, while the approval is on its way,
// or in the merge panel, as it's pressed. Whatever of it hasn't left by then never goes, and the reader
// hears how much of it that was.

import { notify, sayInBar } from '../../../window/commands/notices.tsx';
import { CANCELLED_APPROVAL, HAD_GONE } from '../../review/contract.ts';
import type { JobView } from '../contract.ts';
import { main } from './main.ts';
import { cancelledRest, couldntCancel, HAD_APPROVED } from './words.ts';

/** Has main take back `press`, which starts with your approval, and says how much of it never goes. */
export function cancel(press: Pick<JobView, 'key' | 'kind' | 'number' | 'already'>): void {
  main()
    .letGo({ key: press.key })
    .then((went) => {
      switch (went) {
        case 'all':
          sayInBar(CANCELLED_APPROVAL);
          return;
        case 'rest':
          notify(cancelledRest(press), HAD_APPROVED, { tone: 'warning' });
          return;
        case 'left':
          notify(couldntCancel(press), HAD_GONE, { tone: 'warning' });
          return;
        case 'over':
          // How it ended says itself.
          return;
        default:
          went satisfies never;
      }
    })
    .catch((error: unknown) => console.error('Lo couldn’t take the merge back:', error));
}
