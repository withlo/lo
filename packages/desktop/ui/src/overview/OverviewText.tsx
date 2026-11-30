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
  const parts: ReactNode[] = [];
  let from = 0;
  for (const { start, end, key } of found) {
    if (start > from) parts.push(textLines(node.value.slice(from, start)));
    parts.push(<Term term={{ kind: 'term', key }}>{textLines(node.value.slice(start, end))}</Term>);
    from = end;
  }
  if (from < node.value.length) parts.push(textLines(node.value.slice(from)));
  return parts.map((part, at) => <Fragment key={at}>{part}</Fragment>);
}
