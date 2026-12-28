// Posts' HTML for a view of a pull request's tab: what an earlier read kept (`renderings.ts`), at once,
// and as GitHub renders it now, read through the view's account's poller as the window asks. A
// description none is kept of is read while its timeline is on its way, before the window can ask.
// Either way its attachments are at their lasting addresses (`signatures.ts`).

import { GithubError, PullRef, type Poller, type RenderedBodies } from '@lo/github';
import { mayHoldHtml } from '@lo/markdown';

import { IpcError } from '../../../ipc/contract.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import { READY_WITHIN } from '../contract.ts';
import type { AskedPosts, KeptBodies } from '../service.ts';
import type { Renderings } from './renderings.ts';
import type { ReadAgain, Signatures } from './signatures.ts';

/**
 * What reading posts needs: the views of pull requests' tabs, each account's poller, what keeps
 * the addresses GitHub signed in them, and what keeps their HTML.
 */
export interface BodiesSources {
  pull(id: string): PullTabInfo | undefined;
  poller(login: string): Promise<Pick<Poller, 'renderedBodies'>>;
  readonly signatures: Pick<Signatures, 'take'>;
  readonly renderings: Pick<Renderings, 'read' | 'has' | 'keeping' | 'forget'>;
  readonly ahead: Ahead;
}

/** How many descriptions' HTML waits for its Markdown at once: the last ones read. */
const MOST_AHEAD = 4;

/**
 * How long one still on its way is waited for where its description may hold HTML, in milliseconds:
 * half of what the window waits, which leaves it the rest to draw the posts from the answer.
 */
export const AHEAD_WITHIN = READY_WITHIN / 2;

/** How long one is held, in milliseconds: the description may have been edited since. */
export const AHEAD_FOR = 60_000;

/** Descriptions' HTML read before their Markdown is in, each until it's first asked for. */
export class Ahead {
  /** By account and pull request, in the order they were read, each with when that was. */
  readonly #reads = new Map<string, { at: number; html: Promise<string | undefined> }>();

  /** Holds what `read` brings of `pull`'s description as account `login`. One that fails says nothing. */
  hold(login: string, pull: PullRef, read: Promise<string | undefined>): void {
    const html = read.catch(() => undefined);
    this.#reads.set(keyOf(login, pull), { at: Date.now(), html });
    const [oldest] = this.#reads.keys();
    if (this.#reads.size > MOST_AHEAD && oldest !== undefined) this.#reads.delete(oldest);
  }

  /** What was read of it, which it lets go of, or nothing if it isn't in `within` milliseconds. */
  async take(login: string, pull: PullRef, within: number): Promise<string | undefined> {
    const key = keyOf(login, pull);
    const read = this.#reads.get(key);
    this.#reads.delete(key);
    if (read === undefined || Date.now() - read.at > AHEAD_FOR) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), within);
    });
    const html = await Promise.race([read.html, late]);
    clearTimeout(timer);
    return html;
  }
}

function keyOf(login: string, pull: PullRef): string {
  return `${login.toLowerCase()} ${pull.key}`;
}

/** Reads the HTML of view `id`'s description, as {@link BodiesService.ahead} says. */
export async function readAhead(sources: BodiesSources, id: string): Promise<void> {
  const info = sources.pull(id);
  if (info?.acting?.kind !== 'account' || info.run) return;
  const { login } = info.acting;
  const pull = pullOf(info);
  if (await sources.renderings.has(login, pull.key)) return;
  const read = async () =>
    (await (await sources.poller(login)).renderedBodies(pull, [], { description: true }))
      .description;
  const taken = async () => {
    const html = await read();
    return html === undefined ? undefined : sources.signatures.take(login, html, read);
  };
  sources.ahead.hold(login, pull, taken());
}

/** The HTML kept of posts on view `id`, as {@link BodiesService.kept} says. */
export async function keptBodies(
  sources: Pick<BodiesSources, 'pull' | 'renderings' | 'ahead'>,
  id: string,
  { posts, description }: AskedPosts,
): Promise<KeptBodies> {
  const info = sources.pull(id);
  if (info?.acting?.kind !== 'account') return { description: undefined, bodies: new Map() };
  const { login } = info.acting;
  const pull = pullOf(info);
  const describe = async (markdown: string) =>
    (await sources.renderings.read(login, { post: pull.key, markdown })) ??
    // One that can't hold HTML draws from its Markdown, so it waits for nothing.
    (await sources.ahead.take(login, pull, mayHoldHtml(markdown) ? AHEAD_WITHIN : 0));
  const [described, ...read] = await Promise.all([
    description === undefined ? undefined : describe(description),
    ...posts.map(({ id: post, markdown }) => sources.renderings.read(login, { post, markdown })),
  ]);
  const bodies = posts.flatMap((post, at) => {
    const html = read[at];
    return html === undefined ? [] : [[post.id, html] as const];
  });
  return { description: described, bodies: new Map(bodies) };
}

/** Reads posts' HTML for view `id`, as {@link BodiesService.read} says. */
export async function readBodies(
  sources: BodiesSources,
  id: string,
  asked: AskedPosts,
): Promise<RenderedBodies> {
  const info = sources.pull(id);
  if (!info) throw new IpcError('missing', 'There’s no pull request’s tab with that id.');
  if (info.run) throw new IpcError('refused', 'A run of layers has no posts of its own.');
  const { acting } = info;
  if (acting?.kind === 'anonymous') throw new IpcError('refused', 'Sign in to see comments.');
  if (acting === undefined) {
    throw new IpcError('refused', 'The tab hasn’t worked out its account yet.');
  }
  const { login } = acting;
  const pull = pullOf(info);
  const read = async (ids: readonly string[], description: boolean) =>
    (await sources.poller(login)).renderedBodies(pull, ids, { description });
  const taken = (html: string, again: ReadAgain) => sources.signatures.take(login, html, again);
  const keep = sources.renderings.keeping(login);
  try {
    const { description, bodies, gone } = await read(
      asked.posts.map(({ id: post }) => post),
      asked.description !== undefined,
    );
    const described =
      description === undefined
        ? undefined
        : taken(description, async () => (await read([], true)).description);
    const made = new Map(
      [...bodies].map(([post, html]) => [
        post,
        taken(html, async () => (await read([post], false)).bodies.get(post)),
      ]),
    );
    const { description: markdown } = asked;
    sources.renderings.forget(login, [
      ...gone,
      ...(markdown !== undefined && described === undefined ? [pull.key] : []),
    ]);
    keep([
      ...(described === undefined || markdown === undefined
        ? []
        : [{ post: pull.key, markdown, html: described }]),
      ...asked.posts.flatMap((post) => {
        const html = made.get(post.id);
        return html === undefined ? [] : [{ post: post.id, markdown: post.markdown, html }];
      }),
    ]);
    return { description: described, bodies: made, gone };
  } catch (error) {
    if (error instanceof GithubError) {
      if (error.refusesAccess()) {
        sources.renderings.forget(login, [pull.key, ...asked.posts.map(({ id: post }) => post)]);
      }
      throw new IpcError('failed', `Couldn’t read the comments: ${error.message}`);
    }
    throw error;
  }
}

function pullOf({ repository, number }: PullTabInfo): PullRef {
  return new PullRef(repository.owner, repository.name, number);
}
