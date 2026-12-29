// @vitest-environment jsdom
import { EditorView } from '@codemirror/view';
import { expect, onTestFinished, test } from 'vitest';

import { cover, covering } from './unseen.ts';

test('an editor out of sight is taller than CodeMirror draws any document, so the screen is on it, however far down that was', () => {
  // 14,000,000 px of lines, which CodeMirror squeezes.
  const view = new EditorView({ doc: '\n'.repeat(1_000_000), extensions: covering() });
  onTestFinished(() => view.destroy());
  const drawn = view.contentHeight;
  expect(drawn).toBeLessThan(14_000_000);
  cover(view);
  expect(view.contentHeight).toBeGreaterThan(drawn);
});
