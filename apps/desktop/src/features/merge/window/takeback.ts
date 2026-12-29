// Cancelling a press that main has: in the merge panel, or in the submit dialog, where it starts with an
// approval, for as long as main says something of it hasn't left. Whatever hasn't by then never goes, and
// the reader hears how much of it that was, and what stays changed.

import { notify, saidBy, sayInBar } from '../../../window/commands/notices.tsx';
import { CANCELLED_APPROVAL, HAD_GONE, MAY_GO } from '../../review/contract.ts';
import { withoutBidi } from '../../tab/window/shared.ts';
import type { JobView, Moved } from '../contract.ts';
import { main } from './main.ts';
import { cancelledMerge, couldntCancel, HAD_APPROVED, stays } from './words.ts';

/** A press main has. */
type Press = Pick<JobView, 'key' | 'kind' | 'number' | 'already'>;

/** Says what stays of `press`, cancelled as its base branch moved, once GitHub has answered that. */
async function saysMoved(press: Press): Promise<void> {
  const unsure: Moved = { pr: press.number, to: '', sure: false };
  const moved = await main()
    .moved({ key: press.key })
    .catch(() => unsure);
  if (moved) notify(cancelledMerge(press), withoutBidi(stays(moved)), { tone: 'warning' });
}

/** Has main take back `press`, and says how much of it never goes, which can start with your approval. */
export function cancel(press: Press & { readonly approves: boolean }): void {
  main()
    .letGo({ key: press.key })
    .then(({ went, moved }) => {
      switch (went) {
        case 'all':
        case 'rest': {
          const left = [
            ...(went === 'rest' ? [HAD_APPROVED] : []),
            ...(moved && moved !== 'moving' ? [withoutBidi(stays(moved))] : []),
          ];
          if (left.length > 0) notify(cancelledMerge(press), left.join(' '), { tone: 'warning' });
          else sayInBar(press.approves ? CANCELLED_APPROVAL : cancelledMerge(press));
          if (moved === 'moving') void saysMoved(press);
          return;
        }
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
    .catch((error: unknown) => notify(couldntCancel(press), MAY_GO, { details: saidBy(error) }));
}
