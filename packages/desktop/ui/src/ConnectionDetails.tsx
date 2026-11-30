import type { ReactNode } from 'react';

import { Button } from './Button.tsx';
import { useDetails, type ProblemAction } from './Problem.tsx';
import { StatusActions, StatusLine } from './StatusBar.tsx';

export interface ConnectionDetailsProps {
  /** Why, in a sentence, and when it's tried again: "Offline. Retrying in 8 s.". */
  reason?: ReactNode;
  /** When what's on screen was last checked, where nothing beside the chip says: "Checked 4 min ago". */
  checked?: string | undefined;
  /** The one thing to do about it. */
  action?: ProblemAction | undefined;
  /** What GitHub or the network said, as it came, behind Details. */
  details?: string | undefined;
}

/**
 * What a `ConnectionChip` opens: why the connection isn't as usual, the one thing to do about it,
 * and what came back behind Details.
 */
export function ConnectionDetails({ reason, checked, action, details }: ConnectionDetailsProps) {
  const { more, shown } = useDetails(details, 'pt-8');
  return (
    <>
      <StatusLine>
        {reason}
        {checked !== undefined && <span className="block">{checked}</span>}
      </StatusLine>
      {(action || more) && (
        // One of the popup's parts, so Details takes none of its gaps while it's closed.
        <div>
          <StatusActions flush={!action}>
            {action && (
              <Button
                variant="secondary"
                size="sm"
                busy={action.busy}
                working={action.working}
                onClick={action.onClick}
              >
                {action.label}
              </Button>
            )}
            {more}
          </StatusActions>
          {shown}
        </div>
      )}
    </>
  );
}
