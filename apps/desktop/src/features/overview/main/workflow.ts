// Which overview workflow a repository has: the one that adds the terms that wait for a pull request
// to its definitions as that merges. The window asks only where a merged pull request's terms didn't
// join, to say whether the workflow is out of date or missing. That's rare, so its file is read each
// time, and one put right is never said to be wrong. Nothing here calls Electron.

import { workflowFile, type GithubClient, type RepoRef, type WorkflowFile } from '@lo/github';

import type { RepoWorkflow } from '../contract.ts';

/** Which workflow `file` is: the installer's, by the one version of the checker it runs. */
export function workflowIn(file: WorkflowFile): RepoWorkflow {
  switch (file.kind) {
    case 'none':
      return { kind: 'none' };
    case 'other':
      return { kind: 'unknown' };
    case 'file': {
      // Every version the skill's installer has written starts so, and one a team wrote for itself
      // doesn't: the installer never writes over that.
      const mark = file.text.startsWith(
        "# Lo's overview workflow, written by `npx @withlo/overview install --repo`",
      );
      if (!mark) return { kind: 'unknown' };
      const runs = file.text.matchAll(/@withlo\/overview@(\S+)/g);
      const [version, ...others] = new Set([...runs].map((run) => run[1]));
      return version !== undefined && others.length === 0 && /^\d+\.\d+\.\d+$/.test(version)
        ? { kind: 'installed', version }
        : { kind: 'unknown' };
    }
    default:
      file satisfies never;
      return { kind: 'unknown' };
  }
}

/** The reads on their way, by their repository's key: two tabs that ask at once share one. */
const reading = new Map<string, Promise<RepoWorkflow>>();

/** Which `repository` has now, read with `read`, which runs a request as the tab's account. */
export function workflowOf(
  repository: RepoRef,
  read: (request: (client: GithubClient) => Promise<WorkflowFile>) => Promise<WorkflowFile>,
): Promise<RepoWorkflow> {
  const { key } = repository;
  const under = reading.get(key);
  if (under) return under;
  const now = read((client) => workflowFile(client, repository))
    .then(workflowIn)
    .finally(() => reading.delete(key));
  reading.set(key, now);
  return now;
}
