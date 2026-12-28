import { createContext, useContext, type KeyboardEvent, type ReactNode } from 'react';

import type { CopySaid } from './CopyButton.tsx';
import { UNFOCUSABLE } from './focus.ts';
import { useLinkTip } from './Tips.tsx';

/** Whether a modifier is held too, so the key isn't only itself. */
export function modified(event: KeyboardEvent): boolean {
  return event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
}

/** The page a link is to, for its menu. */
export interface LinkPage {
  /** The address its writer gave. */
  readonly url: string;
  /** Shows in the diff the lines it's to, where the diff on screen has them, as following it does. */
  readonly show?: (() => void) | undefined;
}

/** Opens a link's menu at a point in the window. Returns whether it did. */
export type OpenLinkMenu = (
  page: LinkPage,
  at: { readonly x: number; readonly y: number },
) => boolean;

const LinkMenuContext = createContext<OpenLinkMenu>(() => false);

/** Gives the links inside it their menu, which `open` opens as one is right-clicked. */
export function LinkMenu({ open, children }: { open: OpenLinkMenu; children?: ReactNode }) {
  return <LinkMenuContext value={open}>{children}</LinkMenuContext>;
}

/** Whether text selected takes in any of `element`, whose right-click is then the text's. */
function isSelected(element: Element): boolean {
  const selected = element.ownerDocument.getSelection();
  return selected !== null && !selected.isCollapsed && selected.containsNode(element, true);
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
   * The page it's to, where it's one on the web: its right-click opens the link's own menu
   * (`LinkMenu`), ahead of the menu of what it's in.
   */
  page?: LinkPage | undefined;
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
export function Link({
  onFollow,
  children,
  label,
  tip,
  page,
  focusable = true,
  className,
}: LinkProps) {
  const { press, ...tipped } = useLinkTip(tip);
  const openMenu = useContext(LinkMenuContext);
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
      onContextMenu={(event) => {
        if (!page || event.defaultPrevented || isSelected(event.currentTarget)) return;
        if (!openMenu(page, { x: event.clientX, y: event.clientY })) return;
        event.preventDefault();
        // Its tooltip would lie over the menu.
        tipped.onMouseLeave(event);
      }}
    >
      {children}
    </a>
  );
}
