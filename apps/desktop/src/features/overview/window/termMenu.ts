// A term's menu in the overview: what a key, the menu key or a right-click on a term acts on, a use
// of it in the text or its row in the Glossary section, with the block it's in, so a block's keys
// go on working there; and what its card asks, as the card is put elsewhere in the page: to open
// the menu from it, and whether the menu is open for the term it's the card of, so it stays open.

import type { TermTarget } from '@lo/ui/commands';
import { blockOf, termAt, type TermAt, type TermMenu } from '@lo/ui/overview';

import { currentMenu, followMenu, openMenu } from '../../../window/commands/menus.tsx';
import { activeTab } from '../../tab/window/shared.ts';
import { drawnIn, targetOf, type DrawnOverview } from './follow.ts';

/**
 * The term a target was last made for, as drawn: the one whose menu opens, if one does, since a
 * term can be used more than once in the text and only its own card stays open.
 */
let madeFor: Element | undefined;

/**
 * The target of the term `found`, in `overview`, with the block it's in, if it's in one, and
 * whether it's the term's row.
 */
export function termTarget(overview: DrawnOverview, found: TermAt): TermTarget {
  madeFor = found.element;
  const article = overview.scroller()?.querySelector('.lo-ov__article');
  const block = article ? blockOf(article, found.element) : undefined;
  const at = block && targetOf(overview, block);
  const target: TermTarget = { kind: 'term', term: found.key };
  if (at?.kind === 'block') target.block = at.block;
  if (found.row) target.row = true;
  return target;
}

/**
 * What a key acts on for focus on `active`, if it's a term's, in `overview`: a use of the term in
 * the text, or its row, wherever focus is in it, so the menu key and the palette offer the row's
 * commands. On the row's term only is a key on the row (`onTerm`), as `⏎` expanding it: on a link or
 * control in what the row holds, `⏎` follows it.
 */
export function termKeyTarget(
  overview: DrawnOverview,
  active: Element | null,
): TermTarget | undefined {
  const found = termAt(active);
  if (!found || !overview.root.contains(found.element)) return undefined;
  const target = termTarget(overview, found);
  if (found.row && active?.matches(ROW_TERM) === true) target.onTerm = true;
  return target;
}

/** A term's row's term, which `Tab` stops at in the row. */
const ROW_TERM = '.lo-term-row__term';

/** The menu of a term in the overview on screen, as its card opens it and stays open with it. */
export const termMenu: TermMenu = {
  open(key, from, at) {
    const tab = activeTab();
    const overview = tab?.kind === 'pull' ? drawnIn(tab.id) : undefined;
    const found = termAt(from);
    if (!overview || !found || found.key !== key || !overview.root.contains(found.element)) {
      return false;
    }
    return openMenu(termTarget(overview, found), at);
  },
  isOpen(key, element) {
    const target = currentMenu()?.target;
    return (
      target?.kind === 'term' && target.term === key && element !== null && madeFor === element
    );
  },
  subscribe: followMenu,
};
