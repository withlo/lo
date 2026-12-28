// The terms Lo finds in an overview's text: the repo's glossary's, and those that wait for the pull
// request to merge, by their names and the other forms they're written in, as whole words in any
// case, the longest first, the first mention in each section. Never in code, a link, a heading or a
// figure, and not where the writer linked the term: its section has its mention already. Nothing is
// kept in the tree: what's found is said beside it, by the text it's in, so its blocks stay the
// same objects as the glossary changes. The work grows with the text alone: names are found through
// a trie of their words, each as long as a name may be here.

import type { Overview, OverviewBlock } from '@lo/artifact';
import type { Block, Inline, Text } from '@lo/markdown';

import { footnotesOf, sectionsOf } from './sections.ts';

/** A name Lo finds in the text, and the key of the term it names. */
export type TermName = readonly [name: string, key: string];

/** The names Lo finds in an overview's text: made once for a glossary, whatever it's looked up in. */
export interface TermNames {
  /** The first words of every name, and what may follow each. */
  readonly root: Words;
  /** The key of the term each name names, by the name as `term:` links write it. */
  readonly keys: ReadonlyMap<string, string>;
  /**
   * The key of the row of each term that the overview's glossary lists by another of its names, by
   * the term's: a mention of it is that row's.
   */
  readonly rows?: ReadonlyMap<string, string> | undefined;
}

/** The words that may come next in a name. */
type Words = ReadonlyMap<string, Word>;

/** A word of a name: the key of the term whose name ends with it, and what may follow it. */
interface Word {
  key: string | undefined;
  next: Map<string, Word> | undefined;
}

/** A mention of a term in a text, from `start` up to, not including, `end`. */
export interface Mention {
  readonly start: number;
  readonly end: number;
  readonly key: string;
}

/** The mentions found in an overview: by the text each is in, in order, and the terms by block. */
export interface Mentions {
  readonly in: ReadonlyMap<Text, readonly Mention[]>;
  /** The keys of the terms found in each block of its own, by its number. */
  readonly keys: ReadonlyMap<number, ReadonlySet<string>>;
}

export const NO_MENTIONS: Mentions = { in: new Map(), keys: new Map() };

/** The longest name Lo finds, in UTF-16 code units, and in words: a longer one is only linked to. */
const NAME_LENGTH = 120;
const NAME_WORDS = 24;

/** The scripts written with no space between words, whose every character is a word of its own. */
const UNSPACED =
  '\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Thai}\\p{sc=Lao}\\p{sc=Khmer}\\p{sc=Myanmar}';

/** A text's words: a run of letters and digits, of white space, or any other character. */
const WORDS = new RegExp(
  `[[\\p{L}\\p{N}\\p{M}_]--[${UNSPACED}]]+|[${UNSPACED}]\\p{M}*|\\s+|.`,
  'gsv',
);
const LETTER = new RegExp(`[[\\p{L}\\p{N}\\p{M}_]--[${UNSPACED}]]`, 'v');
const LETTERS = /[\p{L}\p{N}]/u;
/** A text that starts, or ends, with a word of one character, which letters beside it aren't part of. */
const ALONE = new RegExp(`^[${UNSPACED}]`, 'v');
const ALONE_LAST = new RegExp(`[${UNSPACED}]\\p{M}*$`, 'v');

/** What joins a word to another as one name of code or an address: `bucket.ts`, `@bucket`, `a/b`. */
const JOINS = new Set(['.', ':', '/', '\\', '@', '#']);
/** Those that join what follows them with no word before them. */
const LEADS = new Set(['/', '\\', '@', '#']);
/** What joins letters to a word's, as in "don’t": all but a final "s", which a name may have. */
const APOSTROPHES = new Set(["'", '’']);

/** `text`, a word of a text, as names are compared: in lower case, white space one space. */
function wordOf(text: string): string {
  const code = text.charCodeAt(0);
  if (code === 0x20 || /^\s/.test(text)) return ' ';
  if (code === 0x2019) return "'";
  return text.toLowerCase();
}

/** The words of `name`, as a text's are compared with; none for one Lo doesn't look for. */
function wordsOf(name: string): string[] | undefined {
  const own = name.trim();
  if (own.length > NAME_LENGTH || !LETTERS.test(own)) return undefined;
  const words = (own.match(WORDS) ?? []).map(wordOf);
  return words.length > NAME_WORDS ? undefined : words;
}

/** The names Lo finds, of `names`: a name given twice names the first. */
export function termNames(names: Iterable<TermName>): TermNames {
  const root = new Map<string, Word>();
  const keys = new Map<string, string>();
  for (const [name, key] of names) {
    const linked = name.replace(/\s+/g, ' ').trim().toLowerCase();
    if (!keys.has(linked)) keys.set(linked, key);
    const words = wordsOf(name);
    if (!words) continue;
    let level = root;
    let word: Word | undefined;
    for (const each of words) {
      if (word) level = word.next ??= new Map();
      word = level.get(each);
      if (!word) level.set(each, (word = { key: undefined, next: undefined }));
    }
    if (word) word.key ??= key;
  }
  return { root, keys };
}

/** A run of text in a paragraph: a text's own, or what else is drawn there, which holds no mention. */
interface Run {
  readonly text: string;
  readonly node: Text | undefined;
}

/** What's found, as the walk adds to it. */
interface Finding {
  readonly names: TermNames;
  readonly in: Map<Text, Mention[]>;
  /** The terms mentioned already in the section the walk is in. */
  readonly seen: Set<string>;
  /** The terms found in the block the walk is in. */
  keys: Set<string>;
}

/**
 * The mentions of `names` in `blocks`, an overview's own: the first of each term in each section,
 * which the writer's link is where there's one, in the order they're read. What comes before the
 * first section is one, and so are the footnotes. The Glossary section's rows hold none.
 */
export function mentionsIn(blocks: readonly OverviewBlock[], names: TermNames): Mentions {
  if (names.root.size === 0) return NO_MENTIONS;
  const found = new Map<Text, Mention[]>();
  const keys = new Map<number, ReadonlySet<string>>();
  const part = (from: number, to: number) => {
    const seen = new Set<string>();
    for (let at = from; at < to; at++) linkedIn(blocks[at], names, seen);
    for (let at = from; at < to; at++) {
      const block = blocks[at];
      if (!block) continue;
      const finding: Finding = { names, in: found, seen, keys: new Set() };
      inBlock(block, finding);
      if (finding.keys.size > 0) keys.set(at, finding.keys);
    }
  };
  const sections = sectionsOf(blocks);
  const notes = footnotesOf(blocks);
  part(0, Math.min(sections[0]?.heading ?? blocks.length, notes ?? blocks.length));
  for (const section of sections) part(section.heading, section.to);
  if (notes !== undefined) part(notes, notes + 1);
  return { in: found, keys };
}

/** Adds the terms `block`'s text links to, as the writer linked them, to `seen`. */
function linkedIn(block: OverviewBlock | undefined, names: TermNames, seen: Set<string>): void {
  const stack: unknown[] = [block?.kind === 'glossary' ? undefined : block];
  while (stack.length > 0) {
    const value = stack.pop();
    if (typeof value !== 'object' || value === null) continue;
    if (Reflect.get(value, 'kind') === 'term' && typeof Reflect.get(value, 'key') === 'string') {
      const linked: unknown = Reflect.get(value, 'key');
      const key = typeof linked === 'string' ? names.keys.get(linked) : undefined;
      if (key !== undefined) seen.add(key);
      continue;
    }
    for (const field of Object.values(value)) if (typeof field === 'object') stack.push(field);
  }
}

function inBlocks(blocks: readonly Block<Overview>[], finding: Finding): void {
  for (const block of blocks) inBlock(block, finding);
}

function inBlock(block: Block<Overview>, finding: Finding): void {
  switch (block.kind) {
    case 'paragraph':
      inInlines(block.children, finding);
      return;
    case 'quote':
    case 'alert':
    case 'details':
      inBlocks(block.children, finding);
      return;
    case 'list':
    case 'footnotes':
      for (const item of block.items) inBlocks(item.children, finding);
      return;
    case 'table':
      // Its head is its columns' headings.
      for (const row of block.rows) for (const cell of row) inInlines(cell, finding);
      return;
    case 'walkthrough':
      for (const step of block.steps) inBlocks(step.children, finding);
      return;
    case 'tabs':
      for (const tab of block.tabs) inBlocks(tab.children, finding);
      return;
    case 'heading':
    case 'code':
    case 'rule':
    case 'suggestion':
    case 'excerpt':
    case 'figure':
    case 'glossary':
      return;
    default:
      block satisfies never;
      throw new Error(`A kind of block Lo doesn’t know: ${JSON.stringify(block)}.`);
  }
}

/** Finds the mentions in `inlines`, a paragraph's: in its texts, each with what's around it. */
function inInlines(inlines: readonly Inline<Overview>[], finding: Finding): void {
  const runs: Run[] = [];
  runsOf(inlines, false, runs);
  for (const [at, run] of runs.entries()) {
    if (run.node) inText(run.node, runs[at - 1]?.text ?? '', runs[at + 1]?.text ?? '', finding);
  }
}

/** The runs of text in `inlines`, in order: with `held`, in a link or code, which holds no mention. */
function runsOf(inlines: readonly Inline<Overview>[], held: boolean, into: Run[]): void {
  for (const inline of inlines) {
    switch (inline.kind) {
      case 'text':
        into.push({ text: inline.value, node: held ? undefined : inline });
        break;
      case 'strong':
      case 'emphasis':
      case 'strike':
      case 'sub':
      case 'sup':
        runsOf(inline.children, held, into);
        break;
      case 'link':
      case 'kbd':
        runsOf(inline.children, true, into);
        break;
      case 'inlineCode':
        into.push({ text: inline.value, node: undefined });
        break;
      case 'mention':
        into.push({ text: `@${inline.name}`, node: undefined });
        break;
      case 'image':
      case 'video':
      case 'break':
      case 'footnoteReference':
        // Nothing it could be a part of a word with.
        into.push({ text: ' ', node: undefined });
        break;
      default:
        inline satisfies never;
        throw new Error(`A kind of text Lo doesn’t know: ${JSON.stringify(inline)}.`);
    }
  }
}

/** Finds the mentions in `node`, a text, after `before` and before `after`. */
function inText(node: Text, before: string, after: string, finding: Finding): void {
  const { value } = node;
  const { root } = finding.names;
  const words = value.match(WORDS) ?? [];
  let offset = 0;
  let free = 0;
  for (const [at, text] of words.entries()) {
    const start = offset;
    offset += text.length;
    if (start < free) continue;
    let word = root.get(wordOf(text));
    if (!word) continue;
    let end = offset;
    let longest: { end: number; key: string } | undefined;
    for (let next = at; word;) {
      if (word.key !== undefined && whole(value, start, end, before, after)) {
        longest = { end, key: word.key };
      }
      next += 1;
      const following: string | undefined = words[next];
      if (following === undefined || !word.next) break;
      word = word.next.get(wordOf(following));
      end += following.length;
    }
    if (!longest) continue;
    // Its words are its own, mentioned before or not: nothing shorter in them is found.
    free = longest.end;
    const { key } = longest;
    if (finding.seen.has(key)) continue;
    finding.seen.add(key);
    const row = finding.names.rows?.get(key) ?? key;
    finding.keys.add(row);
    const list = finding.in.get(node);
    const mention: Mention = { start, end: longest.end, key: row };
    if (list) list.push(mention);
    else finding.in.set(node, [mention]);
  }
}

/**
 * Whether what's from `start` to `end` in `value`, whose neighbours are `before` and `after`, is
 * whole words by itself: no letter goes on with it, with an apostrophe or without, but for a final
 * "’s", and it isn't a part of a file's name, an address or a name of code.
 */
function whole(value: string, start: number, end: number, before: string, after: string): boolean {
  const ahead = Array.from(before.slice(-AROUND) + value.slice(Math.max(0, start - AROUND), start));
  const behind = Array.from(value.slice(end, end + AROUND) + after.slice(0, AROUND));
  const [last, beforeLast] = [ahead.at(-1), ahead.at(-2)];
  if (last !== undefined) {
    const joins = JOINS.has(last) || APOSTROPHES.has(last);
    if (LEADS.has(last) || (joins && isLetter(beforeLast))) return false;
    if (isLetter(last) && !ALONE.test(value.slice(start, end))) return false;
  }
  const [first, second, third] = behind;
  if (first !== undefined) {
    if (JOINS.has(first) && isLetter(second)) return false;
    const owns = (second === 's' || second === 'S') && !isLetter(third);
    if (APOSTROPHES.has(first) && isLetter(second) && !owns) return false;
    if (isLetter(first) && !ALONE_LAST.test(value.slice(start, end))) return false;
  }
  return true;
}

/** How much of what's around a mention says whether it's a part of something longer: 3 characters. */
const AROUND = 6;

function isLetter(character: string | undefined): boolean {
  return character !== undefined && LETTER.test(character);
}
