import type { Page } from '@playwright/test';

import { redraw } from '../src/features/comments/main/svg/write.ts';
import { expect, test } from './app.ts';

/** An SVG file of `inside`, 100 wide and 40 tall. */
const svg = (inside: string, more = 'width="100" height="40"') =>
  `<svg xmlns="http://www.w3.org/2000/svg" ${more}>${inside}</svg>`;

/** Four pixels, each of a color of its own. */
const PIXELS =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGNQSlv1bpUSwyqlNKVVaQAmkgVRlbnP3QAAAABJRU5ErkJggg==';

const SHADES =
  '<stop offset=".1" stop-color="#24a"/><stop offset=".5" style="stop-color:#fd4;stop-opacity:.6"/><stop offset="90%" stop-color="rgb(200, 30, 60)"/>';

/** A word of a badge, with a shadow a pixel under it, and `under` that, as shields.io draws them. */
const word = (at: number, long: number, text: string, under = '') =>
  `<g transform="scale(.1)"><g aria-hidden="true" fill="#010101">${under}<text x="${at}" y="290" fill-opacity=".3" textLength="${long}">${text}</text></g><text x="${at}" y="280" textLength="${long}">${text}</text></g>`;
const blurred = (at: number, long: number, text: string) =>
  `<text x="${at}" y="290" fill-opacity=".8" filter="url(#blur)" textLength="${long}">${text}</text>`;
/** A badge in shields.io's default style, whose words are `words`. */
const badge = (words: string) =>
  svg(`<title>notes: ready</title><filter id="blur"><feGaussianBlur stdDeviation="16"/></filter>
    <linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>
    <clipPath id="r"><rect width="100" height="40" rx="6"/></clipPath>
    <g clip-path="url(#r)"><rect width="48" height="40" fill="#555"/><rect x="48" width="52" height="40" fill="#07c"/><rect width="100" height="40" fill="url(#s)"/></g>
    <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="150">${words}</g>`);

/** A file of each thing Lo draws, as it may be written. */
const FILES: Readonly<Record<string, string>> = {
  'filled shapes': svg(
    `<rect width="100%" height="50%" fill="#eee"/><rect x="4" y="4" width="20" height="14" rx="5" ry="3" fill="teal"/>
    <circle cx="40" cy="14" r="11" style="fill: rgba(200, 30, 60, .6)"/><circle cx="48" cy="14" r="20%" fill="#24a8"/>
    <g fill="rgb(10%,60%,20%)" fill-opacity=".5"><rect x="66" y="2" width="30" height="16"/><rect x="74" y="8" width="30" height="16" fill-opacity="1"/></g>`,
  ),
  'moved, turned and made larger': svg(
    `<g transform="translate(20 6) rotate(20)"><rect width="16" height="10" fill="#24a"/><g transform="scale(1.5,.8)"><rect x="12" width="9" height="12" fill="#c33"/></g></g>
    <rect width="12" height="8" fill="#383" transform="matrix(1.2 .4 -.5 1 66 9)"/><rect width="9" height="9" transform="rotate(45,80,20)translate(80,20)"/>`,
  ),
  'a view box': svg(
    '<rect width="30" height="30" fill="#c33"/><circle r="9" fill="#24a"/>',
    'width="75pt" height="40" viewBox="-20,-10 60 50"',
  ),
  paths: svg(
    `<path fill="#24a" d="M4 4h16v10H4zm3 3v4h10V7z"/><path fill="#c33" d="M26 20C26 0 46 0 46 20S56 38 60 22q4-9 8 0T80 20V30L26 36Z"/>
    <path fill="#383" d="M84 6a6 6 0 1 1 9.5 6.5A9 4 30 0185 18z"/><path fill="#a5a" d="M.5.5-1e1,2 3 38 9 30"/>`,
  ),
  'a path with holes': svg(
    '<path fill-rule="evenodd" fill="#24a" d="M50 2L74 38L12 14H88L26 38Z"/><g fill-rule="evenodd"><path fill="#c33" d="M2 2h20v36H2zM7 7h10v26H7z"/></g>',
  ),
  polygons: svg(
    '<polygon points="20,4 36,36 4,36" fill="#c33"/><polygon fill-rule="evenodd" points="70 2 82 38 50 14 90 14 58 38" fill="#24a"/>',
  ),
  'words by their start, middle and end': svg(
    `<path d="M50 0h.5v40H50z" fill="#ccc"/><g font-family="sans-serif" font-size="11"><text x="50" y="11">start</text>
    <text x="50" y="23" text-anchor="middle" fill="#24a">middle &amp; more</text><text x="50" y="35" style="text-anchor:end;font-size:9px" fill="#c33">end</text></g>`,
  ),
  'words of a length': svg(
    `<g font-family="serif" font-size="11"><text x="4" y="11" textLength="90">wide</text><text x="4" y="23" textLength="90" lengthAdjust="spacingAndGlyphs">stretched</text>
    <text x="50" y="35" text-anchor="middle" textLength="30">narrow words</text></g>`,
  ),
  'words in parts': svg(
    `<text y="12" font-family="monospace" font-size="10" font-weight="bold">one <tspan fill="#c33" dy="5">two</tspan><tspan x="60" dy="-5" dx="4" font-style="italic" font-weight="400">three</tspan></text>
    <text x="4" y="34" font-size="9" letter-spacing="3" fill-opacity=".8" opacity=".5">far apart</text>`,
  ),
  gradients: svg(
    `<defs><linearGradient id="a">${SHADES}</linearGradient><linearGradient id="b" x1="10" y1="22" x2="60" y2="38" gradientUnits="userSpaceOnUse">${SHADES}</linearGradient>
    <linearGradient id="c" x2="0" y2="1" gradientTransform="rotate(20)">${SHADES}</linearGradient></defs>
    <rect width="66" height="18" fill="url(#a)"/><circle cx="84" cy="20" r="15" fill="url('#c')"/><g fill="url(#b)"><rect y="21" width="30" height="18"/><rect x="33" y="21" width="30" height="18"/></g>`,
  ),
  'a round clip': svg(
    '<clipPath id="a"><rect x="4" y="4" width="60" height="32" rx="12" transform="rotate(6)"/></clipPath><g clip-path="url(#a)"><path fill="#24a" d="M0 0h50v40H0z"/><path fill="#fd4" d="M50 0h50v40H50z"/></g>',
  ),
  'a round mask': svg(
    '<mask id="a"><rect x="4" y="4" width="90" height="32" rx="12" fill="#fff"/></mask><g mask="url(#a)"><path fill="#24a" d="M0 0h50v40H0z"/><path fill="#fd4" d="M50 0h50v40H50z"/></g>',
  ),
  lines: svg(
    `<g fill="none" stroke="#24a" stroke-width="3"><path d="M4 30L16 8L28 30"/><path d="M34 30L46 8L58 30" stroke-linecap="round" stroke-linejoin="round" stroke="#c33"/>
    <path d="M64 30L76 8L88 30" stroke-linecap="square" stroke-linejoin="bevel" stroke-opacity=".5"/><path d="M92 36L94 4L96 36" stroke-width="1" stroke-miterlimit="2"/></g>`,
  ),
  'lines along shapes': svg(
    `<line x1="2" y1="38" x2="98" y2="34" stroke="#000"/><rect x="4" y="4" width="22" height="20" rx="4" fill="#fd4" stroke="#24a" stroke-width="2"/>
    <circle cx="44" cy="14" r="10" fill="none" stroke="#c33" stroke-width="1.5"/><g transform="translate(62 4) scale(.5)"><polygon points="20 2 38 36 2 36" fill="#dfd" stroke="#383" stroke-width="4"/></g>`,
  ),
  'a file in it': svg(
    `<image x="4" y="2" width="60" height="36" xlink:href="data:image/svg+xml;base64,${Buffer.from(
      svg(
        '<rect x="-5" width="30" height="20" fill="#fd4"/><path d="M0 20L10 0L20 20" fill="#24a" stroke="#c33"/>',
        'viewBox="-5 0 30 20"',
      ),
    ).toString('base64')}"/>`,
    'xmlns:xlink="http://www.w3.org/1999/xlink" width="100" height="40"',
  ),
  'pixels in it': svg(
    `<image x="4" y="2" width="36" height="36" href="${PIXELS}"/><g transform="rotate(10)"><image x="60" width="30" height="20" href="${PIXELS}"/></g>`,
  ),
  'a badge': badge(
    word(240, 400, 'notes', blurred(240, 400, 'notes')) +
      word(740, 420, 'ready', blurred(740, 420, 'ready')),
  ),
};

/** A file to compare with in place of the file itself: Lo leaves out a badge's blurred words. */
const WITHOUT: Readonly<Record<string, string>> = {
  'a badge': badge(word(240, 400, 'notes') + word(740, 420, 'ready')),
};

/** `file` as Lo writes it. */
function redrawn(file: string): string {
  const made = redraw(new Uint8Array(Buffer.from(file)), () => ({
    contentType: 'image/png',
    count: 4,
  }));
  if ('why' in made) throw new Error(`Lo refuses a file that ${made.why}`);
  return made.svg;
}

/**
 * Draws each pair of files on white, four pixels for each of theirs, and says how many pixels aren't
 * white in the first, and how many are of a color you could tell from the second's.
 */
const compared = (page: Page, pairs: readonly (readonly string[])[]) =>
  page.evaluate(
    async (all) => {
      const said = [];
      for (const pair of all) {
        const [first = [], second = []] = await Promise.all(
          pair.map(async (file) => {
            const image = new Image();
            image.src = `data:image/svg+xml;base64,${file}`;
            await image.decode();
            const canvas = Object.assign(document.createElement('canvas'), {
              width: 200,
              height: 80,
            });
            const context = canvas.getContext('2d');
            if (!context) throw new Error('no 2D canvas');
            context.fillStyle = '#fff';
            context.fillRect(0, 0, 200, 80);
            context.drawImage(image, 0, 0, 200, 80);
            return [...context.getImageData(0, 0, 200, 80).data];
          }),
        );
        let drawn = 0;
        let differ = 0;
        for (let at = 0; at < first.length; at += 4) {
          const [color, other] = [first, second].map((of) => of.slice(at, at + 3));
          if (color?.some((channel) => channel < 250)) drawn += 1;
          if (color?.some((channel, nth) => Math.abs(channel - (other?.[nth] ?? 0)) > 8)) {
            differ += 1;
          }
        }
        said.push({ drawn, differ });
      }
      return said;
    },
    pairs.map((pair) => pair.map((file) => btoa(file))),
  );

test('an SVG in a post looks the same as Lo writes it as the file itself does', async ({
  app,
  page,
}) => {
  await expect(page.getByRole('tablist', { name: 'Tabs' })).toBeVisible();
  // On a page of its own, since Lo's shows no file but Lo's.
  const [blank] = await Promise.all([
    app.waitForEvent('window'),
    app.evaluate(async ({ BrowserWindow }) => {
      await new BrowserWindow({ show: false }).loadURL('about:blank');
    }),
  ]);
  const files = Object.entries(FILES);
  const said = await compared(
    blank,
    files.map(([name, file]) => [WITHOUT[name] ?? file, redrawn(file)]),
  );
  expect(said).toHaveLength(files.length);
  for (const [at, { drawn, differ }] of said.entries()) {
    const name = files[at]?.[0];
    expect.soft(drawn, `${name}: pixels drawn`).toBeGreaterThan(300);
    expect.soft(differ, `${name}: pixels that differ`).toBe(0);
  }
});
