// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { cleanUp, click, press, render, rerender } from '../../test/dom.ts';
import { FakeIntersectionObserver, FakeResizeObserver, place, resize } from '../../test/figures.ts';
import { createComposer } from '../code/index.ts';
import { listen } from '../commands/listener.ts';
import { Registry } from '../commands/registry.ts';
import { Dialog } from '../Dialog.tsx';
import { clockOf, Video } from './Video.tsx';

const SRC = 'lo-media://post/tab/https%3A%2F%2Fgithub.com%2Fa';

/** The parts of a video element jsdom hasn't: it plays nothing, and says nothing of itself. */
const media = {
  paused: true,
  duration: Number.NaN,
  currentTime: 0,
  seeking: false,
};
type Media = typeof media;
const states = new WeakMap<HTMLMediaElement, Media>();
const stateOf = (video: HTMLMediaElement): Media => {
  const state = states.get(video) ?? { ...media };
  states.set(video, state);
  return state;
};

/** What's shown large, over the page. */
const shownLarge = new WeakSet<Element>();

const isMatch = (element: HTMLElement, selectors: string) =>
  Element.prototype.matches.call(element, selectors);

let stop: () => void;

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const prototype = HTMLMediaElement.prototype;
  for (const name of ['paused', 'duration', 'seeking'] as const) {
    Object.defineProperty(prototype, name, {
      configurable: true,
      get(this: HTMLMediaElement) {
        return stateOf(this)[name];
      },
    });
  }
  Object.defineProperty(prototype, 'currentTime', {
    configurable: true,
    get(this: HTMLMediaElement) {
      return stateOf(this).currentTime;
    },
    set(this: HTMLMediaElement, to: number) {
      Object.assign(stateOf(this), { currentTime: to, seeking: true });
    },
  });
  vi.spyOn(prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    stateOf(this).paused = false;
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  vi.spyOn(prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    if (stateOf(this).paused) return;
    stateOf(this).paused = true;
    this.dispatchEvent(new Event('pause'));
  });
  vi.spyOn(prototype, 'load').mockImplementation(() => undefined);
  HTMLElement.prototype.showPopover = function (this: HTMLElement) {
    shownLarge.add(this);
  };
  Object.defineProperty(HTMLElement.prototype, 'matches', {
    configurable: true,
    value(this: HTMLElement, selectors: string) {
      return selectors === ':popover-open' ? shownLarge.has(this) : isMatch(this, selectors);
    },
  });
  Element.prototype.checkVisibility = () => true;
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
  // Nor does it lay text out, which a comment box's editor asks of it.
  Range.prototype.getClientRects = () => document.createElement('div').getClientRects();
  // As an attribute it has no name for, since jsdom hides one with a popover's, which it never shows.
  Object.defineProperty(HTMLElement.prototype, 'popover', {
    configurable: true,
    get(this: HTMLElement) {
      return this.getAttribute('data-shown-large');
    },
    set(this: HTMLElement, to: string | null) {
      if (to === null) {
        this.removeAttribute('data-shown-large');
        shownLarge.delete(this);
      } else this.setAttribute('data-shown-large', to);
    },
  });
});

afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The keys that went on to the view a video is in. */
let onward: string[];
const seen = (event: KeyboardEvent) => onward.push(event.key);

beforeEach(() => {
  onward = [];
  stop = listen(window, new Registry({ system: 'mac', commands: [] }));
  window.addEventListener('keydown', seen);
});

afterEach(() => {
  window.removeEventListener('keydown', seen);
  cleanUp();
  stop();
});

/** Presses the pointer on `target`, and holds it. */
const down = (target: Element) =>
  act(() => void target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));

/** A video drawn in a page, and what a test reads of it. */
function drawn(name?: string) {
  const onOpen = vi.fn<(from: Element) => void>();
  const page = render(<Video src={SRC} name={name} onOpen={onOpen} />);
  const video = page.querySelector('video')!;
  const screen = page.querySelector<HTMLElement>('.video-screen')!;
  const said = (type: string) => act(() => void video.dispatchEvent(new Event(type)));
  return {
    page,
    video,
    screen,
    onOpen,
    said,
    /** Its host said how long it is, and its first picture came. */
    ready: (duration = 12) => {
      Object.assign(stateOf(video), { duration });
      said('durationchange');
      said('loadedmetadata');
      said('canplay');
    },
    /** It got to where it was moved to. */
    seeked: () => {
      stateOf(video).seeking = false;
      said('seeked');
    },
    button: (label: string) => page.querySelector(`button[aria-label="${label}"]`)!,
    /** What its bar says: what it's called and how long it is, or where it is. */
    bar: () =>
      [...page.querySelectorAll('.video-bar > :not(.hidden)')].map((at) => at.textContent).join(''),
    focus: () => act(() => screen.focus()),
    playing: () => !stateOf(video).paused,
  };
}

test('it says what it is, and plays only when it’s asked to, without sound', () => {
  const { video, screen, ready, page, playing, button, bar } = drawn('de‮mo.mp4');
  expect(screen.getAttribute('aria-label')).toBe('Video, demo.mp4');
  expect(video.getAttribute('src')).toBe(SRC);
  expect([video.autoplay, video.controls, video.loop]).toEqual([false, false, false]);
  expect(video.muted).toBe(true);
  ready();
  expect(bar()).toBe('demo.mp40:12');
  expect(playing()).toBe(false);
  click(page.querySelector('.video-picture')!);
  expect(playing()).toBe(true);
  // What it's called gives way to where it is.
  expect(bar()).toBe('0:00 / 0:12');
  click(button('Pause'));
  expect(playing()).toBe(false);
});

test('while it has focus, Space plays, the arrows move it five seconds, and other keys go on', () => {
  const { video, screen, focus, ready, seeked, playing, bar } = drawn('demo.mp4');
  focus();
  // Until it says how long it is, there's nowhere to move to.
  press(document.activeElement!, 'ArrowRight');
  expect(video.currentTime).toBe(0);
  ready();
  press(document.activeElement!, ' ');
  expect(playing()).toBe(true);
  press(document.activeElement!, ' ', { repeat: true });
  expect(playing()).toBe(true);
  press(document.activeElement!, ' ');
  expect(playing()).toBe(false);
  // Pressed faster than it moves, each press counts.
  press(document.activeElement!, 'ArrowRight');
  press(document.activeElement!, 'ArrowRight');
  expect([video.currentTime, bar()]).toEqual([5, '0:10 / 0:12']);
  seeked();
  expect(video.currentTime).toBe(10);
  seeked();
  press(document.activeElement!, 'ArrowRight');
  expect(video.currentTime).toBe(12);
  seeked();
  press(document.activeElement!, 'ArrowLeft');
  expect(video.currentTime).toBe(7);
  expect(onward).toEqual([]);
  press(document.activeElement!, 'j');
  press(document.activeElement!, 'ArrowRight', { metaKey: true });
  press(document.activeElement!, 'Escape');
  expect(onward).toEqual(['j', 'ArrowRight', 'Escape']);
  // Without focus, none of them are its.
  act(() => screen.blur());
  press(document.body, ' ');
  expect(playing()).toBe(false);
  expect(onward.at(-1)).toBe(' ');
});

test('large, it’s the same element, and no plain key reaches the view under it', () => {
  const { page, video, screen, focus, ready, playing, button } = drawn('demo.mp4');
  ready();
  focus();
  press(document.activeElement!, ' ');
  press(document.activeElement!, 'Enter');
  const player = page.querySelector<HTMLElement>('.video-player')!;
  expect(player.popover).toBe('manual');
  expect(player.getAttribute('data-lo-scope')).toBe('dialog');
  expect(page.querySelector('video')).toBe(video);
  expect(playing()).toBe(true);
  expect(document.activeElement).toBe(screen);
  press(screen, 'j');
  expect(onward).toEqual([]);
  // Tab goes round what's in it.
  const stops: (string | null | undefined)[] = [];
  for (let at = 0; at < 5; at += 1) {
    press(document.activeElement!, 'Tab');
    stops.push(document.activeElement?.getAttribute('aria-label'));
  }
  const round = ['Turn sound on', 'Open on GitHub', 'Video, demo.mp4'];
  expect(stops).toEqual([...round, ...round.slice(0, 2)]);
  expect(button('Full screen')).not.toBeNull();
  press(document.activeElement!, 'Escape');
  expect(player.popover).toBeNull();
  expect(player.hasAttribute('data-lo-scope')).toBe(false);
  expect(document.activeElement).toBe(screen);
  expect(playing()).toBe(true);
  // A click outside it closes it, and so does focus going elsewhere, where it goes.
  press(screen, 'Enter');
  // Not one that went down on its bar, which was dragged out of it.
  down(page.querySelector('.video-scrub')!);
  click(player);
  expect(player.popover).toBe('manual');
  down(player);
  click(player);
  expect(player.popover).toBeNull();
  press(screen, 'Enter');
  const elsewhere = document.body.appendChild(document.createElement('button'));
  act(() => elsewhere.focus());
  expect(player.popover).toBeNull();
  expect(document.activeElement).toBe(elsewhere);
  elsewhere.remove();
});

test('large, no key with a modifier acts on what’s behind it: not a comment box’s, nor a dialog’s', () => {
  const submit = vi.fn<(how: string) => void>();
  const host = document.body.appendChild(document.createElement('div'));
  const box = createComposer(
    host,
    { draft: 'A comment', nonce: '' },
    { change: () => {}, close: () => {}, submit },
    ({ preview }) => {
      const root = createRoot(preview);
      act(() => root.render(<Video src={SRC} onOpen={() => {}} />));
      return { destroy: () => act(() => root.unmount()) };
    },
  );
  act(() => box.preview(true));
  const run = vi.fn<() => void>();
  render(
    <Dialog
      open
      onOpenChange={() => {}}
      title="Submit review"
      action={{ label: 'Submit review', onRun: run }}
    >
      <Video src={SRC} onOpen={() => {}} />
    </Dialog>,
  );
  const pasted = vi.fn<() => void>();
  document.body.addEventListener('paste', pasted);
  const behind = host.querySelector<HTMLElement>('.video-screen')!;
  const over = document.querySelector<HTMLElement>('[role="dialog"] .video-screen')!;
  for (const screen of [behind, over]) {
    act(() => screen.focus());
    press(screen, 'Enter');
    expect(screen.parentElement?.popover).toBe('manual');
    for (const held of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }]) {
      // What the window's commands leave, the app menu still has.
      expect(press(screen, 'Enter', held).defaultPrevented).toBe(false);
      expect(press(screen, 'v', { ...held, shiftKey: true }).defaultPrevented).toBe(false);
    }
    screen.dispatchEvent(new Event('paste', { bubbles: true }));
    expect(screen.parentElement?.popover).toBe('manual');
    expect([submit.mock.calls, run.mock.calls, pasted.mock.calls, box.previewing, onward]).toEqual([
      [],
      [],
      [],
      true,
      [],
    ]);
    press(screen, 'Escape');
  }
  // In its place, they're the box's and the dialog's again.
  press(behind, 'Enter', { ctrlKey: true });
  expect(submit).toHaveBeenCalledExactlyOnceWith('main');
  press(over, 'Enter', { metaKey: true });
  expect(run).toHaveBeenCalledOnce();
  document.body.removeEventListener('paste', pasted);
  act(() => box.close());
  host.remove();
});

test('closed by the browser as it’s taken out of the page and put back, it leaves the keys to what’s behind it', () => {
  const { page, screen, focus, button } = drawn('demo.mp4');
  const player = page.querySelector<HTMLElement>('.video-player')!;
  const paste = vi.fn<() => void>();
  document.body.addEventListener('paste', paste);
  focus();
  press(screen, 'Enter');
  expect(player.getAttribute('data-lo-scope')).toBe('dialog');
  // As a comment box in the diff is, drawn again on its line. The browser says nothing of it.
  act(() => {
    page.remove();
    document.body.append(page);
    shownLarge.delete(player);
  });
  expect(document.activeElement).toBe(document.body);
  for (const key of ['Enter', 'Escape', 'f', 'Tab']) press(page, key);
  press(page, 'Enter', { metaKey: true });
  page.dispatchEvent(new Event('paste', { bubbles: true }));
  expect(onward).toEqual(['Enter', 'Escape', 'f', 'Tab', 'Enter']);
  expect(paste).toHaveBeenCalledOnce();
  // It's as it is in its place, with the focus nothing else took.
  act(() => resize(player));
  expect(player.hasAttribute('data-lo-scope')).toBe(false);
  expect(button('Show large')).not.toBeNull();
  expect(document.activeElement).toBe(screen);
  press(screen, 'Enter');
  expect(player.getAttribute('data-lo-scope')).toBe('dialog');
  document.body.removeEventListener('paste', paste);
});

test('one plays at a time, with one choice of sound for all', () => {
  const one = drawn('one.mp4');
  const two = drawn('two.mp4');
  one.ready();
  two.ready();
  click(one.button('Play'));
  click(two.button('Play'));
  expect([one.playing(), two.playing()]).toEqual([false, true]);
  click(two.button('Turn sound on'));
  expect([one.video.muted, two.video.muted]).toEqual([false, false]);
  expect(one.button('Turn sound off')).not.toBeNull();
  click(one.button('Turn sound off'));
  expect([one.video.muted, two.video.muted]).toEqual([true, true]);
});

/** What's nearest the screen has its turn, a moment after it comes near. */
const turns = () =>
  act(async () => {
    await new Promise((done) => setTimeout(done));
  });

/** `count` videos, each `far(at)` pixels under the screen's top, near the screen or not. */
function several(count: number, far: (at: number) => number) {
  const videos = Array.from({ length: count }, (_, at) => drawn(`${at}.mp4`));
  for (const [at, { video }] of videos.entries()) {
    video.getBoundingClientRect = () => new DOMRect(0, far(at), 320, 180);
  }
  return {
    videos,
    near: (at: number, isNear = true) =>
      act(() => place(videos[at]!.page.querySelector('.video-player')!, isNear)),
    fetched: () => videos.flatMap(({ video }, at) => (video.preload === 'metadata' ? [at] : [])),
  };
}

test('three fetch their first picture at once, those on screen first, but for one that’s played', async () => {
  // The first two are above the screen, and the last below it.
  const { videos, near, fetched } = several(7, (at) => (at - 2) * 200);
  for (const at of videos.keys()) near(at);
  await turns();
  expect(fetched()).toEqual([2, 3, 4]);
  videos[3]!.said('loadeddata');
  await turns();
  expect(fetched()).toEqual([2, 3, 4, 5]);
  // Played, it has what it needs without a turn, and leaves the line.
  click(videos[6]!.button('Play'));
  expect(videos[6]!.playing()).toBe(true);
  videos[6]!.said('loadeddata');
  // Gone from near the screen, it does too, until it's back.
  near(1, false);
  // One whose host is silent, or that fails, gives up its turn, once.
  videos[2]!.said('stalled');
  videos[2]!.said('error');
  await turns();
  expect(fetched()).toEqual([0, 2, 3, 4, 5]);
  near(1);
  await turns();
  expect(fetched()).not.toContain(1);
  rerender(videos[4]!.page, null);
  await turns();
  expect(fetched()).toContain(1);
});

test('as the network comes back, those that failed are tried again in their turn', async () => {
  const { videos, near } = several(5, (at) => (4 - at) * 1_000);
  const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  for (const at of videos.keys()) near(at);
  for (const { said } of videos) said('error');
  await turns();
  for (const { said } of videos) said('error');
  await turns();
  for (const { said } of videos) said('error');
  load.mockClear();
  window.dispatchEvent(new Event('online'));
  await turns();
  const tried = () =>
    load.mock.contexts.map((video) => videos.findIndex((each) => each.video === video));
  expect(tried()).toEqual([4, 3, 2]);
  // The reader's own try waits for none.
  click(videos[0]!.page.querySelector('.video-mark button')!);
  expect(tried()).toEqual([4, 3, 2, 0]);
  // One gone from near the screen as it waits is tried once it's back.
  near(1, false);
  videos[4]!.said('loadeddata');
  await turns();
  expect(tried()).toEqual([4, 3, 2, 0]);
  near(1);
  await turns();
  expect(tried()).toEqual([4, 3, 2, 0, 1]);
  // Each is tried once: neither the reader's own nor one back near the screen gets another turn.
  near(1);
  for (const { said } of videos) said('loadeddata');
  await turns();
  expect(tried()).toEqual([4, 3, 2, 0, 1]);
});

test('it pauses once the view it’s in is hidden', () => {
  const { video, ready, said, button, playing } = drawn('demo.mp4');
  ready();
  click(button('Play'));
  video.checkVisibility = () => true;
  said('timeupdate');
  expect(playing()).toBe(true);
  video.checkVisibility = () => false;
  said('timeupdate');
  expect(playing()).toBe(false);
});

test('one that fails says so, and goes on from where it was once it’s tried again', async () => {
  const { page, video, ready, said, button, playing } = drawn('demo.mp4');
  const loads = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  loads.mockClear();
  ready();
  click(button('Play'));
  stateOf(video).currentTime = 8;
  said('error');
  expect(page.querySelector('[role="status"]')?.textContent).toContain('Couldn’t play the video');
  expect(playing()).toBe(false);
  // The network is back: it's asked for again by itself, and plays on.
  window.dispatchEvent(new Event('online'));
  await turns();
  expect(loads).toHaveBeenCalledTimes(1);
  expect(page.querySelector('[role="status"]')).toBeNull();
  // It's playing before anything of it has come, so its wait shows.
  expect(playing()).toBe(true);
  stateOf(video).currentTime = 0;
  said('loadedmetadata');
  expect(video.currentTime).toBe(8);
  // One that never played loads, and stays as it was.
  const other = drawn('other.mp4');
  other.said('error');
  window.dispatchEvent(new Event('online'));
  await turns();
  other.ready();
  expect(other.playing()).toBe(false);
});

test('a wait shows only once it has lasted a moment, and only while it’s to play', () => {
  vi.useFakeTimers();
  try {
    const { page, button, ready, said } = drawn('demo.mp4');
    const waiting = () => page.querySelector('.video-mark .spinner, .video-mark [role="status"]');
    said('waiting');
    act(() => void vi.advanceTimersByTime(1_000));
    expect(waiting()).toBeNull();
    click(button('Play'));
    said('waiting');
    // What was pressed says so at once.
    expect(button('Pause')).not.toBeNull();
    expect(page.querySelector('.video-mark')).toBeNull();
    act(() => void vi.advanceTimersByTime(299));
    expect(page.querySelector('.video-mark')).toBeNull();
    act(() => void vi.advanceTimersByTime(1));
    expect(page.querySelector('.video-mark')).not.toBeNull();
    ready();
    expect(page.querySelector('.video-mark')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test('it learns its name as it’s drawn again, and opens on GitHub', () => {
  const { page, video, screen, button, onOpen } = drawn();
  expect(screen.getAttribute('aria-label')).toBe('Video');
  click(button('Open on GitHub'));
  expect(onOpen).toHaveBeenCalledWith(screen);
  rerender(page, <Video src={SRC} name="demo.mp4" onOpen={onOpen} />);
  expect(screen.getAttribute('aria-label')).toBe('Video, demo.mp4');
  expect(page.querySelector('video')).toBe(video);
});

test('a clock says hours only for a video that has them', () => {
  expect([0, 7.9, 750, 3_723].map(clockOf)).toEqual(['0:00', '0:07', '12:30', '1:02:03']);
});
