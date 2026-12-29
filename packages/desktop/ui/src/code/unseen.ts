// What an editor out of sight draws: nothing. Side by side, that's the inline layout's, once it has
// been shown; inline, it's both sides'. CodeMirror measures no editor that's hidden, so it never
// learns which lines are on screen there: it goes on drawing those it drew last, and every line put
// among them since, as all of a long file the diff brings in. So one empty block covers the whole
// document while the editor is hidden, its lines' heights with it: they're estimated afresh as it's
// shown again, and measured as they're drawn, as those of any lines not drawn yet are.

import { type Extension, StateEffect, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view';

/**
 * How tall the block is at least, in pixels: taller than CodeMirror draws any document, as it
 * squeezes one over 7,000,000 px to that. So wherever the scroll was, it stays there as the editor
 * is shown, before its lines are, and the block is on screen. Were it to end above the screen,
 * CodeMirror would take the editor to be out of view, and draw every line it has.
 */
const TALL = 8_000_000;

const setCovered = StateEffect.define<boolean>();

class CoverWidget extends WidgetType {
  readonly #height: number;

  constructor(height: number) {
    super();
    this.#height = height;
  }

  override eq(other: CoverWidget): boolean {
    return other.#height === this.#height;
  }

  toDOM(): HTMLElement {
    const block = document.createElement('div');
    block.style.height = `${this.#height}px`;
    return block;
  }

  override get estimatedHeight(): number {
    return this.#height;
  }
}

/** Whether the editor is covered, how many times it has been, and the block. */
interface Cover {
  readonly covered: boolean;
  readonly times: number;
  readonly drawn: DecorationSet;
}

const coverField = StateField.define<Cover>({
  create: () => ({ covered: false, times: 0, drawn: Decoration.none }),
  update(value, { effects, docChanged, newDoc }) {
    let { covered, times } = value;
    for (const effect of effects) if (effect.is(setCovered)) covered = effect.value;
    if (covered === value.covered && !(covered && docChanged)) return value;
    if (covered && !value.covered) times += 1;
    // An empty document has nothing to cover.
    if (!covered || newDoc.length === 0) return { covered, times, drawn: Decoration.none };
    // A height CodeMirror hasn't met has it measure how much fits on a row, which the lines' heights
    // are estimated from: the editor may have another width by the time it's shown again.
    const block = Decoration.replace({ widget: new CoverWidget(TALL + times), block: true });
    return { covered, times, drawn: Decoration.set(block.range(0, newDoc.length)) };
  },
  provide: (field) => EditorView.decorations.from(field, ({ drawn }) => drawn),
});

/** What {@link cover} needs of an editor. */
export function covering(): Extension {
  return coverField;
}

/** Has `view`, out of sight, draw nothing until it's shown again (`uncover`). */
export function cover(view: EditorView): void {
  if (!view.state.field(coverField).covered) view.dispatch({ effects: setCovered.of(true) });
}

/**
 * Has `views`, shown again, draw what's on screen, and no more. That's of editors in view: one that
 * has no size, or is off the page, draws every line it has, until it's in view.
 */
export function uncover(views: readonly EditorView[]): void {
  const covered = views.filter((view) => view.state.field(coverField).covered);
  // Each learns first what's on screen, and how wide it is: until it does, it would draw every line
  // it has.
  for (const view of covered) {
    view.requestMeasure();
    view.lineBlockAtHeight(0);
  }
  for (const view of covered) view.dispatch({ effects: setCovered.of(false) });
}
