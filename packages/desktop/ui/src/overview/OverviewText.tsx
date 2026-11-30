import { Fragment, useContext, type ReactNode } from 'react';

import type { Text } from '@lo/markdown';

import { textLines } from '../markdown/index.ts';
import { Term } from './Term.tsx';
import { MentionsContext } from './terms.ts';

/**
 * A run of an overview's plain text, with the terms Lo found in it drawn as the writer's links to
 * terms are.
 */
export function OverviewText({ node }: { node: Text }) {
  const found = useContext(MentionsContext).in.get(node);
  if (!found) return textLines(node.value);
  // Each by where it starts, and a term by which it is, so one stays the one it was, with focus, as
  // more are found, and no other takes its place.
  const parts: ReactNode[] = [];
  const plain = (from: number, to: number) => {
    if (to > from) {
      parts.push(<Fragment key={`${from}`}>{textLines(node.value.slice(from, to))}</Fragment>);
    }
  };
  let from = 0;
  for (const { start, end, key } of found) {
    plain(from, start);
    parts.push(
      <Term key={`${start} ${key}`} term={{ kind: 'term', key }}>
        {textLines(node.value.slice(start, end))}
      </Term>,
    );
    from = end;
  }
  plain(from, node.value.length);
  return parts;
}
