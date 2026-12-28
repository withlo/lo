// Draws an SVG file from a post anew. A few hundred bytes of SVG can hang a window for good, and no
// check of a file is sure to read it as a browser does. So the window never gets the file. Main
// reads the elements, attributes and values it knows (`read.ts`, `values.ts`) and writes a file of
// its own from them, and stops as soon as that comes to more than a window draws in a moment.
//
// What it writes holds no script, no address but an image's own bytes, no name but Lo's, and nothing
// that's drawn over and over: each `<use>` is written out in full, and what's named, as a gradient or
// a mask is, names nothing but a gradient itself. The style sheets are worked out into attributes,
// but for what the theme changes: colors, in rules of Lo's own, so an image on screen follows the
// theme. What Lo doesn't know is left out when the picture stands without it, as a title or a shadow
// is, or else the file isn't shown, as one that moves isn't.

import { DEPTH, Reader, type Node, type Said } from './read.ts';
import { isHanded, Refused, Steps, type Value } from './values.ts';

/** What an SVG in a post may be. */
export interface SvgLimits {
  /** The most bytes in it, and in the images it holds as they're written again. */
  readonly bytes: number;
  /** The most steps reading and writing it may take. */
  readonly steps: number;
  /** The most it may draw: elements, and what else takes as long as one ({@link COSTS}). */
  readonly drawn: number;
  /** The longest side it may say it has. */
  readonly side: number;
  /** The most pixels in the images it holds. */
  readonly pixels: number;
}

/**
 * With room for all but one of 512 badges, logos and charts. The most any of the 203 from public pull
 * requests has is 38 kB, 7,700 steps and 800 drawn, and the next draws 360. The most any logo has is
 * 276 kB, 34,000 steps, which take main 8 ms, and 1,800 drawn. None is past 860 pixels a side.
 */
export const SVG_LIMITS: SvgLimits = {
  bytes: 1024 * 1024,
  steps: 50_000,
  drawn: 2_000,
  side: 4_096,
  pixels: 40_000_000,
};

/** What takes a window as long to draw as this many shapes, each across the whole picture. */
const COSTS = {
  /** Something drawn on its own first: a mask, a clip or a see-through group. */
  layer: 15,
  gradient: 10,
  blur: 500,
  pattern: 100,
  image: 25,
  /** An SVG file in it, which is a page of its own. */
  file: 50,
  /** One number of a path, and of one with a line along it. */
  number: 1 / 25,
  stroked: 1 / 8,
  /** A line along a shape. */
  line: 1 / 2,
  letter: 4,
  /** A font to look for by its name. */
  font: 20,
  dash: 1 / 8,
};

/** An image of pixels: what it is, and how many it has. */
export interface Pixels {
  readonly contentType: string;
  readonly count: number;
}

/** The images of pixels that don't move, unless a PNG has a chunk that says it does. */
const STILL: ReadonlySet<string> = new Set(['image/png', 'image/jpeg']);

/** What's in a file and never drawn: words about it, and another program's own. */
const NOTES: ReadonlySet<string> = new Set(['desc', 'metadata', 'script', 'style', 'title']);

/** What's drawn only where it's named. */
const NAMED: ReadonlySet<string> = new Set([
  'clipPath',
  'defs',
  'filter',
  'linearGradient',
  'mask',
  'pattern',
  'radialGradient',
]);

/**
 * How many times the picture's own side anything in it may be long, or away from its place. A line
 * drawn far larger than that takes a thousand times as long.
 */
const FAR = 100;

/** How far a blur may spread, in sides of the picture: one that spreads further takes far longer. */
const SPREAD = 0.1;

const SHAPES: ReadonlySet<string> = new Set([
  'circle',
  'ellipse',
  'line',
  'path',
  'polygon',
  'polyline',
  'rect',
]);

/** What a theme may change. */
const THEMED: ReadonlySet<string> = new Set([
  'color',
  'display',
  'fill',
  'fill-opacity',
  'opacity',
  'stop-color',
  'stop-opacity',
  'stroke',
  'stroke-opacity',
  'visibility',
]);

/** Where something is drawn: in the picture, or in what's drawn first for a part of it. */
type Place = 'picture' | 'mask' | 'clip' | 'pattern';

/** What an element is drawn in. */
interface Around {
  readonly place: Place;
  readonly deep: number;
  /** Whether shapes have a line along them here, and how long a dash and a gap of it are. */
  readonly isStroked: boolean;
  readonly dashes: number | undefined;
  /** How many sides of the whole picture one pixel here comes to, at most. */
  readonly scale: number;
  /** How long a side of what's shown here is, and how wide a line or tall a letter, at most. */
  readonly side: number;
  readonly wide: number;
  /** In a clip, which holds nothing but shapes, what the `<use>` it's drawn for says. */
  readonly use?: ReadonlyMap<string, Value> | undefined;
}

/** Whether `bytes` are meant as an SVG file, by how they start. */
export function isSvg(bytes: Uint8Array): boolean {
  const start = new TextDecoder().decode(bytes.subarray(0, 4096));
  return /^\s*</.test(start) && /<(?:[\w.-]+:)?svg[\s/>]/.test(start);
}

/**
 * `bytes`, an SVG file, as Lo draws it anew, or why it doesn't. `pixels` says what an image in it is,
 * or what stops Lo from showing that one.
 */
export function redraw(
  bytes: Uint8Array,
  pixels: (bytes: Uint8Array) => Pixels | string,
  limits: SvgLimits = SVG_LIMITS,
): { svg: string } | { why: string } {
  try {
    return { svg: new Drawing(limits, pixels).file(bytes) };
  } catch (error) {
    if (error instanceof Refused) return { why: error.message };
    throw error;
  }
}

/** What's left of what one file, with all it holds, may come to. */
class Drawing {
  readonly #limits: SvgLimits;
  readonly #pixels: (bytes: Uint8Array) => Pixels | string;
  readonly steps: Steps;
  #drawn: number;
  #bytes: number;
  #count: number;
  readonly #fonts = new Set<string>();

  constructor(limits: SvgLimits, pixels: (bytes: Uint8Array) => Pixels | string) {
    this.#limits = limits;
    this.#pixels = pixels;
    this.steps = new Steps(limits.steps);
    this.#drawn = limits.drawn;
    this.#bytes = limits.bytes * 2;
    this.#count = limits.pixels;
  }

  /** What may still be drawn. */
  get left(): number {
    return this.#drawn;
  }

  /** Draws as much as `elements` do. */
  draw(elements = 1): void {
    this.#drawn -= elements;
    // Nor what comes to no number.
    if (!(this.#drawn >= 0)) throw new Refused('draws more than Lo would');
  }

  /** Looks for each of `names`, fonts, the first time it's named. */
  fonts(names: readonly string[]): void {
    for (const name of names) {
      if (!this.#fonts.has(name)) this.draw(COSTS.font);
      this.#fonts.add(name);
    }
  }

  /** `bytes`, a file, drawn anew: one in another that it's `held` sides long in, or not. */
  file(bytes: Uint8Array, held?: number): string {
    const { bytes: most, side } = this.#limits;
    if (bytes.length > most) throw new Refused(`is more than ${most} bytes`);
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new Refused('isn’t UTF-8');
    }
    return new Writer(this, new Reader(text, this.steps), held).picture(side);
  }

  /**
   * The image at `written`, an address that holds one. It's drawn anew when it's an SVG, if it may be
   * one, `sides` of the picture long.
   */
  image(written: string, sides: number | undefined): string {
    const [, type = '', content = ''] = /^data:([^,]{0,200}),([^#]*)/i.exec(written) ?? [];
    let bytes: Uint8Array;
    try {
      const isBase64 = /;\s*base64\s*$/i.test(type);
      bytes = Buffer.from(
        content.includes('%') ? decodeURIComponent(content) : content,
        isBase64 ? 'base64' : 'utf8',
      );
    } catch {
      throw new Refused('holds an image that can’t be read');
    }
    if (isSvg(bytes)) {
      if (sides === undefined) throw new Refused('holds an SVG where Lo draws none');
      this.draw(COSTS.file);
      return this.#held('image/svg+xml', Buffer.from(this.file(bytes, sides)));
    }
    this.draw(COSTS.image);
    const pixels = this.#pixels(bytes);
    if (typeof pixels === 'string') throw new Refused(`holds ${pixels}`);
    // One that moves would have all of it drawn again for each of its frames.
    const isStill = STILL.has(pixels.contentType) && !Buffer.from(bytes).includes('acTL');
    if (!isStill) throw new Refused('holds an image that may move');
    this.#count -= pixels.count;
    if (this.#count < 0) throw new Refused('holds more pixels than Lo shows');
    return this.#held(pixels.contentType, bytes);
  }

  /** The address that holds `bytes`, as often as it's written. */
  #held(contentType: string, bytes: Uint8Array): string {
    this.#bytes -= bytes.length;
    if (this.#bytes < 0) throw new Refused('holds more images than Lo shows');
    return `data:${contentType};base64,${Buffer.from(bytes).toString('base64')}`;
  }
}

/** What's named, as it was written. */
interface Made {
  /** What Lo calls it. */
  readonly id: string;
  /** What it comes to each time it's drawn, and how far it reaches, in pixels where it's drawn. */
  readonly drawn: number;
  readonly far: number;
}

/** Writes one file anew. */
class Writer {
  readonly #drawing: Drawing;
  readonly #reader: Reader;
  /** How many sides of the picture it's in it's long, when it's in one. */
  readonly #held: number | undefined;
  readonly #made = new Map<Node, Made>();
  #defs = '';
  /** How far what's being written reaches, in sides of the picture, or in pixels where it's named. */
  #far = 0;
  /** The rules for each theme, and how many elements have one. */
  readonly #themes = { dark: '', light: '' };
  #themed = 0;
  /** How long a side of what the file shows is. */
  #side = 1;

  constructor(drawing: Drawing, reader: Reader, held: number | undefined) {
    this.#drawing = drawing;
    this.#reader = reader;
    this.#held = held;
  }

  /** The whole file, `side` pixels a side at most. */
  picture(side: number): string {
    const { root } = this.#reader;
    const said = this.#reader.said(root);
    const always = new Map(said.always);
    for (const name of ['width', 'height']) {
      const size = Number(always.get(name)?.text);
      if (size > side) throw new Refused(`is more than ${side} pixels a side`);
      // It says none, or a share of what's around it, which an image has nothing of.
      if (Number.isNaN(size)) always.delete(name);
    }
    this.#side = sideOf(always, sizeOf(always, 300));
    const around = { ...START, side: this.#side, scale: 1 / this.#side };
    const looks = this.#looks({ ...said, always }, around);
    const inside = this.#ground(always) + this.#inside(root, within(around, { ...said, always }));
    if (!(this.#far * (this.#held ?? 1) <= FAR)) throw new Refused('reaches further than Lo draws');
    const themes = Object.entries(this.#themes).flatMap(([theme, rules]) =>
      rules === '' ? [] : [`@media (prefers-color-scheme:${theme}){${rules}}`],
    );
    const style = themes.length === 0 ? '' : `<style>${themes.join('')}</style>`;
    const all = style + inside + this.#defs;
    return tag('svg', ` xmlns="http://www.w3.org/2000/svg"${looks}`, all);
  }

  /** The color behind the whole picture, if its root says one, as a shape that fills it. */
  #ground(root: ReadonlyMap<string, Value>): string {
    const ground = root.get('background');
    if (!ground) return '';
    const [x = 0, y = 0, width = '100%', height = '100%'] =
      root.get('viewBox')?.text.split(' ') ?? [];
    const place = ` x="${x}" y="${y}" width="${width}" height="${height}"`;
    return tag('rect', `${place} fill="${ground.text}"`);
  }

  /** All that's in `node`. */
  #inside(node: Node, around: Around): string {
    let text = '';
    this.#drawing.steps.take(node.children.length);
    for (const child of node.children) {
      if (typeof child !== 'string') text += this.#element(child, around);
    }
    return text;
  }

  /** `node`, with all that's in it, or nothing when it isn't drawn where it is. */
  #element(node: Node, around: Around): string {
    const { name } = node;
    this.#drawing.steps.take(4);
    if (NOTES.has(name) || NAMED.has(name)) return '';
    if (around.deep > DEPTH) throw new Refused(`nests more than ${DEPTH} deep`);
    const said = this.#reader.said(node);
    const isShown = said.dark.has('display') || said.light.has('display');
    if (said.always.get('display')?.text === 'none' && !isShown) return '';
    if (name === 'use') return this.#use(node, said, around);
    // A browser draws neither in a clip, which Lo draws of one shape, as it does a pattern of one image.
    if (around.place === 'clip' && (name === 'g' || name === 'image')) return '';
    const isDrawable = around.place !== 'clip' || SHAPES.has(name);
    if (!isDrawable || (around.place === 'pattern' && name !== 'image')) throw unknown(name);
    this.#drawing.draw();
    const inner = within(around, said);
    switch (name) {
      case 'a':
      case 'g':
        return tag('g', this.#looks(said, around), this.#inside(node, inner));
      case 'svg':
        return tag(
          'svg',
          this.#looks(said, around),
          this.#inside(node, framed(inner, said.always)),
        );
      case 'image': {
        const written = node.attributes.get('href') ?? '';
        this.#drawing.steps.take(written.length / 64);
        // A browser loads none from anywhere else in an image.
        if (!/^\s*data:/i.test(written)) return '';
        const held = this.#drawing.image(written.trim(), this.#sidesOf(said.always, around));
        return tag('image', `${this.#looks(said, around)} href="${held}"`);
      }
      case 'text':
        // As large as a browser writes it, unless it says.
        return this.#words(node, 'text', said, { ...around, wide: Math.max(around.wide, 16) });
      default:
        if (!SHAPES.has(name) || this.#parts(node).length > 0) throw unknown(name);
        this.#outline(name, said, inner);
        return tag(name, this.#looks(said, around));
    }
  }

  /** How many sides of the picture an image that says `said` is long, if it may be an SVG. */
  #sidesOf(said: ReadonlyMap<string, Value>, { place, scale }: Around): number | undefined {
    const [width, height] = [said.get('width')?.far, said.get('height')?.far];
    const mayBe = this.#held === undefined && place === 'picture' && !fills(said);
    if (!mayBe || width === undefined || height === undefined) return undefined;
    return Math.max(width, height) * scale * (said.get('transform')?.grows ?? 1);
  }

  /** What `node`, a `<use>`, draws, written out. */
  #use(node: Node, said: Said, around: Around): string {
    const { href, x, y, transform, ...rest } = Object.fromEntries(said.always);
    const target = this.#reader.named(href?.names ?? '');
    if (!target || NOTES.has(target.name) || NAMED.has(target.name)) return '';
    const [right, down] = [x, y].map((each) => Number(each?.text ?? 0));
    if (Number.isNaN(right) || Number.isNaN(down)) throw unknown(node.name);
    const by = right === 0 && down === 0 ? '' : `translate(${right} ${down})`;
    const moved = `${transform?.text ?? ''}${by}`;
    const always = new Map(Object.entries(rest));
    if (moved !== '') always.set('transform', { text: moved, grows: transform?.grows ?? 1 });
    const inner = within(around, { ...said, always });
    if (around.place === 'clip') {
      if (target.name === 'use') throw unknown(node.name);
      return this.#element(target, { ...inner, scale: around.scale, use: always });
    }
    this.#drawing.draw();
    return tag('g', this.#looks({ ...said, always }, around), this.#element(target, inner));
  }

  /** `node`, a text or a part of one, written as one called `name`. */
  #words(node: Node, name: 'text' | 'tspan', said: Said, around: Around): string {
    const inner = within(around, said);
    // One as wide as the picture along a single letter takes seconds.
    if (inner.isStroked) throw new Refused('draws lines along letters');
    let text = '';
    for (const list of ['x', 'y', 'dx', 'dy']) {
      this.#drawing.draw((said.always.get(list)?.numbers ?? 0) * COSTS.number);
    }
    for (const child of node.children) {
      if (typeof child === 'string') {
        this.#drawing.steps.take(child.length / 4);
        const words = child.replaceAll(/[\t\n\r ]+/g, ' ');
        this.#drawing.draw(words.length * COSTS.letter);
        text += words.replaceAll(/[&<>]/g, (each) => `&#${each.codePointAt(0)};`);
      } else if (child.name === 'tspan' || child.name === 'a') {
        this.#drawing.draw();
        text += this.#words(child, 'tspan', this.#reader.said(child), inner);
      } else if (!NOTES.has(child.name)) throw unknown(child.name);
    }
    return tag(name, this.#looks(said, around), text);
  }

  /** Counts what the outline of a shape comes to, and the dashes it's drawn with. */
  #outline(name: string, { always }: Said, { isStroked, dashes }: Around): void {
    const outline = always.get('d') ?? always.get('points');
    const numbers = outline?.numbers ?? 0;
    this.#drawing.draw(isStroked ? numbers * COSTS.stroked + COSTS.line : numbers * COSTS.number);
    if (dashes === undefined) return;
    const of = (...names: string[]) =>
      names.reduce((sum, each) => sum + Math.abs(Number(always.get(each)?.text ?? 0)), 0);
    const long: Readonly<Record<string, number>> = {
      circle: 7 * of('r'),
      ellipse: 7 * of('rx', 'ry'),
      line: of('x1', 'x2', 'y1', 'y2'),
      rect: 2 * of('width', 'height'),
    };
    this.#drawing.draw(((long[name] ?? outline?.length ?? 0) / dashes) * COSTS.dash);
  }

  /** What an element says of itself, drawn in `around`, as attributes. */
  #looks(said: Said, around: Around): string {
    const always = around.use ? together(around.use, said.always) : said.always;
    const scale = around.scale * (always.get('transform')?.grows ?? 1);
    let far = around.wide;
    let text = '';
    for (const [name, value] of always) {
      const written = this.#look(name, value, around.place, scale);
      if (written !== undefined) text += ` ${name}="${written}"`;
      far = Math.max(far, value.far ?? 0, (value.share ?? 0) * around.side);
    }
    this.#far = Math.max(this.#far, far * scale);
    if (said.dark.size === 0 && said.light.size === 0) return text;
    this.#drawing.draw();
    this.#themed += 1;
    const name = `t${this.#themed}`;
    for (const theme of ['dark', 'light'] as const) {
      let rule = '';
      for (const [look, value] of said[theme]) {
        if (!THEMED.has(look)) throw new Refused('changes more than its colors with the theme');
        const written = this.#look(look, value, around.place, scale);
        if (written !== undefined) rule += `${look}:${written};`;
      }
      if (rule !== '') this.#themes[theme] += `.${name}{${rule}}`;
    }
    return `${text} class="${name}"`;
  }

  /** What `value`, of `name`, says in `place`, by Lo's own names, if it says anything there. */
  #look(name: string, value: Value, place: Place, scale: number): string | undefined {
    const { text, names } = value;
    switch (name) {
      case 'background':
      case 'href':
        return undefined;
      case 'fill':
      case 'stroke':
        return place === 'clip' || names === undefined ? text : (this.#paint(names) ?? text);
      case 'font-family':
        this.#drawing.fonts(text.split(', '));
        return text;
      case 'opacity':
        if (Number(text) < 1) this.#drawing.draw(COSTS.layer);
        return text;
      case 'clip-path':
      case 'filter':
      case 'mask': {
        const target = names === undefined ? undefined : this.#reader.named(names);
        if (!target) return undefined;
        // So nothing is drawn for what's drawn for something.
        if (place !== 'picture') throw new Refused('names more than Lo draws');
        const id = name === 'filter' ? this.#blur(target, scale) : this.#layer(name, target, scale);
        return id === undefined ? undefined : `url(#${id})`;
      }
      default:
        return text;
    }
  }

  /** The gradient or the pattern called `name`, as a color. */
  #paint(name: string): string | undefined {
    const target = this.#reader.named(name);
    if (target?.name === 'pattern') return `url(#${this.#pattern(target)})`;
    if (target?.name !== 'linearGradient' && target?.name !== 'radialGradient') return undefined;
    this.#drawing.draw(COSTS.gradient);
    return `url(#${this.#gradient(target)})`;
  }

  /**
   * What `node`, something named, is called, written by `write` the first time it's drawn: where one
   * pixel in it is `scale` sides of the picture, or 0 where it takes no longer for reaching further.
   */
  #once(node: Node, scale: number, write: (id: string) => string): string {
    let made = this.#made.get(node);
    if (made) this.#drawing.draw(made.drawn);
    else {
      const id = `a${this.#made.size}`;
      // Until it's written: one drawn for itself would never end.
      this.#made.set(node, { id, drawn: Number.POSITIVE_INFINITY, far: 0 });
      const { left } = this.#drawing;
      const far = this.#far;
      this.#far = 0;
      this.#drawing.draw();
      this.#defs += write(id);
      made = { id, drawn: left - this.#drawing.left, far: this.#far };
      this.#made.set(node, made);
      this.#far = far;
    }
    if (scale > 0) this.#far = Math.max(this.#far, made.far * scale);
    return made.id;
  }

  /** A gradient, with what it takes from those it names. */
  #gradient(node: Node): string {
    return this.#once(node, 0, (id) => {
      const always = new Map<string, Value>();
      let stops: Node[] = [];
      for (let at: Node | undefined = node, count = 0; at && count < 8; count += 1) {
        const said = this.#reader.said(at).always;
        this.#drawing.steps.take(4 + 2 * said.size);
        for (const [name, value] of said) if (!always.has(name)) always.set(name, value);
        if (stops.length === 0) stops = this.#parts(at).filter(({ name }) => name === 'stop');
        at = this.#reader.named(said.get('href')?.names ?? '');
      }
      const around: Around = { ...START, place: 'mask' };
      let inside = '';
      for (const stop of stops) {
        this.#drawing.draw();
        inside += tag('stop', this.#looks(this.#reader.said(stop), around));
      }
      const looks = this.#looks({ ...NOTHING, always }, around);
      return tag(node.name, ` id="${id}"${looks}`, inside);
    });
  }

  /** A pattern of one image. */
  #pattern(node: Node): string {
    return this.#once(node, 0, (id) => {
      this.#drawing.draw(COSTS.pattern);
      const around: Around = { ...START, place: 'pattern', deep: 1 };
      const looks = this.#looks({ ...NOTHING, always: this.#reader.said(node).always }, around);
      if (this.#parts(node).length !== 1) throw unknown(node.name);
      return tag('pattern', ` id="${id}"${looks}`, this.#inside(node, around));
    });
  }

  /** What `node`, called on as an element's `clip-path` or `mask`, is made of. */
  #layer(name: 'clip-path' | 'mask', node: Node, scale: number): string | undefined {
    const place = name === 'mask' ? 'mask' : 'clip';
    if (node.name !== (name === 'mask' ? 'mask' : 'clipPath')) return undefined;
    const said = this.#reader.said(node).always;
    // One as large as what it's for takes what that is to be told, and one of several shapes hangs a
    // window, which works out what they come to together.
    const units = said.get(place === 'mask' ? 'maskContentUnits' : 'clipPathUnits')?.text;
    if (units === 'objectBoundingBox' || (place === 'clip' && this.#parts(node).length > 1)) {
      throw unknown(node.name);
    }
    return this.#once(node, scale, (id) => {
      this.#drawing.draw(COSTS.layer);
      const always = together(this.#handed(node), said);
      const around: Around = { ...START, place, deep: 1, side: this.#side };
      const looks = this.#looks({ ...NOTHING, always }, around);
      const inside = this.#inside(node, within(around, { ...NOTHING, always }));
      return tag(node.name, ` id="${id}"${looks}`, inside);
    });
  }

  /** `node`, a filter, when all it does is blur. Any other, as a shadow, a picture does without. */
  #blur(node: Node, scale: number): string | undefined {
    const [last, ...before] = this.#parts(node).toReversed();
    const isBlur =
      last?.name === 'feGaussianBlur' &&
      last.attributes.get('in') !== 'SourceAlpha' &&
      // As Figma writes one, on nothing.
      (before.length === 0 || before.map(({ name }) => name).join(' ') === 'feBlend feFlood');
    if (!isBlur || node.name !== 'filter') return undefined;
    // One said to reach further takes far longer.
    if (['x', 'y', 'width', 'height'].some((name) => node.attributes.has(name))) {
      throw unknown(node.name);
    }
    const spread = this.#reader.said(last).always.get('stdDeviation')?.far ?? 0;
    if (!(spread * scale <= SPREAD)) {
      throw new Refused('blurs further than Lo draws');
    }
    return this.#once(node, 0, (id) => {
      this.#drawing.draw(COSTS.blur);
      const around: Around = { ...START, place: 'mask' };
      const [whole, blur] = [node, last].map((each) =>
        this.#looks({ ...NOTHING, always: this.#reader.said(each).always }, around),
      );
      return tag('filter', ` id="${id}"${whole}`, tag('feGaussianBlur', blur ?? ''));
    });
  }

  /** The elements in `node`, but for notes. */
  #parts(node: Node): Node[] {
    this.#drawing.steps.take(node.children.length);
    return node.children.filter(
      (child): child is Node => typeof child !== 'string' && !NOTES.has(child.name),
    );
  }

  /** What all that `node` is in hands on to it. */
  #handed(node: Node): ReadonlyMap<string, Value> {
    const handed = new Map<string, Value>();
    for (let at = node.parent; at; at = at.parent) {
      const { always } = this.#reader.said(at);
      this.#drawing.steps.take(2 * always.size);
      for (const [name, value] of always) {
        if (isHanded(name) && !handed.has(name)) handed.set(name, value);
      }
    }
    return handed;
  }
}

/** The element called `name` that says `looks`, its attributes, and holds `inside`. */
function tag(name: string, looks: string, inside = ''): string {
  return inside === '' ? `<${name}${looks}/>` : `<${name}${looks}>${inside}</${name}>`;
}

const START: Around = {
  place: 'picture',
  deep: 0,
  isStroked: false,
  dashes: undefined,
  scale: 1,
  side: 1,
  // As wide as a line is, unless it says.
  wide: 1,
};

const NOTHING: Said = { always: new Map(), dark: new Map(), light: new Map() };

/** Whether what `said` is of says it has a line along it. */
function drawsLine(said: ReadonlyMap<string, Value>): boolean {
  const { names, text = 'none' } = said.get('stroke') ?? {};
  return names !== undefined || text !== 'none';
}

/** What's around what's in an element, itself in `around`, that says `said`. */
function within(around: Around, { always, dark, light }: Said): Around {
  const dashes = always.get('stroke-dasharray');
  const sizes = ['font-size', 'stroke-width', 'letter-spacing', 'word-spacing'];
  return {
    ...around,
    use: undefined,
    deep: around.deep + 1,
    isStroked: [always, dark, light].some(drawsLine) || (around.isStroked && !always.has('stroke')),
    dashes: dashes ? dashes.length || undefined : around.dashes,
    scale: around.scale * (always.get('transform')?.grows ?? 1),
    wide: Math.max(around.wide, ...sizes.map((name) => always.get(name)?.far ?? 0)),
  };
}

/** What's around what's in an `<svg>` in another, `around` as it is for any element. */
function framed(around: Around, said: ReadonlyMap<string, Value>): Around {
  const size = sizeOf(said, around.side);
  const side = sideOf(said, size);
  return { ...around, side, scale: (around.scale * size) / side };
}

/** How long the longer side is that an `<svg>` that says `said` has, in what's `side` long. */
function sizeOf(said: ReadonlyMap<string, Value>, side: number): number {
  const sizes = ['width', 'height'].map((name) => {
    const { far, share = 1 } = said.get(name) ?? {};
    return far ?? share * side;
  });
  return Math.max(...sizes);
}

/** How long a side is of what an `<svg>` that says `said`, itself `size` long, shows. */
function sideOf(said: ReadonlyMap<string, Value>, size: number): number {
  const view = said.get('viewBox')?.text.split(' ').slice(2).map(Number);
  if (!view) return size;
  return fills(said) ? Math.min(...view) : Math.max(...view);
}

/** Whether what `said` is of fills its place, whatever its own shape, where the rest fit in theirs. */
function fills(said: ReadonlyMap<string, Value>): boolean {
  return /none|slice/.test(said.get('preserveAspectRatio')?.text ?? '');
}

/** What an element says, `own`, with what it's handed: transforms go one in another. */
function together(
  handed: ReadonlyMap<string, Value>,
  own: ReadonlyMap<string, Value>,
): ReadonlyMap<string, Value> {
  const all = new Map([...handed].filter(([name]) => name === 'transform' || isHanded(name)));
  for (const [name, value] of own) {
    const outer = name === 'transform' ? all.get(name) : undefined;
    all.set(
      name,
      outer
        ? { text: outer.text + value.text, grows: (outer.grows ?? 1) * (value.grows ?? 1) }
        : value,
    );
  }
  return all;
}

/** Why Lo doesn't draw a file with an element called `name` where it is. */
function unknown(name: string): Refused {
  return new Refused(name === 'foreignObject' ? 'holds HTML' : 'holds something Lo doesn’t draw');
}
