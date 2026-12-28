// The name over code a post shows in place of a permalink to it. Where the diff on screen has those
// lines, at the commit the permalink names, it goes to them there; otherwise it opens their page on
// GitHub, as any link does. Its tooltip says which.

import type { CodeSource } from '@lo/markdown';
import { showFormat } from '@lo/ui';
import { FileLink } from '@lo/ui/markdown';
import type { ReactNode } from 'react';

import { showPlace, useDiffState } from '../../diff/window/shared.ts';
import { linesIn } from './linked.ts';

/**
 * The name over code from `from` in a post on view `view`: `children`, a link to its page, or one to
 * its lines in the diff.
 */
export function SourceLink({
  view,
  from: { url = '', file },
  children,
}: {
  view: string;
  from: CodeSource;
  children: ReactNode;
}) {
  const there = linesIn(useDiffState(view), url);
  if (!there) return children;
  const { path, from, to } = there;
  const lines = from === to ? `line ${from}` : `lines ${from}–${to}`;
  const show = () => showPlace(view, path, from, { from, to });
  return (
    <FileLink
      file={file}
      tip={`Shows ${lines} of ${showFormat(path)} in the diff`}
      page={{ url, show }}
      onFollow={show}
    />
  );
}
