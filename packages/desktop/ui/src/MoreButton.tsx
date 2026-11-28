import type { MouseEvent } from 'react';

import { Button } from './Button.tsx';
import { UNFOCUSABLE } from './focus.ts';
import { Icon } from './Icon.tsx';
import { openMenuUnder, pressedByKey } from './opener.ts';

export interface MoreButtonProps {
  /** What it's the actions of, where a row has several: "More actions for retry.ts". */
  label?: string | undefined;
  /**
   * `false` for one the keyboard never reaches, in what takes no focus, as a term's card: it's out
   * of the tab order, and a click leaves focus where it was. Its menu's key does what it does.
   */
  focusable?: boolean | undefined;
  /**
   * It's on every card or row of a list, as a comment's is, which its secondary actions are in: it
   * keeps its room, and shows only on the one under the pointer, the one the keyboard is on or has
   * focus in, and while its menu is open (`shy`, in the nearest element marked `data-shy-scope`).
   * `Tab` still stops at it, and shows it.
   */
  shy?: boolean | undefined;
}

/** The words a `⋯` button is named with, and its tooltip. */
export const MORE_ACTIONS = 'More actions';

/**
 * The `⋯` button: anything with a right-click menu has one, which opens that menu under itself.
 * It goes inside the element whose right-click opens the menu, at the end of its row.
 */
export function MoreButton({
  label = MORE_ACTIONS,
  focusable = true,
  shy = false,
}: MoreButtonProps) {
  const button = (
    <Button
      variant="ghost"
      size="sm"
      icon
      aria-label={label}
      aria-haspopup="menu"
      hint={label}
      {...(focusable ? {} : UNFOCUSABLE)}
      onClick={(event: MouseEvent<HTMLButtonElement>) =>
        openMenuUnder(event.currentTarget, pressedByKey(event))
      }
    >
      <Icon name="ellipsis" size={16} />
    </Button>
  );
  return shy ? <span className="flex flex-none shy">{button}</span> : button;
}
