// Posts' HTML for a view of a pull request's tab: what an earlier read kept (`renderings.ts`), at once,
// and as GitHub renders it now, read through the view's account's poller as the window asks. Either
// way its attachments are at their lasting addresses (`signatures.ts`).

import { GithubError, PullRef, type Poller, type RenderedBodies } from '@lo/github';

import { IpcError } from '../../../ipc/contract.ts';
import type { PullTabInfo } from '../../tab/service.ts';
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
  readonly renderings: Pick<Renderings, 'read' | 'keeping' | 'forget'>;
}

/** The HTML kept of posts on view `id`, as {@link BodiesService.kept} says. */
export async function keptBodies(
  sources: Pick<BodiesSources, 'pull' | 'renderings'>,
  id: string,
  { posts, description }: AskedPosts,
): Promise<KeptBodies> {
  const info = sources.pull(id);
  if (info?.acting?.kind !== 'account') return { description: undefined, bodies: new Map() };
  const { login } = info.acting;
  const [described, ...read] = await Promise.all([
    description === undefined
      ? undefined
      : sources.renderings.read(login, { post: pullOf(info).key, markdown: description }),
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
