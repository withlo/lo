/** Whether the text selected takes in any of `element`, as a drag over its words leaves it. */
export function isSelected(element: Element): boolean {
  const selected = element.ownerDocument.getSelection();
  if (selected === null || selected.isCollapsed) return false;
  return selected.getRangeAt(0).intersectsNode(element);
}
