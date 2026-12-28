// The values Lo knows in an SVG file: each read by its own grammar and written anew, so what the
// window reads is what's read here. One that isn't of its grammar is nothing, as if it weren't there.

/** The largest number in a file: far past any picture, and near enough for a browser to be exact. */
const MOST = 1_000_000;

/** What reading may take, in all: each number, name and element read or written is a step. */
export class Steps {
  #left: number;

  constructor(steps: number) {
    this.#left = steps;
  }

  take(steps = 1): void {
    this.#left -= steps;
    if (this.#left < 0) throw new Refused('takes too long to read');
  }

  /** The parts of `text` between what `separator` matches. */
  split(text: string, separator: string | RegExp): string[] {
    this.take(text.length / 8);
    const parts = text.split(separator);
    this.take(parts.length);
    return parts;
  }
}

/** An SVG Lo doesn't show, and why. */
export class Refused extends Error {}

/** A value read: as it's written, and what else the writer goes by. */
export interface Value {
  readonly text: string;
  /** What it names in the file: a gradient a shape is filled with, or a mask. */
  readonly names?: string;
  /** How many numbers it has, when it's a shape's outline or the places of letters. */
  readonly numbers?: number;
  /** No less than its length, when it's a shape's outline, or how long a dash and a gap are. */
  readonly length?: number;
  /** How far from its place it reaches at most, or how large it is, when it's in pixels. */
  readonly far?: number;
  /** The same as a share of the side of what's shown around it, when it's in `%`. */
  readonly share?: number;
  /** How many times larger at most a transform makes anything. */
  readonly grows?: number;
}

type Read = (written: string, steps: Steps) => Value | undefined;

const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?/y;
const GAP = /[\s,]*/y;
const FLAG = /[01]/y;
const COMMAND = /[ACHLMQSTVZ]/iy;

/** What `pattern` matches at `at` in `text`, which it takes. */
class Scan {
  at = 0;
  readonly text: string;

  constructor(text: string) {
    this.text = text;
  }

  take(pattern: RegExp): string | undefined {
    const { at } = this;
    pattern.lastIndex = at;
    if (!pattern.test(this.text)) return undefined;
    this.at = pattern.lastIndex;
    return this.text.slice(at, this.at);
  }

  /** The number next, after any gap, or nothing where there's none or it's past what Lo draws. */
  number(pattern = NUMBER): number | undefined {
    this.take(GAP);
    const match = this.take(pattern);
    const number = Number(match ?? Number.NaN);
    return Math.abs(number) <= MOST ? number : undefined;
  }

  get ended(): boolean {
    this.take(GAP);
    return this.at === this.text.length;
  }
}

/** Every number in `written`, which is nothing but numbers, `most` of them at most. */
function numbersIn(written: string, steps: Steps, most = MOST): number[] | undefined {
  const scan = new Scan(written);
  const numbers: number[] = [];
  while (!scan.ended) {
    const number = scan.number();
    if (number === undefined || numbers.length === most) return undefined;
    steps.take();
    numbers.push(number);
  }
  return numbers;
}

/** What each unit of length is in pixels. */
const UNITS: Readonly<Record<string, number | undefined>> = {
  '': 1,
  px: 1,
  pt: 96 / 72,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
};

/**
 * A length in pixels, or in one of `shares`, the units that are of something else, up to so many of
 * it.
 */
const lengthIn =
  (shares: Readonly<Record<string, number | undefined>>): Read =>
  (written) => {
    const scan = new Scan(written.trim());
    const number = scan.number();
    if (number === undefined) return undefined;
    const unit = scan.text.slice(scan.at).toLowerCase();
    const most = shares[unit];
    if (most !== undefined) {
      if (Math.abs(number) > most) return undefined;
      return { text: `${number}${unit}`, share: unit === '%' ? Math.abs(number) / 100 : 0 };
    }
    const size = UNITS[unit];
    if (size === undefined) return undefined;
    return { text: String(number * size), far: Math.abs(number * size) };
  };

const pixels = lengthIn({});
/** Where a shape is. */
const length = lengthIn({ '%': 100 });

/** How large something is: less than nothing, a browser takes as if it weren't said. */
const size: Read = (written, steps) => {
  const read = length(written, steps);
  return read && !read.text.startsWith('-') ? read : undefined;
};

/** Where a gradient starts or ends, which may be far from what's filled with it. */
const end = lengthIn({ '%': 1_000 });
/** Where a letter goes, by the size of its font too: that moves it, and makes nothing larger. */
const place = lengthIn({ '%': 100, em: 10 });

/** One length for each letter of a text, or for as many as have one. */
const places: Read = (written, steps) => {
  const texts: string[] = [];
  let far = 0;
  let share = 0;
  for (const each of steps.split(written.trim(), /[\s,]+/)) {
    const read = place(each, steps);
    if (!read) return undefined;
    texts.push(read.text);
    far = Math.max(far, read.far ?? 0);
    share = Math.max(share, read.share ?? 0);
  }
  return { text: texts.join(' '), numbers: texts.length, far, share };
};

/** One of `words`. */
const word = (words: string): Read => {
  const known = new Set(words.split(' '));
  return (written) => (known.has(written.trim()) ? { text: written.trim() } : undefined);
};

const COLOR = /^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|[a-z]{3,20})$/i;
const COLOR_OF = /^((?:rgb|hsl)a?)\(([^()]*)\)$/i;
const PART = /^[+-]?(?:\d{1,9}|\d{0,9}\.\d{1,20})(?:%|deg)?$/i;

function colorOf(written: string): string | undefined {
  const trimmed = written.trim();
  if (COLOR.test(trimmed)) return trimmed;
  const [, space, parts = ''] = COLOR_OF.exec(trimmed.slice(0, 200)) ?? [];
  const read = parts.split(/[\s,/]+/).filter((each) => each !== '');
  const fits = (read.length === 3 || read.length === 4) && read.every((each) => PART.test(each));
  return space !== undefined && fits ? `${space.toLowerCase()}(${read.join(', ')})` : undefined;
}

const color: Read = (written) => {
  const text = colorOf(written);
  return text === undefined ? undefined : { text };
};

/** `url(#name)`, and what may come after it. A name with a space or a quote in it is no name here. */
const NAMED = /^url\(\s*(?:"#([^\s"'()\\]+)"|'#([^\s"'()\\]+)'|#([^\s"'()\\]+))\s*\)(.*)$/is;

/** What `written` names in the file, and what's written after it. */
function namedIn(written: string): { names: string; rest: string } | undefined {
  const [, double, single, bare, rest = ''] = NAMED.exec(written.trim()) ?? [];
  const names = double ?? single ?? bare;
  return names === undefined ? undefined : { names, rest };
}

/** A color, or a gradient or a pattern in the file, with the color to use where there's none. */
const paint: Read = (written) => {
  const named = namedIn(written);
  if (named) return { names: named.names, text: colorOf(named.rest) ?? 'none' };
  const text = colorOf(written);
  return text === undefined ? undefined : { text };
};

/** Something in the file that's drawn for a shape, as a mask is, or none. */
const reference: Read = (written) => {
  const named = namedIn(written);
  if (named) return named.rest === '' ? { names: named.names, text: 'none' } : undefined;
  return written.trim() === 'none' ? { text: 'none' } : undefined;
};

/** What `href` leads to in the file. */
const target: Read = (written) => {
  const [, name] = /^#(\S+)$/.exec(written.trim()) ?? [];
  return name === undefined ? undefined : { names: name, text: '' };
};

/** How much of it shows, from 0 to 1. */
const opacity: Read = (written) => {
  const scan = new Scan(written.trim());
  const number = scan.number();
  const unit = scan.text.slice(scan.at);
  if (number === undefined || (unit !== '' && unit !== '%')) return undefined;
  return { text: String(Math.min(1, Math.max(0, unit === '%' ? number / 100 : number))) };
};

/** How many numbers each transform takes. */
const TRANSFORMS: Readonly<Record<string, readonly number[] | undefined>> = {
  matrix: [6],
  rotate: [1, 3],
  scale: [1, 2],
  skewX: [1],
  skewY: [1],
  translate: [1, 2],
};

/** A few transforms, one after another. */
const transform: Read = (written, steps) => {
  const read: string[] = [];
  const scan = new Scan(written);
  let grows = 1;
  while (!scan.ended) {
    const [name = ''] = /^[a-z]*/i.exec(scan.take(/[a-z]{1,9}\s{0,9}\(/iy) ?? '') ?? [];
    const inside = scan.take(/[^()]{1,400}\)/y);
    const given = numbersIn(inside?.slice(0, -1) ?? '', steps, 6);
    if (!given || TRANSFORMS[name]?.includes(given.length) !== true || read.length === 16) {
      return undefined;
    }
    read.push(`${name}(${given.join(' ')})`);
    grows *= growthOf(name, given);
  }
  return { text: read.join(''), grows };
};

/** How many times larger transform `name` of `given` makes a line at most, whichever way it lies. */
function growthOf(name: string, [a = 0, b = 0, c = 0, d = 0]: readonly number[]): number {
  switch (name) {
    case 'matrix': {
      const [across, up] = [a * a + b * b, c * c + d * d];
      return Math.sqrt((across + up + Math.hypot(across - up, 2 * (a * c + b * d))) / 2);
    }
    case 'scale':
      return Math.max(Math.abs(a), Math.abs(b));
    case 'skewX':
    case 'skewY':
      return 1 + Math.abs(Math.tan((a * Math.PI) / 180));
    default:
      return 1;
  }
}

/** How many numbers each of a path's commands takes. */
const PATH: Readonly<Record<string, number | undefined>> = {
  A: 7,
  C: 6,
  H: 1,
  L: 2,
  M: 2,
  Q: 4,
  S: 4,
  T: 2,
  V: 1,
  Z: 0,
};

/** A path, up to what can't be read in it, which is as far as a browser draws one. */
const path: Read = (written, steps) => {
  const scan = new Scan(written);
  let text = '';
  let count = 0;
  let long = 0;
  let widest = 0;
  /** No nearer to the middle than any point it has named, and than what its last piece bends to. */
  let far = 0;
  let bend = 0;
  let command = '';
  while (!scan.ended) {
    const next = scan.take(COMMAND);
    // After its first point, a move draws lines.
    if (next !== undefined) command = next;
    else if (command === 'M') command = 'L';
    else if (command === 'm') command = 'l';
    const general = command.toUpperCase();
    const takes = PATH[general];
    // It starts with a move, and only a closed one takes nothing.
    if (takes === undefined || (text === '' && general !== 'M')) break;
    if (takes === 0 && next === undefined) break;
    steps.take(takes + 1);
    const isArc = general === 'A';
    const read: number[] = [];
    let most = 0;
    while (read.length < takes) {
      const isFlag = isArc && (read.length === 3 || read.length === 4);
      const number = scan.number(isFlag ? FLAG : NUMBER);
      if (number === undefined) break;
      read.push(number);
      most = Math.max(most, Math.abs(number));
    }
    if (read.length < takes) break;
    text += `${command}${read.join(' ')}`;
    count += takes + 1;
    far = command === general ? Math.max(far, most) : far + most;
    bend = bendOf(general, read, far, bend);
    widest = Math.max(widest, bend);
    // No piece is longer than the lines between what it bends to, three at most, each across it all.
    long += 9 * bend;
  }
  return { text, numbers: count, length: long, far: widest };
};

/**
 * How far from the middle a piece of a path, `command` of `numbers`, may bend, when no point it names
 * is further than `far`, and the piece before it bent to `before`.
 */
function bendOf(command: string, numbers: readonly number[], far: number, before: number): number {
  switch (command) {
    case 'A': {
      const [across = 0, up = 0] = numbers;
      const [wide, tall] = [Math.abs(across), Math.abs(up)];
      // One too small to reach its end is made as much larger as that takes.
      const larger = Math.max(1, far / Math.min(wide, tall));
      return wide === 0 || tall === 0 ? far : far + 2 * Math.max(wide, tall) * larger;
    }
    // These two bend away from what the one before bent to.
    case 'S':
      return 3 * far;
    case 'T':
      return before + 2 * far;
    default:
      return far;
  }
}

/** The points of a line of many parts, up to one without its other half. */
const points: Read = (written, steps) => {
  const read = numbersIn(written, steps) ?? [];
  if (read.length % 2 === 1) read.pop();
  let far = 0;
  for (const number of read) far = Math.max(far, Math.abs(number));
  return { text: read.join(' '), numbers: read.length, length: 2 * far * read.length, far };
};

/** The lengths of the dashes and gaps a line is drawn with, or none. */
const dashes: Read = (written, steps) => {
  if (written.trim() === 'none') return { text: 'none' };
  const read = numbersIn(written.replaceAll(/px\b/g, ' '), steps, 16);
  if (!read || read.length === 0 || read.some((number) => number < 0)) return undefined;
  const sum = read.reduce((all, number) => all + number, 0);
  return { text: read.join(' '), length: (2 * sum) / read.length };
};

/** How far a blur spreads, one way or each. */
const deviation: Read = (written, steps) => {
  const read = numbersIn(written, steps, 2) ?? [];
  return read.length > 0 && read.every((number) => number >= 0)
    ? { text: read.join(' '), far: Math.max(...read) }
    : undefined;
};

/** How far a corner may reach, in widths of its line. */
const miter: Read = (written, steps) => {
  const [number = Number.NaN] = numbersIn(written, steps, 1) ?? [];
  return number >= 1 && number <= 100 ? { text: String(number) } : undefined;
};

/** The names that stand for a font, and aren't one's own. */
const FAMILIES: ReadonlySet<string> = new Set([
  '-apple-system',
  'BlinkMacSystemFont',
  'cursive',
  'fantasy',
  'monospace',
  'sans-serif',
  'serif',
  'system-ui',
]);

/** The fonts to write in, by name. */
const families: Read = (written) => {
  const read = written
    .slice(0, 1_000)
    .split(',')
    .map((each) => each.trim().replaceAll(/^["']|["']$/g, ''))
    .filter((each) => /^[\w .-]{1,60}$/.test(each))
    .slice(0, 12);
  if (read.length === 0) return undefined;
  return { text: read.map((each) => (FAMILIES.has(each) ? each : `'${each}'`)).join(', ') };
};

const weight: Read = (written) =>
  /^(?:normal|bold|[1-9]\d\d)$/.test(written.trim()) ? { text: written.trim() } : undefined;

/** What the space around a picture goes to, where it's of another shape than its place. */
const ratio: Read = (written) => {
  const [, how] =
    /^\s*(none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?:\s+(?:meet|slice))?)\s*$/.exec(written) ?? [];
  return how === undefined ? undefined : { text: how };
};

const units = word('userSpaceOnUse objectBoundingBox');

/**
 * What Lo knows of an element's look, which it may say as an attribute or in a style, and which goes
 * on to all that's in it but for {@link OWN}.
 */
const LOOKS: Readonly<Record<string, Read>> = {
  background: color,
  color,
  fill: paint,
  'fill-opacity': opacity,
  'fill-rule': word('nonzero evenodd'),
  'clip-rule': word('nonzero evenodd'),
  stroke: paint,
  'stroke-dasharray': dashes,
  'stroke-dashoffset': pixels,
  'stroke-linecap': word('butt round square'),
  'stroke-linejoin': word('miter round bevel'),
  'stroke-miterlimit': miter,
  'stroke-opacity': opacity,
  'stroke-width': pixels,
  'color-interpolation-filters': word('auto sRGB linearRGB'),
  'dominant-baseline': word('auto middle central hanging alphabetic mathematical text-top'),
  'font-family': families,
  'font-size': pixels,
  'font-style': word('normal italic oblique'),
  'font-weight': weight,
  'letter-spacing': pixels,
  'paint-order': word('normal fill stroke markers'),
  'shape-rendering': word('auto optimizeSpeed crispEdges geometricPrecision'),
  'text-anchor': word('start middle end'),
  'text-rendering': word('auto optimizeSpeed optimizeLegibility geometricPrecision'),
  visibility: word('visible hidden collapse'),
  'word-spacing': pixels,
  'clip-path': reference,
  display: word('none inline block'),
  filter: reference,
  mask: reference,
  'mask-type': word('alpha luminance'),
  opacity,
  overflow: word('visible hidden auto scroll'),
  'stop-color': color,
  'stop-opacity': opacity,
};

/** What's an element's alone, whatever it holds. */
const OWN: ReadonlySet<string> = new Set([
  'background',
  'clip-path',
  'display',
  'filter',
  'mask',
  'mask-type',
  'opacity',
  'overflow',
  'stop-color',
  'stop-opacity',
]);

/** Whether an element hands `look` on to what's in it. */
export const isHanded = (name: string): boolean => name in LOOKS && !OWN.has(name);

const PLACE = { x: length, y: length };
const SIZE = { width: size, height: size };
const TRANSFORM = { transform };
const GRADIENT = {
  gradientTransform: transform,
  gradientUnits: units,
  href: target,
  spreadMethod: word('pad reflect repeat'),
};
/** The part of what it draws that an element shows, which isn't nothing. */
const view: Read = (written, steps) => {
  const read = numbersIn(written, steps, 4);
  const [, , width = 0, height = 0] = read ?? [];
  return read && width > 0 && height > 0 ? { text: read.join(' ') } : undefined;
};

const FRAME = { preserveAspectRatio: ratio, viewBox: view };
const LETTERS = {
  dx: places,
  dy: places,
  lengthAdjust: word('spacing spacingAndGlyphs'),
  textLength: pixels,
  x: places,
  y: places,
  'xml:space': word('default preserve'),
};

/** The elements Lo draws, and what it knows of each but its look. */
const ELEMENTS: Readonly<Record<string, Readonly<Record<string, Read>> | undefined>> = {
  a: TRANSFORM,
  circle: { ...TRANSFORM, cx: length, cy: length, r: size },
  clipPath: { ...TRANSFORM, clipPathUnits: units },
  ellipse: { ...TRANSFORM, cx: length, cy: length, rx: size, ry: size },
  feGaussianBlur: { stdDeviation: deviation },
  filter: {},
  g: TRANSFORM,
  image: { ...TRANSFORM, ...PLACE, ...SIZE, preserveAspectRatio: ratio },
  line: { ...TRANSFORM, x1: length, x2: length, y1: length, y2: length },
  linearGradient: { ...GRADIENT, x1: end, x2: end, y1: end, y2: end },
  mask: { ...PLACE, ...SIZE, maskContentUnits: units, maskUnits: units },
  path: { ...TRANSFORM, d: path },
  pattern: {
    ...PLACE,
    ...SIZE,
    ...FRAME,
    patternContentUnits: units,
    patternTransform: transform,
    patternUnits: units,
  },
  polygon: { ...TRANSFORM, points },
  polyline: { ...TRANSFORM, points },
  radialGradient: {
    ...GRADIENT,
    cx: end,
    cy: end,
    fr: end,
    fx: end,
    fy: end,
    r: end,
  },
  rect: { ...TRANSFORM, ...PLACE, ...SIZE, rx: size, ry: size },
  stop: { offset: length },
  svg: { ...PLACE, ...SIZE, ...FRAME },
  text: { ...TRANSFORM, ...LETTERS },
  tspan: LETTERS,
  use: { ...TRANSFORM, ...PLACE, href: target },
};

/** What `written`, look `name`, says, if it's one Lo knows and is well written. */
export function look(name: string, written: string, steps: Steps): Value | undefined {
  return Object.hasOwn(LOOKS, name) ? LOOKS[name]?.(written, steps) : undefined;
}

/** What `written`, an attribute called `name` of an `element`, says, if Lo knows it. */
export function attribute(
  element: string,
  name: string,
  written: string,
  steps: Steps,
): Value | undefined {
  const known = ELEMENTS[element];
  if (known && Object.hasOwn(known, name)) return known[name]?.(written, steps);
  return look(name, written, steps);
}
