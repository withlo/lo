// Reads an SVG file as XML, and nothing looser: its elements, their attributes and their words. What
// a browser would go by and this doesn't read, as a style sheet or a document type of its own, is a
// reason to refuse the file.

import { Refused, type Steps } from './values.ts';

/** An element, or in a text, its words. */
export interface Node {
  readonly name: string;
  readonly parent: Node | undefined;
  readonly attributes: ReadonlyMap<string, string>;
  readonly children: (Node | string)[];
}

/** How deep its elements may nest. */
export const DEPTH = 32;

/** What's in a file and never drawn: words about it, in any program's own elements. */
export const NOTES: ReadonlySet<string> = new Set(['desc', 'metadata', 'title']);

const SVG = 'http://www.w3.org/2000/svg';
const XLINK = 'http://www.w3.org/1999/xlink';

const SPACE = /[\t\n\r ]*/y;
/** What an XML file may start with: in UTF-8, which is all that's read. */
const STARTS =
  /<\?xml[\t\n\r ]+version[\t\n\r ]*=[\t\n\r ]*(?:"1\.\d"|'1\.\d')(?:[\t\n\r ]+encoding[\t\n\r ]*=[\t\n\r ]*(?:"utf-8"|'utf-8'))?(?:[\t\n\r ]+standalone[\t\n\r ]*=[\t\n\r ]*(?:"(?:yes|no)"|'(?:yes|no)'))?[\t\n\r ]*\?>/iy;
/** A document type that only names one, and declares nothing of its own. */
const DOCTYPE = /<!DOCTYPE(?:[^<>[\]"']|"[^"<>]*"|'[^'<>]*')*>/y;
const OPENS = /<([^\s<>/"'=&!?]+)/y;
const ATTRIBUTE = /[\t\n\r ]+([^\s<>/"'=&]+)[\t\n\r ]*=[\t\n\r ]*(?:"([^"<]*)"|'([^'<]*)')/y;
const CLOSES = /<\/([^\s<>/"'=&]+)[\t\n\r ]*>/y;
/** What no XML may hold. */
// oxlint-disable-next-line no-control-regex
const CONTROL = /[\0-\x08\x0b\x0c\x0e-\x1f￾￿]/;

/** The entities XML has without a document type. */
const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  quot: '"',
};

/** Reads a file. */
export class Reader {
  readonly #text: string;
  readonly #steps: Steps;
  readonly #named = new Map<string, Node>();
  /** Where in the file it's read to. */
  #at = 0;
  readonly root: Node;

  constructor(text: string, steps: Steps) {
    this.#text = text;
    this.#steps = steps;
    if (CONTROL.test(text)) throw new Refused('isn’t well formed');
    this.root = this.#read();
  }

  /** The element called `name`: the first, as a browser has it. */
  named(name: string): Node | undefined {
    return this.#named.get(name);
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

  /** Takes a comment, if one is here. */
  #comment(): boolean {
    this.#steps.take();
    if (!this.#takes('<!--')) return false;
    this.#upTo('-->');
    return true;
  }

  /** Takes the comments here, with the space around them. */
  #comments(): void {
    do this.#take(SPACE);
    while (this.#comment());
  }

  /** Its root, with everything in it. */
  #read(): Node {
    this.#take(STARTS);
    this.#comments();
    if (this.#take(DOCTYPE)) this.#comments();
    const root = this.#element(undefined, false);
    const isSvg = root?.node.name === 'svg' && root.node.attributes.get('xmlns') === SVG;
    if (!isSvg) throw new Refused('isn’t an SVG');
    const open = root.empty ? [] : [root];
    for (let last = open.at(-1); last; last = open.at(-1)) {
      this.#steps.take();
      const { node, isNote } = last;
      const child = this.#element(node, isNote);
      if (child) {
        // A note's own say nothing of the picture.
        if (!isNote) node.children.push(child.node);
        if (open.length === DEPTH) throw new Refused(`nests more than ${DEPTH} deep`);
        if (!child.empty) open.push(child);
      } else if (this.#take(CLOSES)?.[1] === last.written) open.pop();
      else if (this.#takes('<![CDATA[')) node.children.push(this.#upTo(']]>'));
      else if (!this.#comment()) {
        const next = this.#text.indexOf('<', this.#at);
        // Nothing that was looked for starts here.
        if (next <= this.#at) throw new Refused('isn’t well formed');
        node.children.push(decoded(this.#text.slice(this.#at, next), this.#steps));
        this.#at = next;
      }
    }
    this.#comments();
    if (this.#at !== this.#text.length) throw new Refused('isn’t well formed');
    return root.node;
  }

  /** The element that starts here, if one does, in `parent`: its tag alone, and what it says of it. */
  #element(parent: Node | undefined, inNote: boolean): Opened | undefined {
    const written = this.#take(OPENS)?.[1];
    if (written === undefined) return undefined;
    this.#steps.take(3);
    // A style sheet counts wherever it is, whatever its prefix.
    if (/(?:^|:)(?:style|link)$/i.test(written)) throw new Refused('has a style sheet');
    // What another program calls its own may be SVG's by another name.
    if (!inNote && written.includes(':')) throw unknown(written);
    const attributes = new Map<string, string>();
    for (let match = this.#take(ATTRIBUTE); match; match = this.#take(ATTRIBUTE)) {
      this.#steps.take(3);
      const [, name = '', double, single] = match;
      if (attributes.has(name)) throw new Refused('isn’t well formed');
      attributes.set(name, decoded(double ?? single ?? '', this.#steps));
    }
    this.#take(SPACE);
    const empty = this.#takes('/>');
    if (!empty && !this.#takes('>')) throw new Refused('isn’t well formed');
    const node = { name: written, parent, attributes, children: [] };
    this.#keep(node, inNote);
    return { node, written, empty, isNote: inNote || NOTES.has(written) };
  }

  /** Keeps `node` by its name, once it's told that it's SVG's, as a browser tells it. */
  #keep(node: Node, inNote: boolean): void {
    const { attributes } = node;
    const isSvg = (attributes.get('xmlns') ?? SVG) === SVG;
    const isOurs = isSvg && (attributes.get('xmlns:xlink') ?? XLINK) === XLINK;
    if (!isOurs && !inNote) throw unknown(node.name);
    const id = attributes.get('id');
    if (id === undefined || this.#named.has(id)) return;
    // A name in a note is taken, but by nothing that can be drawn with.
    this.#named.set(id, inNote ? { ...node, name: 'metadata' } : node);
  }
}

/** An element whose tag was read: as it's written, whether that's all of it, and whether it's a note. */
interface Opened {
  readonly node: Node;
  readonly written: string;
  readonly empty: boolean;
  readonly isNote: boolean;
}

/** Why Lo doesn't draw a file with an element called `name`. */
export function unknown(name: string): Refused {
  return new Refused(name === 'foreignObject' ? 'holds HTML' : `holds ${named(name)}`);
}

/** Why Lo doesn't draw a file for what it says as `name`. */
export function says(name: string): Refused {
  return new Refused(`says ${named(name)} as Lo doesn’t read it`);
}

/** `name`, of something in a file, to say in a reason: never more than a word of the file's own. */
export const named = (name: string): string =>
  /^[\w:-]{1,40}$/.test(name) ? `“${name}”` : 'something without a name';

const REFERENCE = /&(?:#x([\da-f]{1,6})|#(\d{1,7})|([a-z]{1,4}));/iy;

/** `text` with each character reference as what it stands for. */
function decoded(text: string, steps: Steps): string {
  let read = '';
  let from = 0;
  for (let at = text.indexOf('&'); at !== -1; at = text.indexOf('&', from)) {
    steps.take(2);
    REFERENCE.lastIndex = at;
    const [, hex, decimal, entity = ''] = REFERENCE.exec(text) ?? [];
    const code = hex === undefined ? Number(decimal) : Number.parseInt(hex, 16);
    const character = ENTITIES[entity] ?? characterOf(code);
    if (character === undefined) throw new Refused('isn’t well formed');
    read += text.slice(from, at) + character;
    from = REFERENCE.lastIndex;
  }
  return read + text.slice(from);
}

/** The character `code` stands for, if XML may hold it. */
function characterOf(code: number): string | undefined {
  const character = code > 0 && code <= 0x10_ff_ff ? String.fromCodePoint(code) : undefined;
  return character === undefined || CONTROL.test(character) || !character.isWellFormed()
    ? undefined
    : character;
}
