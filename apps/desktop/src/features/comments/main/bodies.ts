// Posts' HTML for a view of a pull request's tab, read through its account's poller as the window
// asks, with its attachments at their lasting addresses (`signatures.ts`). Nothing is kept here: the
// window holds what it was given, in its memory only.

import { GithubError, PullRef, type Poller, type RenderedBodies } from '@lo/github';

import { IpcError } from '../../../ipc/contract.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import type { BodiesOptions } from '../service.ts';
import type { ReadAgain, Signatures } from './signatures.ts';

/**
 * What reading posts needs: the views of pull requests' tabs, each account's poller, and what keeps
 * the addresses GitHub signed in them.
 */
export interface BodiesSources {
  pull(id: string): PullTabInfo | undefined;
  poller(login: string): Promise<Pick<Poller, 'renderedBodies'>>;
  readonly signatures: Pick<Signatures, 'take'>;
}

/** Reads posts' HTML for view `id`, as {@link BodiesService.read} says. */
export async function readBodies(
  sources: BodiesSources,
  id: string,
  posts: readonly string[],
  { description }: BodiesOptions,
): Promise<RenderedBodies> {
  const info = sources.pull(id);
  if (!info) throw new IpcError('missing', 'There’s no pull request’s tab with that id.');
  if (info.run) throw new IpcError('refused', 'A run of layers has no posts of its own.');
  const { acting } = info;
  if (acting?.kind === 'anonymous') throw new IpcError('refused', 'Sign in to see comments.');
  if (acting === undefined) {
    throw new IpcError('refused', 'The tab hasn’t worked out its account yet.');
  }
  const pull = new PullRef(info.repository.owner, info.repository.name, info.number);
  const read = async (ids: readonly string[], options: BodiesOptions) =>
    (await sources.poller(acting.login)).renderedBodies(pull, ids, options);
  const taken = (html: string, again: ReadAgain) =>
    sources.signatures.take(acting.login, html, again);
  try {
    const { description: described, bodies, gone } = await read(posts, { description });
    return {
      description:
        described === undefined
          ? undefined
          : taken(described, async () => (await read([], { description: true })).description),
      bodies: new Map(
        [...bodies].map(([post, html]) => [
          post,
          taken(html, async () => (await read([post], { description: false })).bodies.get(post)),
        ]),
      ),
      gone,
    };
  } catch (error) {
    if (error instanceof GithubError) {
      throw new IpcError('failed', `Couldn’t read the comments: ${error.message}`);
    }
    throw error;
  }
}
