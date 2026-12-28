// For tests: files that draw about as much as Lo lets one, each of a kind of its own.

/** A file of `inside`, 100 by 100 in its own measure, and as large as a post is wide. */
const svg = (inside: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="680" height="680" viewBox="0 0 100 100">${inside}</svg>`;

const many = (count: number, of: (at: number) => string): string =>
  Array.from({ length: count }, (_, at) => of(at)).join('');

/** From side to side, `count` times, on its way down. */
const zigzag = (count: number): string =>
  `M0 0${many(count, (at) => `L${at % 2 === 0 ? 0 : 100} ${(((at + 1) * 100) / count).toFixed(3)}`)}`;

export const HEAVIEST: Readonly<Record<string, string>> = {
  'a long line': svg(
    `<path fill="none" stroke="#1769ff" stroke-width="900" stroke-dasharray="0 .0126" stroke-linecap="round" stroke-linejoin="round" d="${zigzag(1)}"/>`,
  ),
  'shapes over all of it': svg(
    '<rect width="100" height="100" fill="#4b0" fill-opacity=".5"/>'.repeat(22),
  ),
  // Each in two fonts no computer has, and with an emoji of its own.
  'fonts and emoji': svg(
    many(
      6,
      (at) =>
        `<text x="2" y="${10 + at * 14}" font-size="12" font-family="F${at}a, F${at}b">${String.fromCodePoint(0x1f300 + at)} passing build</text>`,
    ),
  ),
  'a gradient of many colors': svg(
    `<linearGradient id="g">${many(53, (at) => `<stop offset="${(at / 52).toFixed(4)}" stop-color="rgb(${at * 4},0,0)"/>`)}</linearGradient>` +
      many(5, (at) => `<rect x="${at * 20}" width="20" height="100" fill="url(#g)"/>`),
  ),
};
