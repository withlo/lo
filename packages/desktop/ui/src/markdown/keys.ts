/**
 * What a document's nodes are drawn by when its tree changes, as when a post is edited or GitHub's
 * rendering of it comes in: each node of the new tree takes the key of the node it was in the last
 * one, so React draws it into the same elements. An open fold stays open, an image doesn't load
 * again, and a selection and the focus stay, wherever the text around them changed.
 */

import { isRecord } from './scope.ts';

/**
 * The most pairs of siblings compared to find what stayed among those that changed. Past it, only
 * those before and after the change are the same ones.
 */
const COMPARED = 250_000;

/** What a node is known by, to find it among its siblings of before, or nothing. */
type Known = (node: object) => string | undefined;

/** The keys of one drawing's nodes: a node's place among its siblings, unless it came later. */
export class NodeKeys {
  readonly #keys = new WeakMap<object, string | number>();
  /** How many trees this drawing has drawn before. */
  readonly #age: number;

  constructor(age = 0) {
    this.#age = age;
  }

  /** The key of `node`, `index`th among its siblings. */
  of(node: object, index: number): string | number {
    return this.#keys.get(node) ?? index;
  }

  /** The keys for `next`, blocks drawn where `last`, drawn with these, was. */
  after(last: readonly object[], next: readonly object[]): NodeKeys {
    const keys = new NodeKeys(this.#age + 1);
    const same = sameness();
    const siblings = (was: readonly object[], now: readonly object[]) => {
      const pairs = paired(was, now, [same, nameOf, kindOf]);
      for (const [index, node] of now.entries()) {
        const at = pairs.get(index);
        const before = at === undefined ? undefined : was[at];
        // A new one's key is no other's among its siblings, now or before.
        keys.#keys.set(
          node,
          before === undefined || at === undefined ? `${keys.#age}.${index}` : this.of(before, at),
        );
        if (before !== undefined) inside(before, node);
      }
    };
    const inside = (was: object, now: object) => {
      if (Array.isArray(was) && Array.isArray(now)) {
        siblings(objects(was), objects(now));
        return;
      }
      if (!isRecord(was) || !isRecord(now)) return;
      for (const [field, value] of Object.entries(now)) {
        const before = was[field];
        if (Array.isArray(value) && Array.isArray(before))
          siblings(objects(before), objects(value));
      }
    };
    siblings(last, next);
    return keys;
  }
}

function objects(values: readonly unknown[]): object[] {
  return values.filter((value) => typeof value === 'object' && value !== null);
}

/**
 * Tells nodes that say the same alike: each different one gets a number, and one that holds others
 * is read by theirs, so a whole tree is read once.
 */
function sameness(): Known {
  const numbers = new Map<string, number>();
  const read = new WeakMap<object, string>();
  const known = (node: object): string => {
    let name = read.get(node);
    if (name === undefined) {
      const said = Array.isArray(node)
        ? `[${node.map(part).join()}]`
        : Object.entries(node)
            .filter(([, value]) => value !== undefined)
            .map(([field, value]) => `${field}:${part(value)}`)
            .toSorted()
            .join();
      const number = numbers.get(said) ?? numbers.size;
      numbers.set(said, number);
      name = `#${number}`;
      read.set(node, name);
    }
    return name;
  };
  const part = (value: unknown): string =>
    typeof value === 'object' && value !== null ? known(value) : (JSON.stringify(value) ?? '');
  return known;
}

/**
 * What a node goes by whatever else is in it: a fold by its title, say, code by its text, and an
 * image or a video by its address.
 */
function nameOf(node: object): string | undefined {
  if (!isRecord(node)) return undefined;
  switch (node['kind']) {
    case 'details':
      return `details ${JSON.stringify(node['summary'])}`;
    case 'heading':
      return `heading ${String(node['anchor'])}`;
    // GitHub's rendering says what its words are, and the Markdown doesn't.
    case 'code':
      return `code ${String(node['text'])}`;
    case 'image':
    case 'video':
      return `${node['kind']} ${String(node['url'])}`;
    default:
      // A footnote.
      return typeof node['name'] === 'string' ? `named ${node['name']}` : undefined;
  }
}

/**
 * A node's kind. A fold is only ever the one with its title, and an image or a video the one at its
 * address: what the reader did to one, or what one shows, is never another's.
 */
function kindOf(node: object): string | undefined {
  if (Array.isArray(node)) return 'list';
  if (!isRecord(node)) return undefined;
  const { kind } = node;
  if (kind === 'details' || kind === 'image' || kind === 'video') return undefined;
  return typeof kind === 'string' ? kind : 'item';
}

/**
 * Which of `was` each of `now` is, by their places: first those that say the same, then between
 * them, those that go by the same name, then those of the same kind. They keep their order, so none
 * drawn is ever moved.
 */
function paired(
  was: readonly object[],
  now: readonly object[],
  [known, ...rest]: readonly Known[],
): Map<number, number> {
  const pairs = new Map<number, number>();
  if (known === undefined || was.length === 0 || now.length === 0) return pairs;
  let from = 0;
  let to = 0;
  const between = (end: number, stop: number) => {
    const inner = paired(was.slice(from, end), now.slice(to, stop), rest);
    for (const [at, before] of inner) pairs.set(to + at, from + before);
  };
  for (const [before, at] of common(was.map(known), now.map(known))) {
    between(before, at);
    pairs.set(at, before);
    from = before + 1;
    to = at + 1;
  }
  between(was.length, now.length);
  return pairs;
}

/** The longest run of places, in order, where `a` and `b` say the same, as `[in a, in b]`. */
function common(
  a: readonly (string | undefined)[],
  b: readonly (string | undefined)[],
): [number, number][] {
  const alike = (i: number, j: number) => a[i] !== undefined && a[i] === b[j];
  let start = 0;
  while (start < a.length && start < b.length && alike(start, start)) start += 1;
  let ends = 0;
  while (
    ends < a.length - start &&
    ends < b.length - start &&
    alike(a.length - 1 - ends, b.length - 1 - ends)
  ) {
    ends += 1;
  }
  const found: [number, number][] = [];
  for (let at = 0; at < start; at += 1) found.push([at, at]);
  const rows = a.length - start - ends;
  const columns = b.length - start - ends;
  if (rows * columns <= COMPARED) {
    // How long the longest is from each pair of places on.
    const width = columns + 1;
    const longest = new Uint32Array((rows + 1) * width);
    const from = (i: number, j: number) => longest[i * width + j] ?? 0;
    for (let i = rows - 1; i >= 0; i -= 1) {
      for (let j = columns - 1; j >= 0; j -= 1) {
        longest[i * width + j] = alike(start + i, start + j)
          ? from(i + 1, j + 1) + 1
          : Math.max(from(i + 1, j), from(i, j + 1));
      }
    }
    for (let i = 0, j = 0; i < rows && j < columns;) {
      if (alike(start + i, start + j)) {
        found.push([start + i, start + j]);
        i += 1;
        j += 1;
      } else if (from(i + 1, j) >= from(i, j + 1)) i += 1;
      else j += 1;
    }
  }
  for (let at = ends; at > 0; at -= 1) found.push([a.length - at, b.length - at]);
  return found;
}
