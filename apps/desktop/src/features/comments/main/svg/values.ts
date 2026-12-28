// The values Lo knows in an SVG file: each read by its own grammar and written anew, so what the
// window reads is what's read here. One that isn't of its grammar is a reason to refuse the file.

/** The largest number in a file: far past any picture, and near enough for a browser to be exact. */
const MOST = 1_000_000;

/** An SVG Lo doesn't show, and why. */
export class Refused extends Error {}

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
}

/** Where something is: from the least to the most, across and down. */
export interface Bounds {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** What a transform does: `x` goes to `a x + c y + e`, and `y` to `b x + d y + f`. */
export type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

export const SAME: Matrix = [1, 0, 0, 1, 0, 0];

/** `inner`, and then `outer`. */
export function after(outer: Matrix, inner: Matrix): Matrix {
  const [a, b, c, d, e, f] = outer;
  const [g, h, i, j, k, l] = inner;
  return [
    a * g + c * h,
    b * g + d * h,
    a * i + c * j,
    b * i + d * j,
    a * k + c * l + e,
    b * k + d * l + f,
  ];
}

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
export function numbersIn(written: string, steps: Steps, most = MOST): number[] | undefined {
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
};

/** A length: in pixels, or in hundredths of what it's in. */
export interface Length {
  readonly text: string;
  readonly pixels?: number;
  readonly share?: number;
}

/** The length `written` is, if it's one Lo reads. */
export function lengthIn(written: string): Length | undefined {
  const scan = new Scan(written.trim());
  const number = scan.number();
  if (number === undefined) return undefined;
  const unit = scan.text.slice(scan.at).toLowerCase();
  if (unit === '%') return { text: `${number}%`, share: number / 100 };
  const size = UNITS[unit];
  return size === undefined ? undefined : { text: String(number * size), pixels: number * size };
}

/** The colors with names. Not `currentColor`, nor a system's own, which aren't the file's to say. */
const COLORS: ReadonlySet<string> = new Set(
  `aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown
   burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan
   darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid
   darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet
   deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro
   ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki
   lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow
   lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray
   lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine
   mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise
   mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab
   orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru
   pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown
   seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan
   teal thistle tomato transparent turquoise violet wheat white whitesmoke yellow yellowgreen`.split(
    /\s+/,
  ),
);

const HEX = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i;
/** `rgb(…)`, of whole numbers or shares, and how much of it shows. */
const RGB =
  /^rgba?\(\s*(\d{1,3}%?)\s*,\s*(\d{1,3}%?)\s*,\s*(\d{1,3}%?)\s*(?:,\s*(\d?\.?\d{1,9}%?)\s*)?\)$/i;
/** A color of a wide screen's, as Figma writes each beside its nearest. */
const WIDE =
  /^color\(display-p3 (\d?\.?\d{1,9}) (\d?\.?\d{1,9}) (\d?\.?\d{1,9})(?: \/ (\d?\.?\d{1,9}))?\)$/;

/** The color `written` is, if it's one Lo reads. */
export function colorIn(written: string): string | undefined {
  const text = written.trim().slice(0, 100);
  if (HEX.test(text) || COLORS.has(text.toLowerCase())) return text;
  const rgb = RGB.exec(text)?.slice(1);
  // Each is a number, or each is a share.
  if (rgb && new Set(rgb.slice(0, 3).map((part) => part.endsWith('%'))).size === 1) {
    const [red, green, blue, shows] = rgb;
    return `rgb(${red} ${green} ${blue}${shows === undefined ? '' : ` / ${shows}`})`;
  }
  const [, red, green, blue, shows] = WIDE.exec(text) ?? [];
  if (red === undefined) return undefined;
  return `color(display-p3 ${red} ${green} ${blue}${shows === undefined ? '' : ` / ${shows}`})`;
}

/** What `url(#name)` names, if that's all `written` is. */
export function namedIn(written: string): string | undefined {
  const [, double, single, bare] =
    /^url\((?:"#([\w:.-]+)"|'#([\w:.-]+)'|#([\w:.-]+))\)$/.exec(written.trim()) ?? [];
  return double ?? single ?? bare;
}

/** How much shows, from 0 to 1, if `written` says. */
export function shareIn(written: string): number | undefined {
  const { pixels, share } = lengthIn(written) ?? {};
  const isBare = /[\d.]$/.test(written.trim());
  const read = isBare ? pixels : share;
  return read === undefined ? undefined : Math.min(1, Math.max(0, read));
}

/** How many numbers each transform takes, and what it does with them. */
const TRANSFORMS: Readonly<
  Record<string, { takes: readonly number[]; does: (of: readonly number[]) => Matrix } | undefined>
> = {
  matrix: { takes: [6], does: ([a = 1, b = 0, c = 0, d = 1, e = 0, f = 0]) => [a, b, c, d, e, f] },
  rotate: {
    takes: [1, 3],
    does: ([angle = 0, x = 0, y = 0]) => {
      const [sin, cos] = [Math.sin((angle * Math.PI) / 180), Math.cos((angle * Math.PI) / 180)];
      return [cos, sin, -sin, cos, x - cos * x + sin * y, y - sin * x - cos * y];
    },
  },
  scale: { takes: [1, 2], does: ([across = 1, down = across]) => [across, 0, 0, down, 0, 0] },
  translate: { takes: [1, 2], does: ([right = 0, down = 0]) => [1, 0, 0, 1, right, down] },
};

/** The transforms `written` is, one after another, if Lo reads each. */
export function transformIn(
  written: string,
  steps: Steps,
): { text: string; matrix: Matrix } | undefined {
  const read: string[] = [];
  const scan = new Scan(written);
  let matrix = SAME;
  while (!scan.ended) {
    const [name = ''] = /^[a-z]*/i.exec(scan.take(/[a-z]{1,9}\s{0,9}\(/iy) ?? '') ?? [];
    const inside = scan.take(/[^()]{1,400}\)/y);
    const given = numbersIn(inside?.slice(0, -1) ?? '', steps, 6);
    const transform = Object.hasOwn(TRANSFORMS, name) ? TRANSFORMS[name] : undefined;
    if (!given || !transform?.takes.includes(given.length) || read.length === 16) return undefined;
    read.push(`${name}(${given.slice(0, name === 'rotate' ? 1 : 6).join(' ')})`);
    matrix = after(matrix, transform.does(given));
  }
  return { text: read.join(''), matrix };
}

/** The outline of a shape. */
export interface Outline {
  readonly text: string;
  /** How many numbers it has. */
  readonly numbers: number;
  /** What it's all in, its curves' own bends too. */
  readonly bounds: Bounds;
  /** No less than how long it is all along. */
  readonly length: number;
  /** How many pieces it has. */
  readonly pieces: number;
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

/** Follows an outline from point to point, with what it bends to on its way. */
class Pen {
  #x = 0;
  #y = 0;
  /** Where the part it's in started, and what its last piece bent to. */
  #start: readonly [number, number] = [0, 0];
  #bend: readonly [number, number] = [0, 0];
  #last = '';
  #left = Number.POSITIVE_INFINITY;
  #top = Number.POSITIVE_INFINITY;
  #right = Number.NEGATIVE_INFINITY;
  #bottom = Number.NEGATIVE_INFINITY;
  length = 0;

  get bounds(): Bounds {
    return { left: this.#left, top: this.#top, right: this.#right, bottom: this.#bottom };
  }

  /** Goes on by one piece: `command`, a letter of a path, of `numbers`. */
  move(command: string, numbers: readonly number[]): void {
    const general = command.toUpperCase();
    const [x, y] = command === general ? [0, 0] : [this.#x, this.#y];
    const at = (from: number): [number, number] => [
      (numbers[from] ?? 0) + x,
      (numbers[from + 1] ?? 0) + y,
    ];
    /** What the one before bent to, on its other side, where this one goes on as it did. */
    const smooth = (of: string): [number, number] =>
      of.includes(this.#last)
        ? [2 * this.#x - this.#bend[0], 2 * this.#y - this.#bend[1]]
        : [this.#x, this.#y];
    switch (general) {
      case 'M':
        [this.#x, this.#y] = at(0);
        this.#start = [this.#x, this.#y];
        this.#reach([this.#start]);
        break;
      case 'L':
        this.#reach([at(0)]);
        break;
      case 'H':
        this.#reach([[at(0)[0], this.#y]]);
        break;
      case 'V':
        this.#reach([[this.#x, (numbers[0] ?? 0) + y]]);
        break;
      case 'C':
        this.#reach([at(0), at(2), at(4)]);
        break;
      case 'S':
        this.#reach([smooth('CS'), at(0), at(2)]);
        break;
      case 'Q':
        this.#reach([at(0), at(2)]);
        break;
      case 'T':
        this.#reach([smooth('QT'), at(0)]);
        break;
      case 'A':
        this.#arc(Math.abs(numbers[0] ?? 0), Math.abs(numbers[1] ?? 0), at(5));
        break;
      default:
        this.#reach([this.#start]);
    }
    this.#last = general;
  }

  /** Goes through `points`, of which it bends to all but the last. */
  #reach(points: readonly (readonly [number, number])[]): void {
    for (const [x, y] of points) {
      this.length += Math.hypot(x - this.#x, y - this.#y);
      [this.#x, this.#y] = [x, y];
      this.#take(x, y);
    }
    this.#bend = points.at(-2) ?? [this.#x, this.#y];
  }

  /** Goes round to `to`, on an ellipse of `across` and `down`, as large as that takes. */
  #arc(across: number, down: number, to: readonly [number, number]): void {
    const far = Math.hypot(to[0] - this.#x, to[1] - this.#y);
    if (across > 0 && down > 0 && far > 0) {
      const larger = Math.max(1, far / 2 / Math.min(across, down));
      const wide = 2 * Math.max(across, down) * larger;
      // All of it's within its own width of where it starts.
      this.#take(this.#x - wide, this.#y - wide);
      this.#take(this.#x + wide, this.#y + wide);
      this.length += Math.PI * wide;
    }
    this.#reach([to]);
  }

  #take(x: number, y: number): void {
    this.#left = Math.min(this.#left, x);
    this.#top = Math.min(this.#top, y);
    this.#right = Math.max(this.#right, x);
    this.#bottom = Math.max(this.#bottom, y);
  }
}

/** The path `written` is, if Lo reads all of it. */
export function pathIn(written: string, steps: Steps): Outline | undefined {
  const scan = new Scan(written);
  const pen = new Pen();
  let text = '';
  let count = 0;
  let pieces = 0;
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
    if (takes === undefined || (text === '' && general !== 'M')) return undefined;
    if (takes === 0 && next === undefined) return undefined;
    steps.take(takes + 1);
    const read: number[] = [];
    while (read.length < takes) {
      const isFlag = general === 'A' && (read.length === 3 || read.length === 4);
      const number = scan.number(isFlag ? FLAG : NUMBER);
      if (number === undefined) return undefined;
      read.push(isFlag ? 0 : number);
    }
    text += `${command}${read.join(' ')}`;
    count += takes + 1;
    pieces += 1;
    pen.move(command, read);
  }
  if (text === '') return undefined;
  return { text, numbers: count, pieces, bounds: pen.bounds, length: pen.length };
}

/** The points of a shape of straight sides, if `written` is that. */
export function pointsIn(written: string, steps: Steps): Outline | undefined {
  const read = numbersIn(written, steps);
  if (!read || read.length === 0 || read.length % 2 === 1) return undefined;
  const pen = new Pen();
  for (let at = 0; at < read.length; at += 2)
    pen.move(at === 0 ? 'M' : 'L', read.slice(at, at + 2));
  pen.move('Z', []);
  const pieces = read.length / 2 + 1;
  return {
    text: read.join(' '),
    numbers: read.length,
    pieces,
    bounds: pen.bounds,
    length: pen.length,
  };
}

/** The names that stand for a font, and aren't one's own. */
const FAMILIES: ReadonlySet<string> = new Set([
  '-apple-system',
  'BlinkMacSystemFont',
  'cursive',
  'emoji',
  'fangsong',
  'fantasy',
  'math',
  'monospace',
  'sans-serif',
  'serif',
  'system-ui',
  'ui-monospace',
  'ui-rounded',
  'ui-sans-serif',
  'ui-serif',
]);

/** What stands for another value altogether, wherever one goes. */
const GLOBAL = /^(?:default|inherit|initial|revert|revert-layer|unset)$/i;

/** The fonts to write in that `written` names, if Lo reads each. */
export function familiesIn(written: string): string[] | undefined {
  const read = written.split(',', 20).map((each) => {
    const [, double, single, bare] =
      /^\s*(?:"([^"]*)"|'([^']*)'|([\w-]+(?: +[\w-]+)*))\s*$/.exec(each.slice(0, 100)) ?? [];
    const name = double ?? single ?? bare;
    if (name === undefined || !/^[\w .-]{1,60}$/.test(name) || GLOBAL.test(name)) return undefined;
    return bare !== undefined && FAMILIES.has(bare) ? bare : `'${name}'`;
  });
  return read.length < 20 && read.every((each) => each !== undefined) ? read : undefined;
}
