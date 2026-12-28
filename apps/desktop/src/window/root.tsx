// Where the window draws: its own root, and the roots features make in elements React doesn't draw, as
// a code view's are. What's around everything the window draws is given here, to each of them alike,
// since one root shares nothing with another.

import { CopyRoute, LinkMenu, TooltipGroup } from '@lo/ui';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';

import { contract as tabs } from '../features/tab/contract.ts';
import { openLinkMenu } from './commands/menus.tsx';
import { client } from './ipc.ts';

/** How the window copies: through main, since the window may use no clipboard of its own. */
const copy = (text: string) => client(tabs).copy({ text });

/**
 * What everything in the window has around it: its way to copy, its links' menu, and tooltips that
 * follow another at once.
 */
export function Shared({ children }: { children: ReactNode }) {
  return (
    <TooltipGroup>
      <CopyRoute copy={copy}>
        <LinkMenu open={openLinkMenu}>{children}</LinkMenu>
      </CopyRoute>
    </TooltipGroup>
  );
}

/** A root of a feature's own. */
export interface OwnRoot {
  /** Draws `children`, in place of what it drew. */
  readonly render: (children: ReactNode) => void;
  /** Takes it down, once React is done with what it's rendering, as a view can do so in an effect. */
  readonly remove: () => void;
}

/** Makes a root in `host`, an element React doesn't draw, for what the window shows there. */
export function rootIn(host: Element): OwnRoot {
  const root = createRoot(host);
  return {
    render: (children) => root.render(<Shared>{children}</Shared>),
    remove: () => queueMicrotask(() => root.unmount()),
  };
}
