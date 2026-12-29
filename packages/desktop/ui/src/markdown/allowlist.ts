/**
 * What the renderer writes into the page, and nothing else: these elements, each with only the
 * attributes listed for it (and `class`, on any). Nothing in a tree names an element or an
 * attribute, so this is what `render.tsx`'s switches make, whatever the text said; the tests hold
 * every hostile fixture to it. No attribute holds a style or a handler, and only an image's and its
 * picture's sources hold an address: one on Lo's image scheme, which main serves, and only when the
 * document gives one. A source's media is Lo's own, for its theme.
 *
 * A video's player isn't in it. It's a control of Lo's own (`Video`), drawn only when the document
 * gives an address on Lo's media scheme, and all it holds of the text's is that and a name.
 */
export const MARKDOWN_ELEMENTS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  p: ['role', 'dir'],
  h1: ['id', 'tabindex', 'dir'],
  h2: ['id', 'tabindex', 'dir'],
  h3: ['id', 'tabindex', 'dir'],
  h4: ['id', 'tabindex', 'dir'],
  h5: ['id', 'tabindex', 'dir'],
  h6: ['id', 'tabindex', 'dir'],
  blockquote: [],
  // `data-shy-scope` on a code block, whose Copy shows under the pointer.
  div: ['role', 'data-shy-scope'],
  ul: [],
  ol: ['start'],
  li: ['id', 'tabindex', 'dir'],
  // `aria-hidden` on the signs of a diff and of a suggested change, which `del` and `ins` say already,
  // and on the numbers beside code. The size, in pixels, of the box an image that failed leaves.
  span: ['role', 'aria-label', 'aria-hidden', 'data-lo-width', 'data-lo-height'],
  pre: [],
  code: [],
  // A code block's Copy.
  button: ['type'],
  table: [],
  thead: [],
  tbody: [],
  tr: [],
  th: [],
  td: [],
  hr: [],
  details: ['open'],
  summary: [],
  section: ['aria-label'],
  strong: [],
  em: [],
  del: [],
  // Lines a diff or a suggested change adds, as `del` holds those it removes.
  ins: [],
  br: [],
  sub: [],
  sup: [],
  kbd: [],
  // The description is where it goes, which its words may not say.
  a: ['role', 'tabindex', 'aria-label', 'aria-description'],
  // The size, in pixels, or the shape, of the box it holds.
  img: ['src', 'alt', 'width', 'height', 'loading', 'decoding', 'data-lo-width', 'data-lo-height'],
  // An image for each theme: the window's color scheme picks the source.
  picture: [],
  source: ['media', 'srcset'],
  // Lo's own icons: the fold's chevron, an alert's before its word, and a ticked task's tick.
  svg: ['viewBox', 'aria-hidden'],
  path: ['d'],
  circle: ['cx', 'cy', 'r'],
});

/** Whether the renderer may write `attribute` on `element`. */
export function isMarkdownAttribute(element: string, attribute: string): boolean {
  if (attribute === 'class') return true;
  return (
    Object.hasOwn(MARKDOWN_ELEMENTS, element) && MARKDOWN_ELEMENTS[element]!.includes(attribute)
  );
}
