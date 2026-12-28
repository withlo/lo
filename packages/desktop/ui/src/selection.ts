/** Whether the text selected takes in any of `element`, as a drag over its words leaves it. */
export function isSelected(element: Element): boolean {
  const selected = element.ownerDocument.getSelection();
  if (selected === null || selected.isCollapsed) return false;
  return selected.getRangeAt(0).intersectsNode(element);
}

/**
 * Whether the text selected takes in `element` and more, so a right-click there is the text's. One on
 * macOS selects the word it's on, which is no more than the element.
 */
export function isSelectedPast(element: Element): boolean {
  if (!isSelected(element)) return false;
  const range = element.ownerDocument.getSelection()?.getRangeAt(0);
  return range !== undefined && !element.contains(range.commonAncestorContainer);
}
