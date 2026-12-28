import { describe, expect, it } from 'vitest';

import { isSvg, redraw, SVG_LIMITS, type SvgLimits } from './write.ts';

const bytes = (text: string) => new Uint8Array(Buffer.from(text));
/** An SVG file of `inside`. */
const svg = (inside: string, more = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:h="http://www.w3.org/1999/xhtml"${more}>${inside}</svg>`;
const RECT = '<rect width="9" height="9"/>';
const PNG = 'data:image/png;base64,iVBORw0KGgoA';
/** `text` as an address that holds it. */
const held = (text: string) => `data:image/svg+xml;base64,${Buffer.from(text).toString('base64')}`;
/** An image of `text`, a file, 9 by 9 unless `more` says. */
const image = (text: string, more = 'width="9" height="9"') =>
  `<image ${more} href="${held(text)}"/>`;

const GIF = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';

/** An image of pixels, of 100 by 100, unless it's in words. */
function pixels(inside: Uint8Array) {
  const kind = { 0x89: 'png', 0x47: 'gif' }[inside[0] ?? 0];
  return kind === undefined ? 'something else' : { contentType: `image/${kind}`, count: 10_000 };
}

const VALUE = String.raw`(?:url\(#a\d+\)|[a-zA-Z]+\([\w ,.%-]*\)|'[\w .-]+'|[\w ,.%#-])*`;
const TAG = new RegExp(`^</?[a-zA-Z]+(?: [\\w:-]+="${VALUE}")*/?>$`);
const RULES = new RegExp(
  `^(?:@media \\(prefers-color-scheme:(?:dark|light)\\)\\{(?:\\.t\\d+\\{(?:[a-z-]+:${VALUE};)+\\})+\\})+$`,
);
const HELD = / href="data:image\/(?:png|svg\+xml);base64,[\w+/=]*"/g;

/** Holds `written` to what Lo writes: its own tags, names and rules, and the words of a text. */
function check(written: string): void {
  const [, rules, rest = ''] = /^(?:<svg[^>]*><style>([^<]*)<\/style>)?(.*)$/s.exec(written)!;
  if (rules !== undefined) expect(rules).toMatch(RULES);
  const start = '<svg xmlns="http://www.w3.org/2000/svg"';
  for (const part of rest
    .replace(start, '<svg')
    .replaceAll(HELD, '')
    .match(/<[^<>]*>|[^<>]+/g) ?? []) {
    expect(part).toMatch(part.startsWith('<') ? TAG : /^(?:[^&]|&#(?:38|60|62);)*$/);
    expect(part).not.toMatch(/^<\/?style/);
  }
}

/** What Lo says of `text`, an SVG file: the file it writes, or why it writes none. */
function said(text: string, limits?: Partial<SvgLimits>): string {
  const made = redraw(bytes(text), pixels, { ...SVG_LIMITS, ...limits });
  if ('why' in made) return made.why;
  check(made.svg);
  return made.svg;
}

/** What Lo writes for a file of `inside`, without the file's own tags. */
const drawn = (inside: string) =>
  said(svg(inside)).replace(/^<svg xmlns="[^"]*"(?:\/>|>(.*)<\/svg>)$/, '$1');

/** The path Lo writes for `d`. */
const path = (d: string) => /d="([^"]*)"/.exec(drawn(`<path d="${d}"/>`))?.[1];

/** What Lo says of `inside` in a picture 100 a side, unless `more` says otherwise. */
const square = (inside: string, more = ' viewBox="0 0 100 100" width="4096"') =>
  said(svg(inside, more));

const many = (count: number, of: (at: number) => string) =>
  Array.from({ length: count }, (_, at) => of(at)).join('');
/** `part` over and over, `length` of it. */
const long = (part: string, length = 950_000) => part.repeat(Math.floor(length / part.length));

const MORE = 'draws more than Lo would';
const SLOW = 'takes too long to read';
const UNKNOWN = 'holds something Lo doesn’t draw';
const LOOK = 'has a look Lo doesn’t draw';
const STYLE = 'has a style Lo doesn’t read';
const BROKEN = 'isn’t well formed';
const LINES = 'draws lines along letters';

describe('an SVG file', () => {
  it('is known by its start, whatever its host said it is', () => {
    const doctype = '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/svg11.dtd">';
    const start = `﻿<?xml version="1.0" encoding="UTF-8"?>\n<!-- by > hand -->\n${doctype}\n`;
    for (const text of [svg(RECT), start + svg(RECT), `<v:svg xmlns:v="x"><v:rect/></v:svg>`]) {
      expect([isSvg(bytes(text)), said(text)]).toEqual([true, expect.stringContaining('<rect')]);
    }
    for (const text of ['', '<!doctype html><title>x</title>', 'GIF89a <svg>', '<svgs/>']) {
      expect(isSvg(bytes(text))).toBe(false);
    }
    // A page may hold one, and isn't one.
    expect(said('<html><svg/></html>')).toBe('isn’t an SVG');
  });

  it('is written anew, its style worked out and what it names by Lo’s own names', () => {
    const badge = `<title>build: passing</title><filter id="blur"><feGaussianBlur stdDeviation="16"/></filter>
      <linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1"/></linearGradient>
      <clipPath id="r"><rect width="88" height="20" rx="3" fill="#fff"/></clipPath>
      <g clip-path="url(#r)" aria-hidden="true"><path fill="url(#s)" d="M0,0h30v20H0z"/></g>
      <text x="195" textLength="270" transform="scale(.1)" filter="url(#blur)">a  &amp; <tspan dy="1.2em">b</tspan></text>`;
    expect(said(svg(badge, ' width="88pt" height="20" viewBox="0 0 88 20" role="img"'))).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" width="117.33333333333333" height="20" viewBox="0 0 88 20">' +
        '<g clip-path="url(#a0)"><path fill="url(#a1)" d="M0 0h30v20H0z"/></g>' +
        '<text x="195" textLength="270" transform="scale(0.1)" filter="url(#a2)">a &#38; <tspan dy="1.2em">b</tspan></text>' +
        '<clipPath id="a0"><rect width="88" height="20" rx="3" fill="#fff"/></clipPath>' +
        '<linearGradient id="a1" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity="0.1"/><stop offset="1"/></linearGradient>' +
        '<filter id="a2"><feGaussianBlur stdDeviation="16"/></filter></svg>',
    );
  });

  it('has each rule of its style sheets where it counts, as a browser does', () => {
    const css = `
      /* rect{fill:pink} */ #i { fill: blue } .b { fill: green; stroke-width: 2PX }
      .a, rect:hover { fill: red; fill: nonsense(1); FONT-WEIGHT: bold } rect { fill: gray; opacity: 50% }
      * { stroke: white } @font-face { font-family: x; src: url(data:font/woff2;base64,AA) }
      @import url("https://example.com/a.css"); @media (prefers-color-scheme: light) { .a { fill: #fff } }`;
    const looks = (more: string) =>
      /<rect ([^>]*)\/>/.exec(drawn(`<style><![CDATA[${css}]]></style><rect ${more}/>`))?.[1];
    expect(looks('fill="lime"')).toBe('fill="gray" stroke="white" opacity="0.5"');
    expect(looks('class="a  b"')).toBe(
      'stroke="white" fill="red" opacity="0.5" stroke-width="2" font-weight="bold" class="t1"',
    );
    expect(looks('class="b" id="i"')).toContain('fill="blue"');
    expect(looks('class="b" id="i" style="fill:rgba(1, 2, 3, .5) !important; -x-y: z"')).toContain(
      'fill="rgba(1, 2, 3, .5)"',
    );
    // What it says of itself is for both themes, and so is a rule after the theme's.
    expect(looks('class="a" style="fill:#000"')).not.toContain('class');
  });

  it('keeps a theme’s colors in a style of Lo’s own, which nothing in the file gets out of', () => {
    const themed = (value: string) =>
      drawn(`<style>@media(prefers-color-scheme:dark){.x{fill:${value}}}</style><rect class="x"/>`);
    expect(themed('#0f0')).toBe(
      '<style>@media (prefers-color-scheme:dark){.t1{fill:#0f0;}}</style><rect class="t1"/>',
    );
    for (const value of [
      'red;}*{fill:url(https://example.com/a)',
      'red&lt;/style>&lt;script>1&lt;/script>',
      'red}&lt;/style&gt;&lt;rect/&gt;',
      'url(#a0);background:url(https://example.com)',
      'rgb(0,0,0));color:red',
      'rgb(0;}*{x:1)',
      '#fff/**/;content:"}"',
      'red‮',
    ]) {
      // Refused, or the color alone: `drawn` checks all that's written.
      const written = themed(value);
      expect(written).not.toMatch(/example|script|content|‮|\*/);
    }
    // So with every other word of a file's own: `said` holds what's written to Lo's own tags.
    const words = `"&gt;&lt;script&gt;alert(1)&lt;/script&gt;&quot; onload=&quot;x`;
    for (const name of ['id', 'class', 'fill', 'font-family', 'transform', 'width', 'x', 'style']) {
      drawn(`<g ${name}='${words.replaceAll("'", '')}'><rect ${name}='${words}'/></g>`);
    }
    expect(drawn(`<text>${words.replaceAll('"', '')}\u{1F600}</text>`)).toContain('&#60;script');
    expect(
      themed('red').length + said(svg('', ' data-x="1" onload="x" width="1" height="2"')).length,
    ).toBeGreaterThan(0);
  });

  it('may change nothing but its colors with the theme', () => {
    const css = '<style>@media(prefers-color-scheme:dark){g{stroke-width:9}}</style><g/>';
    expect(drawn(css)).toContain('changes more than its colors');
  });

  it('has each `use` written out, and hands on what it’s in', () => {
    expect(
      drawn(`<defs><g id="i" fill="none"><path d="M1 1"/></g></defs><use xlink:href="#i" x="4" fill="red"/>
        <use href="#i" transform="scale(2)"/><use href="b.svg#i"/><use href="#none"/><use href="#i" x="9%"/>`),
    ).toBe(UNKNOWN);
    expect(
      drawn(
        '<defs><path id="i" d="M1 1"/></defs><use xlink:href="#i" x="4" fill="red"/><use href="#i"/>',
      ),
    ).toBe('<g fill="red" transform="translate(4 0)"><path d="M1 1"/></g><g><path d="M1 1"/></g>');
    // A clip holds a shape alone, and a mask takes what's handed on where it is, not where it's used.
    const inside = `<path id="p" d="M2 2" transform="scale(3)" clip-rule="nonzero"/><g fill="none" clip-rule="evenodd">
      <clipPath id="c"><use href="#p" x="5"/></clipPath><mask id="m"><rect x="1"/></mask></g>
      <g fill="red"><circle clip-path="url(#c)" mask="url( '#m' )"/></g>`;
    expect(drawn(inside)).toContain(
      '<clipPath id="a0" fill="none" clip-rule="evenodd"><path transform="translate(5 0)scale(3)" d="M2 2" clip-rule="nonzero"/></clipPath><mask id="a1" fill="none" clip-rule="evenodd"><rect x="1"/></mask>',
    );
  });

  it('has a gradient with what it takes from another, and a pattern of one image', () => {
    const inside = `<linearGradient id="a" xlink:href="#b" x1="1"/><radialGradient id="b" x1="2" r="3" href="#a"><stop offset=".5"/></radialGradient>
      <pattern id="p" width="1" height="1"><use href="#i"/></pattern><defs><image id="i" width="2" height="2" xlink:href="${PNG}"/></defs>
      <rect fill="url(#a) red" stroke="url(#p)"/><rect fill="url(#gone) red" stroke="url(#gone)"/>`;
    expect(drawn(inside)).toBe(
      `<rect fill="url(#a0)" stroke="url(#a1)"/><rect fill="red" stroke="none"/><linearGradient id="a0" x1="1" r="3"><stop offset="0.5"/></linearGradient>` +
        `<pattern id="a1" width="1" height="1"><g><image width="2" height="2" href="${PNG}"/></g></pattern>`,
    );
  });

  it('holds images of its own, one of them an SVG drawn anew too, and none from elsewhere', () => {
    const inner = svg('<script>x</script><rect/>');
    const inside = `${image(inner)}<image href="https://example.com/a.png"/><image/>`;
    const { 1: written = '' } =
      /^<image width="9" height="9" href="data:image\/svg\+xml;base64,([^"]*)"\/>$/.exec(
        drawn(inside),
      )!;
    expect(Buffer.from(written, 'base64').toString()).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>',
    );
    // Only where it's plain how large it is, and nothing draws it over and over.
    const pattern = `<pattern id="p">${image(inner)}</pattern><g fill="url(#p)"/>`;
    for (const none of [
      image(svg(image(inner))),
      image(inner, 'width="9"'),
      image(inner, 'width="9" height="9%"'),
      image(inner, 'width="9" height="9" preserveAspectRatio="xMidYMid slice"'),
      pattern,
    ]) {
      expect(drawn(none)).toBe('holds an SVG where Lo draws none');
    }
    expect(drawn('<image href="data:image/svg+xml,%3Chtml/%3E"/>')).toBe('holds something else');
    expect(drawn('<image width="1" height="1" href="data:image/svg+xml,%3Csvg/%3E"/>')).toContain(
      'data:image/svg+xml',
    );
    expect(drawn(`<image href="data:,%"/>`)).toBe('holds an image that can’t be read');
    // A browser would draw all of it again for each frame of one.
    const frames = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG…acTL')]).toString('base64');
    for (const moving of [GIF, `data:image/png;base64,${frames}`]) {
      expect(drawn(`<image href="${moving}"/>`)).toBe('holds an image that may move');
    }
  });

  it('is drawn on the color its root says, which is no other element’s', () => {
    const rooted = said(svg('', ' style="background-color:#fff" viewBox="-1 -2 30 40"'));
    expect(rooted).toContain('><rect x="-1" y="-2" width="30" height="40" fill="#fff"/></svg>');
    expect(drawn('<g style="background:#fff"/>')).toBe('<g/>');
    // A share of what's around it is no size, and a browser makes up its own.
    expect(said(svg('', ' width="100%" height="9"'))).not.toContain('width');
  });

  it('has a path up to what can’t be read in it, however tightly it’s written', () => {
    expect(path('M.5.5-1e1,2 3 4zm1 1 2 2a1 1 0 01.5.5 1 1 0 1 0 3 3')).toBe(
      'M0.5 0.5L-10 2L3 4zm1 1l2 2a1 1 0 0 1 0.5 0.5a1 1 0 1 0 3 3',
    );
    expect(path('M0 0L1 1 2 x 3 3')).toBe('M0 0L1 1');
    expect(path('M0 0z 1 1')).toBe('M0 0z');
    expect([path('L1 1'), path(''), path('M1')]).toEqual(['', '', '']);
    expect(path(`M0 0L1${'0'.repeat(9)} 1`)).toBe('M0 0');
  });

  it.each([
    ['HTML', '<foreignObject><p>x</p></foreignObject>', 'holds HTML'],
    ['a link to a style', '<link/>', UNKNOWN],
    ['what moves', '<g><animate attributeName="x"/></g>', UNKNOWN],
    ['a shape that moves', '<rect><title>x</title><animate/></rect>', UNKNOWN],
    ['a style that moves', '<rect style="animation:a 1s"/>', LOOK],
    ['a rule that moves', '<style>@keyframes a{to{fill:red}}</style>', STYLE],
    ['a line with a length of its own', '<circle pathLength="100"/>', LOOK],
    ['a transform in a style', '<g style="transform:scale(2)"/>', LOOK],
    ['a font in short', '<text style="font:9px x"/>', LOOK],
    ['a variable', '<style>*{--a:1;fill:var(--a)}</style>', LOOK],
    ['a style in escapes', '<style>*{mask:\\75rl(#m)}</style>', LOOK],
    ['a symbol', '<symbol id="a"/><use href="#a"/>', UNKNOWN],
    ['a marker', '<marker id="a"/><path marker-end="url(#a)"/>', UNKNOWN],
    ['text along a path', '<text><textPath href="#a">x</textPath></text>', UNKNOWN],
    [
      'text in a clip',
      '<clipPath id="a"><text>x</text></clipPath><g clip-path="url(#a)"/>',
      UNKNOWN,
    ],
    ['a pattern of shapes', '<pattern id="a"><rect/></pattern><g fill="url(#a)"/>', UNKNOWN],
    ['a pattern of two', `<pattern id="a"><image/><image/></pattern><g fill="url(#a)"/>`, UNKNOWN],
    [
      'a mask on what’s in a mask',
      '<mask id="a"/><mask id="b"><g mask="url(#a)"/></mask><g mask="url(#b)"/>',
      'names more than Lo draws',
    ],
    [
      'a blur that reaches further',
      '<filter id="a" width="9"><feGaussianBlur/></filter><g filter="url(#a)"/>',
      UNKNOWN,
    ],
    ['a rule for what’s in something', '<style>g rect{fill:red}</style>', STYLE],
    ['a rule in a rule', '<style>g{rect{fill:red}}</style>', STYLE],
    ['a rule for a size', '<style>@media(width>9px){g{fill:red}}</style>', STYLE],
    ['a rule never closed', '<style>g{fill:red</style>', STYLE],
    ['too deep a nest', `${'<g>'.repeat(65)}${'</g>'.repeat(65)}`, 'nests more than 64 deep'],
    ['an entity', '&x;', BROKEN],
    ['a character XML can’t hold', '&#0;', BROKEN],
    ['an unclosed element', '<g>', BROKEN],
    ['an attribute without quotes', '<g id=a/>', BROKEN],
  ])('isn’t shown with %s', (_what, inside, why) => {
    expect(drawn(inside)).toBe(why);
  });
});

/** Twelve of something, each drawing ten of the one before: by itself a window never ends one. */
const row = (define: (at: number, inside: string) => string, draw: (at: number) => string) =>
  many(12, (at) => define(at, at === 0 ? RECT : draw(at - 1).repeat(10))) + draw(11);
const groups = (id: (at: number) => string, href: (at: number) => string) =>
  row(
    (at, inside) => `<g id="${id(at)}">${inside}</g>`,
    (at) => `<use href="#${href(at)}"/>`,
  );
const masks = (mask: (at: number) => string) =>
  row(
    (at, inside) => `<mask id="c${at}">${inside}</mask>`,
    (at) => `<rect width="99" height="99" ${mask(at)}/>`,
  );
const markers = (id: (at: number) => string, url: (at: number) => string) =>
  row(
    (at, inside) => `<marker id="${id(at)}">${inside}</marker>`,
    (at) => `<line x2="9" marker-start="${url(at)}" marker-end="${url(at)}"/>`,
  );
const uses = (count: number) => '<use href="#p"/>'.repeat(count);
const nested = (deep: number, selector: string): string =>
  deep === 0 ? 'fill:red' : `${selector}{${nested(deep - 1, selector)}}`;
const TWO = 'names more than Lo draws';

describe('a file that would hang a window', () => {
  it.each([
    [
      'ten of ten',
      groups(
        (at) => `c${at}`,
        (at) => `c${at}`,
      ),
      MORE,
    ],
    ['itself', '<g id="a"><use href="#a"/></g>', 'nests more than 64 deep'],
    ['twice itself', '<g id="a"><use href="#a"/><use href="#a"/></g>', 'nests more than 64 deep'],
    ['a mask in itself', '<mask id="a"><rect mask="url(#a)"/></mask><g mask="url(#a)"/>', TWO],
    ['masks', masks((at) => `mask="url(#c${at})"`), TWO],
    ['masks beside another word', masks((at) => `style="marker:none;mask:url(#c${at})"`), TWO],
    ['clips', masks((at) => `clip-path="url(#c${at})"`).replaceAll('mask', 'clipPath'), UNKNOWN],
    [
      'a clip of two shapes, however few their points',
      `<clipPath id="a"><path d="M0 0L9 9"/><path d="M0 9L9 0"/></clipPath><g clip-path="url(#a)"/>`,
      UNKNOWN,
    ],
    [
      'a clip on what’s in a clip',
      '<clipPath id="a"/><clipPath id="b"><rect clip-path="url(#a)"/></clipPath><g clip-path="url(#b)"/>',
      TWO,
    ],
    [
      'a mask as large as what it’s for',
      '<mask id="a" maskContentUnits="objectBoundingBox"/><g mask="url(#a)"/>',
      UNKNOWN,
    ],
    [
      'markers',
      markers(
        (at) => `c${at}`,
        (at) => `url(#c${at})`,
      ),
      UNKNOWN,
    ],
    ['dashes of nothing', `<path stroke="red" stroke-dasharray=".001" d="M0 0H999"/>`, MORE],
    [
      'many dashes in one',
      `<path stroke="red" stroke-dasharray="${'0 '.repeat(15)}.5" d="M0 0H999"/>`,
      MORE,
    ],
    ['dashes handed on', `<g stroke-dasharray=".001"><circle r="99"/></g>`, MORE],
    ['a path in a style', `<path style="d:path('M0 0${long('L9 9L0 5', 9_000)}')"/>`, LOOK],
    ['numbers without spaces', `<path id="p" d="M0 0L${long('.1.9.7.3')}"/>`, SLOW],
    ['one closed over and over', `<path stroke="red" d="M0 0L9 9${long('z', 20_000)}"/>`, MORE],
    ['a long path, used', `<path id="p" d="M0 0${long('L1 1', 9_000)}"/>${uses(50)}`, MORE],
    [
      'shadows',
      `<text style="text-shadow:${long('0 0 9px red,', 9_000)}0 0 1px red">a</text>`,
      '<text>a</text>',
    ],
    ['blurs', `<g style="filter:${long('blur(9px)', 9_000)}"/>`, '<g/>'],
    [
      'a wide blur',
      '<filter id="a"><feGaussianBlur stdDeviation="1 31"/></filter><g filter="url(#a)"/>',
      'blurs further than Lo draws',
    ],
    [
      'blurs of one',
      `<filter id="a"><feGaussianBlur/></filter>${'<g filter="url(#a)"/>'.repeat(5)}`,
      MORE,
    ],
    [
      'noise',
      '<filter id="a"><feTurbulence numOctaves="255"/></filter><g filter="url(#a)"/>',
      '<g/>',
    ],
    ['blurs of all', `<style>*{filter:blur(40px)}</style><g/>`, '<g/>'],
    ['grounds', `<g style="background:${long('linear-gradient(red,#0000),', 9_000)}red"/>`, '<g/>'],
    ['transforms', `<g transform="${long('scale(1)')}"/>`, '<g/>'],
    ['places of letters', `<text x="${long('1 ')}">a</text>`, SLOW],
    ['letters', `<text>${long('word ', 9_000)}</text>`, MORE],
    ['a line along a letter', `<g stroke="red" stroke-width="999"><text>a</text></g>`, LINES],
    [
      'a line along a letter in one theme',
      '<style>@media(prefers-color-scheme:dark){g{stroke:red}}</style><g><text>a</text></g>',
      LINES,
    ],
    ['letters nobody sees', `<text>${long('&#160;', 9_000)}</text>`, MORE],
    ['places of letters, used', `<text id="p" x="${long('1 ', 9_000)}">a</text>${uses(50)}`, MORE],
    ['fonts', many(200, (at) => `<text font-family="f${at}"/>`), MORE],
    ['see-through groups', `${'<g opacity=".9">'.repeat(20)}${'</g>'.repeat(20)}`.repeat(20), MORE],
    [
      'stops',
      `<linearGradient id="a">${'<stop/>'.repeat(3_000)}</linearGradient><g fill="url(#a)"/>`,
      MORE,
    ],
    ['shapes', RECT.repeat(2_100), MORE],
    ['words around comments, used', `<g id="p">${long('a<!---->', 90_000)}</g>${uses(50)}`, SLOW],
    ['rules that say nothing', `<style>${long('*{}', 9_000)}</style>${'<g/>'.repeat(50)}`, SLOW],
    [
      'an image’s address of nothing, used',
      `<image id="p" href="${' '.repeat(900_000)}"/>${uses(50)}`,
      SLOW,
    ],
    [
      'an image’s bytes of nothing, used',
      `<image id="p" href="${PNG}${'!'.repeat(900_000)}"/>${uses(50)}`,
      SLOW,
    ],
    ['many files', image(svg(RECT)).repeat(40), MORE],
    [
      'a page’s image',
      `<h:img src="${held(svg(RECT))}"/><h:video poster="${held(svg(RECT))}"/>`,
      '',
    ],
    ['rules in rules', `<style><![CDATA[${nested(14, '&&&&, g')}]]></style><g/>`, STYLE],
    ['a rule as deep', `<style>${long('x:is(')}</style>`, STYLE],
    ['a value as deep', `<rect style="width:${long('calc(', 9_000)}1px"/>`, '<rect/>'],
    ['words that double', `<style>*{--a:x;--b:var(--a)var(--a)}</style>`, LOOK],
    [
      'a name with a hash',
      groups(
        (at) => `c#${at}`,
        (at) => `c#${at}`,
      ),
      MORE,
    ],
    [
      'a name with a space',
      markers(
        (at) => `c ${at}`,
        (at) => `url('#c ${at}')`,
      ),
      UNKNOWN,
    ],
    [
      'a name in tabs',
      groups(
        (at) => `c&#9;${at}`,
        (at) => `c%20${at}`,
      ),
      `<g>${RECT}</g>${'<g/>'.repeat(11)}`,
    ],
  ])('is refused, or drawn without them: %s', (_what, inside, why) => {
    expect(drawn(inside)).toBe(why);
  });

  it('is refused for what’s around it', () => {
    const bomb = svg(
      groups(
        (at) => `c${at}`,
        (at) => `c${at}`,
      ),
    );
    expect(said(`<!DOCTYPE svg SYSTEM "a><svg/>">${bomb}`)).toBe(MORE);
    expect(said(`<!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa">]>${svg('&a;')}`)).toBe(BROKEN);
    // A style sheet is only one in the file: `read` leaves the rest, and no window gets it.
    const styled = `<?xml-stylesheet href="data:text/css,*{mask:url(#m)}"?>`;
    expect(said(`${styled}${svg(RECT)}${styled}`)).toBe(said(svg(RECT)));
    expect(said(svg('x'.repeat(SVG_LIMITS.bytes)))).toBe(`is more than ${SVG_LIMITS.bytes} bytes`);
    expect(said(svg('', ' width="4096" height="4097"'))).toBe('is more than 4096 pixels a side');
    const odd = redraw(new Uint8Array([0x3c, 0x73, 0xff]), pixels);
    expect(odd).toEqual({ why: 'isn’t UTF-8' });
  });

  it('reaches no further than a hundred pictures, however it’s made larger', () => {
    const line = '<circle r="60" stroke="red"/>';
    const FAR = 'reaches further than Lo draws';
    for (const [near, far] of [
      ['<circle r="9999"/>', '<circle r="10001"/>'],
      [`<g transform="scale(160)">${line}</g>`, `<g transform="scale(170)">${line}</g>`],
      [
        `<g transform="scale(9 .1)">${line}</g>`,
        `<g transform="rotate(9)scale(.1 170)">${line}</g>`,
      ],
      [`<g transform="skewX(80)">${line}</g>`, `<g transform="skewY(-89.9)">${line}</g>`],
      [
        `<g transform="matrix(0 160 -160 0 9 9)">${line}</g>`,
        `<g transform="matrix(0 170 -170 0 9 9)">${line}</g>`,
      ],
      [
        `<g transform="scale(13)"><circle r="60" transform="scale(12)"/></g>`,
        `<g transform="scale(13)"><circle r="60" transform="scale(13)"/></g>`,
      ],
      [
        `<g stroke-width="99" transform="scale(99)"><circle r="1"/></g>`,
        `<g stroke-width="999"><circle r="1" transform="scale(11)"/></g>`,
      ],
      [
        `<svg width="100" height="50" viewBox="0 0 1 1">${line}</svg>`,
        `<svg width="100" height="50" viewBox="0 0 .1 .1">${line}</svg>`,
      ],
      [
        `<g id="p">${line}</g><use href="#p" transform="scale(160)"/>`,
        `<g id="p">${line}</g><use href="#p" transform="scale(170)"/>`,
      ],
      [
        `<mask id="m">${line}</mask><g mask="url(#m)"/><g transform="scale(160)" mask="url(#m)"/>`,
        `<mask id="m">${line}</mask><g mask="url(#m)"/><g transform="scale(170)" mask="url(#m)"/>`,
      ],
      [
        `<clipPath id="m"><use href="#p" transform="scale(160)"/></clipPath><g clip-path="url(#m)"><circle id="p" r="60"/></g>`,
        `<clipPath id="m"><use href="#p" transform="scale(170)"/></clipPath><g clip-path="url(#m)"><circle id="p" r="60"/></g>`,
      ],
      // A curve bends away from what the one before it bent to, and an arc too thin to reach its end
      // is made larger.
      [
        `<circle/><path d="M0 0Q99 0 0 0${'T99 0T0 0'.repeat(20)}"/>`,
        `<circle/><path d="M0 0Q99 0 0 0${'T99 0T0 0'.repeat(30)}"/>`,
      ],
      ['<circle/><path d="M0 0S3300 0 9 9"/>', '<circle/><path d="M0 0S3400 0 9 9"/>'],
      ['<circle/><path d="M0 0A9 9 0 0 0 99 0"/>', '<circle/><path d="M0 0A.1 9 0 0 0 99 0"/>'],
      // Shares are of what they're drawn in.
      [
        `<circle r="99%"/><g transform="scale(99)"><circle r="99%"/></g>`,
        `<circle r="99%"/><g transform="scale(102)"><circle r="99%"/></g>`,
      ],
      [
        `<mask id="m"><circle r="99%"/></mask><svg viewBox="0 0 10 10"><g transform="scale(9)" mask="url(#m)"/></svg>`,
        `<mask id="m"><circle r="99%"/></mask><svg viewBox="0 0 10 10"><g transform="scale(11)" mask="url(#m)"/></svg>`,
      ],
      // A line is a pixel wide, and a letter 16 tall, where nothing says.
      [
        `<g transform="scale(9999)"><circle r=".1"/></g>`,
        `<g transform="scale(10001)"><circle r=".1"/></g>`,
      ],
      [
        `<circle/><g transform="scale(620)"><text>a</text></g>`,
        `<circle/><g transform="scale(630)"><text>a</text></g>`,
      ],
      [
        `<circle/>${image(svg(line, ' viewBox="0 0 10 10"'), 'width="99" height="999"')}`,
        `<circle/>${image(svg(line, ' viewBox="0 0 10 10"'), 'width="99" height="1999"')}`,
      ],
    ] as const) {
      expect(square(near)).toContain('<circle');
      expect([far, square(far)]).toEqual([far, FAR]);
    }
    // It's told by the part it shows, whatever its size.
    expect(square(line, ' viewBox="0 0 1 1"')).toContain('<circle');
    expect(square(line, ' viewBox="0 0 .5 .5"')).toBe(FAR);
    expect(square(line, ' viewBox="0 0 100 .5" preserveAspectRatio="none"')).toBe(FAR);
    // Nor is it told by what a browser doesn't take, as a size of less than nothing.
    const less = ' width="-.001" height="-.001" viewBox="0 0 .5 .5"';
    expect(square(line, ' viewBox="0 0 100 0"')).toContain('<circle');
    expect(square(`<circle/><svg${less}>${line}</svg>`)).toBe(FAR);
    expect(drawn('<circle r="-9"/><rect width="-1%"/>')).toBe('<circle/><rect/>');
  });

  it('holds no more pixels, and no more bytes of images however often one’s used, than Lo shows', () => {
    const png = `<image id="p" href="${PNG}${'A'.repeat(600)}"/>`;
    expect(said(svg(png.repeat(3)), { pixels: 30_000 })).toContain('<image');
    expect(said(svg(png.repeat(3)), { pixels: 20_000 })).toBe('holds more pixels than Lo shows');
    expect(said(svg(png + uses(3)), { bytes: 1_000 })).toContain('<image');
    expect(said(svg(png + uses(5)), { bytes: 1_000 })).toBe('holds more images than Lo shows');
  });

  it('is read in a moment, however it’s written', () => {
    // One whose reading took the square of its length would run into this test's time limit.
    const texts = [
      svg(long('<!---->')),
      svg(long('&amp;')),
      svg(long('<')),
      svg(long('</')),
      svg(long('<g/>')),
      svg(long('<g>')),
      `<svg a="${long('&')}"/>`,
      `<svg ${long(' ')}`,
      `<svg ${long('a:')}="b"/>`,
      `<svg ${many(110_000, (at) => `${at.toString(36)}="" `)}/>`,
      long('<?x?>'),
      long('<!DOCTYPE '),
      `<!DOCTYPE ${long('a')}`,
      `<!DOCTYPE ${long('"')}`,
      svg(`<style>${long('/*')}</style>`),
      svg(`<style>${long('a,')}a{fill:red}</style>`),
      svg(`<style>${long('a{}')}</style>`),
      svg(`<style>*{${long('fill:red;')}}</style>`),
      svg(`<style>*{fill:!${long(' ')}x}</style>`),
      svg(`<style>@media (${long(' ')}{}</style>`),
      svg(`<style>${long('*{fill:red}', 500_000)}</style>${long('<g/>', 400_000)}`),
      svg(
        `<g class="${many(150_000, (at) => `${at.toString(36)} `)}"/><style>.a{fill:red}</style>`,
      ),
      svg(
        `${'<linearGradient id="a"/>'.repeat(3_900)}<style>x{fill:url(${'#a'.repeat(450_000)})}</style>`,
      ),
      svg(
        many(
          3_000,
          (at) => `<linearGradient id="g${at}" href="#g${at + 1}"/><g fill="url(#g${at})"/>`,
        ),
      ),
      svg(
        `${'<g fill="red">'.repeat(60)}${many(900, (at) => `<mask id="m${at}"/><g mask="url(#m${at})"/>`)}${'</g>'.repeat(60)}`,
      ),
      svg(`<g fill="${long('url(')}"/>`),
      svg(`<g fill="url(${long(' ')}"/>`),
      svg(`<g fill="${long('rgb(')}"/>`),
      svg(`<g font-family="${long('a,')}"/>`),
      svg(`<g transform="scale${long(' ')}"/>`),
      svg(`<svg preserveAspectRatio="xMidYMid${long(' ')}x"/>`),
      svg(`<path d="${long(' ')}"/><path d="M0 0${long(' ')}x"/>`),
      svg(`<image href="data:${long(',')}"/>`),
      svg(`<image href="data:image/png,${long('%41')}"/>`),
    ];
    expect(texts.map((text) => said(text))).toHaveLength(texts.length);
  });
});
