// The characters nobody sees in code someone put in a post, such as a right-to-left override, each
// shown where it is: Copy takes the code as it's written, and they change what it says.

import type { ReactNode } from 'react';

import { markTitle, splitFormat, type FormatMark } from '../controls.ts';
import { FORMAT_MARK } from '../ShownText.tsx';
import { useTip } from '../Tips.tsx';

/** How many more marks may be drawn, each an element of its own. */
export interface Purse {
  left: number;
}

/**
 * `text` as it reads, with each hidden character a mark of its code point, as `ShownText` has it.
 * Once `purse` is empty they're only text, as `showFormat` writes them.
 */
export function shown(text: string, purse: Purse): ReactNode {
  const drawn: ReactNode[] = [];
  let words = '';
  for (const [at, piece] of splitFormat(text).entries()) {
    if (typeof piece === 'string') words += piece;
    else if (purse.left <= 0) words += `\u2039${piece.code}\u203A`;
    else {
      purse.left -= 1;
      if (words !== '') drawn.push(words);
      drawn.push(<Mark key={at} mark={piece} />);
      words = '';
    }
  }
  if (drawn.length === 0) return words;
  if (words !== '') drawn.push(words);
  return drawn;
}

/** A hidden character, which the document's one tooltip names, since code can hold thousands. */
function Mark({ mark }: { mark: FormatMark }) {
  const title = markTitle(mark);
  const { ref, onMouseEnter, onMouseLeave } = useTip(title);
  return (
    <span
      ref={ref}
      role="img"
      aria-label={title}
      className={FORMAT_MARK}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      {mark.code}
    </span>
  );
}
