// A term's tags, wherever it's drawn: its card's head and its row in a glossary. Each is a word,
// and a status tone only where it says one: what this pull request does to the term, and the
// suggestions merged ones left on it.

import type { ReactNode } from 'react';

import { Icon } from '../Icon.tsx';
import { Tag } from '../Tag.tsx';

/**
 * What a pull request does to a term: suggests another definition of it, or adds it to the glossary
 * as it merges (`waiting`); or that it was to add it, and merged, without it joining (`late`), or
 * with it not known yet whether it did (`unsettled`).
 */
export type TermMark = 'suggestion' | 'waiting' | 'unsettled' | 'late';

/** What a term's tags say. */
export interface TermMarks {
  /**
   * "Suggestion", on a term the glossary has that the overview defines another way; "Joins at
   * merge", on one added from the pull request; or, once that has merged, "May have joined" until
   * it's known whether it did, and "Not joined yet" where it didn't. Nothing for a term this pull
   * request leaves.
   */
  mark?: TermMark | undefined;
  /** How many suggestions merged pull requests left on it: "2 suggestions". */
  suggestions?: number | undefined;
}

/** "1 suggestion", "2 suggestions". */
export function suggestionsCount(count: number): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? 'suggestion' : 'suggestions'}`;
}

/** A term's tags, in one order: what the pull request does to it, then its suggestions. */
export function TermTags({ mark, suggestions = 0 }: TermMarks) {
  return (
    <>
      {mark === 'suggestion' && <Tag tone="info">Suggestion</Tag>}
      {(mark === 'waiting' || mark === 'unsettled') && (
        <Tag>
          <Icon name="git-merge" size={12} />
          {mark === 'waiting' ? 'Joins at merge' : 'May have joined'}
        </Tag>
      )}
      {mark === 'late' && <Tag>Not joined yet</Tag>}
      {suggestions > 0 && <Tag tone="info">{suggestionsCount(suggestions)}</Tag>}
    </>
  );
}

/**
 * The glossary's definition of a term the overview suggests another of, under the overview's: the
 * "In the glossary" tag, then its words in `lo-fg-muted`, running on from the tag as one paragraph,
 * `lo-sp-6` under what's above it.
 */
export function TermStored({ children }: { children: ReactNode }) {
  return (
    <div className="mt-6 text-fg-muted" data-lo-stored="">
      <Tag>In the glossary</Tag> {children}
    </div>
  );
}
