import { Problem } from '@lo/ui';
import type { FileProblem, RenderProblem } from '@lo/ui/code';
import { runControl } from '@lo/ui/commands';

import { rootIn } from '../../../window/root.tsx';
import {
  headLoading,
  revisionLabel,
  showNow,
  useHeadOnScreen,
  useRevisions,
} from '../../revisions/window/shared.ts';

/**
 * Draws a file's `Problem` where tab `tab`'s diff view holds it, under the file's header.
 */
export function problemsOf(tab: string): RenderProblem {
  return (host, problem, file) => {
    const root = rootIn(host);
    const draw = (now: FileProblem) => root.render(<Failed tab={tab} file={file} problem={now} />);
    draw(problem);
    return { update: draw, destroy: root.remove };
  };
}

/**
 * The shared `Problem`, inline, whose "Try again" runs its command on the file as the header's own
 * controls do. While a newer push waits for the diff on screen, as for a comment being written in
 * it, "Show r5" shows that: GitHub may no longer have the files of the one before.
 */
function Failed({ tab, file, problem }: { tab: string; file: string; problem: FileProblem }) {
  const revisions = useRevisions(tab);
  useHeadOnScreen(tab);
  const next = headLoading(tab);
  return (
    <Problem
      title={problem.title}
      reason={problem.reason}
      details={problem.details}
      action={{
        label: 'Try again',
        onClick: () => runControl(problem.command, { kind: 'header', file, side: 'new' }),
      }}
      others={
        next === undefined
          ? undefined
          : [
              {
                label: `Show ${revisionLabel(revisions, next) ?? 'latest'}`,
                onClick: () => showNow(tab, next),
              },
            ]
      }
    />
  );
}
