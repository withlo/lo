// The comments' jobs in the background process: a post's text as Lo's tree, from GitHub's rendering
// of it once main has read that, or from its Markdown, which shows until then unless its tree says
// it shows raw HTML (`raw`), or when the rendering can't be read or made into a tree; comments'
// openings as one line of plain text; and a file attached to a comment, checked and with its
// metadata taken out, as it's uploaded. Nothing here calls Node or Electron.

import type { AttachmentRefusal, Metadata } from '@lo/github';
import { DEFAULT_LIMITS, type Tree } from '@lo/markdown';
import { z } from 'zod';

import { reply } from '../../ipc/contract.ts';
import { defineJobs } from '../../ipc/jobs.ts';
import { ATTACHMENT_LIMIT, fileName } from './contract.ts';

/**
 * The most characters of GitHub's rendering a post's tree is made from: as many as `@lo/markdown`
 * reads bytes of it. A longer rendering is more bytes than that, and the post shows from its
 * Markdown, as it would past the limit.
 */
export const HTML_LIMIT = DEFAULT_LIMITS.html;

/**
 * The most characters of a post's Markdown sent: four times GitHub's limit for a body, which counts
 * characters as code points, and more than `@lo/markdown` reads of it.
 */
export const MARKDOWN_LIMIT = 4 * DEFAULT_LIMITS.length;

/** A repository as GitHub allows its owner and name. */
const repo = z.strictObject({
  owner: z.string().min(1).max(39),
  name: z.string().min(1).max(100),
});

/** What `comments.render` takes. */
export const renderInput = z.strictObject({
  /** GitHub's rendering of the post, once main has read it; until then, null. */
  html: z.string().max(HTML_LIMIT).nullable(),
  /** The post's Markdown, which shows until its rendering is there, or when that can't be read. */
  markdown: z.string().max(MARKDOWN_LIMIT),
  /** The repository the post is in, which `#123` and the like refer to. */
  repo,
  /** The address of the page the post is on, which relative links resolve against. */
  page: z.string().max(8192),
});
export type RenderInput = z.output<typeof renderInput>;

/** What `comments.written` takes: what `render` does of a post with no HTML. */
export const writtenInput = renderInput.omit({ html: true });
export type WrittenInput = z.output<typeof writtenInput>;

/** The longest an excerpt of a comment is, in characters, its ellipsis included. */
export const EXCERPT = 120;

/** The most comments one `comments.excerpts` reads. */
export const EXCERPTS_AN_ASK = 500;

/** The most characters of Markdown, all comments' together, one `comments.excerpts` reads. */
export const EXCERPTS_CHARACTERS = 1_048_576;

/**
 * What `comments.excerpts` takes: comments' Markdown, each read in full, since cutting it first
 * could leave half a link or an image to show.
 */
export const excerptsInput = z
  .strictObject({
    bodies: z.array(z.string().max(MARKDOWN_LIMIT)).max(EXCERPTS_AN_ASK),
  })
  .refine(
    ({ bodies }) => bodies.reduce((all, body) => all + body.length, 0) <= EXCERPTS_CHARACTERS,
    'That is more Markdown than one ask reads.',
  );
export type ExcerptsInput = z.output<typeof excerptsInput>;

/** A post's tree. */
export interface Rendered {
  tree: Tree;
}

/**
 * What `comments.prepare` takes: a file's name, and its bytes, or nothing for one larger than
 * {@link ATTACHMENT_LIMIT}, which no kind may be, so it isn't read.
 */
export const prepareInput = z.strictObject({
  name: fileName,
  bytes: z
    .instanceof(Uint8Array)
    .refine((bytes) => bytes.byteLength <= ATTACHMENT_LIMIT)
    .nullable(),
});
export type PrepareInput = z.output<typeof prepareInput>;

/**
 * A file ready to upload: its name, the bytes to send, what Lo took out of it, and whether GitHub
 * takes it only on a paid plan; or why Lo won't attach it, which the comment box words.
 */
export type Prepared =
  | {
      kind: 'prepared';
      name: string;
      bytes: Uint8Array<ArrayBuffer>;
      metadata: Metadata;
      paidPlan: boolean;
    }
  | { kind: 'refused'; refusal: AttachmentRefusal };

export const contract = defineJobs('comments', {
  /** A post's text as Lo's tree: from its HTML when given, else from its Markdown. */
  render: { input: renderInput, reply: reply<Rendered>() },
  /** The text of a comment being written, or sent, as Lo's tree, from its Markdown. */
  written: { input: writtenInput, reply: reply<Rendered>() },
  /**
   * Each comment's opening as one line of plain text, for a collapsed thread and the threads panel:
   * its words, with none of its Markdown's syntax, in the order of `bodies`.
   */
  excerpts: { input: excerptsInput, reply: reply<string[]>() },
  /**
   * A file to attach, checked as GitHub takes it, by its name, its bytes and their size, with its
   * metadata taken out.
   */
  prepare: { input: prepareInput, reply: reply<Prepared>() },
});
