/**
 * An image main serves, inline in its text, at the size the text gives it (its height following its
 * width, unless only a height is given) and never wider than the text: loaded once it's near the
 * screen, in the theme Lo shows, and decoded off the page's thread.
 *
 * Its box is there from the first frame wherever its size is known: from the text, or from the last
 * time it was shown (`ImageSizes`). While the box is on screen it doesn't change, whatever the image
 * turns out to be, which is fitted in it. Once it's off the screen, it takes the image's own size,
 * and the next time it has that from the start. One of no known size, as a badge never seen, takes
 * its place as it comes.
 *
 * An image that can't be loaded leaves `failed`, in the box while that's on screen, and is tried
 * again once the network is back.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

import { Icon } from '../Icon.tsx';

/** How big an image is, in CSS pixels. */
export interface ImageSize {
  readonly width: number;
  readonly height: number;
}

/** What's known of how big images are, by the address their text gives, until each has loaded. */
export interface ImageSizes {
  /** How big the image at `url` was last time, or is likely to be, if there's anything to go by. */
  of(url: string): ImageSize | undefined;
  /** The image at `url` loaded, and is `size`. */
  keep(url: string, size: ImageSize): void;
}

/** The box an image holds: its size, or `share` of the text's width at that shape. */
interface Box extends ImageSize {
  readonly share?: string;
}

/** What makes a picture follow Lo's theme: the window's color scheme is the theme Lo shows. */
const DARK = '(prefers-color-scheme: dark)';
const LIGHT = '(prefers-color-scheme: light)';

/** The tallest box, in pixels, that a failed image's words take the place of at once: about a line. */
const LINE = 32;

export interface PictureProps {
  src: string;
  /** Where it is in the dark theme, and the light, when the text gives one for each. */
  dark?: string | undefined;
  light?: string | undefined;
  alt: string;
  /** The size the text gives it, as GitHub draws it: pixels, or a percentage of the text's width. */
  width?: string | undefined;
  height?: string | undefined;
  /** How big it was last time, for what the text doesn't say. */
  last?: ImageSize | undefined;
  /** It loaded, and is as big as `size`, which the text doesn't say. */
  onSize: (size: ImageSize) => void;
  /** What's in its place when it can't be loaded. */
  failed: ReactNode;
}

export function Picture({
  src,
  dark,
  light,
  alt,
  width,
  height,
  last,
  onSize,
  failed,
}: PictureProps) {
  const element = useRef<HTMLElement>(null);
  const place = useCallback((node: HTMLElement | null) => {
    element.current = node;
  }, []);
  const [state, setState] = useState<'coming' | 'loaded' | 'failed'>('coming');
  const sized = width !== undefined && height !== undefined;
  // The box it has, where its text doesn't give it one, and the one it takes once off the screen.
  const [box, setBox] = useState(() => (sized ? undefined : boxOf(width, height, last)));
  const [next, setNext] = useState<Box>();
  // The box a failed one leaves, until that's off the screen.
  const [left, setLeft] = useState<ImageSize>();
  useEffect(() => {
    if (state !== 'failed') return undefined;
    const retry = () => {
      setState('coming');
      setLeft(undefined);
    };
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [state]);
  useOnceAway(element, next !== undefined || left !== undefined, () => {
    if (next) setBox(next);
    setNext(undefined);
    setLeft(undefined);
  });
  if (state === 'failed') {
    if (!left) return failed;
    return (
      <span
        ref={place}
        data-lo-width={left.width}
        data-lo-height={left.height}
        className="picture-left"
      >
        {failed}
      </span>
    );
  }
  const image = (
    <img
      ref={place}
      src={src}
      alt={alt}
      width={box ? (box.share ?? box.width) : width}
      height={box ? undefined : height}
      data-lo-width={box?.width}
      data-lo-height={box?.height}
      loading="lazy"
      decoding="async"
      className={[
        'inline-block max-h-picture max-w-full align-bottom',
        height !== undefined && width === undefined && !box ? '' : 'h-auto',
        box ? 'picture-held' : '',
        // Fitted in its box, and never drawn larger than it is unless the text says so.
        box && (width ?? height) === undefined ? 'object-scale-down' : '',
        box && (width ?? height) !== undefined ? 'object-contain' : '',
        state === 'coming' && (box || sized) ? 'picture-coming' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
        setState('loaded');
        if (sized || naturalWidth === 0 || naturalHeight === 0) return;
        const size = { width: naturalWidth, height: naturalHeight };
        onSize(size);
        const own = boxOf(width, height, size);
        if (box && own && (own.width !== box.width || own.height !== box.height)) setNext(own);
      }}
      onError={({ currentTarget }) => {
        const { width: wide, height: tall } = currentTarget.getBoundingClientRect();
        setState('failed');
        if (tall > LINE) setLeft({ width: wide, height: tall });
      }}
    />
  );
  if (dark === undefined && light === undefined) return image;
  return (
    <picture>
      {dark !== undefined && <source media={DARK} srcSet={dark} />}
      {light !== undefined && <source media={LIGHT} srcSet={light} />}
      {image}
    </picture>
  );
}

/**
 * The box of an image of `size` whose text gives it `width` or `height`, or neither: nothing for one
 * of no known size, or as tall as a percentage of what it's in, which only that can say.
 */
function boxOf(
  width: string | undefined,
  height: string | undefined,
  size: ImageSize | undefined,
): Box | undefined {
  if (!size) return undefined;
  if (width?.endsWith('%')) return { ...size, share: width };
  const given = Number(width ?? height ?? size.width);
  if (Number.isNaN(given)) return undefined;
  const scale = given / (width === undefined && height !== undefined ? size.height : size.width);
  return { width: pixels(size.width * scale), height: pixels(size.height * scale) };
}

/** `value` to a hundredth of a pixel, as an attribute is written. */
function pixels(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Runs `run` once `element` is off the screen, while `waiting`. */
function useOnceAway(element: RefObject<HTMLElement | null>, waiting: boolean, run: () => void) {
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  });
  useEffect(() => {
    if (!waiting || !element.current || typeof IntersectionObserver === 'undefined') {
      return undefined;
    }
    const watch = new IntersectionObserver((entries) => {
      if (entries.at(-1)?.isIntersecting === false) latest.current();
    });
    watch.observe(element.current);
    return () => watch.disconnect();
  }, [element, waiting]);
}

/** What stands for an image that failed and has no words of its own. */
export function NoPicture() {
  return (
    <>
      <Icon name="image-off" size={16} className="inline-block align-text-bottom" />
      <span className="sr-only">Image</span>
    </>
  );
}
