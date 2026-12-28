// The name over code a post shows in place of a permalink to it. Where the diff on screen has those
// lines, at the commit the permalink names, it goes to them there; otherwise it opens their page on
// GitHub, as any link does. Its tooltip says which.

import type { CodeSource } from '@lo/markdown';
import { Link } from '@lo/ui';
import type { ReactNode } from 'react';

import { showPlace, useDiffState } from '../../diff/window/shared.ts';
import { withoutBidi } from '../../tab/window/shared.ts';
import { linesIn } from './linked.ts';

/** The name over code from `from` in a post on view `view`: `children`, a link to its page, or its own. */
export function SourceLink({
  view,
  from: { url, file },
  children,
}: {
  view: string;
  from: CodeSource;
  children: ReactNode;
}) {
  const lines = linesIn(useDiffState(view), url);
  if (!lines) return children;
  const { path, from, to } = lines;
  return (
    <Link
      tip={`Shows ${from === to ? `line ${from}` : `lines ${from}–${to}`} in the diff`}
      onFollow={() => showPlace(view, path, from, { from, to })}
    >
      {withoutBidi(file)}
    </Link>
  );
}
