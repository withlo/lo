// @vitest-environment jsdom
import { Loading, LOADING_DELAY_MS } from '@lo/ui';
import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { useHold } from './hold.ts';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

/** The frames asked for and not yet drawn. */
let frames = new Map<number, FrameRequestCallback>();
let nextFrame = 1;

/** Draws a frame: runs what was asked of it, as the window does before it paints. */
function frame(): void {
  const due = frames;
  frames = new Map();
  act(() => {
    for (const run of due.values()) run(performance.now());
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => {
    frames.set(nextFrame, run);
    return nextFrame++;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  frames = new Map();
});

const ALL = ['overview', 'diff', 'timeline'];

interface Props {
  readonly want: readonly string[];
  /** The views that have nothing to draw yet. */
  readonly loading?: readonly string[];
  /** The views that draw only the tab's placeholder. */
  readonly waiting?: readonly string[];
  readonly holds?: boolean;
}

/** A tab's middle views, each as the hold draws it. */
function Middle({ want, loading = [], waiting = [], holds = true }: Props) {
  const row = useRef<HTMLDivElement>(null);
  const viewOf = (id: string) => row.current?.querySelector(`[data-view="${id}"]`) ?? null;
  const drawnOf = useHold(want, {
    holds,
    element: viewOf,
    waiting: (id) => waiting.includes(id),
  });
  return (
    <div ref={row}>
      {ALL.map((id) => (
        <div key={id} data-view={id} data-drawn={drawnOf(id)}>
          {loading.includes(id) || waiting.includes(id) ? <Loading status="Reading…" /> : id}
        </div>
      ))}
    </div>
  );
}

function render(props: Props) {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(<Middle {...props} />));
  let there = true;
  const unmount = () => {
    if (!there) return;
    there = false;
    act(() => root.unmount());
    container.remove();
  };
  onTestFinished(unmount);
  const view = (id: string) => container.querySelector(`[data-view="${id}"]`)!;
  return {
    unmount,
    show: (next: Props) => act(() => root.render(<Middle {...next} />)),
    view,
    drawn: (id: string) => view(id).getAttribute('data-drawn'),
  };
}

describe('a switch of the middle view', () => {
  it('keeps the view it leaves on screen until the one it shows has laid out, a frame on', () => {
    const middle = render({ want: ['overview'] });
    expect(middle.drawn('overview')).toBe('seen');
    middle.show({ want: ['diff'], loading: ['diff'] });
    expect(middle.drawn('overview')).toBe('under');
    expect(middle.drawn('diff')).toBe('coming');
    frame();
    expect(middle.drawn('diff')).toBe('coming');
    // Its files drawn, it takes the overview's place in the next frame, whole.
    middle.show({ want: ['diff'] });
    expect(middle.drawn('diff')).toBe('coming');
    frame();
    expect(middle.drawn('diff')).toBe('seen');
    expect(middle.drawn('overview')).toBe('hidden');
    expect(middle.drawn('timeline')).toBe('hidden');
    expect(frames.size).toBe(0);
  });

  it('shows a view that hasn’t laid out once a wait shows its loading state, and never later', () => {
    const middle = render({ want: ['overview'] });
    middle.show({ want: ['timeline'], loading: ['timeline'] });
    act(() => {
      vi.advanceTimersByTime(LOADING_DELAY_MS - 1);
    });
    frame();
    expect(middle.drawn('timeline')).toBe('coming');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(middle.drawn('timeline')).toBe('seen');
    expect(middle.view('timeline').querySelector('[role="status"]')).not.toBeNull();
  });

  it('counts the wait from the first key, as another switch is made while it holds', () => {
    const middle = render({ want: ['overview'] });
    middle.show({ want: ['diff'], loading: ['diff'] });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    middle.show({ want: ['timeline'], loading: ['timeline'] });
    expect(middle.drawn('overview')).toBe('under');
    expect(middle.drawn('diff')).toBe('hidden');
    expect(middle.drawn('timeline')).toBe('coming');
    act(() => {
      vi.advanceTimersByTime(LOADING_DELAY_MS - 200);
    });
    expect(middle.drawn('timeline')).toBe('seen');
  });

  it('puts the view it left back as it was when that view is asked for again meanwhile', () => {
    const middle = render({ want: ['overview'] });
    middle.show({ want: ['diff'], loading: ['diff'] });
    middle.show({ want: ['overview'], loading: ['diff'] });
    expect(middle.drawn('overview')).toBe('seen');
    expect(middle.drawn('diff')).toBe('hidden');
    act(() => {
      vi.advanceTimersByTime(LOADING_DELAY_MS);
    });
    expect(middle.drawn('overview')).toBe('seen');
  });

  it('shows at once a view that only comes, as the code beside, or only goes', () => {
    const middle = render({ want: ['overview'] });
    middle.show({ want: ['overview', 'diff'], loading: ['diff'] });
    expect(middle.drawn('overview')).toBe('seen');
    expect(middle.drawn('diff')).toBe('seen');
    middle.show({ want: ['diff'] });
    expect(middle.drawn('overview')).toBe('hidden');
    expect(middle.drawn('diff')).toBe('seen');
  });

  it('leaves nothing under once a switch made just after another is taken back', () => {
    const middle = render({ want: ['overview'] });
    middle.show({ want: ['diff'] });
    frame();
    middle.show({ want: ['timeline'], loading: ['timeline'] });
    middle.show({ want: ['diff'] });
    expect(middle.drawn('diff')).toBe('seen');
    expect(middle.drawn('overview')).toBe('hidden');
    expect(middle.drawn('timeline')).toBe('hidden');
  });

  it('leaves no frame or timer behind when it goes mid-switch', () => {
    const middle = render({ want: ['overview'] });
    middle.show({ want: ['diff'], loading: ['diff'] });
    expect(frames.size).toBeGreaterThan(0);
    middle.unmount();
    expect(frames.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('shows the view at once in place of one that only waits, which it takes the wait over from', () => {
    const middle = render({ want: ['overview'], waiting: ['overview'] });
    middle.show({ want: ['timeline'], loading: ['timeline'], waiting: ['overview'] });
    expect(middle.drawn('timeline')).toBe('seen');
    expect(middle.drawn('overview')).toBe('hidden');
    expect(frames.size).toBe(0);
    // One that has drawn something holds as before.
    middle.show({ want: ['diff'], loading: ['diff'] });
    expect(middle.drawn('timeline')).toBe('under');
    expect(middle.drawn('diff')).toBe('coming');
  });

  it('holds nothing while the views aren’t drawn', () => {
    const middle = render({ want: ['overview'], holds: false });
    middle.show({ want: ['diff'], loading: ['diff'], holds: false });
    expect(middle.drawn('overview')).toBe('hidden');
    expect(middle.drawn('diff')).toBe('seen');
  });
});
