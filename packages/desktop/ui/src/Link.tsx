import type { KeyboardEvent, ReactNode } from 'react';

import type { CopySaid } from './CopyButton.tsx';
import { UNFOCUSABLE } from './focus.ts';
import { useLinkTip } from './Tips.tsx';

/** Whether a modifier is held too, so the key isn't only itself. */
export function modified(event: KeyboardEvent): boolean {
  return event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
}

export interface LinkProps {
  /** Follows it, as a click or `⏎` on `link` asks: it opens, or is copied, and that says how it went. */
  onFollow: (link: HTMLElement) => void | Promise<CopySaid>;
  children: ReactNode;
  /** What a screen reader says for it, when its text doesn't say it all. */
  label?: string | undefined;
  /** Where it goes, for the tooltip it shares (`TipsProvider`), and as its description. */
  tip?: string | undefined;
  /**
   * `false` where links take no focus, as in a term's card: it's out of the tab order, and a click on
   * it leaves focus where it was.
   */
  focusable?: boolean | undefined;
  className?: string | undefined;
}

/**
 * A link in a line of text, with no address: the caller follows it. With no `href`, the page itself
 * can't navigate, open a window or drag the address anywhere.
 */
export function Link({ onFollow, children, label, tip, focusable = true, className }: LinkProps) {
  const { press, ...tipped } = useLinkTip(tip);
  return (
    <a
      role="link"
      {...(focusable ? { tabIndex: 0 } : UNFOCUSABLE)}
      {...tipped}
      aria-label={label}
      className={className}
      onClick={(event) => {
        event.preventDefault();
        press(event.currentTarget, onFollow(event.currentTarget), event);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || modified(event)) return;
        event.preventDefault();
        press(event.currentTarget, onFollow(event.currentTarget));
      }}
    >
      {children}
    </a>
  );
}
