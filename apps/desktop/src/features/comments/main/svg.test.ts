import { describe, expect, it } from 'vitest';

import { isSvg, SVG_LIMITS, whyNotSvg } from './svg.ts';

const bytes = (text: string) => new Uint8Array(Buffer.from(text));
const HREFS = 'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"';
/** An SVG file of `inside`. */
const svg = (inside: string, more = '') =>
  `<svg ${HREFS} viewBox="0 0 90 20"${more}>${inside}</svg>`;
const RECT = '<rect width="9" height="9"/>';
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
/** `text` as an address that holds it. */
const held = (text: string) => `data:image/svg+xml;base64,${Buffer.from(text).toString('base64')}`;

/** What Lo says of `text`, an SVG file, whose images of pixels are fine. */
const said = (text: string) => whyNotSvg(bytes(text), () => undefined);

/** `count` things called `c0`, `c1` and on, each of `wide` shapes that `use` the one before. */
const chain = (tag: string, count: number, wide: number, use: (name: string) => string) =>
  Array.from({ length: count }, (_, at) => {
    const shape = at === 0 ? RECT : use(`c${at - 1}`);
    return `<${tag} id="c${at}">${shape.repeat(wide)}</${tag}>`;
  }).join('');

/** `part` over and over, a megabyte of it. */
const megabyte = (part: string) => part.repeat(Math.floor(1_000_000 / part.length));

describe('an SVG', () => {
  it('is known by its start, whatever its host said it is', () => {
    const doctype = '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/svg11.dtd">';
    const long = `﻿<?xml version="1.0" encoding="UTF-8"?>\n<!-- by > hand -->\n${doctype}\n`;
    for (const text of [svg(RECT), long + svg(RECT), `<v:svg xmlns:v="x"/>`]) {
      expect([isSvg(bytes(text)), said(text)]).toEqual([true, undefined]);
    }
    for (const text of ['', '<!doctype html><title>x</title>', 'GIF89a <svg>', '<svgs/>']) {
      expect(isSvg(bytes(text))).toBe(false);
    }
    // A page may hold one, and isn't one.
    expect(said('<html><svg/></html>')).toBe('isn’t an SVG');
  });

  it('shows with what badges and charts are made of', () => {
    const parts = [
      '<title>Tests: passing &amp; green &#x2713;</title><metadata>'.concat(
        `${'x'.repeat(90_000)}</metadata>`,
      ),
      '<linearGradient id="g"><stop offset="0" stop-opacity=".1"/></linearGradient>',
      '<clipPath id="r"><rect width="90" height="20" rx="3"/></clipPath>',
      '<mask id="m"><path fill="#fff" d="M0 0h90v20z"/></mask>',
      '<filter id="s"><feGaussianBlur stdDeviation="2"/><feOffset dy="1"/></filter>',
      '<marker id="a" viewBox="0 0 9 9"><path d="M0 0L9 4.5L0 9z"/></marker>',
      `<g clip-path="url(#r)">${'<rect fill="url(#g)" opacity=".8"/>'.repeat(50)}</g>`,
      '<path d="M0 0L9 9L20 0" marker-end="url(#a)" mask="url(#m)" filter="url(\'#s\')"/>',
      '<symbol id="i"><circle r="4"/></symbol><use xlink:href="#i"/><use href="#i" x="9"/>',
      `<image href="${PNG}"/><image xlink:href="${held(svg(RECT))}"/>`,
      '<style><![CDATA[text{font:11px Verdana}.on{fill:url(#g)}]]></style>',
      '<a href="https://example.com/#top"><text class="on" x="5" y="14">passing</text></a>',
      '<circle r="4"><animate attributeName="r" values="4;6;4" repeatCount="indefinite"/></circle>',
    ];
    for (const part of parts)
      expect([part.slice(0, 40), said(svg(part))]).toEqual([part.slice(0, 40), undefined]);
    expect(said(svg(parts.join('\n')))).toBeUndefined();
  });

  it('is refused when what it names comes to more than Lo draws, however little it says', () => {
    const more = `draws more than ${SVG_LIMITS.drawn} elements`;
    const bombs = [
      chain('g', 9, 10, (name) => `<use href="#${name}"/>`),
      chain('g', 9, 10, (name) => `<use xlink:href="&#35;${name}"/>`),
      `<defs>${chain('mask', 5, 10, (name) => `<rect mask="url(#${name})"/>`)}</defs>`,
      chain('clipPath', 5, 10, (name) => `<rect style="clip-path:url(#${name})"/>`),
      chain('pattern', 5, 10, (name) => `<g fill="url(#${name})">${RECT}${RECT}</g>`),
      chain('filter', 5, 10, (name) => `<feImage href="#${name}"/>`),
      `<marker id="m">${RECT.repeat(100)}</marker><path marker-mid="url(#m)" d="M0 0${'L1 1'.repeat(100)}"/>`,
      `<marker id="m">${RECT.repeat(100)}</marker><g marker-mid="url(#m)"><path d="M0 0${'L1 1'.repeat(100)}"/></g>`,
      `<filter id="f">${'<feMorphology radius="9"/>'.repeat(9)}</filter>${'<rect filter="url(#f)"/>'.repeat(9)}`,
      `<image href="${held(svg(RECT.repeat(1_500)))}"/>`.repeat(3),
      // By the file's own address, and one of several with a name.
      chain('g', 9, 10, (name) => `<use href="b.svg#${name}"/>`),
      `<g id="a"/><g id="a">${RECT.repeat(100)}</g>${'<use href="#%61"/>'.repeat(50)}`,
      '<g id="a"><use href="#a"/></g>',
      RECT.repeat(SVG_LIMITS.drawn),
      `<path d="M0 0${'L1 1'.repeat(100_000)}"/>`,
      `<text>${'word '.repeat(4_000)}</text>`,
    ];
    for (const bomb of bombs)
      expect([bomb.slice(0, 90), said(svg(bomb))]).toEqual([bomb.slice(0, 90), more]);
    const links = Array.from(
      { length: 17 },
      (_, at) => `<g id="c${at}"><use href="#c${at - 1}"/></g>`,
    );
    for (const row of [links, links.toReversed()]) {
      expect(said(svg(row.join('')))).toBe('names more than 16 in a row');
      expect(said(svg(row.slice(0, 8).join('')))).toBeUndefined();
    }
    // What moves is drawn in every frame.
    const moving = `<animate/>${RECT.repeat(SVG_LIMITS.moving)}`;
    expect(said(svg(moving))).toBe(`draws more than ${SVG_LIMITS.moving} elements`);
    expect(said(svg(`<style>rect{animation:a 1s}</style>${RECT.repeat(1_000)}`))).toBe(
      `draws more than ${SVG_LIMITS.moving} elements`,
    );
  });

  it.each([
    ['HTML', '<foreignObject><p>x</p></foreignObject>', 'holds HTML'],
    ['HTML under a prefix', '<v:foreignObject/>', 'holds HTML'],
    [
      'a style that names a mask',
      '<mask id="m"/><style>*{mask:url(#m)}</style>',
      'has a style that names what it draws',
    ],
    ['a style in escapes', '<style>*{mask:\\75rl(#m)}</style>', 'has a style written in escapes'],
    [
      'a font',
      '<style>@font-face{src:url(data:font/woff2;base64,AA)}</style>',
      'has a style that holds a file',
    ],
    [
      'a file in a style, in pieces',
      '<g style="mask:url(\'da&#9;ta:image/svg+xml,x\')"/>',
      'has a style that holds a file',
    ],
    ['a layer handed on', '<g mask="url(#m)"><g mask="inherit"/></g>', 'passes on what it draws'],
    [
      'a layer in a variable',
      '<g style="--m:url(#m)"><g style="mask:var(--m)"/></g>',
      'passes on what it draws',
    ],
    [
      'an animated name',
      '<use href="#a"><set attributeName="href" to="#b"/></use>',
      'animates what it draws',
    ],
    [
      'styles that look at each other',
      `<style>${'rect~rect{fill:red}'.repeat(30)}</style>${RECT.repeat(200)}`,
      'has more styles than it may',
    ],
    ['too deep a nest', `${'<g>'.repeat(65)}${'</g>'.repeat(65)}`, 'nests more than 64 deep'],
    ['an entity', '&x;', 'isn’t well formed'],
    ['an unclosed element', '<g>', 'isn’t well formed'],
    ['an attribute without quotes', '<g id=a/>', 'isn’t well formed'],
    [
      'images in images in images',
      `<image href="${held(svg(`<image href="${held(svg(`<image href="${held(svg(RECT))}"/>`))}"/>`))}"/>`,
      'holds images in images',
    ],
    ['a page as an image', `<image href="data:image/svg+xml,%3Chtml/%3E"/>`, 'isn’t an SVG'],
  ])('is refused for %s, which can’t be counted', (_what, inside, why) => {
    expect(said(svg(inside))).toBe(why);
  });

  it('is refused for what’s around it: entities, another encoding, or a style sheet', () => {
    const lol = `<!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;">]>${svg('&b;')}`;
    expect(said(lol)).toBe('isn’t well formed');
    expect(said(`<?xml version="1.0" encoding="UTF-7"?>${svg('')}`)).toBe('isn’t UTF-8');
    expect(whyNotSvg(new Uint8Array([0x3c, 0x73, 0xff]), () => undefined)).toBe('isn’t UTF-8');
    expect(said(`<?xml-stylesheet href="data:text/css,x"?>${svg('')}`)).toBe(
      'has a style sheet elsewhere',
    );
    expect(said(svg('x'.repeat(SVG_LIMITS.bytes)))).toBe(`is more than ${SVG_LIMITS.bytes} bytes`);
  });

  it('holds only images of pixels Lo shows on their own', () => {
    const asked: string[] = [];
    const why = whyNotSvg(bytes(svg(`<image href="${PNG}"/>`)), (inside) => {
      asked.push(Buffer.from(inside).toString('latin1'));
      return 'an image of 9 by 9 pixels';
    });
    expect(why).toBe('holds an image of 9 by 9 pixels');
    expect(asked).toEqual(['\x89PNG\r\n\x1a\n']);
  });

  it('is read in a moment, however it’s written', () => {
    // One whose reading took the square of its length would run into this test's time limit.
    const texts = [
      svg(megabyte('<!---->')),
      svg(megabyte('&amp;')),
      svg(megabyte('<')),
      `<svg a="${megabyte('&')}"/>`,
      `<svg ${megabyte(' ')}`,
      `<svg style="${megabyte('url(')}"/>`,
      `<svg fill="${megabyte('url(#')}"/>`,
      svg(`<style>${megabyte('url(#a')}</style>`),
      svg(`<style>${megabyte('-webkit-')}</style>`),
      `<svg d="${megabyte('1.')}"/>`,
      megabyte('<?x?>'),
      megabyte('<!DOCTYPE '),
      `<svg href="data:${megabyte(',')}"/>`,
      `<svg href="${megabyte('#')}"/>`,
      svg(megabyte('</')),
      `<svg ${megabyte('a:')}="b"/>`,
      `<svg style="${megabyte("url('")}"/>`,
    ];
    expect(texts.map(said)).toHaveLength(texts.length);
  });
});
