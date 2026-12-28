// Draws an SVG file from a post anew, when it's as plain as a badge. A few hundred bytes of SVG can
// hang a window for good, and no check of a file is sure to read it as a browser does. So the window
// never gets the file. Main reads it (`read.ts`, `values.ts`) and writes a file of its own.
//
// It draws filled shapes, letters, thin lines of one color, gradients from one color to the next
// along a line, a clip that's a rectangle, and small pictures. What a file has beyond that is a
// reason to refuse all of it, never to leave something out: what's left might say something else. But
// for one thing, words blurred under the same words, which are drawn anyway (`#isRepeated`). All it
// draws counts toward one total, by how much of the picture each thing covers and how many
// points and letters it has, and it's refused past that.
//
// What it writes holds no script, no style, no address but a picture's own bytes, no name but Lo's,
// and nothing that's drawn over and over.

import { isDeepStrictEqual } from 'node:util';

import {
  ENDS,
  isLook,
  LINES,
  LOOKS,
  NAMED,
  OWN,
  PLACE,
  SILENT,
  SIZE,
  START,
  type Around,
  type Look,
} from './looks.ts';
import { NOTES, Reader, says, unknown, type Node } from './read.ts';
import {
  after,
  colorIn,
  lengthIn,
  namedIn,
  numbersIn,
  pathIn,
  pointsIn,
  Refused,
  SAME,
  shareIn,
  Steps,
  transformIn,
  type Bounds,
  type Length,
  type Matrix,
  type Outline,
} from './values.ts';

/** What an SVG in a post may be. */
export interface SvgLimits {
  /** The most bytes in it. */
  readonly bytes: number;
  /** The most steps reading and writing it may take. */
  readonly steps: number;
  /** The most it may draw, in all ({@link COSTS}). */
  readonly drawn: number;
  /** The longest side it may say it has, in pixels. */
  readonly side: number;
  /** The most pixels in the pictures it holds. */
  readonly pixels: number;
}

export const SVG_LIMITS: SvgLimits = {
  bytes: 1024 * 1024,
  steps: 25_000,
  drawn: 500,
  side: 4_096,
  pixels: 4_000_000,
};

/** What each thing drawn comes to, by how long fifty files of nothing else held Lo's window. */
const COSTS = {
  /** An element, whatever it is. */
  element: 2,
  /** As much of it as covers the whole picture once. */
  picture: 20,
  /** One number of an outline that reaches across the whole picture. */
  number: 1 / 20,
  /** The same with a line along it. */
  lined: 1 / 8,
  /** A text, or a part of one, before its letters. */
  words: 6,
  letter: 1,
  /** A letter that's one of thousands, or a picture, the first time it's drawn. */
  sign: 50,
  /** Something drawn on its own first: a gradient, or a clip. */
  layer: 20,
  /** One color of a gradient. */
  stop: 8,
  /** A picture, before how much it covers. */
  image: 150,
};

/** How much of an outline's reach counts at least: a point costs something however small it is. */
const LEAST = 0.05;

/** The most sides of the picture anything may be away from it. */
const FAR = 10;

/** The most sizes and kinds of letters a file may have. */
const FACES = 6;

/** What isn't of an alphabet. */
const SIGN = /[^\0-\u058f\u2000-\u215f]/gu;

/** The most fonts it may name. */
const FONTS = 12;

/** A picture of pixels: what it is, and how many it has. */
export interface Pixels {
  readonly contentType: string;
  readonly count: number;
}

/** The pictures of pixels that don't move, unless a PNG has a chunk that says it does. */
const STILL: ReadonlySet<string> = new Set(['image/png', 'image/jpeg']);

/** Whether `bytes` are meant as an SVG file, by how they start. */
export function isSvg(bytes: Uint8Array): boolean {
  const start = new TextDecoder().decode(bytes.subarray(0, 4096));
  return /^\s*</.test(start) && /<(?:[\w.-]+:)?svg[\s/>]/.test(start);
}

/** How big a picture is as it's drawn, in whole pixels. */
export interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * `bytes`, an SVG file, as Lo draws it anew, or why it doesn't. With it, how big it says it is: one
 * that doesn't say is as wide as what it's in. `pixels` says what a picture in it is, or what stops
 * Lo from showing that one.
 */
export function redraw(
  bytes: Uint8Array,
  pixels: (bytes: Uint8Array) => Pixels | string,
  limits: SvgLimits = SVG_LIMITS,
): { svg: string; size: Size | undefined } | { why: string } {
  try {
    const drawing = new Drawing(limits, pixels);
    return { svg: drawing.file(bytes), size: drawing.size };
  } catch (error) {
    if (error instanceof Refused) return { why: error.message };
    throw error;
  }
}

/** What the whole picture shows, by its own measure. */
interface View {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** What's left of what one file, with the pictures in it, may come to. */
class Drawing {
  readonly #limits: SvgLimits;
  readonly #pixels: (bytes: Uint8Array) => Pixels | string;
  readonly steps: Steps;
  #left: number;
  #count: number;
  readonly #faces = new Set<string>();
  readonly #fonts = new Set<string>();
  readonly #signs = new Set<string>();
  /** Whether it holds another file, which it may one of. */
  #hasFile = false;
  /** The picture it all goes in, once that's known. */
  view: View | undefined;
  /** How big that says it is. */
  size: Size | undefined;

  constructor(limits: SvgLimits, pixels: (bytes: Uint8Array) => Pixels | string) {
    this.#limits = limits;
    this.#pixels = pixels;
    this.steps = new Steps(limits.steps);
    this.#left = limits.drawn;
    this.#count = limits.pixels;
  }

  /** Counts `cost` toward the total ({@link COSTS}). */
  draw(cost: number): void {
    this.#left -= cost;
    // Nor what comes to no number.
    if (!(this.#left >= 0)) throw new Refused('draws more than Lo would');
  }

  /**
   * How much of the picture what's in `bounds` reaches across and down, moved by `matrix`, where 1 is
   * all of it.
   */
  reach({ left, top, right, bottom }: Bounds, matrix: Matrix): { across: number; down: number } {
    const [a, b, c, d, e, f] = matrix;
    const { x, y, width, height } = this.view ?? { x: 0, y: 0, width: 1, height: 1 };
    const corners = [left, right].flatMap((h) => [top, bottom].map((v) => [h, v] as const));
    const over = corners.map(([h, v]) => (a * h + c * v + e - x) / width);
    const under = corners.map(([h, v]) => (b * h + d * v + f - y) / height);
    // Nor what's nowhere.
    if (![...over, ...under].every((far) => Math.abs(far) <= FAR)) {
      throw new Refused('reaches further than Lo draws');
    }
    return {
      across: Math.max(...over) - Math.min(...over),
      down: Math.max(...under) - Math.min(...under),
    };
  }

  /** `length`, in the picture's own measure, squared, as a part of all of it. */
  square(length: number): number {
    const { width, height } = this.view ?? { width: 1, height: 1 };
    return length ** 2 / (width * height);
  }

  /** Counts the letters of `words`, of `fonts` and of `face`, which their looks and size are in. */
  letters(words: string, fonts: string, face: string): void {
    for (const font of fonts.split(', ')) this.#fonts.add(font);
    this.#faces.add(face);
    if (this.#fonts.size > FONTS || this.#faces.size > FACES) {
      throw new Refused('has more kinds of letters than Lo draws');
    }
    const known = this.#signs.size;
    for (const [sign] of words.matchAll(SIGN)) this.#signs.add(face + sign);
    this.draw(COSTS.letter * words.length + COSTS.sign * (this.#signs.size - known));
  }

  /** `bytes`, a file, drawn anew: one in another where `placed` says, or not. */
  file(bytes: Uint8Array, placed?: (view: View) => Matrix): string {
    const { bytes: most, side } = this.#limits;
    if (bytes.length > most) throw new Refused(`is more than ${most} bytes`);
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new Refused('isn’t UTF-8');
    }
    return new Writer(this, new Reader(text, this.steps), side, placed).picture();
  }

  /** The picture at `written`, an address that holds one, drawn anew when it's an SVG `placed` so. */
  image(written: string, placed: ((view: View) => Matrix) | undefined): string {
    this.steps.take(written.length / 64);
    const [, type, content = ''] = /^data:([^,]{0,200}),([^#]*)$/i.exec(written.trim()) ?? [];
    if (type === undefined) throw new Refused('holds a picture from elsewhere');
    let bytes: Uint8Array;
    try {
      const isBase64 = /;\s*base64\s*$/i.test(type);
      bytes = Buffer.from(
        content.includes('%') ? decodeURIComponent(content) : content,
        isBase64 ? 'base64' : 'utf8',
      );
    } catch {
      throw new Refused('holds a picture that can’t be read');
    }
    if (isSvg(bytes)) {
      if (!placed || this.#hasFile) throw new Refused('holds more SVGs than Lo draws');
      this.#hasFile = true;
      return held('image/svg+xml', Buffer.from(this.file(bytes, placed)));
    }
    const pixels = this.#pixels(bytes);
    if (typeof pixels === 'string') throw new Refused(`holds ${pixels}`);
    // One that moves would have all of it drawn again for each of its frames.
    const isStill = STILL.has(pixels.contentType) && !Buffer.from(bytes).includes('acTL');
    if (!isStill) throw new Refused('holds a picture that may move');
    this.#count -= pixels.count;
    if (this.#count < 0) throw new Refused('holds more pixels than Lo shows');
    return held(pixels.contentType, bytes);
  }
}

/** `side` in whole pixels, one at least. */
const whole = (side: number) => Math.max(1, Math.round(side));

/** The address that holds `bytes`. */
function held(contentType: string, bytes: Uint8Array): string {
  return `data:${contentType};base64,${Buffer.from(bytes).toString('base64')}`;
}

/** What an element says of itself. */
interface Said {
  /** Where it is, by {@link OWN}. */
  readonly own: ReadonlyMap<string, string>;
  /** Its look, as an attribute or in a style, which counts for more. */
  readonly looks: ReadonlyMap<string, { written: string; isStyle: boolean }>;
}

/** Where in a text its letters go on from. */
interface Pen {
  across: number;
  down: number;
}

/** Writes one file anew. */
class Writer {
  readonly #drawing: Drawing;
  readonly #reader: Reader;
  /** The longest side it may say it has. */
  readonly #side: number;
  /** Where in the picture it goes, when it's one in another. */
  readonly #placed: ((view: View) => Matrix) | undefined;
  /** What it shows, which shares of a length are of. */
  #view: View = { x: 0, y: 0, width: 1, height: 1 };
  /** What Lo calls each thing that's named, once it's written. */
  readonly #made = new Map<Node, string>();
  #defs = '';

  constructor(
    drawing: Drawing,
    reader: Reader,
    side: number,
    placed: ((view: View) => Matrix) | undefined,
  ) {
    this.#drawing = drawing;
    this.#reader = reader;
    this.#side = side;
    this.#placed = placed;
  }

  /** The whole file. */
  picture(): string {
    const { root } = this.#reader;
    const said = this.#said(root);
    const { sizes, size } = this.#frame(said.own);
    const matrix = this.#placed?.(this.#view) ?? SAME;
    if (!this.#drawing.view) {
      this.#drawing.view = this.#view;
      this.#drawing.size = size;
    }
    if (said.looks.has('mask') || said.looks.has('clip-path')) throw unknown('mask');
    const { text, around } = this.#within({ ...START, matrix }, said);
    const inside = this.#inside(root, around);
    const start = ` xmlns="http://www.w3.org/2000/svg"${sizes}${text}`;
    return tag('svg', start, inside + this.#defs);
  }

  /** How large the file is, as it's written again and in pixels, and what it shows (`#view`). */
  #frame(own: ReadonlyMap<string, string>): { sizes: string; size: Size | undefined } {
    const [width, height] = SIZE.map((name) => {
      const length = this.#length(own, name);
      const { pixels = 1, share = 1 } = length ?? {};
      if (!(pixels > 0) || share !== 1) throw says(name);
      if (pixels > this.#side) throw new Refused(`is more than ${this.#side} pixels a side`);
      return length;
    });
    const written = own.get('viewBox');
    const [x = 0, y = 0, wide = width?.pixels, tall = height?.pixels, ...more] =
      written === undefined ? [] : (numbersIn(written, this.#drawing.steps, 4) ?? [0, 0, 0, 0]);
    if (more.length > 0 || !wide || !tall || !(wide > 0) || !(tall > 0)) throw says('viewBox');
    this.#view = { x, y, width: wide, height: tall };
    const ratio = own.get('preserveAspectRatio')?.trim() ?? 'xMidYMid';
    // As wide for as tall as what it shows is, it's the same either way.
    const isWhole =
      ratio === 'none' &&
      width?.pixels !== undefined &&
      height?.pixels !== undefined &&
      Math.abs((width.pixels * tall) / (height.pixels * wide) - 1) < 0.01;
    if (!isWhole && !/^xMidYMid(?:\s+meet)?$/.test(ratio)) throw says('preserveAspectRatio');
    const sizes = [width, height].map((length, at) =>
      length === undefined ? '' : ` ${SIZE[at]}="${length.text}"`,
    );
    // Either side it leaves out follows the other, in the shape of what it shows.
    const across = width?.pixels ?? ((height?.pixels ?? 0) * wide) / tall;
    const down = height?.pixels ?? ((width?.pixels ?? 0) * tall) / wide;
    return {
      sizes: `${sizes.join('')} viewBox="${x} ${y} ${wide} ${tall}"`,
      size: across > 0 && down > 0 ? { width: whole(across), height: whole(down) } : undefined,
    };
  }

  /** What `node` says of itself, all of which Lo knows. */
  #said({ name, attributes }: Node): Said {
    const own = new Map<string, string>();
    const looks = new Map<string, { written: string; isStyle: boolean }>();
    this.#drawing.steps.take(1 + attributes.size);
    for (const [each, written] of attributes) {
      if (OWN[name]?.includes(each)) own.set(each, written);
      else if (isLook(each)) looks.set(each, { written, isStyle: false });
      else if (each !== 'style' && !SILENT.test(each)) throw says(each);
    }
    const style = attributes.get('style') ?? '';
    if (/["'][^"']*;|[\\/!]\*?/.test(style)) throw says('style');
    for (const declared of style.split(';')) {
      this.#drawing.steps.take();
      if (declared.trim() === '') continue;
      const [, each = '', written = ''] = /^\s*([\w-]+)\s*:(.*)$/s.exec(declared) ?? [];
      // How far a gradient's stop is, only an attribute says, and where a shape is, Lo reads in one.
      if (name === 'stop' && each.startsWith('stop-')) own.set(each, written);
      else if (isLook(each)) looks.set(each, { written, isStyle: true });
      else throw says(each);
    }
    return { own, looks };
  }

  /** What's in an element, itself in `around`, that says `said`, and its look as Lo writes it. */
  #within(around: Around, { own, looks }: Said): { text: string; around: Around } {
    let text = '';
    let inner = around;
    const transform = own.get('transform');
    if (transform !== undefined) {
      const read = transformIn(transform, this.#drawing.steps);
      if (!read) throw says('transform');
      if (read.text !== '') text += ` transform="${read.text}"`;
      inner = { ...inner, matrix: after(inner.matrix, read.matrix) };
    }
    for (const [name, { written, isStyle }] of looks) {
      const line = Object.hasOwn(LINES, name) ? LINES[name]?.(written) : undefined;
      const look = line
        ? { ...line, around: { line: { ...inner.line, ...line.line } } }
        : Object.hasOwn(LOOKS, name)
          ? LOOKS[name]?.(written, isStyle)
          : this.#paint(name, written, inner);
      if (!look) throw says(name);
      const clips = look.around?.clipped !== undefined;
      if (look.text !== undefined) text += ` ${clips ? 'clip-path' : name}="${look.text}"`;
      inner = { ...inner, ...look.around };
    }
    const weights = ['font-weight', 'font-style'].map((name) => looks.get(name)?.written);
    if (weights.some((weight) => weight !== undefined)) {
      inner = { ...inner, face: `${around.face} ${weights.join(' ')}` };
    }
    return { text, around: inner };
  }

  /** What a look says that names something in the file, or is of all that's in an element. */
  #paint(name: string, written: string, { clipped }: Around): Look | undefined {
    const called = namedIn(written);
    switch (name) {
      case 'fill': {
        if (called !== undefined) {
          return { text: `url(#${this.#gradient(called)})`, around: { fill: 'gradient' } };
        }
        if (written.trim() === 'none') return { text: 'none', around: { fill: 'none' } };
        const color = colorIn(written);
        return color === undefined ? undefined : { text: color, around: { fill: 'color' } };
      }
      case 'clip-path':
      case 'mask': {
        if (written.trim() === 'none') return {};
        if (called === undefined) return undefined;
        // So nothing is drawn for what's drawn for something.
        if (clipped !== undefined) throw new Refused('has a clip in another');
        this.#drawing.draw(COSTS.layer);
        const id = this.#clip(name, called);
        return { text: `url(#${id})`, around: { clipped: name === 'mask' ? 'mask' : 'clip' } };
      }
      case 'opacity':
        return shareIn(written) === 1 ? {} : undefined;
      default:
        return undefined;
    }
  }

  /** All that's in `node`, but for notes, what's named and the one thing left out. */
  #inside(node: Node, around: Around): string {
    let text = '';
    const parts = this.#parts(node);
    for (const [at, child] of parts.entries()) {
      if (child.name === 'defs') {
        // What's drawn nowhere else, and nothing else: Lo reads each as it's named.
        const [other] = this.#parts(child).filter(({ name }) => !NAMED.has(name));
        if (other) throw unknown(other.name);
      } else if (!NAMED.has(child.name) && !this.#isRepeated(child, parts[at + 1], around)) {
        text += this.#element(child, around);
      }
    }
    return text;
  }

  /**
   * Whether `node` is a blurred text, and `next` the same text without the blur, as shields.io draws
   * the shadow of its words. It's the only thing Lo leaves out, since the words are drawn anyway.
   */
  #isRepeated(node: Node, next: Node | undefined, { shows }: Around): boolean {
    const filter = namedIn(node.attributes.get('filter') ?? '');
    if (filter === undefined || node.name !== 'text' || next?.name !== 'text') return false;
    if (!this.#isBlur(this.#reader.named(filter)) || next.attributes.has('filter')) return false;
    // No fainter than shields.io's, or the words might not be seen without the blurred ones.
    const isSeen = (shareIn(next.attributes.get('fill-opacity') ?? String(shows)) ?? 0) >= 0.3;
    const isWords = node.children.every((child) => typeof child === 'string');
    return isSeen && isWords && isDeepStrictEqual(unblurred(node), unblurred(next));
  }

  /** Whether `node` is a filter that blurs, and does nothing else. */
  #isBlur(node: Node | undefined): boolean {
    if (node?.name !== 'filter') return false;
    const [blur, ...others] = this.#parts(node);
    if (blur?.name !== 'feGaussianBlur' || others.length > 0) return false;
    const said = [node, blur].map((each) => this.#said(each));
    return this.#parts(blur).length === 0 && said.every(({ looks }) => looks.size === 0);
  }

  /** `node`, something drawn, with all that's in it. */
  #element(node: Node, around: Around): string {
    const { name } = node;
    if (!Object.hasOwn(OWN, name)) throw unknown(name);
    if (name === 'text') return this.#words(node, around, { across: 0, down: 0 });
    this.#drawing.draw(COSTS.element);
    const said = this.#said(node);
    const { text, around: inner } = this.#within(around, said);
    if (name === 'g') return tag('g', text, this.#inside(node, inner));
    if (this.#parts(node).length > 0) throw unknown(this.#parts(node)[0]?.name ?? '');
    if (name === 'image') return tag('image', text + this.#image(said.own, inner));
    const shape = this.#shape(name, said.own);
    this.#cover(shape, inner);
    return tag(name, text + shape.text);
  }

  /** The outline of a shape, with its text as Lo writes it in the element. */
  #shape(name: string, own: ReadonlyMap<string, string>): Outline {
    const { steps } = this.#drawing;
    const at = (each: string) => this.#at(own, each);
    switch (name) {
      case 'path':
      case 'polygon': {
        const from = name === 'path' ? 'd' : 'points';
        const written = own.get(from) ?? '';
        const outline = name === 'path' ? pathIn(written, steps) : pointsIn(written, steps);
        if (!outline) throw says(from);
        return { ...outline, text: ` ${from}="${outline.text}"` };
      }
      case 'circle': {
        const [x, y, r] = [at('cx'), at('cy'), at('r')];
        if (r < 0) throw says('r');
        const bounds = { left: x - r, top: y - r, right: x + r, bottom: y + r };
        const length = 2 * Math.PI * r;
        return {
          text: this.#lengths(own, ['cx', 'cy', 'r']),
          numbers: 24,
          pieces: 4,
          bounds,
          length,
        };
      }
      case 'line': {
        const [x1, y1, x2, y2] = [at('x1'), at('y1'), at('x2'), at('y2')];
        const [left, right] = [Math.min(x1, x2), Math.max(x1, x2)];
        const [top, bottom] = [Math.min(y1, y2), Math.max(y1, y2)];
        const bounds = { left, top, right, bottom };
        const length = Math.hypot(right - left, bottom - top);
        return { text: this.#lengths(own, ENDS), numbers: 4, pieces: 1, bounds, length };
      }
      case 'rect': {
        const [rx, ry] = [at('rx'), at('ry')];
        if (rx < 0 || ry < 0) throw says('rx');
        const bounds = this.#box(own);
        const length = 2 * (bounds.right - bounds.left + bounds.bottom - bounds.top);
        const text = this.#lengths(own, [...PLACE, ...SIZE, 'rx', 'ry']);
        return { text, numbers: rx + ry > 0 ? 32 : 8, pieces: 4, bounds, length };
      }
      default:
        throw unknown(name);
    }
  }

  /** What a rectangle is in, or a picture. */
  #box(own: ReadonlyMap<string, string>): Bounds {
    const [left, top] = [this.#at(own, 'x'), this.#at(own, 'y')];
    const [width, height] = [this.#at(own, 'width'), this.#at(own, 'height')];
    if (width < 0 || height < 0) throw says('width');
    return { left, top, right: left + width, bottom: top + height };
  }

  /** The lengths `own` says by `names`, as Lo writes them. */
  #lengths(own: ReadonlyMap<string, string>, names: readonly string[]): string {
    return names
      .map((name) => {
        const length = this.#length(own, name);
        return length ? ` ${name}="${length.text}"` : '';
      })
      .join('');
  }

  #length(own: ReadonlyMap<string, string>, name: string): Length | undefined {
    const written = own.get(name);
    const length = written === undefined ? undefined : lengthIn(written);
    if (written !== undefined && !length) throw says(name);
    return length;
  }

  /** The length `own` says by `name`, in pixels here: 0 when it says none. */
  #at(own: ReadonlyMap<string, string>, name: string): number {
    const { pixels = 0, share } = this.#length(own, name) ?? {};
    if (share === undefined) return pixels;
    const { width, height } = this.#view;
    if (name === 'r') return share * Math.sqrt((width ** 2 + height ** 2) / 2);
    return share * (/^(?:d?x|cx|rx|width|x[12]|textLength)$/.test(name) ? width : height);
  }

  /** Counts how much of the picture a shape covers, and its points by how far they reach. */
  #cover(outline: Outline, around: Around): void {
    const { across, down } = this.#drawing.reach(outline.bounds, around.matrix);
    const far = Math.max(LEAST, across, down);
    this.#drawing.draw(COSTS.number * outline.numbers * far);
    if (around.fill !== 'none') this.#drawing.draw(COSTS.picture * across * down);
    if (around.fill === 'gradient') this.#drawing.draw(COSTS.picture * across * down);
    if (around.line.isDrawn && around.line.width > 0) this.#line(outline, around, far);
  }

  /**
   * Counts the line along `outline`, which goes `far` in all: how long it is by how wide, with its
   * corners and its ends. A window takes seconds for one that's wide, or that a transform makes wider
   * one way than the other.
   */
  #line(
    { numbers, pieces, length }: Outline,
    { matrix, line, clipped }: Around,
    far: number,
  ): void {
    // A mask cuts what reaches past the shapes in it, as a line along them does.
    if (clipped === 'mask') throw new Refused('has a line in a mask');
    const [a, b, c, d] = matrix;
    const sum = a ** 2 + b ** 2 + c ** 2 + d ** 2;
    const area = Math.abs(a * d - b * c);
    const larger = Math.sqrt((sum + Math.sqrt(Math.max(0, sum ** 2 - 4 * area ** 2))) / 2);
    if (!(larger ** 2 <= area * 1.01)) throw new Refused('has a line that a transform bends');
    const { width: across, height: down } = this.#drawing.view ?? this.#view;
    const width = line.width * larger;
    if (!(width <= Math.min(across, down) / 10))
      throw new Refused('has a line wider than Lo draws');
    const covers = length * larger * width + (pieces + 1) * width ** 2 * line.miter;
    this.#drawing.draw(COSTS.picture * this.#drawing.square(Math.sqrt(covers)));
    this.#drawing.draw(COSTS.lined * numbers * far);
  }

  /** Where a picture in it is, and the picture. */
  #image(own: ReadonlyMap<string, string>, { matrix }: Around): string {
    const box = this.#box(own);
    const [wide, tall] = [box.right - box.left, box.bottom - box.top];
    if (wide === 0 || tall === 0) throw says('width');
    const ratio = own.get('preserveAspectRatio')?.trim() ?? 'xMidYMid';
    if (!/^xMidYMid(?:\s+meet)?$/.test(ratio)) throw says('preserveAspectRatio');
    const { across, down } = this.#drawing.reach(box, matrix);
    this.#drawing.draw(COSTS.image + COSTS.picture * across * down);
    const placed = ({ x, y, width, height }: View): Matrix => {
      const scale = Math.min(wide / width, tall / height);
      const right = box.left + (wide - width * scale) / 2 - x * scale;
      const under = box.top + (tall - height * scale) / 2 - y * scale;
      return after(matrix, [scale, 0, 0, scale, right, under]);
    };
    const written = own.get('href') ?? own.get('xlink:href') ?? '';
    const address = this.#drawing.image(written, this.#placed ? undefined : placed);
    return `${this.#lengths(own, [...PLACE, ...SIZE])} href="${address}"`;
  }

  /**
   * `node`, a text or a part of one, with its letters, which go on from `pen`. See-through, its color
   * is, since a window draws anything else that is on its own first.
   */
  #words(node: Node, around: Around, pen: Pen): string {
    this.#drawing.draw(COSTS.words);
    const said = this.#said(node);
    const { own } = said;
    const looks = new Map(said.looks);
    let { veil } = around;
    const opacity = node.name === 'text' ? looks.get('opacity') : undefined;
    if (opacity) {
      const shows = shareIn(opacity.written);
      if (shows === undefined) throw says('opacity');
      veil = shows;
      looks.delete('opacity');
    }
    const shown = shareIn(looks.get('fill-opacity')?.written ?? String(around.shows));
    if (shown === undefined) throw says('fill-opacity');
    if (veil < 1 && (opacity || looks.has('fill-opacity'))) {
      looks.set('fill-opacity', { written: String(shown * veil), isStyle: false });
    }
    if (node.name === 'tspan' && (looks.has('clip-path') || looks.has('mask'))) throw says('mask');
    const { text, around: within } = this.#within(around, { own, looks });
    if (within.line.isDrawn) throw new Refused('has a line along letters');
    if (within.fill === 'gradient') throw new Refused('has letters in a gradient');
    const inner = { ...within, veil, long: Math.max(around.long, this.#at(own, 'textLength')) };
    if (own.has('x')) pen.across = this.#at(own, 'x');
    if (own.has('y')) pen.down = this.#at(own, 'y');
    pen.across += this.#at(own, 'dx');
    pen.down += this.#at(own, 'dy');
    const adjust = own.get('lengthAdjust')?.trim();
    if (adjust !== undefined && !/^spacing(?:AndGlyphs)?$/.test(adjust)) throw says('lengthAdjust');
    const fits = adjust === undefined ? '' : ` lengthAdjust="${adjust}"`;
    const place = this.#lengths(own, [...PLACE, 'dx', 'dy', 'textLength']) + fits;
    let inside = '';
    for (const child of node.children) {
      if (typeof child === 'string') {
        this.#letters(child, inner, pen);
        inside += child.replaceAll(/[&<>]/g, (each) => `&#${each.codePointAt(0)};`);
      } else if (child.name === 'tspan') {
        inside += this.#words(child, inner, pen);
      } else if (!NOTES.has(child.name)) throw unknown(child.name);
    }
    return tag(node.name, text + place, inside);
  }

  /** Counts `words` by how much of the picture their letters cover, and how many there are. */
  #letters(words: string, around: Around, pen: Readonly<Pen>): void {
    this.#drawing.steps.take(words.length / 4);
    const { fonts, face, size, spacing, long, matrix } = around;
    // However much space there is in one place, a window draws one.
    const drawn = words.replaceAll(/[\t\n\r ]+/g, ' ');
    if (drawn.trim() === '') return;
    const wide = Math.max(long, drawn.length * (size + Math.abs(spacing)));
    // Whichever way they go from where they start.
    this.#drawing.reach(
      {
        left: pen.across - wide,
        top: pen.down - 2 * size,
        right: pen.across + wide,
        bottom: pen.down + 2 * size,
      },
      matrix,
    );
    const [a, b, c, d] = matrix;
    const larger = Math.max(Math.hypot(a, b), Math.hypot(c, d));
    this.#drawing.letters(drawn, fonts, `${fonts} ${face} ${(size * larger).toFixed(3)}`);
    const covers = Math.max(drawn.length, long / Math.max(size, 1e-6)) * (size * larger) ** 2;
    this.#drawing.draw(COSTS.picture * this.#drawing.square(Math.sqrt(covers)));
  }

  /** What `node`, something named, is called, written by `write` the first time it's drawn. */
  #once(node: Node, write: (id: string) => string): string {
    const made = this.#made.get(node);
    if (made !== undefined) return made;
    const id = `a${this.#made.size}`;
    this.#made.set(node, id);
    this.#defs += write(id);
    return id;
  }

  /** The gradient called `name`, along a line, from one color to the next. */
  #gradient(name: string): string {
    const node = this.#reader.named(name);
    if (node?.name !== 'linearGradient') throw unknown(node?.name ?? '');
    return this.#once(node, (id) => {
      this.#drawing.draw(COSTS.layer);
      const { own, looks } = this.#said(node);
      if (looks.size > 0) throw says([...looks.keys()][0] ?? '');
      let text = this.#lengths(own, ENDS);
      const units = own.get('gradientUnits')?.trim();
      if (units === 'userSpaceOnUse') text += ` gradientUnits="${units}"`;
      else if (units !== undefined && units !== 'objectBoundingBox') throw says('gradientUnits');
      if ((own.get('spreadMethod')?.trim() ?? 'pad') !== 'pad') throw says('spreadMethod');
      const transform = own.get('gradientTransform');
      const moved =
        transform === undefined ? undefined : transformIn(transform, this.#drawing.steps);
      if (transform !== undefined && !moved) throw says('gradientTransform');
      if (moved) text += ` gradientTransform="${moved.text}"`;
      const stops = this.#parts(node).map((stop) => this.#stop(stop));
      if (stops.length === 0) throw says('stop');
      return tag('linearGradient', ` id="${id}"${text}`, stops.join(''));
    });
  }

  /** One color of a gradient. */
  #stop(node: Node): string {
    if (node.name !== 'stop' || this.#parts(node).length > 0) throw unknown(node.name);
    this.#drawing.draw(COSTS.stop);
    const { own, looks } = this.#said(node);
    if (looks.size > 0) throw says([...looks.keys()][0] ?? '');
    let text = '';
    for (const [name, written] of own) {
      const said = name === 'stop-color' ? colorIn(written) : shareIn(written);
      if (said === undefined) throw says(name);
      text += ` ${name}="${said}"`;
    }
    return tag('stop', text);
  }

  /**
   * The clip called `name`, one rectangle. A mask is written as one when it shows all that a
   * rectangle covers and nothing else.
   */
  #clip(as: 'clip-path' | 'mask', name: string): string {
    const node = this.#reader.named(name);
    if (!node || node.name !== (as === 'mask' ? 'mask' : 'clipPath'))
      throw unknown(node?.name ?? '');
    return this.#once(node, (id) => {
      const { own, looks } = this.#said(node);
      const units = own.get('clipPathUnits')?.trim() ?? 'userSpaceOnUse';
      if (looks.size > 0 || units !== 'userSpaceOnUse') throw unknown(node.name);
      const [rect, ...others] = this.#parts(node);
      if (rect?.name !== 'rect' || others.length > 0 || this.#parts(rect).length > 0) {
        throw new Refused(`has a ${as === 'mask' ? 'mask' : 'clip'} that isn’t a rectangle`);
      }
      const said = this.#said(rect);
      if (as === 'mask' && !this.#showsAll(node, said)) {
        throw new Refused('has a mask that isn’t a rectangle');
      }
      // Of a clip, only where it is counts, but what it says is read all the same.
      for (const looked of ['clip-path', 'mask']) if (said.looks.has(looked)) throw says(looked);
      this.#within(START, said);
      const { text } = this.#within(START, { own: said.own, looks: new Map() });
      return tag('clipPath', ` id="${id}"`, tag('rect', text + this.#shape('rect', said.own).text));
    });
  }

  /** Whether `mask` shows all that its rectangle, which says `said`, covers. */
  #showsAll({ parent }: Node, { looks }: Said): boolean {
    const isWhite = /^\s*(?:#fff|#ffffff|white)\s*$/i.test(looks.get('fill')?.written ?? '');
    const isAlone = looks.size === 1 && isWhite;
    const { root } = this.#reader;
    const isFree = parent === root || (parent?.name === 'defs' && parent.parent === root);
    // Nor does the root make it less.
    const around = this.#said(root).looks;
    const isLess = ['fill-opacity', 'opacity', 'stroke'].some((name) => around.has(name));
    return isAlone && isFree && !isLess && (parent === root || parent?.attributes.size === 0);
  }

  /** The elements in `node`, but for notes. */
  #parts(node: Node): Node[] {
    this.#drawing.steps.take(1 + node.children.length);
    return node.children.filter(
      (child): child is Node => typeof child !== 'string' && !NOTES.has(child.name),
    );
  }
}

/** What a text says and holds, but for what shields.io has differ between a blurred one and the next. */
function unblurred({ attributes, children }: Node): unknown {
  const all = new Map(attributes);
  for (const name of ['filter', 'fill-opacity']) all.delete(name);
  return [all, children];
}

/** The element called `name` that says `text`, its attributes, and holds `inside`. */
function tag(name: string, text: string, inside = ''): string {
  return inside === '' ? `<${name}${text}/>` : `<${name}${text}>${inside}</${name}>`;
}
