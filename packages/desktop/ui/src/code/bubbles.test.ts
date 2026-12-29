// @vitest-environment jsdom
import { describe, expect, test, vi } from 'vitest';

import type { ThreadMark, ThreadView } from './api.ts';
import { bubbleElement, bubbleOf, rangeTone, Tones } from './bubbles.ts';

/** A thread under new line 35 of file `a`, marked as `mark` says. */
function marked(id: string, mark: Partial<ThreadMark> = {}): ThreadView {
  return {
    id,
    at: { file: 'a', side: 'new', line: 35 },
    open: true,
    version: 1,
    mark: { resolved: false, words: { lines: 'lines 10–35', line: 'line 35' }, ...mark },
  };
}

describe('a thread’s bubble', () => {
  test('says what one thread is, by its icon, its colour and its name', () => {
    expect(bubbleOf([marked('a')])).toEqual({
      icon: 'message-square',
      tone: 'warn',
      name: 'Unresolved thread · lines 10–35',
      thread: 'a',
    });
    expect(bubbleOf([marked('a', { resolved: true })])).toMatchObject({
      icon: 'message-square-check',
      tone: 'quiet',
      name: 'Resolved thread · lines 10–35',
    });
  });

  test('holding comments not yet sent, it has the dot, in the thread’s colour, amber when all are', () => {
    expect(bubbleOf([marked('a', { pending: 'all' })])).toMatchObject({
      icon: 'message-square-dot',
      tone: 'warn',
      name: 'Pending thread · lines 10–35',
    });
    expect(bubbleOf([marked('a', { resolved: true, pending: 'some' })])).toMatchObject({
      icon: 'message-square-dot',
      tone: 'quiet',
    });
  });

  test('a draft in a closed box puts the dot on its thread, in the thread’s colour, and says so', () => {
    const draft = { words: '' };
    expect(bubbleOf([marked('a')], draft)).toEqual({
      icon: 'message-square-dot',
      tone: 'warn',
      name: 'Unresolved thread · lines 10–35 · draft',
      thread: 'a',
      drafted: true,
    });
    expect(bubbleOf([marked('a', { resolved: true })], draft)).toMatchObject({
      icon: 'message-square-dot',
      tone: 'quiet',
    });
    expect(bubbleOf([marked('a', { resolved: true }), marked('b')], draft)).toMatchObject({
      icon: 'messages-square',
      name: '2 threads · line 35 · 1 unresolved · draft',
    });
  });

  test('a change asked of it that failed puts the dot on it, in its colour, and its name says what', () => {
    expect(bubbleOf([marked('a', { failed: 'couldn’t resolve the thread' })])).toEqual({
      icon: 'message-square-dot',
      tone: 'warn',
      name: 'Unresolved thread · lines 10–35 · couldn’t resolve the thread',
      thread: 'a',
    });
    const resolved = marked('a', { resolved: true, failed: 'unresolve not confirmed' });
    expect(bubbleOf([resolved])).toMatchObject({ icon: 'message-square-dot', tone: 'quiet' });
    // With a draft too, it's said after the draft.
    expect(bubbleOf([resolved], { words: '' })).toMatchObject({
      name: 'Resolved thread · lines 10–35 · draft · unresolve not confirmed',
    });
    expect(bubbleOf([marked('b'), resolved])).toMatchObject({
      icon: 'messages-square',
      name: '2 threads · line 35 · 1 unresolved · unresolve not confirmed',
    });
  });

  test('a draft on lines with no thread has its own, dashed and muted, named for its lines', () => {
    const bubble = bubbleOf([], { words: 'lines 4–6' });
    expect(bubble).toEqual({
      icon: 'message-square-dashed',
      tone: 'muted',
      name: 'Draft · lines 4–6',
      thread: '',
      draft: true,
    });
    // Its click runs Open draft on its line, as `⏎` there does, which opens its box again.
    const control = bubbleElement(bubble, { open: false, className: 'lo-lanebubble' });
    expect(control.dataset.command).toBe('comments.openDraft');
    expect(control.dataset.draft).toBe('');
    expect(control.dataset.thread).toBeUndefined();
    expect(control.classList.contains('lo-bubble--muted')).toBe(true);
  });

  test('several drafts on a file’s lines are one, by their number, and are said after its threads', () => {
    const two = { words: 'line 4', count: 2 };
    expect(bubbleOf([], two)).toMatchObject({ name: '2 drafts', draft: true });
    expect(bubbleOf([marked('a')], two)).toMatchObject({
      name: 'Unresolved thread · lines 10–35 · 2 drafts',
      drafted: true,
    });
  });

  test('a thread’s, with a closed draft, opens that by a click between lines, and its popover beside them', () => {
    const drafted = bubbleOf([marked('a')], { words: '' });
    const drawing = { open: true, className: 'lo-lanebubble' };
    const between = bubbleElement(drafted, drawing);
    expect(between.dataset).toMatchObject({ command: 'comments.openDraft', draft: '' });
    const beside = bubbleElement(drafted, { ...drawing, beside: true });
    expect(beside.dataset).toMatchObject({ command: 'comments.openThread', thread: 'a' });
    expect(beside.dataset.draft).toBeUndefined();
  });

  test('out of date, it keeps its state’s icon in grey, and says its revision', () => {
    const words = { lines: 'line 9 · r1', line: 'line 9 · r1' };
    expect(bubbleOf([marked('a', { outdated: true, words })])).toEqual({
      icon: 'message-square',
      tone: 'quiet',
      name: 'Unresolved thread · line 9 · r1',
      thread: 'a',
    });
  });

  test('several on a line are one bubble, amber while any is unresolved, with no digits', () => {
    const two = [marked('a', { resolved: true }), marked('b')];
    expect(bubbleOf(two)).toEqual({
      icon: 'messages-square',
      tone: 'warn',
      name: '2 threads · line 35 · 1 unresolved',
      thread: 'a',
    });
    const resolved = [marked('a', { resolved: true }), marked('b', { resolved: true })];
    expect(bubbleOf(resolved)).toMatchObject({ tone: 'quiet', name: '2 threads · line 35' });
  });

  test('a thread the caller says nothing of is unresolved, on its line alone', () => {
    const plain: ThreadView = {
      id: 'a',
      at: { file: 'a', side: 'new', line: 3 },
      open: true,
      version: 1,
    };
    expect(bubbleOf([plain])).toMatchObject({ icon: 'message-square', tone: 'warn' });
    expect(rangeTone(plain)).toBe('warn');
  });

  test('a bracket is amber while its thread is unresolved or pending, and grey otherwise', () => {
    expect(rangeTone(marked('a'))).toBe('warn');
    expect(rangeTone(marked('a', { resolved: true }))).toBe('quiet');
    expect(rangeTone(marked('a', { resolved: true, pending: 'some' }))).toBe('warn');
    expect(rangeTone(marked('a', { outdated: true }))).toBe('quiet');
  });

  test('is a button for its first thread, which says whether it’s open, and no stop for Tab', () => {
    const control = bubbleElement(bubbleOf([marked('a')]), {
      open: true,
      className: 'lo-lanebubble',
    });
    expect(control.getAttribute('role')).toBe('button');
    expect(control.getAttribute('aria-label')).toBe('Unresolved thread · lines 10–35');
    expect(control.getAttribute('aria-expanded')).toBe('true');
    expect(control.dataset.command).toBe('diff.toggleThread');
    expect(control.dataset.thread).toBe('a');
    expect(control.dataset.tip).toBe('Collapse thread');
    expect(control.tabIndex).toBe(-1);
    expect(control.querySelector('svg.lo-i--sm')).not.toBeNull();
    const closed = bubbleElement(bubbleOf([marked('a')]), {
      open: false,
      className: 'lo-lanebubble',
      command: false,
    });
    expect(closed.getAttribute('aria-expanded')).toBe('false');
    expect(closed.dataset.tip).toBe('Expand thread');
    expect(closed.dataset.command).toBeUndefined();
  });

  test('changing state, it tints from the colour it had to its own once it’s drawn', async () => {
    const tones = new Tones();
    expect(tones.was('a', 'warn')).toBeUndefined();
    expect(tones.was('a', 'warn')).toBeUndefined();
    expect(tones.was('a', 'quiet')).toBe('warn');
    const control = bubbleElement(bubbleOf([marked('a', { resolved: true })]), {
      open: false,
      className: 'lo-lanebubble',
      was: 'warn',
    });
    expect(control.classList.contains('lo-bubble--warn')).toBe(true);
    expect(control.classList.contains('move-tint')).toBe(true);
    // On the page, its style is worked out in the old colour before the class changes, so the
    // tint has a colour to move from.
    document.body.append(control);
    const read: string[] = [];
    const real = window.getComputedStyle.bind(window);
    const style = vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      if (element === control) read.push(control.className);
      return real(element, pseudo);
    });
    try {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    } finally {
      style.mockRestore();
      control.remove();
    }
    expect(read).toEqual([expect.stringContaining('lo-bubble--warn')]);
    expect(control.classList.contains('lo-bubble--quiet')).toBe(true);
    expect(control.classList.contains('lo-bubble--warn')).toBe(false);
  });
});
