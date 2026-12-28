/**
 * A video in a text, played in its place: a box that takes its room before anything of it has come
 * and never changes size, its first picture once it's near the screen, and Lo's own controls under
 * it. Chromium's offer a download and a cast that nothing in Lo answers, and hand their keys on to
 * the view the video is in.
 *
 * Nothing plays by itself. A video starts without sound, as on GitHub; the reader's choice of sound
 * is every video's while the window is open. One plays at a time, and none in a view that's hidden.
 *
 * While focus is in it, `Space` plays and pauses, `←` and `→` move five seconds, and `⏎` shows it
 * large; every other key goes on to the view it's in. Large, it's over the window, takes `f` for
 * the full screen, and no key reaches what's under it, whatever is held with it. It's the same
 * element throughout, so it plays on as it grows. `Esc`, a click outside it, and focus leaving it
 * close it.
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';

import { Button } from '../Button.tsx';
import { takeKeys } from '../commands/listener.ts';
import { withoutBidi } from '../controls.ts';
import { Icon } from '../Icon.tsx';
import type { IconName } from '../icons.ts';
import { Spinner } from '../Spinner.tsx';
import { TooltipsIn } from '../Tooltip.tsx';
import { useControl } from '../useControl.ts';

/** How far `←` and `→` move, in seconds. */
const STEP = 5;

/** How long a wait lasts before it shows, in milliseconds, as every wait in Lo. */
const WAIT_SHOWN = 300;

/** How near the screen a video's first picture is asked for: a screen's height above and below. */
const NEAR = '100% 0px';

/**
 * How many videos' first pictures are fetched at once: each takes main two requests at a time, so
 * six in all, as images get.
 */
const FETCHED_AT_ONCE = 3;

/** The videos whose first picture is being fetched, and what starts each one still in line. */
const fetching = new Set<HTMLVideoElement>();
const line = new Map<HTMLVideoElement, () => void>();
let choosing = false;

/**
 * Calls `start`, which fetches `video`, once it's its turn: the nearest to the screen goes first, as
 * the line is then, so that one scrolled past never holds up one the reader looks at. Its turn is
 * over with `endTurn`.
 */
function getInLine(video: HTMLVideoElement, start: () => void): void {
  if (fetching.has(video)) return;
  line.set(video, start);
  chooseNext();
}

function endTurn(video: HTMLVideoElement): void {
  line.delete(video);
  if (fetching.delete(video)) chooseNext();
}

/** Gives the turns there are, once all that come near together are in line. */
function chooseNext(): void {
  if (choosing) return;
  choosing = true;
  setTimeout(() => {
    choosing = false;
    const nearest = [...line].map(([video, start]) => ({ video, start, away: awayFrom(video) }));
    nearest.sort((one, other) => one.away - other.away);
    for (const { video, start } of nearest.slice(0, FETCHED_AT_ONCE - fetching.size)) {
      line.delete(video);
      fetching.add(video);
      start();
    }
  });
}

/** How far off the screen `video` is, in pixels. One in a view that isn't shown is further still. */
function awayFrom(video: HTMLVideoElement): number {
  if (!isShown(video)) return Number.MAX_VALUE;
  const { top, bottom } = video.getBoundingClientRect();
  return Math.max(0, top - window.innerHeight, -bottom);
}

/** The video playing now, which another that starts pauses. */
let playing: HTMLVideoElement | undefined;

/** Whether videos play with sound, as the reader chose last in this window. */
let sound = false;
const listeners = new Set<() => void>();

function setSound(on: boolean): void {
  sound = on;
  for (const listener of listeners) listener();
}

const soundNow = () => sound;

function useSound(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    soundNow,
    soundNow,
  );
}

/** `part` of a clock in two digits. */
const two = (part: number) => String(part).padStart(2, '0');

/** `seconds` as a clock says it: `0:07`, `12:30` or `1:02:03`. */
export function clockOf(seconds: number): string {
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole / 60) % 60;
  const rest = two(whole % 60);
  return hours > 0 ? `${hours}:${two(minutes)}:${rest}` : `${minutes}:${rest}`;
}

export interface VideoProps {
  /** Where it plays from, on the scheme main serves videos on. */
  src: string;
  /** Its file's name, where the text says. */
  name?: string | undefined;
  /** Opens it on GitHub, from what was pressed. */
  onOpen: (from: Element) => void;
}

export function Video({ src, name, onOpen }: VideoProps) {
  /** What it's shown large in, and its screen, which holds its focus and can fill the display. */
  const player = useRef<HTMLSpanElement>(null);
  const screen = useRef<HTMLSpanElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  const scrub = useRef<HTMLInputElement>(null);
  /** Whether its first picture is fetched, before the reader asks for more. */
  const [fetched, setFetched] = useState(false);
  const [runs, setRuns] = useState(false);
  /** Whether the reader has played or moved it. Until then it says what it is. */
  const [begun, setBegun] = useState(false);
  const [waits, setWaits] = useState(false);
  const [failed, setFailed] = useState(false);
  /** How long it is, in seconds, once that's known: some files don't say. */
  const [length, setLength] = useState<number>();
  /** Its screen, while it's shown large: as it was last drawn, which `isLarge` may be ahead of. */
  const [large, setLarge] = useState<HTMLElement>();
  const [full, setFull] = useState(false);
  const heard = useSound();
  /** Where the reader is moving it to, until it's there. */
  const going = useRef<number>(undefined);
  /** Whether the pointer went down outside its screen, which a click there then closes. */
  const outside = useRef(false);
  /** Where it was as it failed, and whether it's to play, for another try to go on from. */
  const left = useRef<{ readonly at: number; readonly plays: boolean }>(undefined);
  /** Whether the network came back since it failed, so it's to be tried again near the screen. */
  const awaits = useRef(false);

  /** Shows where it is, on its clock and its bar. */
  const paint = useCallback(() => {
    const { current: own } = video;
    if (!own || !clock.current || !scrub.current) return;
    const whole = Number.isFinite(own.duration) ? own.duration : 0;
    const at = going.current ?? own.currentTime;
    const said = whole > 0 ? `${clockOf(at)} / ${clockOf(whole)}` : clockOf(at);
    if (clock.current.textContent !== said) {
      clock.current.textContent = said;
      scrub.current.setAttribute('aria-valuetext', said.replace(' / ', ' of '));
    }
    const part = String(whole > 0 ? Math.min(1, at / whole) : 0);
    scrub.current.value = part;
    scrub.current.style.setProperty('--video-at', part);
  }, []);

  /** Moves it to `to`, in seconds: at once, or as soon as it's where it was moved to before. */
  const moveTo = (to: number) => {
    const { current: own } = video;
    if (!own || !Number.isFinite(own.duration)) return;
    going.current = Math.min(Math.max(0, to), own.duration);
    setBegun(true);
    if (!own.seeking) own.currentTime = going.current;
    paint();
  };

  const again = useCallback(() => {
    const { current: own } = video;
    if (!own) return;
    // Asked for by the reader, it waits for no turn, nor is it loaded once more in one.
    line.delete(own);
    awaits.current = false;
    setFailed(false);
    own.load();
    // At once, so that its wait shows.
    if (left.current?.plays) play(own);
  }, []);
  /** Tries again in its turn: its picture at least, which ends the turn. */
  const againInTurn = useCallback(() => {
    const { current: own } = video;
    if (!own) return;
    getInLine(own, () => {
      setFetched(true);
      again();
    });
  }, [again]);

  const toggle = () => {
    const { current: own } = video;
    if (!own) return;
    setBegun(true);
    if (failed) {
      left.current = { at: left.current?.at ?? 0, plays: true };
      again();
    } else if (own.paused) play(own);
    else own.pause();
  };

  const enlarge = () => {
    const { current: own } = player;
    if (!own || !screen.current || isLarge(own)) return;
    const from = own.getBoundingClientRect();
    own.popover = 'manual';
    own.showPopover();
    setLarge(screen.current);
    screen.current.focus({ preventScroll: true });
    growFrom(screen.current, from);
  };

  const shrink = useCallback((keepsFocus: boolean) => {
    const { current: own } = player;
    if (!own || own.popover === null) return;
    if (own.contains(document.fullscreenElement)) void document.exitFullscreen();
    own.popover = null;
    setLarge(undefined);
    if (keepsFocus) screen.current?.focus({ preventScroll: true });
  }, []);

  const fill = () => {
    if (full) void document.exitFullscreen();
    // Refused, it stays as it is.
    else screen.current?.requestFullscreen().catch(() => undefined);
  };

  useKeys(player, (event) => {
    const { target, key } = event;
    if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return false;
    const once = (run: () => void) => {
      if (!event.repeat) run();
      return true;
    };
    if ((key === ' ' || key === 'Enter') && target instanceof HTMLButtonElement) {
      return once(() => target.click());
    }
    switch (key) {
      case ' ':
        return once(toggle);
      case 'Enter':
        return once(() => (isLarge(player.current) ? shrink(true) : enlarge()));
      case 'ArrowLeft':
      case 'ArrowRight': {
        const at = going.current ?? video.current?.currentTime ?? 0;
        moveTo(at + (key === 'ArrowLeft' ? -STEP : STEP));
        return true;
      }
      default:
        // Large, a key it doesn't use does nothing: what it would act on is out of sight.
        if (!isLarge(player.current)) return false;
        if (key === 'Escape') {
          if (full) fill();
          else shrink(true);
        } else if (key === 'f') return once(fill);
        else if (key === 'Tab') nextStop(screen.current, event.shiftKey ? -1 : 1);
        return true;
    }
  });

  // Its first picture is asked for once it's near the screen, in its turn, which it loses as it goes
  // off again. Large, it's on the screen until the view it's in goes.
  useEffect(() => {
    const { current: own } = video;
    if (!own || !player.current) return undefined;
    const fetch = () => getInLine(own, () => setFetched(true));
    if (typeof IntersectionObserver === 'undefined') {
      fetch();
      return () => endTurn(own);
    }
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.at(-1)?.isIntersecting) {
          if (awaits.current) {
            againInTurn();
            return;
          }
          // Once, and not for one that was played before its turn: it has its picture, or failed.
          const isNew = own.preload === 'none' && !own.error;
          if (isNew && own.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) fetch();
        } else {
          line.delete(own);
          shrink(false);
        }
      },
      { rootMargin: NEAR, scrollMargin: NEAR },
    );
    watch.observe(player.current);
    return () => {
      watch.disconnect();
      endTurn(own);
    };
  }, [shrink, againInTurn]);

  // Its clock and its bar follow it in each frame while it plays.
  useLayoutEffect(paint, [paint]);
  useEffect(() => {
    if (!runs) return undefined;
    const follow = () => {
      paint();
      frame = requestAnimationFrame(follow);
    };
    let frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [runs, paint]);

  // The network is back, which may be all it wanted. It waits its turn, as all that failed do.
  useEffect(() => {
    if (!failed) return undefined;
    const online = () => {
      awaits.current = true;
      againInTurn();
    };
    window.addEventListener('online', online);
    return () => window.removeEventListener('online', online);
  }, [failed, againInTurn]);

  useEffect(() => {
    const { current: own } = player;
    if (!large || !own) return undefined;
    // What's under it stays where it is as the wheel turns over it.
    const hold = (event: WheelEvent) => event.preventDefault();
    const filled = () => setFull(document.fullscreenElement === large);
    // A key it doesn't take is the window's commands', which had it before this, and the app menu's:
    // it goes no further, to a comment box or a dialog the video is in, nor does what's pasted.
    const keep = (event: Event) => {
      if (isLarge(own)) event.stopPropagation();
    };
    // Taken out of the page, as a comment box drawn again is, even to be put straight back, the
    // browser closes it and says nothing. It's as large as its place then, and may have lost focus.
    const placed = new ResizeObserver(() => {
      if (!isLarge(own)) shrink(document.activeElement === document.body);
    });
    placed.observe(own);
    window.addEventListener('keydown', keep, { capture: true });
    window.addEventListener('paste', keep, { capture: true });
    own.addEventListener('wheel', hold, { passive: false });
    own.addEventListener('fullscreenchange', filled);
    return () => {
      placed.disconnect();
      window.removeEventListener('keydown', keep, { capture: true });
      window.removeEventListener('paste', keep, { capture: true });
      own.removeEventListener('wheel', hold);
      own.removeEventListener('fullscreenchange', filled);
      setFull(false);
    };
  }, [large, shrink]);

  const slow = useSlow(runs && waits);
  const called = name === undefined ? 'Video' : withoutBidi(name);
  return (
    <span className="video-box">
      <span
        ref={player}
        // Large, it's over the window as a dialog is, and the window's commands wait as for one.
        data-lo-scope={large ? 'dialog' : undefined}
        className="video-player"
        onBlur={({ currentTarget, relatedTarget }) => {
          // Not as the window itself loses focus, which then goes nowhere.
          if (relatedTarget && !currentTarget.contains(relatedTarget)) shrink(false);
        }}
        onMouseDown={(event) => {
          const { target, currentTarget } = event;
          outside.current = target === currentTarget;
          // Its bar is dragged, and gives focus back as it's let go. Everything else in it leaves
          // focus on its screen, whose keys go on working.
          if (target === scrub.current) return;
          event.preventDefault();
          focusByPointer(screen.current);
        }}
        onClick={(event) => {
          // Not as its bar, dragged out of it, is let go there.
          if (!large || event.target !== event.currentTarget || !outside.current) return;
          // It's no click in the view it's in, which would take focus.
          event.stopPropagation();
          shrink(true);
        }}
      >
        <span
          ref={screen}
          role="group"
          aria-label={name === undefined ? called : `Video, ${called}`}
          tabIndex={0}
          // What `Tab` stops at in an overview's block.
          data-lo-stop=""
          className="video-screen"
        >
          <span className="video-picture" onClick={toggle}>
            <video
              ref={video}
              src={src}
              preload={fetched ? 'metadata' : 'none'}
              muted={!heard}
              playsInline
              aria-hidden="true"
              onPlay={({ currentTarget }) => {
                if (playing !== currentTarget) playing?.pause();
                playing = currentTarget;
                setRuns(true);
              }}
              onPause={({ currentTarget }) => {
                if (playing === currentTarget) playing = undefined;
                setRuns(false);
                paint();
              }}
              onWaiting={() => setWaits(true)}
              onCanPlay={() => setWaits(false)}
              onPlaying={() => setWaits(false)}
              onDurationChange={({ currentTarget: { duration } }) => {
                setLength(Number.isFinite(duration) && duration > 0 ? duration : undefined);
                paint();
              }}
              onLoadedMetadata={({ currentTarget }) => {
                const { videoWidth: width, videoHeight: height } = currentTarget;
                if (width > 0 && height > 0) {
                  player.current?.style.setProperty('--video-shape', String(width / height));
                }
                const { current: from } = left;
                left.current = undefined;
                if (from !== undefined) currentTarget.currentTime = from.at;
              }}
              onLoadedData={({ currentTarget }) => endTurn(currentTarget)}
              // Its host sends nothing for now, which mustn't hold up the rest.
              onStalled={({ currentTarget }) => endTurn(currentTarget)}
              onSeeked={({ currentTarget }) => {
                const { current: to } = going;
                // The reader moved it on meanwhile.
                if (to !== undefined && Math.abs(to - currentTarget.currentTime) > 0.05) {
                  currentTarget.currentTime = to;
                  return;
                }
                going.current = undefined;
                paint();
              }}
              onTimeUpdate={({ currentTarget }) => {
                if (!isShown(currentTarget)) currentTarget.pause();
              }}
              onError={({ currentTarget }) => {
                endTurn(currentTarget);
                left.current ??= {
                  at: going.current ?? currentTarget.currentTime,
                  plays: !currentTarget.paused,
                };
                going.current = undefined;
                currentTarget.pause();
                setFailed(true);
              }}
            />
          </span>
          {failed ? (
            <span className="video-mark px-12 text-fg-muted" role="status">
              Couldn’t play the video
              <Button size="sm" tabIndex={-1} onClick={toggle}>
                Try again
              </Button>
            </span>
          ) : (
            (slow || !begun) && (
              <span className="video-mark" aria-hidden="true">
                <span className="video-disc">
                  {slow ? <Spinner /> : <Icon name="play" size={24} />}
                </span>
              </span>
            )
          )}
          <TooltipsIn container={large}>
            <span className="video-bar">
              <BarButton
                command="comments.playVideo"
                icon={runs ? 'pause' : 'play'}
                label={runs ? 'Pause' : 'Play'}
                onClick={toggle}
              />
              {!begun && (
                <span className="flex min-w-0 flex-1 gap-4">
                  <span className="truncate">{called}</span>
                  {length !== undefined && (
                    <span className="flex-none text-fg-muted tabular-nums">{clockOf(length)}</span>
                  )}
                </span>
              )}
              <span ref={clock} className={begun ? 'video-clock' : 'hidden'} />
              <input
                ref={scrub}
                type="range"
                min={0}
                max={1}
                step="any"
                defaultValue={0}
                disabled={length === undefined}
                tabIndex={-1}
                aria-label="Position"
                className={begun ? 'video-scrub' : 'hidden'}
                onChange={({ currentTarget }) =>
                  moveTo(Number(currentTarget.value) * (length ?? 0))
                }
                onPointerUp={() => focusByPointer(screen.current)}
              />
              <BarButton
                icon={heard ? 'volume-2' : 'volume-off'}
                label={heard ? 'Turn sound off' : 'Turn sound on'}
                onClick={() => setSound(!heard)}
              />
              {large && (
                <BarButton
                  command="comments.fillScreen"
                  icon={full ? 'minimize' : 'maximize'}
                  label={full ? 'Leave full screen' : 'Full screen'}
                  onClick={fill}
                />
              )}
              <BarButton
                command={large ? 'comments.closeVideo' : 'comments.enlargeVideo'}
                icon={large ? 'minimize-2' : 'maximize-2'}
                label={large ? 'Close large view' : 'Show large'}
                onClick={large ? () => shrink(true) : enlarge}
              />
              <BarButton
                icon="arrow-up-right"
                label="Open on GitHub"
                onClick={() => screen.current && onOpen(screen.current)}
              />
            </span>
          </TooltipsIn>
        </span>
      </span>
    </span>
  );
}

interface BarButtonProps {
  /** The command its key runs. A button without one is a stop for `Tab` of its own. */
  command?: string | undefined;
  icon: IconName;
  label: string;
  onClick: () => void;
}

/** One of the controls under a video's picture. */
function BarButton({ command, icon, label, onClick }: BarButtonProps) {
  const control = useControl(command ?? '');
  return (
    <Button
      variant="ghost"
      size="sm"
      icon
      aria-label={label}
      hint={label}
      hintKeys={control?.keys}
      hintShortcut={control?.shortcut}
      tabIndex={command === undefined ? undefined : -1}
      onClick={onClick}
    >
      <Icon name={icon} size={16} />
    </Button>
  );
}

/** Plays `video`. What stops it from playing is said by its `error`. */
function play(video: HTMLVideoElement): void {
  video.play().catch(() => undefined);
}

/** Gives focus to `screen`, pressed with the pointer, which draws no ring, as any other click. */
function focusByPointer(screen: HTMLElement | null): void {
  screen?.focus({ preventScroll: true, focusVisible: false });
}

/** Whether the browser shows `player` large now: it closes one that leaves the page by itself. */
function isLarge(player: HTMLElement | null): boolean {
  return player?.matches(':popover-open') ?? false;
}

/** Whether `video` is in a view that's shown, whatever part of it is on screen. */
function isShown(video: HTMLVideoElement): boolean {
  return video.checkVisibility() && video.closest('[inert]') === null;
}

/** Draws `screen`, just made large, growing from `from`, where it was. */
function growFrom(screen: HTMLElement, from: DOMRect): void {
  const to = screen.getBoundingClientRect();
  if (to.width === 0) return;
  const { style } = screen;
  style.transition = 'none';
  style.transform = `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.width / to.width})`;
  // Laid out there, so that it's what it grows from.
  screen.getBoundingClientRect();
  style.removeProperty('transition');
  style.removeProperty('transform');
}

/** Gives focus to the stop `by` one from the one that has it, round `screen`'s own. */
function nextStop(screen: HTMLElement | null, by: 1 | -1): void {
  if (!screen) return;
  const buttons = [...screen.querySelectorAll('button')].filter((button) => button.tabIndex >= 0);
  const stops: HTMLElement[] = [screen, ...buttons];
  const at = stops.findIndex((stop) => stop === document.activeElement);
  stops[(Math.max(0, at) + by + stops.length) % stops.length]?.focus({ preventScroll: true });
}

/** Hands each key to `take` while focus is in `player`, before the view it's in has it. */
function useKeys(
  player: RefObject<HTMLElement | null>,
  take: (event: KeyboardEvent) => boolean,
): void {
  const latest = useRef(take);
  useLayoutEffect(() => {
    latest.current = take;
  });
  useEffect(() => {
    const { current: own } = player;
    if (!own) return undefined;
    let stop: (() => void) | undefined;
    const into = () => {
      // Only while focus is in it: what leaves the page loses its own, and needn't say so.
      stop ??= takeKeys((event) => own.contains(document.activeElement) && latest.current(event));
    };
    const out = ({ relatedTarget }: FocusEvent) => {
      if (relatedTarget instanceof Node && own.contains(relatedTarget)) return;
      stop?.();
      stop = undefined;
    };
    own.addEventListener('focusin', into);
    own.addEventListener('focusout', out);
    return () => {
      stop?.();
      own.removeEventListener('focusin', into);
      own.removeEventListener('focusout', out);
    };
  }, [player]);
}

/** Whether `waiting` has lasted long enough to say so. */
function useSlow(waiting: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => setSlow(true), WAIT_SHOWN);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [waiting]);
  return waiting && slow;
}
