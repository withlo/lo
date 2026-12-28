import { expect, it } from 'vitest';

import { createPages } from './pages.ts';
import { TestWindow } from './test/window.ts';

it('knows a page by its window until it goes, and the next as another', () => {
  const window = new TestWindow();
  const first = window.page();
  expect(window.page()).toBe(first);
  expect(first.listening()).toBe(true);

  // It crashes, and hears nothing more, though the window is as it was.
  window.crash();
  expect(first.listening()).toBe(false);
  window.load();
  const second = window.page();
  expect(second).not.toBe(first);
  expect([first.listening(), second.listening()]).toEqual([false, true]);

  // Loaded again without crashing, it's another all the same.
  window.load();
  expect(second.listening()).toBe(false);
});

it('knows each window’s page apart, and that a window closed', () => {
  const pageOf = createPages();
  const [one, two] = [new TestWindow(), new TestWindow()];
  const [first, other] = [pageOf(one), pageOf(two)];
  one.close();
  expect([first.listening(), other.listening()]).toEqual([false, true]);
});
