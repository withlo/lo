// What an element in an SVG file may say of itself: its look, the line along it, and where it is. What
// isn't here is a reason to refuse the file.

import { colorIn, familiesIn, lengthIn, SAME, shareIn, type Matrix } from './values.ts';

/** The line along the shapes here. */
export interface Line {
  readonly isDrawn: boolean;
  readonly width: number;
  /** How far a corner of it may reach, in its own widths. */
  readonly miter: number;
}

/** What an element is drawn in. */
export interface Around {
  /** From here to the picture's own measure. */
  readonly matrix: Matrix;
  readonly fill: 'color' | 'gradient' | 'none';
  readonly shows: number;
  /** How much of what a text shows does, which its color says as Lo writes it. */
  readonly veil: number;
  readonly line: Line;
  readonly fonts: string;
  readonly face: string;
  readonly size: number;
  readonly spacing: number;
  /** How long a text is made, at least. */
  readonly long: number;
  /** Whether a clip is round it, and whether that's written for a mask. */
  readonly clipped: 'clip' | 'mask' | undefined;
}

export const START: Around = {
  matrix: SAME,
  fill: 'color',
  shows: 1,
  veil: 1,
  line: { isDrawn: false, width: 1, miter: 4 },
  fonts: '',
  face: '',
  // As a browser has it, where nothing says.
  size: 16,
  spacing: 0,
  long: 0,
  clipped: undefined,
};

/** What an element says of its look: what it changes for all that's in it, and how Lo writes it. */
export interface Look {
  readonly text?: string;
  readonly around?: Partial<Around>;
}

/** Reads one of `words`, or one of those that say what's so anyway, as `nothing` are. */
function word(words: readonly string[], nothing: readonly string[] = []) {
  return (written: string): { text?: string } | undefined => {
    const said = written.trim();
    if (nothing.includes(said)) return {};
    return words.includes(said) ? { text: said } : undefined;
  };
}

/** `written`, in pixels, which a style has to say the unit of, unless it's nothing. */
function sizeIn(written: string, isStyle: boolean): number | undefined {
  const { pixels } = lengthIn(written) ?? {};
  return isStyle && pixels !== 0 && !/[a-z]\s*$/i.test(written) ? undefined : pixels;
}

/** What an element may say of its look, but for what takes the file to read. */
export const LOOKS: Readonly<
  Record<string, ((written: string, isStyle: boolean) => Look | undefined) | undefined>
> = {
  'clip-rule': word([], ['nonzero', 'evenodd']),
  display: word([], ['inline', 'block']),
  'fill-opacity': (written) => {
    const shows = shareIn(written);
    return shows === undefined ? undefined : { text: String(shows), around: { shows } };
  },
  'fill-rule': word(['nonzero', 'evenodd']),
  filter: word([], ['none']),
  'font-family': (written) => {
    const fonts = familiesIn(written)?.join(', ');
    return fonts === undefined ? undefined : { text: fonts, around: { fonts } };
  },
  'font-size': (written, isStyle) => {
    const size = sizeIn(written, isStyle);
    return size !== undefined && size >= 0 ? { text: String(size), around: { size } } : undefined;
  },
  'font-style': word(['normal', 'italic']),
  'font-weight': (written) => {
    const weight = written.trim();
    return /^(?:normal|bold|[1-9]\d\d)$/.test(weight) ? { text: weight } : undefined;
  },
  'letter-spacing': (written, isStyle) => {
    if (written.trim() === 'normal') return { text: 'normal', around: { spacing: 0 } };
    const spacing = sizeIn(written, isStyle);
    return spacing === undefined ? undefined : { text: String(spacing), around: { spacing } };
  },
  overflow: word([], ['visible', 'hidden']),
  'shape-rendering': word(['auto', 'crispEdges', 'geometricPrecision', 'optimizeSpeed']),
  'text-anchor': word(['start', 'middle', 'end']),
  'text-rendering': word(['auto', 'geometricPrecision', 'optimizeLegibility', 'optimizeSpeed']),
  visibility: word([], ['visible']),
};

/** What an element may say of the line along it. */
export const LINES: Readonly<
  Record<
    string,
    ((written: string) => { text?: string; line?: Partial<Line> } | undefined) | undefined
  >
> = {
  stroke(written) {
    const color = written.trim() === 'none' ? 'none' : colorIn(written);
    if (color === undefined) return undefined;
    return { text: color, line: { isDrawn: color !== 'none' } };
  },
  'stroke-dasharray': (written) => ({ text: written }),
  'stroke-linecap': word(['butt', 'round', 'square']),
  'stroke-linejoin': word(['miter', 'round', 'bevel']),
  'stroke-miterlimit'(written) {
    const { pixels: miter = 0 } = lengthIn(written) ?? {};
    return miter >= 1 && miter <= 10 ? { text: String(miter), line: { miter } } : undefined;
  },
  'stroke-opacity': (written) => {
    const shows = shareIn(written);
    return shows === undefined ? undefined : { text: String(shows) };
  },
  'stroke-width'(written) {
    const { pixels: width } = lengthIn(written) ?? {};
    return width !== undefined && width >= 0 ? { text: String(width), line: { width } } : undefined;
  },
};

/** Where something is, how large it is, and from where to where a line goes. */
export const PLACE = ['x', 'y'];
export const SIZE = ['width', 'height'];
export const ENDS = ['x1', 'y1', 'x2', 'y2'];

/** What says where each element is, that Lo draws or that's named. */
export const OWN: Readonly<Record<string, readonly string[] | undefined>> = {
  circle: ['transform', 'cx', 'cy', 'r'],
  clipPath: ['clipPathUnits'],
  feGaussianBlur: ['stdDeviation'],
  filter: [],
  g: ['transform'],
  image: ['transform', ...PLACE, ...SIZE, 'preserveAspectRatio', 'href', 'xlink:href'],
  line: ['transform', ...ENDS],
  linearGradient: [...ENDS, 'gradientTransform', 'gradientUnits', 'spreadMethod'],
  mask: [],
  path: ['transform', 'd'],
  polygon: ['transform', 'points'],
  rect: ['transform', ...PLACE, ...SIZE, 'rx', 'ry'],
  stop: ['offset', 'stop-color', 'stop-opacity'],
  svg: [...PLACE, ...SIZE, 'viewBox', 'preserveAspectRatio'],
  text: ['transform', ...PLACE, 'dx', 'dy', 'textLength', 'lengthAdjust'],
  tspan: [...PLACE, 'dx', 'dy', 'textLength', 'lengthAdjust'],
};

/** The looks that take the file to read: they name something in it, or are of all in an element. */
const PAINTS: ReadonlySet<string> = new Set(['clip-path', 'fill', 'mask', 'opacity']);

/** Whether `name` is of an element's look. */
export const isLook = (name: string): boolean =>
  Object.hasOwn(LOOKS, name) || Object.hasOwn(LINES, name) || PAINTS.has(name);

/** What says nothing of how a file looks: names, and what's for a reader of the page. */
export const SILENT =
  /^(?:id|class|role|version|baseProfile|xmlns|xmlns:[\w-]+|xml:lang|(?:aria|data)-[\w-]+)$/;

/** What's named by what it's for, and drawn nowhere else. */
export const NAMED: ReadonlySet<string> = new Set([
  'clipPath',
  'defs',
  'filter',
  'linearGradient',
  'mask',
]);
