// What an editor out of sight draws: nothing. Side by side, that's the inline layout's, once it has
// been shown; inline, it's both sides'. CodeMirror measures no editor that's hidden, so it never
// learns which lines are on screen there: it goes on drawing those it drew last, and every line put
// among them since, as all of a long file the diff brings in. So one empty block covers the whole
// document while the editor is hidden, its lines' heights with it: they're estimated afresh as it's
// shown again, and measured as they're drawn, as those of any lines not drawn yet are.

import { type Extension, StateEffect, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view';

/**
 * How tall the block is, in pixels: taller than any document here, so that the scroll stays where
 * it is as the editor is shown, before its lines are.
 */
const TALL = 5_000_000;

const setCovered = StateEffect.define<boolean>();

class CoverWidget extends WidgetType {
  override eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const block = document.createElement('div');
    block.style.height = `${TALL}px`;
    return block;
  }

  override get estimatedHeight(): number {
    return TALL;
  }
}

const block = Decoration.replace({ widget: new CoverWidget(), block: true });

const coverField = StateField.define<{ covered: boolean; drawn: DecorationSet }>({
  create: () => ({ covered: false, drawn: Decoration.none }),
  update(value, { effects, docChanged, newDoc }) {
    let { covered } = value;
    for (const effect of effects) if (effect.is(setCovered)) covered = effect.value;
    if (covered === value.covered && !(covered && docChanged)) return value;
    // An empty document has nothing to cover.
    const { length } = newDoc;
    const drawn = covered && length > 0 ? Decoration.set(block.range(0, length)) : Decoration.none;
    return { covered, drawn };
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

/** Has `views`, shown again, draw what's on screen, and no more. */
export function uncover(views: readonly EditorView[]): void {
  const covered = views.filter((view) => view.state.field(coverField).covered);
  // Each learns first what's on screen: until it does, it would draw every line it has.
  for (const view of covered) {
    view.requestMeasure();
    view.lineBlockAtHeight(0);
  }
  for (const view of covered) view.dispatch({ effects: setCovered.of(false) });
}
