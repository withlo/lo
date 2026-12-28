/** Whether the text selected takes in any of `element`, as a drag over its words leaves it. */
export function isSelected(element: Element): boolean {
  const selected = element.ownerDocument.getSelection();
  return selected !== null && !selected.isCollapsed && selected.containsNode(element, true);
}
