import { Problem } from '@lo/ui';
import type { FileProblem, RenderProblem } from '@lo/ui/code';
import { runControl } from '@lo/ui/commands';

import { rootIn } from '../../../window/root.tsx';

/**
 * Draws a file's `Problem` where the diff view holds it, under the file's header: the shared one,
 * inline, whose "Try again" runs its command on the file as the header's own controls do.
 */
export const renderProblem: RenderProblem = (host, problem, file) => {
  const root = rootIn(host);
  const draw = (now: FileProblem) =>
    root.render(
      <Problem
        title={now.title}
        reason={now.reason}
        details={now.details}
        action={{
          label: 'Try again',
          onClick: () => runControl(now.command, { kind: 'header', file, side: 'new' }),
        }}
      />,
    );
  draw(problem);
  return { update: draw, destroy: root.remove };
};
