import { useCallback, useId, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { DEFAULT_LIMITS, type Block, type Extension, type Plain, type Tree } from '@lo/markdown';

import type { CopySaid } from '../CopyButton.tsx';
import { NodeKeys } from './keys.ts';
import type { ImageSizes } from './Picture.tsx';
import {
  firstImages,
  MarkdownBlocks,
  MarkdownNotes,
  MarkdownProvider,
  type Followed,
  type MarkdownExtension,
  type Rendering,
} from './render.tsx';
import { reveal as bringIntoView } from '../reveal.ts';
import { Anchors, scopePrefix } from './scope.ts';
import { sharesOf } from './shares.ts';

export interface MarkdownProps<X extends Extension = Plain> {
  tree: Tree<X>;
  /**
   * A link was followed, from `from`: a page for main to open, or an address to copy, which
   * resolves with how that went, for the link to say. The document has already moved to an anchor;
   * it says so here too.
   */
  onFollow?: ((target: Followed<X>, from: Element) => void | Promise<CopySaid>) | undefined;
  extension?: MarkdownExtension<X> | undefined;
  /**
   * Where to load an image from, by its address on one of GitHub's image hosts: an address on Lo's
   * image scheme, which main serves, or nothing to show it as a link. Only the first
   * {@link MAX_IMAGES} images in the text load; without this, none do.
   */
  images?: ((url: string) => string | undefined) | undefined;
  /**
   * Where to play a video from, by the address it's attached at: an address on Lo's media scheme,
   * which main serves, or nothing to show it as a link. The videos among those first images play;
   * without this, none do.
   */
  videos?: ((url: string) => string | undefined) | undefined;
  /** How big its images are, for those whose text doesn't say. */
  sizes?: ImageSizes | undefined;
  /**
   * The lines a suggested change in it replaces, where the tree doesn't say, as a tree made from
   * Markdown alone doesn't: those the comment is on, as the diff shows them.
   */
  replaced?: string | undefined;
  className?: string | undefined;
}

/** The most images and videos a text shows: as many as `@lo/markdown` keeps in a post. */
export const MAX_IMAGES = DEFAULT_LIMITS.images;

const NONE: MarkdownExtension<Extension> = {};

/**
 * Where a document of `blocks` loads its images and videos from, for its `Rendering`: the first
 * {@link MAX_IMAGES} of them from where `images` and `videos` say, and the rest from nowhere.
 */
export function useServed<X extends Extension>(
  blocks: readonly Block<X>[],
  images: MarkdownProps['images'],
  videos: MarkdownProps['videos'],
): Pick<Rendering<X>, 'image' | 'video'> {
  return useMemo(() => {
    if (!images && !videos) return {};
    const first = firstImages(blocks, MAX_IMAGES);
    return {
      image: (node, url) => (first.has(node) ? images?.(url) : undefined),
      video: (node) => (first.has(node) ? videos?.(node.url) : undefined),
    };
  }, [blocks, images, videos]);
}

/**
 * Text from anyone, such as a comment, drawn as Lo's own elements, with its anchors scoped to it. A
 * new tree is drawn into the same elements wherever it says the same, so its folds stay as the
 * reader left them, its images loaded, and the selection and focus where they were.
 */
export function Markdown<X extends Extension = Plain>({
  tree,
  onFollow,
  extension,
  images,
  videos,
  sizes,
  replaced,
  className,
}: MarkdownProps<X>) {
  const [drawn, setDrawn] = useState(() => ({ tree, keys: new NodeKeys() }));
  let { keys } = drawn;
  if (drawn.tree !== tree) {
    keys = drawn.keys.after(drawn.tree.blocks, tree.blocks);
    setDrawn({ tree, keys });
  }
  const prefix = scopePrefix(useId());
  const anchors = useMemo(() => new Anchors(prefix, tree.blocks), [prefix, tree.blocks]);
  const served = useServed(tree.blocks, images, videos);
  const shares = useMemo(() => sharesOf(tree.blocks, replaced), [tree.blocks, replaced]);
  const root = useRef<HTMLDivElement | null>(null);
  const follow = useCallback(
    (target: Followed<X>, from: Element) => {
      if (target.kind === 'anchor' && 'name' in target && typeof target.name === 'string') {
        reveal(root.current, anchors.id(target.name));
      }
      return onFollow?.(target, from);
    },
    [anchors, onFollow],
  );
  const rendering = useMemo<Rendering<X>>(
    () => ({
      anchors,
      follow,
      extension: extension ?? NONE,
      interactive: true,
      dir: 'auto',
      ...served,
      sizes,
      replaced,
      shares,
      keys,
    }),
    [anchors, follow, extension, served, sizes, replaced, shares, keys],
  );
  return (
    <MarkdownProvider rendering={rendering}>
      <div ref={root} className={className}>
        <MarkdownBlocks blocks={tree.blocks} />
        <MarkdownNotes notes={tree.notes} />
      </div>
    </MarkdownProvider>
  );
}

/**
 * Brings the element with id `id` into view and gives it focus, when it's inside `within`: an
 * anchor's id is the document's own, so this never reaches past the document. A closed fold around
 * it opens first, and a tab panel around it that isn't shown is chosen through its tab, so what
 * a link names is always there to see.
 */
export function reveal(within: Element | null, id: string | undefined): HTMLElement | undefined {
  if (!within || id === undefined) return undefined;
  const element = within.ownerDocument.getElementById(id);
  if (!element || !within.contains(element) || !(element instanceof HTMLElement)) return undefined;
  const hidden = hiders(element, within);
  if (hidden.length > 0) {
    // Drawn at once, so the element is on the page to scroll to.
    flushSync(() => {
      for (const hider of hidden) show(hider);
    });
  }
  bringIntoView(element, { block: 'start' });
  element.focus({ preventScroll: true });
  return element;
}

/** What hides `element`, inside `within`: closed folds and tab panels not shown, outermost first. */
function hiders(element: Element, within: Element): HTMLElement[] {
  const found: HTMLElement[] = [];
  for (let at = element.parentElement; at && at !== within; at = at.parentElement) {
    const closedFold = at.localName === 'details' && !at.hasAttribute('open');
    const hiddenPanel = at.getAttribute('role') === 'tabpanel' && at.hasAttribute('hidden');
    if ((closedFold || hiddenPanel) && at instanceof HTMLElement) found.unshift(at);
  }
  return found;
}

/**
 * Shows a closed fold or a tab panel, as the reader would: the fold through its title, the panel
 * through its tab, so what draws them knows they're shown.
 */
function show(hider: HTMLElement): void {
  if (hider.localName === 'details') {
    const title = [...hider.children].find((child) => child.localName === 'summary');
    if (title instanceof HTMLElement) title.click();
    else hider.setAttribute('open', '');
    return;
  }
  const tab = hider.getAttribute('aria-labelledby');
  const button = tab === null ? null : hider.ownerDocument.getElementById(tab);
  button?.click();
}
