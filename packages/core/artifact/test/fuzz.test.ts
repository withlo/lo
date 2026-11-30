/**
 * Random mixes of the format's pieces, Markdown's and odd characters: whatever they make, the
 * parse never throws, its tree passes the walker, an overview without errors passes it in full,
 * and every finding is one the format defines, quoted harmlessly. Random changes to a store do the
 * same to reading it.
 */

import { inlineTokens } from '@lo/markdown';
import { expect, test } from 'vitest';

import {
  ARTIFACT,
  isFindingCode,
  LIMITS,
  parseArtifact,
  parseStore,
  severityOf,
  type ParsedArtifact,
  type StoreRead,
  type StoreTerm,
} from '../src/index.ts';
import { HEADER } from './support.ts';
import { isPlainPath, problems } from './walker.ts';

/** A small, seeded generator, so a failure names the mix that made it. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const STARTS = [
  `${HEADER}\n`,
  `${HEADER.replace('pr: 4797', 'stack: 4790')}\n`,
  `${HEADER.replace('pr: 4797', 'pr: 4797\nstack: 4790')}\n`,
  `\uFEFF${HEADER.replaceAll('\n', '\r\n')}`,
  '---\nformat: 1\npr: 1\n---\n',
  '---\nformat: 2\n---\n',
  '---\nformat: 01\npr: x\ncommit: -y\nother: z\n---\n',
  '---\nformat: 1\n',
  '',
];

const PIECES = [
  '## tl;dr\n',
  '## TL;DR\n',
  '## Glossary\n',
  '## How it works\n',
  '# Title\n',
  '### Sub\n',
  'Text.\n',
  'More text ',
  '\n',
  '\n\n',
  '- **Term**: a definition.\n',
  '- **term**: again.\n',
  '- **Term** (new): a definition.\n',
  '- **Term** (changed): another.\n',
  '- **Term** (New): ',
  '- **Term** \\(new): escaped.\n',
  '- **Term** (new)&#58; an entity.\n',
  '- **Term** (new): **bold**, [web](https://example.com).\n',
  '- **`t `** (new): a space.\n',
  '- **Term** (new): a\ttab, a soft\u00ADhyphen.\n',
  '- **Term** (new): see [ref][r] and [r].\n',
  ' (new):',
  '(changed)',
  '- **Hash  map**:\n  on the next line.\n',
  '- **__proto__**: odd.\n',
  '- not a term\n',
  ':::code src/a.ts#L1-L3\n',
  ':::code src/a.ts\n',
  ':::code ../x#L1\n',
  ':::figure figures/a.svg\n',
  ':::figure a.svg\n',
  ':::walkthrough W\n',
  ':::step src/a.ts#L2\n',
  ':::tabs\n',
  ':::tab T\n',
  ':::fold F\n',
  ':::chart\n',
  ':::\n',
  '::::::\n',
  '  :::\n',
  '- [part](#tldr)\n',
  '- [part](code:a.ts)\n',
  '- [1x](term:term)\n',
  '[l](code:src/a.ts#L1)',
  '[w](code:src/a.ts)',
  '[t](term:term)',
  '[p](term:__proto__)',
  '[c](term:constructor)',
  '[g](code:.git/config)',
  '[z](code:a.ts#L0)',
  '[s](#tldr)',
  '[d](#nowhere)',
  '[j](javascript:alert(1))',
  '[r](relative/path)',
  '<code:a.ts#L1>',
  '[ref][r]\n\n[r]: code:b.ts\n',
  '![i](https://camo.githubusercontent.com/a)',
  '![o](https://example.com/o.png)',
  '> ',
  '- ',
  '1. ',
  '  ',
  '    ',
  '```\n',
  '~~~\n',
  '`',
  '**',
  '_',
  '*',
  '~~',
  '[',
  ']',
  '(',
  ')',
  '<',
  '>',
  '\\',
  '|a|b|\n|-|-|\n|c|d|\n',
  '[^1]',
  '[^1]: A note.\n',
  '> [!NOTE]\n> Noted.\n',
  '<div>\n',
  '<!-- c -->',
  '&amp;',
  '&#0;',
  '&#x1b;',
  '@octocat ',
  'www.example.com ',
  '---\n',
  '===\n',
  '\r\n',
  '\r',
  '\t',
  '\0',
  '\x1b[31m',
  '\u202E',
  '\u2028',
  '\u200B',
  '\uFEFF',
  '\u0301',
  '🧪',
  'é',
  '#L',
  '-L',
  'figures/',
];

/** Pieces no UTF-8 holds, so a mix with one is refused whole: they're added rarely. */
const UNPAIRED = ['\ud800', '\udc00'];

/** A random overview from `seed`: a start, then up to 300 pieces. */
function mix(seed: number): string | Uint8Array {
  const next = random(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
  let text = pick(STARTS);
  const count = Math.floor(next() * 300);
  for (let i = 0; i < count; i++) text += next() < 0.0002 ? pick(UNPAIRED) : pick(PIECES);
  if (next() < 0.8) return text;
  // As bytes, some of them changed: to anything, or to an ASCII byte, which keeps it UTF-8.
  const bytes = new TextEncoder().encode(text);
  const any = next() < 0.5;
  for (let i = 0; i < 8 && bytes.length > 0; i++) {
    bytes[Math.floor(next() * bytes.length)] = Math.floor(next() * (any ? 256 : 128));
  }
  return bytes;
}

/** Everything wrong with `parsed`, read from any input. */
function wrong(parsed: ParsedArtifact): string[] {
  const found: string[] = [];
  const errors = parsed.findings.filter(({ severity }) => severity === 'error');
  found.push(...problems(parsed.tree, { counts: errors.length === 0 }));
  if (parsed.findings.length > LIMITS.findings) found.push('too many findings');
  for (const finding of parsed.findings) {
    const { code, severity, file, line, message } = finding;
    if (!isFindingCode(code) || severityOf(code) !== severity) found.push(`the code ${code}`);
    if (code === 'unreadable') found.push('unreadable');
    if (file !== ARTIFACT) found.push(`the file ${file}`);
    if (line !== undefined && !(Number.isSafeInteger(line) && line >= 1))
      found.push(`line ${String(line)}`);
    if (message === '' || /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(message)) found.push(message);
  }
  for (const { target, line, from } of parsed.references) {
    if (!isPlainPath(target.path)) found.push(`the reference ${String(target.path)}`);
    if (!(line >= 1) || !['block', 'step', 'link'].includes(from)) found.push(`${from}@${line}`);
  }
  // A term the repository's definitions could take, they read as the overview does.
  for (const { name, key, definition, unstorable } of parsed.glossary) {
    if (!isPlain(name)) found.push(`the term ${name}`);
    if (unstorable !== undefined || definition === undefined) continue;
    const read = parseStore(
      JSON.stringify({
        format: 1,
        terms: {
          [key]: {
            term: name,
            definition,
            written: 'agent',
            by: { login: 'a' },
            from: 'lo',
            at: AT,
          },
        },
      }),
    );
    if (!read.ok) found.push(`the definition of ${name}: ${read.problem.message}`);
  }
  return found;
}

const AT = '2026-11-27T10:30:00Z';

/** Whether `text` is a term as the store holds one: no control or invisible character, trimmed. */
function isPlain(text: string): boolean {
  return !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text) && text.trim() === text;
}

/** Whether `text`, a definition, reads as only text, inline code and links to code and terms. */
function isDefinition(text: string): boolean {
  return (inlineTokens(text, { references: 'any' }) ?? []).every(
    (token) =>
      ['text', 'code_inline', 'link_close'].includes(token.type) ||
      (token.type === 'link_open' && /^(?:code|term):/.test(String(token.attrGet('href') ?? ''))),
  );
}

test('300 random mixes never throw, and hold only what the format allows', () => {
  let clean = 0;
  let shown = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const input = mix(seed);
    const parsed = parseArtifact(input);
    expect(wrong(parsed), `mix ${seed}`).toEqual([]);
    if (parsed.findings.length === 0) clean += 1;
    if (parsed.tree.blocks.length > 0) shown += 1;
    // Bytes and text read alike.
    const same = typeof input === 'string' && input.isWellFormed();
    const again = same ? parseArtifact(new TextEncoder().encode(input)) : parsed;
    expect(again, `mix ${seed}`).toEqual(parsed);
  }
  // The mixes reach past the header: most are read as text, though few are clean.
  expect(shown).toBeGreaterThan(150);
  expect(clean).toBeLessThan(300);
});

/** A random overview from `seed` that keeps to every rule: sections, blocks, links and terms. */
function valid(seed: number): string {
  const next = random(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
  const terms = ['bucket', 'Hash map', 'token'];
  const used = new Set<string>();
  const line = (): number => 1 + Math.floor(next() * 500);
  const range = (): string => {
    const start = line();
    return `src/${pick(['a.ts', 'b/c.ts', 'read me.md'])}#L${start}-L${start + Math.floor(next() * 200)}`;
  };
  const prose = (): string => {
    const words: string[] = [];
    for (let i = 0; i < 1 + next() * 6; i++) {
      const term = pick(terms);
      const choice = Math.floor(next() * 6);
      if (choice === 0) words.push(`[code](<code:${range()}>)`);
      else if (choice === 1) words.push(`[file](code:src/a.ts)`);
      else if (choice === 2) {
        used.add(term);
        words.push(`[${term}](<term:${term.toUpperCase()}>)`);
      } else if (choice === 3) words.push('[up](#tldr)');
      else words.push(pick(['Some *text*', 'with `code`', 'and **more**', 'here.']));
    }
    return `${words.join(' ')}\n`;
  };
  /** A block inside `depth` others: blocks nest at most 4 deep, a step or tab 2 below its own. */
  const block = (depth: number): string => {
    const kinds = ['prose'];
    if (depth <= 3) kinds.push('code', 'figure', 'fold');
    if (depth <= 2) kinds.push('walkthrough', 'tabs');
    switch (pick(kinds)) {
      case 'code':
        return `:::code <${range()}>\n:::\n`;
      case 'figure': {
        // Only an SVG has parts.
        const type = pick(['svg', 'png', 'webp']);
        const parts = Array.from(
          { length: type === 'svg' ? Math.floor(next() * 3) : 0 },
          (_, n) => `- [p${n}](#tldr)\n`,
        );
        return `:::figure figures/f${line()}.${type}\n${prose()}\n${parts.join('')}:::\n`;
      }
      case 'walkthrough': {
        const steps = Array.from(
          { length: 3 + Math.floor(next() * 4) },
          () => `:::step <${range()}>\n${prose()}:::\n`,
        );
        return `:::walkthrough Steps\n${steps.join('')}:::\n`;
      }
      case 'tabs': {
        const tabs = Array.from(
          { length: 2 + Math.floor(next() * 3) },
          (_, n) => `:::tab Tab ${n}\n${block(depth + 2)}:::\n`,
        );
        return `:::tabs\n${tabs.join('')}:::\n`;
      }
      case 'fold':
        return `:::fold More\n${block(depth + 1)}:::\n`;
      default:
        return `${prose()}\n- ${prose()}\n`;
    }
  };
  let text = `${HEADER}\n## tl;dr\n\n${prose()}\n`;
  for (let section = 0; section < 1 + next() * 4; section++) {
    text += `## Section ${section}\n\n`;
    for (let i = 0; i < 1 + next() * 4; i++) text += `${block(0)}\n`;
  }
  if (used.size > 0) {
    text += '## Glossary\n\n';
    for (const term of used) {
      text += `- **${term}**${pick(['', ' (new)', ' (changed)'])}: what ${term} means.\n`;
    }
  }
  return text;
}

test('300 random overviews that keep to the rules read clean', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const parsed = parseArtifact(valid(seed));
    expect(parsed.findings, `overview ${seed}`).toEqual([]);
    expect(problems(parsed.tree, { counts: true }), `overview ${seed}`).toEqual([]);
  }
});

/** A store that reads, for changing at random. */
const STORE = JSON.stringify(
  {
    format: 1,
    terms: {
      bucket: {
        term: 'Bucket',
        definition: 'The [tokens](term:token) a tenant has, in `Bucket`.',
        aliases: ['buckets'],
        written: 'agent',
        by: { login: 'octocat' },
        from: '#4797',
        at: '2026-11-27T10:30:00Z',
        locked: { by: { login: 'mona' }, at: '2026-11-27T10:30:00Z' },
        suggestions: [
          { definition: 'A pool.', by: { name: 'A' }, from: '#2', at: '2026-11-27T10:30:00Z' },
        ],
        changes: [
          {
            definition: 'Tokens.',
            written: 'human',
            by: { login: 'mona' },
            from: 'lo',
            at: '2026-11-27T10:30:00.5Z',
          },
        ],
      },
      token: {
        term: 'token',
        definition: 'One request.',
        written: 'human',
        by: { login: 'a' },
        from: 'lo',
        at: '2026-11-27T10:30:00Z',
      },
    },
    waiting: {
      '#7': {
        lease: {
          term: 'lease',
          definition: 'How long a [bucket](term:bucket) is held.',
          aliases: ['leases'],
          written: 'human',
          by: { login: 'a' },
          at: '2026-11-27T10:30:00Z',
        },
      },
    },
  },
  null,
  2,
);

const STORE_PIECES = [
  '{',
  '}',
  '[',
  ']',
  '"',
  ',',
  ':',
  '\\',
  '1',
  '-1',
  'null',
  'true',
  '"x"',
  '#',
  'lo',
  ' ',
  '\n',
  '\u202E',
  '\u0000',
  'é',
  '__proto__',
  '\\t',
  '\\n',
  '\\u000b',
  '\\u0062',
  '**',
  '_',
  '![x](y)',
  '<b>',
  '[x](https://example.com)',
  '"term": "x", ',
  '"suggestions": [], ',
];

/** `STORE`, changed at random from `seed`: pieces put in, characters taken out. */
function changed(seed: number): string | Uint8Array {
  const next = random(seed);
  let text = STORE;
  for (let i = 0; i < 1 + next() * 6; i++) {
    const at = Math.floor(next() * text.length);
    const piece = next() < 0.5 ? STORE_PIECES[Math.floor(next() * STORE_PIECES.length)]! : '';
    text = text.slice(0, at) + piece + text.slice(at + (next() < 0.5 ? 1 : 0));
  }
  if (next() < 0.8) return text;
  const bytes = new TextEncoder().encode(text);
  bytes[Math.floor(next() * bytes.length)] = Math.floor(next() * 256);
  return bytes;
}

/** Everything wrong with `read`, a read of any input. */
function wrongStore(read: StoreRead): string[] {
  if (!read.ok) {
    const { code, message, at } = read.problem;
    const said = `${message}${at ?? ''}`;
    return code === 'unreadable' || message === '' || /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(said)
      ? [`${code}: ${said}`]
      : [];
  }
  const found: string[] = [];
  for (const [key, term] of read.store.terms) {
    if (term.key !== key) found.push(`the key ${key}`);
    if (![term.term, ...term.aliases].every(isPlain)) found.push(`the term ${key}`);
    if (!definitionsOf(term).every(isDefinition)) found.push(`the definitions of ${key}`);
  }
  for (const [pr, held] of read.store.waiting) {
    if (held.size === 0) found.push(`the terms waiting for ${pr}`);
    for (const [key, term] of held) {
      if (term.key !== key) found.push(`the key ${key}, waiting for ${pr}`);
      if (![term.term, ...term.aliases].every(isPlain)) found.push(`the term ${key}, waiting`);
      if (!isDefinition(term.definition)) found.push(`the definition of ${key}, waiting`);
    }
  }
  return found;
}

/** Every definition `term` holds: its own, its earlier ones and those suggested. */
function definitionsOf(term: StoreTerm): string[] {
  return [term.definition, ...term.changes, ...term.suggestions].map((each) =>
    typeof each === 'string' ? each : each.definition,
  );
}

test('300 random changes to a store never throw, and read only what the store allows', () => {
  let read = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const input = changed(seed);
    const result = parseStore(input);
    expect(wrongStore(result), `store ${seed}`).toEqual([]);
    if (result.ok) read += 1;
  }
  expect(parseStore(STORE).ok).toBe(true);
  // Some changes leave a store that reads, as a change inside a definition does.
  expect(read).toBeGreaterThan(0);
  expect(read).toBeLessThan(300);
});
