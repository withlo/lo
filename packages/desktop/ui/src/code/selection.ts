// The selection and cursor an editor draws itself: CodeMirror's, with the browser's own hidden by a
// rule of Lo's in place of CodeMirror's. CodeMirror's has a part for fields in an editor,
// `.cm-content :focus ::selection`, which names nothing about what's in the element with focus. A
// browser can't tell what such a rule may match, so as any element in the window gains or loses
// focus, it works out the style of everything in it again: of every element in the window, as focus
// goes from a view to the window's middle. Lo needs no such part: a comment box between two lines is
// an editor itself, which draws its own selection.

import { EditorState, Prec, type Extension } from '@codemirror/state';
import { drawSelection, EditorView } from '@codemirror/view';

/** Whether `extension` puts styles of its own on the page. */
const styles = (extension: Extension): boolean =>
  EditorState.create({ extensions: extension }).facet(EditorView.styleModule).length > 0;

/** CodeMirror's drawn selection as `config` has it, with no styles: what draws it, and says it's drawn. */
function drawn(config?: Parameters<typeof drawSelection>[0]): Extension {
  const parts = drawSelection(config);
  return 'extension' in parts ? parts : parts.filter((part) => !styles(part));
}

/**
 * Hides the browser's selection and caret in an editor's lines. A field between two lines keeps its
 * caret.
 */
const hidden = Prec.highest(
  EditorView.theme({
    '.cm-line': {
      '& ::selection, &::selection': { backgroundColor: 'transparent !important' },
      caretColor: 'transparent !important',
    },
    '.cm-content': {
      caretColor: 'transparent !important',
      '& :focus': { caretColor: 'initial !important' },
    },
  }),
);

/** The selection and cursor of an editor read or typed in, drawn by CodeMirror, the cursor blinking. */
export const blinkingSelection: Extension = [drawn(), hidden];

/** The same, with a cursor that doesn't blink. */
export const stillSelection: Extension = [drawn({ cursorBlinkRate: 0 }), hidden];
