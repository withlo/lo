import { describe, expect, it } from 'vitest';

import { HEAVIEST } from './test/heaviest.ts';
import { isSvg, redraw, SVG_LIMITS, type SvgLimits } from './write.ts';

const bytes = (text: string) => new Uint8Array(Buffer.from(text));
/** An SVG file of `inside`, 100 by 100 unless `more` says. */
const svg = (inside: string, more = ' width="100" height="100"') =>
  `<svg xmlns="http://www.w3.org/2000/svg"${more}>${inside}</svg>`;
const PNG = 'data:image/png;base64,iVBORw0KGgoA';
const GIF = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
/** `text` as an address that holds it. */
const held = (text: string) => `data:image/svg+xml;base64,${Buffer.from(text).toString('base64')}`;
/** An image of `text`, a file, 9 by 9 unless `more` says. */
const image = (text: string, more = 'width="9" height="9"') =>
  `<image ${more} href="${held(text)}"/>`;

/** What shields.io gives for "build: passing" in its default style, and in another. */
const FLAT =
  '<svg xmlns="http://www.w3.org/2000/svg" width="88" height="20" role="img" aria-label="build: passing"><title>build: passing</title><filter id="blur"><feGaussianBlur stdDeviation="16"/></filter><linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient><clipPath id="r"><rect width="88" height="20" rx="3"/></clipPath><g clip-path="url(#r)"><rect width="37" height="20" fill="#555"/><rect x="37" width="51" height="20" fill="#4b0"/><rect width="88" height="20" fill="url(#s)"/></g><g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="110"><g transform="scale(.1)"><g aria-hidden="true" fill="#010101"><text x="195" y="150" fill-opacity=".8" filter="url(#blur)" textLength="270">build</text><text x="195" y="150" fill-opacity=".3" textLength="270">build</text></g><text x="195" y="140" textLength="270">build</text></g><g transform="scale(.1)"><g aria-hidden="true" fill="#010101"><text x="615" y="150" fill-opacity=".8" filter="url(#blur)" textLength="410">passing</text><text x="615" y="150" fill-opacity=".3" textLength="410">passing</text></g><text x="615" y="140" textLength="410">passing</text></g></g></svg>';
const PLASTIC =
  '<svg xmlns="http://www.w3.org/2000/svg" width="88" height="18" role="img" aria-label="build: passing"><title>build: passing</title><filter id="blur"><feGaussianBlur stdDeviation="16"/></filter><linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#fff" stop-opacity=".7"/><stop offset=".1" stop-color="#aaa" stop-opacity=".1"/><stop offset=".9" stop-color="#000" stop-opacity=".3"/><stop offset="1" stop-color="#000" stop-opacity=".5"/></linearGradient><clipPath id="r"><rect width="88" height="18" rx="4"/></clipPath><g clip-path="url(#r)"><rect width="37" height="18" fill="#555"/><rect x="37" width="51" height="18" fill="#4b0"/><rect width="88" height="18" fill="url(#s)"/></g><g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="110"><g transform="scale(.1)"><g aria-hidden="true" fill="#010101"><text x="195" y="140" fill-opacity=".8" filter="url(#blur)" textLength="270">build</text><text x="195" y="140" fill-opacity=".3" textLength="270">build</text></g><text x="195" y="130" textLength="270">build</text></g><g transform="scale(.1)"><g aria-hidden="true" fill="#010101"><text x="615" y="140" fill-opacity=".8" filter="url(#blur)" textLength="410">passing</text><text x="615" y="140" fill-opacity=".3" textLength="410">passing</text></g><text x="615" y="130" textLength="410">passing</text></g></g></svg>';

/** A word of the first, as Lo writes it: its shadow, which is a pixel lower, and itself. */
const word = (place: string, text: string) =>
  `<g transform="scale(0.1)"><g fill="#010101"><text fill-opacity="0.3" ${place.replace('140', '150')}>${text}</text></g>` +
  `<text ${place}>${text}</text></g>`;

/** An image of pixels, of 100 by 100, unless it's in words. */
function pixels(inside: Uint8Array) {
  const kind = { 0x89: 'png', 0x47: 'gif' }[inside[0] ?? 0];
  return kind === undefined ? 'something else' : { contentType: `image/${kind}`, count: 10_000 };
}

const VALUE = String.raw`(?:url\(#a\d+\)|[a-zA-Z]+\([\w ./-]*\)|'[\w .-]+'|[\w ,.%#-])*`;
const TAG = new RegExp(`^</?[a-zA-Z]+(?: [\\w:-]+="${VALUE}")*/?>$`);
const HELD = / href="data:image\/(?:png|svg\+xml);base64,[\w+/=]*"/g;

/** Holds `written` to what Lo writes: its own tags and names, and the words of a text. */
function check(written: string): void {
  const start = '<svg xmlns="http://www.w3.org/2000/svg"';
  const parts = written.replace(start, '<svg').replaceAll(HELD, '');
  for (const part of parts.match(/<[^<>]*>|[^<>]+/g) ?? []) {
    expect(part).toMatch(part.startsWith('<') ? TAG : /^(?:[^&]|&#(?:38|60|62);)*$/);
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
  said(svg(inside)).replace(/^<svg [^>]*(?:\/>|>(.*)<\/svg>)$/, '$1');

const many = (count: number, of: (at: number) => string) =>
  Array.from({ length: count }, (_, at) => of(at)).join('');
/** `part` over and over, `length` of it. */
const long = (part: string, length = 950_000) => part.repeat(Math.floor(length / part.length));

const MORE = 'draws more than Lo would';
const FAR = 'reaches further than Lo draws';
const SLOW = 'takes too long to read';
const BROKEN = 'isn’t well formed';
const STYLE = 'has a style sheet';
const says = (name: string) => `says “${name}” as Lo doesn’t read it`;
const holds = (name: string) => `holds “${name}”`;

describe('an SVG file', () => {
  it('is known by its start, whatever its host said it is', () => {
    const doctype = '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/svg11.dtd">';
    const start = `﻿<?xml version="1.0" encoding="UTF-8"?>\n<!-- by > hand -->\n${doctype}\n`;
    for (const text of [svg('<rect/>'), start + svg('<rect/>')]) {
      expect([isSvg(bytes(text)), said(text)]).toEqual([true, expect.stringContaining('<rect')]);
    }
    for (const text of ['', '<!doctype html><title>x</title>', 'GIF89a <svg>', '<svgs/>']) {
      expect(isSvg(bytes(text))).toBe(false);
    }
    // A page may hold one, and isn't one. Without its namespace, a browser doesn't draw one either.
    for (const text of ['<html><svg/></html>', '<svg/>']) {
      expect(said(text)).toBe('isn’t an SVG');
    }
  });

  it('is written anew, what it names by Lo’s own names', () => {
    expect(said(FLAT)).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" width="88" height="20" viewBox="0 0 88 20">' +
        '<g clip-path="url(#a0)"><rect fill="#555" width="37" height="20"/>' +
        '<rect fill="#4b0" x="37" width="51" height="20"/>' +
        '<rect fill="url(#a1)" width="88" height="20"/></g>' +
        `<g fill="#fff" text-anchor="middle" font-family="'Verdana', 'Geneva', 'DejaVu Sans', sans-serif" text-rendering="geometricPrecision" font-size="110">` +
        word('x="195" y="140" textLength="270"', 'build') +
        `${word('x="615" y="140" textLength="410"', 'passing')}</g>` +
        '<clipPath id="a0"><rect width="88" height="20" rx="3"/></clipPath>' +
        '<linearGradient id="a1" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity="0.1"/>' +
        '<stop offset="1" stop-opacity="0.1"/></linearGradient></svg>',
    );
  });

  it('may have a mask that’s a rectangle, and words that show through, as Dependabot’s', () => {
    const inside = `<mask id="m"><rect width="99" height="20" rx="3" fill="#fff"/></mask>
      <g mask="url(#m)"><path d="M0 0h99v20H0z"/></g>
      <g fill-opacity=".5"><text opacity=".5">a <tspan fill-opacity=".8">b</tspan></text></g>`;
    expect(drawn(inside)).toBe(
      '<g clip-path="url(#a0)"><path d="M0 0h99v20H0z"/></g>' +
        '<g fill-opacity="0.5"><text fill-opacity="0.25">a <tspan fill-opacity="0.4">b</tspan></text></g>' +
        '<clipPath id="a0"><rect width="99" height="20" rx="3"/></clipPath>',
    );
  });

  it('may say its look in a style, which counts for more', () => {
    expect(drawn('<g fill="red" style="fill: rgba(1, 2, 3, .5);"/>')).toBe(
      '<g fill="rgb(1 2 3 / .5)"/>',
    );
    // A length there needs its unit.
    expect(drawn('<g style="font-size:12px;letter-spacing:0"/>')).toContain('font-size="12"');
    expect(drawn('<g style="font-size:12"/>')).toBe(says('font-size'));
  });

  it('says how large it is, or leaves that to where it is', () => {
    const size = (more: string) => /^<svg xmlns="[^"]*"(.*)\/>$/.exec(said(svg('', more)))?.[1];
    expect(size(' width="75pt" height="20" viewBox="-1 0 100 20"')).toBe(
      ' width="100" height="20" viewBox="-1 0 100 20"',
    );
    expect(size(' viewBox="0,0,9,9" width="100%"')).toBe(' width="100%" viewBox="0 0 9 9"');
    for (const none of ['', ' width="9"', ' viewBox="0 0 0 9"', ' viewBox="0 0 9 9 9"']) {
      expect(said(svg('', none))).toBe(says('viewBox'));
    }
    expect(said(svg('', ' width="50%" viewBox="0 0 9 9"'))).toBe(says('width'));
    expect(said(svg('', ' width="4096" height="4097"'))).toBe('is more than 4096 pixels a side');
    // A shape made wider than it is would make its lines so, too.
    const wider = ' width="90" height="9" viewBox="0 0 9 9" preserveAspectRatio="none"';
    expect(said(svg('', wider))).toBe(says('preserveAspectRatio'));
  });

  it('has all its words as they are, and none of them anything else', () => {
    const words = `"&gt;&lt;script&gt;1&lt;/script&gt;&quot; onload=&quot;x`.replaceAll('"', '');
    expect(drawn(`<text>${words}\u{1F600}<![CDATA[</text>]]></text>`)).toBe(
      '<text>&#62;&#60;script&#62;1&#60;/script&#62;" onload="x\u{1F600}&#60;/text&#62;</text>',
    );
    for (const name of ['fill', 'font-family', 'transform', 'width', 'x', 'style', 'text-anchor']) {
      expect(drawn(`<g><rect ${name}='${words}'/></g>`)).toBe(says(name));
    }
    // A name of its own says nothing, and isn't handed on.
    expect(drawn(`<g id='${words}' class='${words}' data-x='${words}'/>`)).toBe('<g/>');
  });

  it('holds images of its own, one of them an SVG drawn anew too, and none from elsewhere', () => {
    const inner = svg('<rect/>', ' viewBox="0 0 9 9"');
    const [, written = ''] =
      /^<image width="9" height="9" href="data:image\/svg\+xml;base64,([^"]*)"\/>$/.exec(
        drawn(image(inner)),
      ) ?? [];
    expect(Buffer.from(written, 'base64').toString()).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect/></svg>',
    );
    const sized = (href: string) => drawn(`<image width="1" height="1" href="${href}"/>`);
    expect(sized(PNG)).toContain(PNG);
    expect(sized('https://example.com/a.png')).toBe('holds a picture from elsewhere');
    expect(sized('#a')).toBe('holds a picture from elsewhere');
    expect(sized('data:image/svg+xml,%3Chtml/%3E')).toBe('holds something else');
    expect(sized('data:,%')).toBe('holds a picture that can’t be read');
    // Nor one that's in one, or that would do more by itself than it says.
    expect(drawn(image(svg(image(inner))))).toBe('holds more SVGs than Lo draws');
    expect(drawn(image(inner).repeat(2))).toBe('holds more SVGs than Lo draws');
    expect(drawn(image(svg('<script>x</script>')))).toBe(holds('script'));
    expect(drawn(image(inner, 'width="9"'))).toBe(says('width'));
    // A browser would draw all of it again for each frame of one.
    const frames = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG…acTL')]).toString('base64');
    for (const moving of [GIF, `data:image/png;base64,${frames}`]) {
      expect(sized(moving)).toBe('holds a picture that may move');
    }
  });

  it('has a path however tightly it’s written, all of which can be read', () => {
    const path = (d: string) => drawn(`<path d="${d}"/>`);
    expect(path('M.5.5-1e1,2 3 4zm1 1 2 2a1 1 0 01.5.5 1 1 0 1 0 3 3')).toBe(
      '<path d="M0.5 0.5L-10 2L3 4zm1 1l2 2a1 1 0 0 1 0.5 0.5a1 1 0 1 0 3 3"/>',
    );
    for (const odd of ['M0 0L1 1 2 x', 'M0 0z 1 1', 'L1 1', 'M1', `M0 0L1${'0'.repeat(9)} 1`]) {
      expect(path(odd)).toBe(says('d'));
    }
    expect(drawn('<polygon points="0,0 9,0 9,9"/>')).toBe('<polygon points="0 0 9 0 9 9"/>');
    expect(drawn('<polygon points="0,0 9"/>')).toBe(says('points'));
  });
});

/** What the words below are beside, so that a file without them would say something else. */
const BESIDE = '<text x="80" y="34">failing</text>';

describe('what Lo doesn’t draw', () => {
  it.each([
    ['HTML', '<foreignObject><p>x</p></foreignObject>', 'holds HTML'],
    ['a script', '<script>x</script>', holds('script')],
    ['a style sheet', '<style>text{display:none}</style>', STYLE],
    ['a link to a style sheet', '<g><link href="data:text/css,*{}"/></g>', STYLE],
    ['one by another name', '<v:style xmlns:v="http://www.w3.org/2000/svg">*{}</v:style>', STYLE],
    ['words by another name', '<v:text xmlns:v="http://www.w3.org/2000/svg">a</v:text>', 'v:text'],
    ['HTML by its own name', '<img xmlns="http://www.w3.org/1999/xhtml" src="x"/>', holds('img')],
    ['a use', '<g id="a"/><use href="#a"/>', holds('use')],
    ['a file in it', '<svg width="9" height="9"><rect/></svg>', holds('rect')],
    ['what moves', '<g><animate attributeName="x"/></g>', holds('animate')],
    ['a shape that moves', '<rect><title>x</title><animate/></rect>', holds('animate')],
    ['words along a path', '<text><textPath href="#a">x</textPath></text>', holds('textPath')],
    ['a drawn thing that’s only named', '<defs><path id="a" d="M0 0"/></defs>', holds('path')],
    ['a pattern', '<pattern id="a"/><g fill="url(#a)"/>', holds('pattern')],
    ['a round gradient', '<radialGradient id="a"/><g fill="url(#a)"/>', holds('radialGradient')],
    [
      'a gradient from another',
      '<linearGradient id="a" href="#b"/><g fill="url(#a)"/>',
      says('href'),
    ],
    [
      'a gradient over and over',
      '<linearGradient id="a" spreadMethod="repeat"/><g fill="url(#a)"/>',
      says('spreadMethod'),
    ],
    ['a gradient that isn’t there', '<g fill="url(#a) red"/>', says('fill')],
    [
      'a gradient a browser wouldn’t find',
      '<metadata><g id="a"/></metadata><linearGradient id="a"><stop/></linearGradient><g fill="url(#a)"/>',
      holds('metadata'),
    ],
    [
      'a clip that isn’t a rectangle',
      '<clipPath id="a"><circle r="9"/></clipPath><g clip-path="url(#a)"/>',
      'has a clip that isn’t a rectangle',
    ],
    [
      'a clip of two',
      '<clipPath id="a"><rect/><rect/></clipPath><g clip-path="url(#a)"/>',
      'has a clip that isn’t a rectangle',
    ],
    [
      'a clip in another',
      '<clipPath id="a"><rect/></clipPath><g clip-path="url(#a)"><g clip-path="url(#a)"/></g>',
      'has a clip in another',
    ],
    [
      'a clip that’s clipped',
      '<clipPath id="a"><rect clip-path="url(#a)"/></clipPath><g clip-path="url(#a)"/>',
      says('clip-path'),
    ],
    ['a clip in words', '<g clip-path="inset(0 9px 0 0)"/>', says('clip-path')],
    [
      'a mask that shows through',
      '<mask id="a"><rect fill="#fff8"/></mask><g mask="url(#a)"/>',
      'has a mask that isn’t a rectangle',
    ],
    [
      'a mask made fainter by what it’s in',
      '<g opacity="1"><mask id="a"><rect fill="#fff"/></mask></g><g mask="url(#a)"/>',
      'has a mask that isn’t a rectangle',
    ],
    [
      'a mask with a size of its own',
      '<mask id="a" width="9"><rect fill="#fff"/></mask><g mask="url(#a)"/>',
      says('width'),
    ],
    ['a mask in CSS', '<g style="mask-image:linear-gradient(#000,#000)"/>', says('mask-image')],
    ['see-through groups', '<g opacity=".5"/>', says('opacity')],
    ['a color the file doesn’t say', '<g fill="currentColor"/>', says('fill')],
    ['a color of the theme', '<g style="fill:light-dark(#fff,#000)"/>', says('fill')],
    ['a variable', '<g style="--a:red"/>', says('--a')],
    ['an escape in a style', '<g style="mask:\\75rl(#a)"/>', says('style')],
    ['what counts for more still', '<g style="fill:red!important"/>', says('style')],
    ['a style that moves', '<rect style="animation:a 1s"/>', says('animation')],
    ['a size in a style', '<rect width="9" height="9" style="width:90px"/>', says('width')],
    ['a transform in a style', '<text style="translate:50px">a</text>', says('translate')],
    ['a skew', '<g transform="skewX(9)"/>', says('transform')],
    ['17 transforms', `<g transform="${'scale(1)'.repeat(17)}"/>`, says('transform')],
    ['a length in letters', '<rect width="9em" height="9"/>', says('width')],
    ['a size in shares', '<g font-size="30"><text font-size="50%">a</text></g>', says('font-size')],
    ['places of each letter', '<text x="1 2 3">abc</text>', says('x')],
    ['letters turned', '<text rotate="90">a</text>', says('rotate')],
    [
      'words struck through',
      `<text text-decoration="line-through">passing</text>${BESIDE}`,
      says('text-decoration'),
    ],
    [
      'words struck through in a style',
      `<text style="text-decoration:line-through">passing</text>${BESIDE}`,
      says('text-decoration'),
    ],
    [
      'words made larger',
      '<text style="text-transform:uppercase">a</text>',
      says('text-transform'),
    ],
    ['words from top to bottom', '<text writing-mode="tb">a</text>', says('writing-mode')],
    ['words from right to left', '<text direction="rtl">a</text>', says('direction')],
    [
      'words in the middle of their line',
      '<text dominant-baseline="middle">a</text>',
      says('dominant-baseline'),
    ],
    [
      'words for one language',
      `<text systemLanguage="xx">passing</text>${BESIDE}`,
      says('systemLanguage'),
    ],
    ['hidden words', `<g display="none"><text>passing</text></g>${BESIDE}`, says('display')],
    [
      'words nobody sees',
      `<g visibility="hidden"><text>passing</text></g>${BESIDE}`,
      says('visibility'),
    ],
    [
      'words let through by a style',
      `<g style="content-visibility:hidden"><text>a</text></g>`,
      says('content-visibility'),
    ],
    [
      'words in a gradient',
      '<linearGradient id="a"><stop/></linearGradient><text fill="url(#a)">a</text>',
      'has letters in a gradient',
    ],
    ['a filter', '<filter id="a"><feFlood/></filter><g filter="url(#a)"/>', says('filter')],
    [
      'a filter in words',
      `<g style="filter:opacity(0)"><text>passing</text></g>${BESIDE}`,
      says('filter'),
    ],
    ['too deep a nest', `${'<g>'.repeat(33)}${'</g>'.repeat(33)}`, 'nests more than 32 deep'],
    ['an entity', '&x;', BROKEN],
    ['a character XML can’t hold', '&#0;', BROKEN],
    ['an unclosed element', '<g>', BROKEN],
    ['an element closed by another’s name', '<g></x></g>', BROKEN],
    ['an attribute without quotes', '<g id=a/>', BROKEN],
    ['an attribute said twice', '<g x="1" x="2"/>', BROKEN],
  ])('has all of a file refused, not left without it: %s', (_what, inside, why) => {
    expect(drawn(`<rect/>${inside}`)).toContain(why);
  });

  it('may be around a file, too', () => {
    const rect = svg('<rect/>');
    expect(said(`<!DOCTYPE svg SYSTEM "a><svg/>">${svg('<use/>')}`)).toBe('isn’t an SVG');
    expect(said(`<!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa">]>${rect}`)).toBe('isn’t an SVG');
    expect(said(`<?xml-stylesheet href="a.css"?>${rect}`)).toBe('isn’t an SVG');
    expect(said(`${rect}<?xml-stylesheet href="a.css"?>`)).toBe(BROKEN);
    expect(said(`<?xml version="1.0" encoding="latin1"?>${rect}`)).toBe('isn’t an SVG');
    expect(said(svg('x'.repeat(SVG_LIMITS.bytes)))).toBe(`is more than ${SVG_LIMITS.bytes} bytes`);
    expect(redraw(new Uint8Array([0x3c, 0x73, 0xff]), pixels)).toEqual({ why: 'isn’t UTF-8' });
  });
});

const BLUR = '<filter id="b"><feGaussianBlur stdDeviation="16"/></filter>';
const BLURRED = '<text x="9" filter="url(#b)" fill-opacity=".8">word</text>';
const plain = (more = '', text = 'word') => `<text x="9" fill-opacity=".3"${more}>${text}</text>`;

describe('words blurred under the same words', () => {
  it('are the one thing left out, as in shields.io’s badges', () => {
    expect(drawn(BLUR + BLURRED + plain())).toBe('<text fill-opacity="0.3" x="9">word</text>');
    for (const badge of [FLAT, PLASTIC]) {
      expect(said(badge).match(/<text/g)).toHaveLength(4);
    }
  });

  it.each([
    ['another letter', BLUR + BLURRED + plain('', 'ward')],
    ['another place', BLUR + BLURRED + '<text x="8">word</text>'],
    ['another size', BLUR + BLURRED + plain(' font-size="9"')],
    ['another transform', BLUR + BLURRED + plain(' transform="scale(2)"')],
    ['a part of its own', BLUR + BLURRED + plain('', '<tspan>word</tspan>')],
    ['hardly any color', BLUR + BLURRED + plain().replace('.3', '.1')],
    [
      'a plain copy that has no color',
      BLUR + BLURRED.replace('<text', '<text fill="#333"') + plain(' fill="none"'),
    ],
    ['a blur too', BLUR + BLURRED + BLURRED],
    ['a place before them', BLUR + plain() + BLURRED],
    ['something between', BLUR + BLURRED + '<rect/>' + plain()],
    ['no plain copy', BLUR + BLURRED],
    [
      'a filter of two',
      BLUR.replace('</filter>', '<feOffset dy="9"/></filter>') + BLURRED + plain(),
    ],
    [
      'a filter that isn’t a blur',
      BLUR.replace('feGaussianBlur stdDeviation', 'feOffset dy') + BLURRED + plain(),
    ],
    ['no filter', BLURRED + plain()],
    ['a blurred shape', `${BLUR}<rect filter="url(#b)"/><rect/>`],
    ['a blurred group', `${BLUR}<g filter="url(#b)">${plain()}</g><g>${plain()}</g>`],
  ])('are refused with %s', (_what, inside) => {
    expect(drawn(inside)).toBe(says('filter'));
  });
});

const line = (more: string) => `<path fill="none" stroke="red" d="M0 50H100" ${more}/>`;
/** A line to a corner `far` away and back, `count` times. */
const zigzag = (count: number, width: number, far = 100) =>
  `<path fill="none" stroke="red" stroke-width="${width}" d="M0 0${`L${far} ${far}L0 0`.repeat(count)}"/>`;

/** A line over itself in one place, there and back, `count` times. */
const over = (count: number) => line('stroke-width="10"').replace('H100', 'H100H0'.repeat(count));

describe('a line', () => {
  const WIDE = 'has a line wider than Lo draws';
  const BENT = 'has a line that a transform bends';
  const DASHED = says('stroke-dasharray');

  it('is thin, solid and of one color', () => {
    const look = 'stroke-width="2" stroke-linecap="round" stroke-dasharray="none"';
    expect(drawn(`<g stroke="#00f"><line x2="9" y2="9" ${look}/></g>`)).toBe(
      '<g stroke="#00f"><line stroke-width="2" stroke-linecap="round" x2="9" y2="9"/></g>',
    );
    expect(drawn(line('stroke-linejoin="bevel" stroke-miterlimit="4"'))).toContain('"bevel"');
    for (const [more, why] of [
      ['stroke-dasharray="9"', DASHED],
      ['style="stroke-dasharray:0 .0126"', DASHED],
      ['stroke-dashoffset="1"', says('stroke-dashoffset')],
      ['vector-effect="non-scaling-stroke"', says('vector-effect')],
      ['marker-end="url(#a)"', says('marker-end')],
      ['pathLength="9"', says('pathLength')],
      ['stroke-miterlimit="99"', says('stroke-miterlimit')],
      ['stroke-width="1em"', says('stroke-width')],
    ] as const) {
      expect(drawn(line(more))).toBe(why);
    }
    expect(drawn(`<g stroke-dasharray="0 .0126">${line('')}</g>`)).toBe(DASHED);
    const gradient = '<linearGradient id="a"><stop/></linearGradient>';
    expect(drawn(`${gradient}<path stroke="url(#a)" d="M0 0H9"/>`)).toBe(says('stroke'));
    expect(drawn('<g stroke="red"><text>a</text></g>')).toBe('has a line along letters');
    // A mask cuts off what a line has past the shape it's along.
    const mask = '<mask id="a"><rect width="99" height="99" fill="#fff"/></mask>';
    expect(drawn(`${mask}<g mask="url(#a)">${line('')}</g>`)).toBe('has a line in a mask');
  });

  it.each([
    ['as it says', line('stroke-width="10"'), line('stroke-width="10.1"')],
    [
      'in what’s made larger',
      `<g transform="scale(5)">${line('stroke-width="2"').replace('H100', 'H20')}</g>`,
      `<g transform="scale(5)scale(2)">${line('stroke-width="2"').replace('H100', 'H10')}</g>`,
    ],
    [
      'in a picture made larger',
      image(svg(line('stroke-width="1"'), ' viewBox="0 0 10 100"'), 'width="100" height="100"'),
      image(
        svg(line('stroke-width="9"').replace('50H100', '1H2'), ' viewBox="0 0 10 10"'),
        'width="100" height="100"',
      ),
    ],
  ])('is no wider than a tenth of the picture, %s', (_how, thin, wide) => {
    expect(drawn(thin)).toContain('<');
    expect(drawn(wide)).toBe(WIDE);
  });

  it('is as wide all along, whatever transform it’s in', () => {
    for (const even of ['rotate(30)scale(.5 -.5)', 'scale(1 1.004)']) {
      expect(drawn(line(`stroke-width="9.9" transform="${even}"`))).toContain('<path');
    }
    for (const bent of ['scale(1 1.3)', 'scale(1 .1)', 'scale(0 1)', 'matrix(1 0 1 1 0 0)']) {
      expect(drawn(line(`transform="${bent}"`))).toBe(BENT);
    }
  });

  it('counts in all of what’s drawn, by how long and wide it is and by its corners', () => {
    for (const [few, lots] of [
      [zigzag(50, 10), zigzag(250, 10)],
      [over(60), over(90)],
      [zigzag(100, 0.1), zigzag(600, 0.1)],
      [zigzag(50, 10, 1), zigzag(500, 10, 1)],
    ] as const) {
      expect(drawn(few)).toContain('<path');
      expect(drawn(lots)).toBe(MORE);
    }
  });
});

/** All of the picture, in half a color. */
const ALL = '<rect width="100" height="100" fill="#f008"/>';
const GRADIENT = '<linearGradient id="g"><stop/><stop offset="1"/></linearGradient>';
const CLIP = '<clipPath id="c"><rect width="99" height="99" rx="9"/></clipPath>';

describe('what a file may draw', () => {
  it.each<[string, (count: number) => string, few: number, lots: number]>([
    ['shapes', (count) => '<rect/>'.repeat(count), 200, 400],
    ['shapes over all of it', (count) => ALL.repeat(count), 10, 30],
    [
      'gradients over all of it',
      (count) => GRADIENT + ALL.replace('#f008', 'url(#g)').repeat(count),
      5,
      15,
    ],
    [
      'stops',
      (count) =>
        `<linearGradient id="g">${'<stop/>'.repeat(count)}</linearGradient><g fill="url(#g)"/>`,
      50,
      120,
    ],
    ['clips', (count) => CLIP + '<g clip-path="url(#c)"/>'.repeat(count), 10, 40],
    ['points far apart', (count) => `<path d="M0 0${'L99 99L0 9'.repeat(count)}"/>`, 200, 1_900],
    ['letters', (count) => `<text font-size="1">${'a'.repeat(count)}</text>`, 200, 600],
    ['large letters', (count) => '<text font-size="90">a</text>'.repeat(count), 10, 40],
    // Each is counted once, since a badge has all its words again as their shadow.
    [
      'words in another script',
      (count) =>
        `<text font-size="1">${many(200, (at) => String.fromCodePoint(0x4e00 + (at % count)))}</text>`,
      5,
      15,
    ],
    [
      'emoji',
      (count) =>
        `<text font-size="1">${many(count, (at) => String.fromCodePoint(0x1f600 + at))}</text>`,
      5,
      15,
    ],
    [
      'letters pulled apart',
      (count) => `<text font-size="9" textLength="900"><tspan>ab</tspan></text>`.repeat(count),
      1,
      60,
    ],
    ['images', (count) => `<image width="9" height="9" href="${PNG}"/>`.repeat(count), 2, 5],
  ])('is no more than so much in all: %s', (_what, make, few, lots) => {
    expect(drawn(make(few))).toContain('<');
    expect(drawn(make(lots))).toBe(MORE);
  });

  it('counts what an image holds with the rest', () => {
    const all = 'width="100" height="100"';
    const inner = image(svg(ALL.repeat(12)), all);
    expect(drawn(inner)).toContain('<image');
    expect(drawn(inner + ALL.repeat(12))).toBe(MORE);
    // A line that's drawn by itself.
    expect(drawn(image(svg(zigzag(30, 10)), all))).toContain('<image');
    expect(drawn(image(svg(zigzag(50, 10)), all))).toBe(MORE);
  });

  it.each(Object.entries(HEAVIEST))(
    'may be nearly as much as that of one thing: %s',
    (_what, file) => {
      expect(said(file)).toContain('<svg');
      expect(said(file, { drawn: 0.9 * SVG_LIMITS.drawn })).toBe(MORE);
    },
  );

  it('is of a few sizes and kinds of letters', () => {
    const LETTERS = 'has more kinds of letters than Lo draws';
    const sizes = (count: number) => many(count, (at) => `<text font-size="${at + 1}">a</text>`);
    expect(drawn(sizes(6))).toContain('<text');
    expect(drawn(sizes(7))).toBe(LETTERS);
    const scales = many(7, (at) => `<g transform="scale(.${at + 1})"><text>a</text></g>`);
    expect(drawn(scales)).toBe(LETTERS);
    const fonts = Array.from({ length: 11 }, (_, at) => `f${at}`).join();
    expect(drawn(`<text font-family="${fonts}">a</text>`)).toContain('<text');
    const others = fonts.replaceAll('f', 'g');
    expect(
      drawn(`<text font-family="${fonts}">a</text><text font-family="${others}">a</text>`),
    ).toBe(LETTERS);
  });

  it('is near the picture, however it’s made larger', () => {
    for (const [near, far] of [
      ['<circle r="999"/>', '<circle r="1001"/>'],
      ['<circle r="999%"/>', '<circle r="1001%"/>'],
      ['<rect x="990" width="9" height="9"/>', '<rect x="999" width="9" height="9"/>'],
      ['<path d="M0 0l999 0"/>', '<path d="M0 0l999 0 9 0"/>'],
      // A curve bends away from what the one before it bent to, and an arc too thin to reach its end
      // is made larger.
      ['<path d="M0 0Q99 0 0 0T9 0"/>', `<path d="M0 0Q99 0 0 0${'T99 0T0 0'.repeat(9)}"/>`],
      ['<path d="M0 0S999 0 9 9"/>', '<path d="M0 0S1001 0 9 9"/>'],
      ['<path d="M0 0A9 9 0 0 0 9 0"/>', '<path d="M0 0A.01 9 0 0 0 99 0"/>'],
      [
        '<g transform="rotate(9)scale(8)"><circle r="99"/></g>',
        '<g transform="scale(11)"><circle r="99"/></g>',
      ],
      ['<text x="800">abc</text>', '<text x="999">abc</text>'],
      ['<text>abc</text>', '<text dx="600">a<tspan dx="600">b</tspan></text>'],
      [
        image(
          svg('<circle r="99" fill="none"/>', ' viewBox="0 0 10 10"'),
          'width="99" height="99"',
        ),
        image(svg('<circle r="102"/>', ' viewBox="0 0 10 10"'), 'width="99" height="99"'),
      ],
    ] as const) {
      const unfilled = (inside: string) => drawn(`<g fill="none">${inside}</g>`);
      expect(unfilled(near)).toContain('<');
      expect([far, unfilled(far)]).toEqual([far, FAR]);
    }
  });

  it('holds no more pixels than Lo shows', () => {
    const png = `<image width="1" height="1" href="${PNG}"/>`;
    expect(said(svg(png.repeat(3)), { pixels: 30_000 })).toContain('<image');
    expect(said(svg(png.repeat(3)), { pixels: 20_000 })).toBe('holds more pixels than Lo shows');
  });
});

describe('reading a file', () => {
  it('is given up once it takes too long', () => {
    for (const lots of ['<g/>', '<!---->', '&amp;']) {
      expect(drawn(long(lots))).toBe(SLOW);
    }
    expect(drawn(`<text>${long(' ')}</text>`)).toBe(SLOW);
    expect(drawn(`<path d="M0 0${long('L0 0')}"/>`)).toBe(SLOW);
  });

  it.each([
    ['comments', svg(long('<!-- x -->')), SLOW],
    ['one number', svg(`<rect width="${long('9')}" height="9"/>`), says('width')],
    ['a path', svg(`<path d="M0 0${long('L1 2')}"/>`), SLOW],
    ['attributes', `<svg xmlns="http://www.w3.org/2000/svg"${long(' a')}=""></svg>`, BROKEN],
    ['document types', long('<!DOCTYPE a '), 'isn’t an SVG'],
    ['a style', svg(`<rect style="${long('a:b ;')}" width="9" height="9"/>`), says('a')],
  ])('is given up soon, with a megabyte of %s', (_what, text, why) => {
    expect(said(text)).toBe(why);
  });

  it('takes a moment, however it’s written', () => {
    // One whose reading took the square of its length would run into this test's time limit.
    const texts = [
      svg(long('<')),
      svg(long('</')),
      svg(long('<g>')),
      `<svg a="${long('&')}"/>`,
      `<svg ${long(' ')}`,
      `<svg ${long('a:')}="b"/>`,
      `<svg ${many(110_000, (at) => `${at.toString(36)}="" `)}/>`,
      long('<?x?>'),
      `<?xml version="1.0"${long(' ')}`,
      long('<!DOCTYPE '),
      `<!DOCTYPE ${long('a')}`,
      `<!DOCTYPE ${long('"')}`,
      svg(`<g fill="${long('url(')}"/>`),
      svg(`<g fill="url(${long(' ')}"/>`),
      svg(`<g fill="${long('rgb(')}"/>`),
      svg(`<g fill="${long(' ')}x"/>`),
      svg(`<g font-family="${long('a,')}"/>`),
      svg(`<g font-family="${long('a ')},"/>`),
      svg(`<g transform="scale${long(' ')}"/>`),
      svg(`<g style="${long('fill:red;')}"/>`),
      svg(`<g style="${long('"')}"/>`),
      svg(`<g style="fill${long(' ')}"/>`),
      svg(`<g data-${long('a')}!=""/>`),
      svg('', ` viewBox="0 0 9 9" preserveAspectRatio="xMidYMid${long(' ')}x"`),
      svg(`<path d="M0 0${long(' ')}x"/>`),
      svg(`<path d="M0 0L${long('1')}"/>`),
      svg(`<polygon points="${long('1e')}"/>`),
      svg(`<image width="1" height="1" href="data:${long(',')}"/>`),
      svg(`<image width="1" height="1" href="data:image/png,${long('%41')}"/>`),
      svg(
        `<filter id="b">${long('<g/>', 9_000)}</filter>${'<text filter="url(#b)"/>'.repeat(9_000)}`,
      ),
    ];
    expect(texts.map((text) => said(text))).toHaveLength(texts.length);
  });
});
