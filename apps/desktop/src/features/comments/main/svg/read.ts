// Reads an SVG file: its elements, and how each looks once its style sheets are worked out. What
// it reads, only Lo goes by, never the window, so what's not read here as a browser would read it
// is at most drawn otherwise. It reads XML and nothing looser, and of CSS the rules for all, an
// element, a class or a name, by the theme or not.

import { attribute, look, Refused, type Steps, type Value } from './values.ts';

/** An element, or in a text, its words. */
export interface Node {
  readonly name: string;
  readonly parent: Node | undefined;
  readonly attributes: Map<string, string>;
  readonly children: (Node | string)[];
}

/** What an element says of itself, by name, and what else in one theme. */
export interface Said {
  readonly always: ReadonlyMap<string, Value>;
  readonly dark: ReadonlyMap<string, Value>;
  readonly light: ReadonlyMap<string, Value>;
}

type Theme = 'dark' | 'light';

/** A rule of a style sheet: what it says, and in which theme, if it's for one. */
interface Rule {
  readonly at: number;
  readonly theme: Theme | undefined;
  readonly says: readonly (readonly [name: string, value: Value])[];
}

/** How deep its elements may nest. */
export const DEPTH = 64;

const SPACE = /[\t\n\r ]*/y;
/** A document type that only names one, and declares nothing of its own. */
const DOCTYPE = /<!DOCTYPE(?:[^<>[\]"']|"[^"]*"|'[^']*')*>/y;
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

/** What a rule may be for: all, or an element, a class or a name. */
const SELECTOR = /^(?:\*|[.#]?[a-z_][\w-]*)$/i;
/** What an image never has: a pointer over it, or focus. */
const NEVER = /:(?:hover|active|focus|visited)/i;
const THEME = /^@media\s*\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)$/i;

/** What Lo doesn't know, and would show another picture than the file's without. */
const NEEDED = /^(?:animation|font$|pathLength$|transform-|(?:rotate|scale|translate|d|offset)$)/;

const UNREAD = 'has a style Lo doesn’t read';

/** Reads a file. */
export class Reader {
  readonly #text: string;
  readonly #steps: Steps;
  readonly #named = new Map<string, Node>();
  /** The rules for each selector. */
  readonly #rules = new Map<string, Rule[]>();
  readonly #said = new Map<Node, Said>();
  /** Where in the file it's read to. */
  #at = 0;
  /** How many rules it has. */
  #counted = 0;
  readonly root: Node;

  constructor(text: string, steps: Steps) {
    this.#text = text;
    this.#steps = steps;
    if (CONTROL.test(text)) throw new Refused('isn’t well formed');
    const styles: string[] = [];
    this.root = this.#read(styles);
    for (const css of styles) this.#style(withoutComments(css, steps));
  }

  /** What's called `name`. */
  named(name: string): Node | undefined {
    return this.#named.get(name);
  }

  /** What `node` says of itself: by its attributes, then the rules for it, then its own style. */
  said(node: Node): Said {
    const known = this.#said.get(node);
    if (known) return known;
    const always = new Map<string, Value>();
    const themes = { dark: new Map<string, Value>(), light: new Map<string, Value>() };
    for (const [name, written] of node.attributes) {
      this.#steps.take();
      const value = attribute(node.name, name, written, this.#steps);
      if (value) always.set(name, value);
      else if (NEEDED.test(name)) throw new Refused('has a look Lo doesn’t draw');
    }
    for (const { theme, says } of this.#rulesFor(node)) {
      this.#steps.take(1 + says.length);
      for (const [name, value] of says) {
        // The last to say it wins, in both themes when it's for both.
        if (theme !== undefined) themes[theme].set(name, value);
        else {
          always.set(name, value);
          themes.dark.delete(name);
          themes.light.delete(name);
        }
      }
    }
    for (const [name, value] of this.#declared(node.attributes.get('style') ?? '')) {
      always.set(name, value);
      themes.dark.delete(name);
      themes.light.delete(name);
    }
    const said = { always, ...themes };
    this.#said.set(node, said);
    return said;
  }

  /** The rules for `node`, those that count for more after the rest. */
  #rulesFor(node: Node): Rule[] {
    if (this.#rules.size === 0) return [];
    const rules = (selector: string) => this.#rules.get(selector) ?? [];
    const classes = new Set(this.#steps.split(node.attributes.get('class') ?? '', /\s+/));
    const id = node.attributes.get('id');
    return [
      ...rules('*'),
      ...rules(node.name),
      ...[...classes].flatMap((name) => rules(`.${name}`)).toSorted((a, b) => a.at - b.at),
      ...(id === undefined ? [] : rules(`#${id}`)),
    ];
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

  /** Takes a comment or an instruction to a program, if one is here. */
  #aside(): boolean {
    this.#steps.take();
    if (this.#takes('<!--')) this.#upTo('-->');
    else if (this.#takes('<?')) this.#upTo('?>');
    else return false;
    return true;
  }

  /** Its root, with everything in it. What's after that isn't read. */
  #read(styles: string[]): Node {
    do this.#take(SPACE);
    while (this.#aside() || this.#take(DOCTYPE));
    const [, first] = this.#take(OPENS) ?? [];
    if (first === undefined) throw new Refused('isn’t well formed');
    const [local, prefix] = split(first);
    if (local !== 'svg') throw new Refused('isn’t an SVG');
    const { node: root, empty } = this.#element(local, undefined);
    const open = empty ? [] : [{ node: root, written: first }];
    for (let last = open.at(-1); last; last = open.at(-1)) {
      this.#steps.take();
      const { node, written } = last;
      const name = this.#take(OPENS)?.[1];
      if (name !== undefined) {
        const [childName, childPrefix] = split(name);
        // Another program's own, whatever it calls it, is a note.
        const child = this.#element(childPrefix === prefix ? childName : 'metadata', node);
        node.children.push(child.node);
        if (open.length === DEPTH) throw new Refused(`nests more than ${DEPTH} deep`);
        if (!child.empty) open.push({ node: child.node, written: name });
      } else if (this.#take(CLOSES)?.[1] === written) {
        if (node.name === 'style') {
          styles.push(node.children.filter((child) => typeof child === 'string').join(''));
        }
        open.pop();
      } else if (this.#takes('<![CDATA[')) node.children.push(this.#upTo(']]>'));
      else if (!this.#aside()) {
        const next = this.#text.indexOf('<', this.#at);
        // Nothing that was looked for starts here.
        if (next <= this.#at) throw new Refused('isn’t well formed');
        node.children.push(decoded(this.#text.slice(this.#at, next), this.#steps));
        this.#at = next;
      }
    }
    return root;
  }

  /** The element called `name`, with its attributes, and whether its tag says it holds nothing. */
  #element(name: string, parent: Node | undefined): { node: Node; empty: boolean } {
    this.#steps.take(3);
    const attributes = new Map<string, string>();
    const node = { name, parent, attributes, children: [] };
    for (let match = this.#take(ATTRIBUTE); match; match = this.#take(ATTRIBUTE)) {
      this.#steps.take(3);
      const [, written = '', double, single] = match;
      const [local, prefix] = split(written);
      // `xlink:href`, whatever `xlink` is called here, and what XML itself says.
      const called = prefix === undefined ? local : local === 'href' ? 'href' : written;
      if (!attributes.has(called))
        attributes.set(called, decoded(double ?? single ?? '', this.#steps));
    }
    const id = attributes.get('id');
    if (id !== undefined && !this.#named.has(id)) this.#named.set(id, node);
    this.#take(SPACE);
    const empty = this.#takes('/>');
    if (!empty && !this.#takes('>')) throw new Refused('isn’t well formed');
    return { node, empty };
  }

  /** Takes in `css`, a style sheet, as `#rules`. */
  #style(css: string): void {
    const mark = /[{};]/g;
    let theme: Theme | undefined;
    for (let at = 0; ;) {
      this.#steps.take(3);
      mark.lastIndex = at;
      const found = mark.exec(css);
      const head = css.slice(at, found?.index).trim();
      if (!found) {
        if (head !== '' || theme !== undefined) throw new Refused(UNREAD);
        return;
      }
      at = found.index + 1;
      if (found[0] === ';') {
        // What it loads from elsewhere, an image never does.
        if (/^@(?:import|charset|namespace)\b|^$/i.test(head)) continue;
        throw new Refused(UNREAD);
      }
      if (found[0] === '}') {
        if (head !== '' || theme === undefined) throw new Refused(UNREAD);
        theme = undefined;
        continue;
      }
      const [, only] = THEME.exec(head) ?? [];
      if (only !== undefined && theme === undefined) {
        theme = only.toLowerCase() === 'dark' ? 'dark' : 'light';
        continue;
      }
      const end = css.indexOf('}', at);
      const body = css.slice(at, end);
      if (end === -1 || body.includes('{')) throw new Refused(UNREAD);
      at = end + 1;
      // A font it brings is left for the next one it names.
      if (/^@font-face$/i.test(head)) continue;
      const says = this.#declared(body);
      for (const each of this.#steps.split(head, ',')) {
        this.#steps.take();
        const selector = each.trim();
        if (NEVER.test(selector)) continue;
        if (!SELECTOR.test(selector)) throw new Refused(UNREAD);
        const rules = this.#rules.get(selector);
        const rule = { at: (this.#counted += 1), theme, says };
        if (rules) rules.push(rule);
        else this.#rules.set(selector, [rule]);
      }
    }
  }

  /** What `css`, the inside of a rule, says that Lo knows. */
  #declared(css: string): [string, Value][] {
    const says: [string, Value][] = [];
    for (const each of this.#steps.split(css, ';')) {
      this.#steps.take(2);
      const colon = each.indexOf(':');
      if (colon === -1) continue;
      const called = each.slice(0, colon).trim().toLowerCase();
      const name = called === 'background-color' ? 'background' : called;
      const written = each.slice(colon + 1).replace(/!\s*important\s*$/i, '');
      if (NEEDED.test(name) || name === 'transform' || /\\|var\(/i.test(written)) {
        throw new Refused('has a look Lo doesn’t draw');
      }
      const value = look(name, written, this.#steps);
      if (value) says.push([name, value]);
    }
    return says;
  }
}

/** A name, and its prefix, which a file picks as it likes. */
function split(written: string): [local: string, prefix: string | undefined] {
  const colon = written.indexOf(':');
  return colon === -1 ? [written, undefined] : [written.slice(colon + 1), written.slice(0, colon)];
}

/** `css` with a space for each comment in it. */
function withoutComments(css: string, steps: Steps): string {
  let text = '';
  for (let at = 0; ;) {
    const opens = css.indexOf('/*', at);
    if (opens === -1) return text + css.slice(at);
    steps.take(2);
    const closes = css.indexOf('*/', opens + 2);
    text += `${css.slice(at, opens)} `;
    if (closes === -1) return text;
    at = closes + 2;
  }
}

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
