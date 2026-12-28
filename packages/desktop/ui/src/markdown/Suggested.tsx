import { useMemo, type ReactNode } from 'react';

import type { Suggestion } from '@lo/markdown';

import { shown, type Purse } from './hidden.tsx';
import { useShare, type Share } from './shares.ts';

/** How a suggested change's removed and added lines are drawn: the diff's tint and sign. */
const TONES = {
  removed: { sign: '−', row: 'bg-diff-del-bg', mark: 'text-diff-del-fg' },
  added: { sign: '+', row: 'bg-diff-add-bg', mark: 'text-diff-add-fg' },
} as const;

/** `text`'s lines as `tone`: each one's sign, then the lines, two elements however many there are. */
function lines(tone: keyof typeof TONES, text: string, purse: Purse): ReactNode {
  const { sign, row, mark } = TONES[tone];
  return (
    <>
      {/* The sign is the diff's, which `del` and `ins` say to a screen reader. */}
      <span aria-hidden="true" className={`ps-12 pe-8 select-none ${row} ${mark}`}>
        {text
          .split('\n')
          .map(() => sign)
          .join('\n')}
      </span>
      <span className={`pe-12 ${row}`}>{shown(text, purse)}</span>
    </>
  );
}

/**
 * A suggested change's lines as the diff draws a change, as code is set: the lines it replaces,
 * where known, in a `del`, over the lines it suggests, in an `ins`, each line with the diff's sign
 * in a gutter of its own and its tint across the row, and the code view's room over and under the
 * pair. `replaced` are the lines it replaces where its tree doesn't say. What it draws is made once.
 */
export function Suggested({
  node,
  replaced,
  share,
}: {
  node: Suggestion;
  replaced: string | undefined;
  share: Share | undefined;
}) {
  const { most } = useShare(node, share, replaced);
  const removed = node.removed ?? replaced;
  return useMemo(() => {
    const purse = { left: most };
    return (
      <pre className="overflow-x-auto bg-bg py-8">
        <code className="grid w-max min-w-full suggestion-lines rounded-none bg-transparent p-0 shadow-none code-text">
          {removed !== undefined && (
            <del className="contents no-underline">{lines('removed', removed, purse)}</del>
          )}
          {node.text !== '' && (
            <ins className="contents no-underline">{lines('added', node.text, purse)}</ins>
          )}
        </code>
      </pre>
    );
  }, [node.text, removed, most]);
}
