/**
 * The overview's blocks: which of the article's blocks the block keys stop at, and what a focused
 * one says it can do. A block's number is its place among the article's blocks, Lo's own, never a
 * path, an id or a heading from the overview.
 */

import type { OverviewBlock } from '@lo/artifact';

import type { Target } from '../commands/targets.ts';
import { goingTo } from '../markdown/links.ts';
import { isRecord } from '../markdown/scope.ts';

/**
 * One of the buttons on a focused block's chip: a command of the overview's that runs on the block,
 * by its id, which the chip draws with its label and its key.
 */
export interface BlockHint {
  /** The command, by its id: `overview.follow`. */
  readonly command: string;
  /** What it runs on, as a key pressed on the block would: the block, as the app names it. */
  readonly target?: Target | undefined;
}

/**
 * Whether the block keys stop at `block`: it holds something to act on. Code, figures,
 * walkthroughs, tabs and folds always do, and so does a glossary with a term, whose rows are stops
 * for `Tab`; prose does when it holds a video or a link: to code, a term, a section, a note or a web
 * page Lo opens.
 */
export function isStop(block: OverviewBlock): boolean {
  switch (block.kind) {
    case 'excerpt':
    case 'figure':
    case 'walkthrough':
    case 'tabs':
    case 'details':
      return true;
    case 'paragraph':
    case 'list':
    case 'table':
    case 'quote':
    case 'alert':
    case 'footnotes':
      return holds(block, isLink) || holds(block, isVideo);
    case 'glossary':
      return block.terms.length > 0 || holds(block, isLink) || holds(block, isVideo);
    case 'heading':
    case 'code':
    case 'rule':
    case 'suggestion':
      return false;
    default:
      block satisfies never;
      throw new Error(`A kind of block Lo doesn’t know: ${JSON.stringify(block)}.`);
  }
}

/**
 * What a focused block's chip offers, by its kind: the commands its keys run there. A fold's one
 * command reads as what it does to the fold, "Expand" or "Collapse". A heading the block keys stop
 * at is a collapsed section's, whose one command expands it.
 */
export function blockHints(block: OverviewBlock): readonly BlockHint[] {
  switch (block.kind) {
    case 'excerpt':
      return [FOLLOW];
    case 'walkthrough':
      return [STEP, FOLLOW];
    case 'figure':
      return block.parts.length > 0 ? [LINK, FOLLOW] : [];
    case 'tabs':
      return [STEP];
    case 'details':
    case 'heading':
      return [FOLLOW];
    case 'paragraph':
    case 'list':
    case 'table':
    case 'quote':
    case 'alert':
    case 'footnotes':
    case 'glossary':
      // A video has its own keys, and nothing to open.
      return holds(block, isVideo) && !holds(block, isLink) ? [LINK] : [LINK, FOLLOW];
    case 'code':
    case 'rule':
    case 'suggestion':
      return [];
    default:
      block satisfies never;
      throw new Error(`A kind of block Lo doesn’t know: ${JSON.stringify(block)}.`);
  }
}

const FOLLOW: BlockHint = { command: 'overview.follow' };
const STEP: BlockHint = { command: 'overview.nextStep' };
const LINK: BlockHint = { command: 'overview.nextLink' };

/**
 * Whether `block` holds a node that `is` finds, however deep. It walks with an explicit stack, so
 * no tree can overflow it.
 */
function holds(block: OverviewBlock, is: (node: Record<string, unknown>) => boolean): boolean {
  const stack: unknown[] = [block];
  while (stack.length > 0) {
    const value = stack.pop();
    if (Array.isArray(value)) {
      for (const item of value as unknown[]) stack.push(item);
      continue;
    }
    if (!isRecord(value)) continue;
    if (is(value)) return true;
    for (const field of Object.values(value)) if (typeof field === 'object') stack.push(field);
  }
  return false;
}

/** Whether `node`, in a block, is a video, whose controls `Tab` goes to. */
function isVideo(node: Record<string, unknown>): boolean {
  return node['kind'] === 'video';
}

/**
 * Whether `node`, in a block, is drawn as a link: a link, a mention or a note's mark, and one to the
 * web only when it leads somewhere (`goingTo`). An image is only looked at.
 */
function isLink(node: Record<string, unknown>): boolean {
  const { kind, target, url } = node;
  if (kind === 'footnoteReference') return true;
  if (kind === 'mention' && typeof url === 'string') {
    return goingTo(url) !== undefined;
  }
  if (kind !== 'link' || !isRecord(target)) return false;
  if (target['kind'] === 'web') {
    return typeof target['url'] === 'string' && goingTo(target['url']) !== undefined;
  }
  return true;
}
