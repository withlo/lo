// Whether an SVG file in a post is one Lo shows. It's shown only in an `<img>`, where Chromium runs
// no script in it, loads nothing it names from anywhere and hands it no event. What's left to look
// out for is what drawing it costs: a file of a few hundred bytes can stand for more shapes than
// could ever be drawn, as each `<use>` of a group whose own ten use another. A window that starts on
// one never answers again.
//
// So it's read here before it's served, as XML and nothing looser, and what it draws is counted: each
// element, each point of a path, and again all that an element names in the file (`href="#a"`,
// `url(#a)`), each time it's drawn, as by `<use>`, a mask or a marker. A count is the most it can be,
// never a guess at less, so what can't be counted is refused: HTML in it, an entity, a font, a style
// sheet or an animation that names more than a color. Real ones are far below: of 203 in public pull
// requests, one counts 1,231, and the rest under 150.

/** What an SVG in a post may be. */
export interface SvgLimits {
  /** The most bytes in it. */
  bytes: number;
  /** The most it may draw, as counted here: some 50 ms of the window's time. */
  drawn: number;
  /** The most it may draw when anything in it moves, which is drawn again in every frame. */
  moving: number;
  /** The most times its style sheets' selectors may be tried on its elements. */
  tried: number;
}

export const SVG_LIMITS: SvgLimits = {
  bytes: 1024 * 1024,
  drawn: 4_000,
  moving: 1_000,
  tried: 500_000,
};

/** How deep its elements may nest, and how many may name one another in a row. */
const DEPTH = 64;
const NAMES = 16;

/** How many images may be in one another. */
const IMAGES = 3;

/** What a mask, a clip, a filter, a pattern or a see-through group costs over what's in it: a layer. */
const LAYER = 20;

/** What each step of a filter costs, over all it's drawn on. */
const STEP = 50;

/** How many numbers of a path, and how many characters of text, cost as much as an element. */
const NUMBERS = 50;
const CHARACTERS = 5;

/** An SVG Lo doesn't show, and why. */
class Refused extends Error {}

interface Node {
  /** Its name, without a prefix. */
  readonly name: string;
  readonly children: Node[];
  /** What it draws itself, the images in it included. */
  own: number;
  /** Whether it's see-through, all it holds as one. */
  fades: boolean;
  /** The points in it a marker may be drawn at, at most. */
  points: number;
  /** What it names that's drawn once for it. */
  readonly once: string[];
  /** What it names that's drawn for everything in it: what a shape is filled with comes to all. */
  readonly each: string[];
  /** What it names that's drawn at each of its points. */
  readonly markers: string[];
}

const nodeOf = (name: string): Node => ({
  name,
  children: [],
  own: 1,
  fades: false,
  points: 0,
  once: [],
  each: [],
  markers: [],
});

const SPACE = /[\t\n\r ]*/y;
/** What may be between elements and draws nothing: a comment, or an instruction to a program. */
const ASIDE = /<!--|<\?/y;
/** A document type that only names one, and declares nothing of its own. */
const DOCTYPE = /<!DOCTYPE\s[^<>[\]]*>/y;
const OPENS = /<([^\s<>/"'=&!?]+)/y;
const ATTRIBUTE = /[\t\n\r ]+([^\s<>/"'=&]+)[\t\n\r ]*=[\t\n\r ]*(?:"([^"<]*)"|'([^'<]*)')/y;
const CLOSES = /<\/([^\s<>/"'=&]+)[\t\n\r ]*>/y;

/** What makes a layer of an element, as an attribute's name or in a style, and what does of a group. */
const LAYERS = /(?<![\w-])(?:-webkit-)?(?:filter|mask|clip-path|mix-blend-mode|isolation)/i;
const FADES = /(?<![\w-])opacity/i;

const ANIMATIONS: ReadonlySet<string> = new Set([
  'animate',
  'animateColor',
  'animateMotion',
  'animateTransform',
  'set',
]);

/** What a color may name, which draws nothing. */
const GRADIENTS: ReadonlySet<string> = new Set(['linearGradient', 'radialGradient']);

/** Text that's drawn is in one of these; anywhere else, it's a note. */
const TEXTS: ReadonlySet<string> = new Set(['text', 'tspan', 'textPath', 'a']);

/** The entities XML has without a document type. */
const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  quot: '"',
};

/** Whether `bytes` are meant as an SVG file, by how they start. */
export function isSvg(bytes: Uint8Array): boolean {
  const start = new TextDecoder().decode(bytes.subarray(0, 4096));
  return /^\s*</.test(start) && /<(?:[\w.-]+:)?svg[\s/>]/.test(start);
}

/**
 * What stops Lo from showing `bytes`, an SVG file, or nothing when it does show it. `raster` says
 * what an image in it is, when that isn't one of pixels Lo shows.
 */
export function whyNotSvg(
  bytes: Uint8Array,
  raster: (bytes: Uint8Array) => string | undefined,
  limits: SvgLimits = SVG_LIMITS,
): string | undefined {
  try {
    new Reader(bytes, raster, limits, 1).drawn();
    return undefined;
  } catch (error) {
    if (error instanceof Refused) return error.message;
    throw error;
  }
}

/** Reads one file, and counts what it draws. */
class Reader {
  readonly #text: string;
  readonly #raster: (bytes: Uint8Array) => string | undefined;
  readonly #limits: SvgLimits;
  /** How many images it's in, itself included. */
  readonly #within: number;
  #at = 0;
  #elements = 0;
  /** How many of them hold others. */
  #groups = 0;
  #styles = '';
  #moves = false;
  readonly #named = new Map<string, Node[]>();
  /** What each name draws, once that's counted, and how many name one another in a row from it. */
  readonly #counted = new Map<string, { drawn: number; row: number }>();
  /** The longest such row in what's being counted. */
  #row = 0;

  constructor(
    bytes: Uint8Array,
    raster: (bytes: Uint8Array) => string | undefined,
    limits: SvgLimits,
    within: number,
  ) {
    if (bytes.length > limits.bytes) throw new Refused(`is more than ${limits.bytes} bytes`);
    try {
      this.#text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new Refused('isn’t UTF-8');
    }
    this.#raster = raster;
    this.#limits = limits;
    this.#within = within;
  }

  /** The most it draws. */
  drawn(): number {
    const root = this.#read();
    if (root.name !== 'svg') throw new Refused('isn’t an SVG');
    const drawn = this.#count(root, 0) + this.#styled();
    const most = this.#moves ? this.#limits.moving : this.#limits.drawn;
    // One that names itself comes to no number at all.
    if (!(drawn <= most)) throw new Refused(`draws more than ${most} elements`);
    return drawn;
  }

  /** Takes what `pattern` matches here, if it does. */
  #take(pattern: RegExp): RegExpExecArray | undefined {
    pattern.lastIndex = this.#at;
    const match = pattern.exec(this.#text) ?? undefined;
    if (match) this.#at = pattern.lastIndex;
    return match;
  }

  /** Takes `written`, if it's here. */
  #takes(written: string): boolean {
    if (!this.#text.startsWith(written, this.#at)) return false;
    this.#at += written.length;
    return true;
  }

  /** Takes what's from here to `end`, and passes that. */
  #upTo(end: string): string {
    const at = this.#text.indexOf(end, this.#at);
    if (at === -1) throw new Refused('isn’t well formed');
    const passed = this.#text.slice(this.#at, at);
    this.#at = at + end.length;
    return passed;
  }

  /** Takes a comment or an instruction, if one is here. */
  #aside(): boolean {
    const [opened] = this.#take(ASIDE) ?? [];
    if (opened === undefined) return false;
    if (opened === '<!--') {
      this.#upTo('-->');
      return true;
    }
    const said = this.#upTo('?>');
    // Read in another encoding, it could say something else than is read here.
    if (/^xml\s/.test(said) && /encoding\s*=\s*["'](?!utf-8["'])/i.test(said)) {
      throw new Refused('isn’t UTF-8');
    }
    if (/^xml-stylesheet/i.test(said)) throw new Refused('has a style sheet elsewhere');
    return true;
  }

  /** Its root, with everything in it. What's after that, which no SVG has, isn't read. */
  #read(): Node {
    do this.#take(SPACE);
    while (this.#aside() || this.#take(DOCTYPE));
    const [, first] = this.#take(OPENS) ?? [];
    if (first === undefined) throw new Refused('isn’t well formed');
    const root = this.#element(first);
    const open = this.#isEmpty() ? [] : [{ node: root, written: first }];
    for (let last = open.at(-1); last; last = open.at(-1)) {
      const { node, written } = last;
      const name = this.#take(OPENS)?.[1];
      if (name !== undefined) {
        const child = this.#element(name);
        if (node.children.push(child) === 1) this.#groups += 1;
        if (this.#isEmpty()) node.points += child.points;
        else if (open.length === DEPTH) throw new Refused(`nests more than ${DEPTH} deep`);
        else open.push({ node: child, written: name });
      } else if (this.#take(CLOSES)?.[1] === written) {
        open.pop();
        const parent = open.at(-1);
        if (parent) parent.node.points += node.points;
      } else if (this.#takes('<![CDATA[')) this.#words(node, this.#upTo(']]>'));
      else if (!this.#aside()) {
        const next = this.#text.indexOf('<', this.#at);
        // Nothing that was looked for starts here.
        if (next <= this.#at) throw new Refused('isn’t well formed');
        this.#words(node, decoded(this.#text.slice(this.#at, next)));
        this.#at = next;
      }
    }
    return root;
  }

  /** Ends an element's tag, and says whether it's one with nothing in it. */
  #isEmpty(): boolean {
    if (this.#takes('/>')) return true;
    if (this.#takes('>')) return false;
    throw new Refused('isn’t well formed');
  }

  /** The element called `written`, with its attributes, up to the end of its tag. */
  #element(written: string): Node {
    this.#elements += 1;
    if (this.#elements > this.#limits.drawn) {
      throw new Refused(`draws more than ${this.#limits.drawn} elements`);
    }
    const node = nodeOf(local(written));
    if (node.name === 'foreignObject' || node.name === 'link') throw new Refused('holds HTML');
    if (ANIMATIONS.has(node.name)) this.#moves = true;
    if (/^fe[A-Z]/.test(node.name)) node.own = STEP;
    for (let match = this.#take(ATTRIBUTE); match; match = this.#take(ATTRIBUTE)) {
      const [, name = '', double, single] = match;
      this.#attribute(node, local(name), decoded(double ?? single ?? ''));
    }
    this.#take(SPACE);
    return node;
  }

  #attribute(node: Node, name: string, value: string): void {
    switch (name) {
      case 'id': {
        const same = this.#named.get(value);
        if (same) same.push(node);
        else this.#named.set(value, [node]);
        return;
      }
      case 'd':
      case 'points': {
        const numbers = (value.match(/[\d.]+/g) ?? []).length;
        node.points += numbers;
        node.own += Math.floor(numbers / NUMBERS);
        return;
      }
      case 'href':
        return this.#address(node, value);
      default:
    }
    const styles = name === 'style';
    if (ANIMATIONS.has(node.name)) {
      // What it would name can't be counted where it's drawn.
      if (/url|href|inherit|\\/i.test(value)) throw new Refused('animates what it draws');
      return;
    }
    const layer = LAYERS.test(styles ? value : name);
    // Either would take a layer to elements that don't say so.
    if (/inherit|--/i.test(value) && (styles || layer))
      throw new Refused('passes on what it draws');
    if (styles && /animation/i.test(value)) this.#moves = true;
    if (layer) node.own += LAYER;
    if (FADES.test(styles ? value : name)) node.fades = true;
    if (styles || value.includes('(')) checkCss(value);
    const isMarker = /marker/i.test(styles ? value : name);
    const drawnFor = isMarker ? node.markers : layer && !styles ? node.once : node.each;
    for (const named of namesIn(value)) drawnFor.push(named);
  }

  /** What `node` draws that's at `written`: an image it holds, or something in the file. */
  #address(node: Node, written: string): void {
    // As a browser reads an address: without the line breaks in it, and the space around it.
    const address = written.replaceAll(/[\t\n\r]/g, '').trim();
    const [whole, type = '', content = ''] = /^data:([^,]*),([^#]*)/i.exec(address) ?? [];
    if (whole !== undefined) node.own += this.#image(type, content);
    else if (address.includes('#')) node.once.push(nameIn(address.slice(address.indexOf('#') + 1)));
  }

  /** What an image in the file draws: `content`, of `type`, as a `data:` address holds them. */
  #image(type: string, content: string): number {
    let bytes: Uint8Array;
    try {
      const written = decodeURIComponent(content);
      bytes = Buffer.from(written, /;\s*base64\s*$/i.test(type) ? 'base64' : 'utf8');
    } catch {
      throw new Refused('holds an image that can’t be read');
    }
    if (/^\s*image\/svg\+xml/i.test(type)) {
      if (this.#within === IMAGES) throw new Refused('holds images in images');
      return new Reader(bytes, this.#raster, this.#limits, this.#within + 1).drawn();
    }
    const why = this.#raster(bytes);
    if (why !== undefined) throw new Refused(`holds ${why}`);
    return LAYER;
  }

  /** `words`, text in `node`, which is a style sheet's, drawn, or a note. */
  #words(node: Node, words: string): void {
    if (node.name === 'style') this.#styles += words;
    else if (TEXTS.has(node.name)) node.own += Math.ceil(words.trim().length / CHARACTERS);
  }

  /** What its style sheets may add to what it draws. Throws for one that can't be counted. */
  #styled(): number {
    const styles = this.#styles;
    if (styles === '') return 0;
    checkCss(styles);
    if (/inherit/i.test(styles)) throw new Refused('passes on what it draws');
    if (/animation/i.test(styles)) this.#moves = true;
    // Each rule's own part: before its brace, a `#` is only an element it's for.
    for (const rule of styles.split('{').slice(1)) {
      for (const named of namesIn(rule.split('}', 1)[0] ?? '')) {
        const targets = this.#named.get(named) ?? [];
        if (targets.some(({ name }) => !GRADIENTS.has(name))) {
          throw new Refused('has a style that names what it draws');
        }
      }
    }
    // Each selector is tried on each element, and one that looks at those beside it, on each of them.
    const beside = /~|:has|:nth/i.test(styles) ? this.#elements : 1;
    const tried = styles.split(/[{,]/).length * this.#elements * beside;
    if (tried > this.#limits.tried) throw new Refused('has more styles than it may');
    // It may make a layer of any of them, or of any group.
    if (LAYERS.test(styles)) return LAYER * this.#elements;
    return FADES.test(styles) ? LAYER * this.#groups : 0;
  }

  /** The most `node` draws, `names` names from the root. */
  #count(node: Node, names: number): number {
    let drawn = node.own + (node.fades && node.children.length > 0 ? LAYER : 0);
    for (const child of node.children) drawn += this.#count(child, names);
    for (const name of node.once) drawn += this.#countNamed(name, names);
    for (const name of node.markers) drawn += node.points * this.#countNamed(name, names);
    let times = 1;
    for (const name of node.each) times += this.#countNamed(name, names);
    return drawn * times;
  }

  /** The most what's called `name` draws: all of them, where several are. */
  #countNamed(name: string, names: number): number {
    let counted = this.#counted.get(name);
    if (counted === undefined) {
      if (names === NAMES) throw new Refused(`names more than ${NAMES} in a row`);
      // Until it's counted: one that names what it's in never ends.
      this.#counted.set(name, { drawn: Number.POSITIVE_INFINITY, row: 0 });
      const around = this.#row;
      this.#row = 0;
      let drawn = 0;
      for (const target of this.#named.get(name) ?? []) {
        if (GRADIENTS.has(target.name)) continue;
        drawn += this.#count(target, names + 1) + (target.name === 'pattern' ? LAYER : 0);
      }
      counted = { drawn, row: this.#row + 1 };
      this.#counted.set(name, counted);
      this.#row = around;
      if (counted.row > NAMES) throw new Refused(`names more than ${NAMES} in a row`);
    }
    this.#row = Math.max(this.#row, counted.row);
    return counted.drawn;
  }
}

/** A name without its prefix, which a file picks as it likes. */
function local(written: string): string {
  return written.slice(written.lastIndexOf(':') + 1);
}

/**
 * What `css` may name in the file, by `url()` or anything like it: all that's after a `#`, since what's
 * before it may be the file's own address. A color's digits name nothing, unless something has them
 * for a name.
 */
function namesIn(css: string): string[] {
  if (!css.includes('(')) return [];
  return Array.from(css.matchAll(/#([^\s"'(),;#]*)/g), ([, name = '']) => nameIn(name));
}

/** `written`, a name as an address has it. */
function nameIn(written: string): string {
  if (!written.includes('%')) return written;
  try {
    return decodeURIComponent(written);
  } catch {
    throw new Refused('isn’t well formed');
  }
}

/** Refuses CSS that could say something else than it's read as here, or load a font or an image. */
function checkCss(css: string): void {
  if (css.includes('\\')) throw new Refused('has a style written in escapes');
  if (/data:/i.test(css.replaceAll(/[\t\n\r]/g, '')))
    throw new Refused('has a style that holds a file');
}

/** `text` with each character reference as what it stands for. */
function decoded(text: string): string {
  if (!text.includes('&')) return text;
  return text.replaceAll(
    /&(?:#x([\da-fA-F]{1,6})|#(\d{1,7})|([a-z]{1,4}))?;?/g,
    (written, hex?: string, decimal?: string, entity?: string) => {
      const code = hex === undefined ? Number(decimal) : Number.parseInt(hex, 16);
      const character = entity === undefined ? characterOf(code) : ENTITIES[entity];
      if (character === undefined || !written.endsWith(';')) throw new Refused('isn’t well formed');
      return character;
    },
  );
}

function characterOf(code: number): string | undefined {
  return code > 0 && code <= 0x10_ff_ff ? String.fromCodePoint(code) : undefined;
}
