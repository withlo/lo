// What a menu opening now opens from: the `⋯` or other control that asked for it, which the menu
// says is expanded while it's open, and whether a key pressed that control. Plain DOM, so the code
// views, which draw their own `⋯`, share it with `MoreButton`.

/** The control asking for a menu now, while its menu opens, and whether a key pressed it. */
let asking: { readonly control: Element; readonly keyed: boolean } | undefined;

/**
 * Whether `event`, a control's click, came from a key, as `⏎` and Space press a button: a pointer's
 * counts its clicks, and a key's counts none.
 */
export function pressedByKey(event: { readonly detail: number }): boolean {
  return event.detail === 0;
}

/**
 * Opens the menu of `control`'s surface under it, as a right-click there does: the surface hears
 * a `contextmenu` at the control's corner and opens its own menu, so the button and the right-click
 * can never list different things. `keyed`, a key pressed the control (`pressedByKey`), so the menu
 * opens as one the keyboard opens does (`menuOpenedByKey`).
 */
export function openMenuUnder(control: Element, keyed = false): void {
  const { left, bottom } = control.getBoundingClientRect();
  openingFrom(control, keyed, () =>
    control.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: left,
        clientY: bottom,
      }),
    ),
  );
}

/**
 * Runs `open`, which opens a menu from `control` at once, as a code view does for a file header's
 * `⋯`: the menu says the control is expanded while it's open, as one `openMenuUnder` opens does,
 * so a `shy` one stays in sight. `keyed`, as for `openMenuUnder`.
 */
export function openingFrom(control: Element, keyed: boolean, open: () => void): void {
  asking = { control, keyed };
  try {
    open();
  } finally {
    asking = undefined;
  }
}

/**
 * The control a menu opening now opens from, as a `⋯` does through `openMenuUnder`: asked while its
 * right-click is heard, as its surface opens the menu, it's what the menu says is expanded while
 * it's open (`ContextMenu`'s `opener`). Nothing, for a menu a right-click or a key opens.
 */
export function menuOpener(): Element | undefined {
  return asking?.control;
}

/**
 * Whether a key pressed the control a menu opening now opens from (`menuOpener`), as `⏎` on a `⋯`
 * does: the menu highlights its first action that can be done, as one the keyboard opens does. A
 * pointer's press, a right-click and a menu's own key say nothing here.
 */
export function menuOpenedByKey(): boolean {
  return asking?.keyed === true;
}
