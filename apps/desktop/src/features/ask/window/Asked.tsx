// The question main is asking, as Lo's own dialog: its title, what happens that the title doesn't
// say, then Cancel and the action. `Esc` and a click outside cancel, as Cancel does.

import { Dialog } from '@lo/ui';
import { useSyncExternalStore, type ReactNode } from 'react';

import { answer, asked, subscribeAsked } from './store.ts';

/** The dialog, open while main asks a question. */
export function Asked(): ReactNode {
  const question = useSyncExternalStore(subscribeAsked, asked);
  return (
    <Dialog
      open={question !== null}
      onOpenChange={(next) => {
        if (!next) answer(false);
      }}
      title={question?.title}
      description={question === null || question.detail === '' ? undefined : question.detail}
      size="sm"
      action={question === null ? undefined : { label: question.action, onRun: () => answer(true) }}
      container={document.getElementById('root')}
      testId="asked"
    />
  );
}
