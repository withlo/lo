// Which overview workflow a repository has: the one that adds the terms that wait for a pull request
// to its definitions as that merges. The window asks only where a merged pull request's terms didn't
// join, to say whether the workflow is out of date or missing. So its file is read then, as the
// tab's account, and once for each repository until Lo quits. Nothing here calls Electron.

import { workflowFile, type GithubClient, type RepoRef, type WorkflowFile } from '@lo/github';

import type { Acting } from '../../tab/contract.ts';
import type { RepoWorkflow } from '../contract.ts';

/**
 * What the file starts with in every version the skill's installer has written, and one a team wrote
 * for itself doesn't: the installer never writes over that.
 */
const MARK = "# Lo's overview workflow, written by `npx @withlo/overview install --repo`";

/** Which workflow `file` is: the installer's, by the one version of the checker it runs. */
export function workflowIn(file: WorkflowFile): RepoWorkflow {
  switch (file.kind) {
    case 'none':
      return { kind: 'none' };
    case 'other':
      return { kind: 'unknown' };
    case 'file': {
      if (!file.text.startsWith(MARK)) return { kind: 'unknown' };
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

export interface WorkflowsOptions {
  /** Runs `request` as `acting`, in its account's queue. */
  github: <T>(acting: Acting, request: (client: GithubClient) => Promise<T>) => Promise<T>;
  log: (line: string) => void;
}

/** Each repository's overview workflow, as it was the first time the window asked. */
export class Workflows {
  readonly #options: WorkflowsOptions;
  readonly #known = new Map<string, Promise<RepoWorkflow>>();

  constructor(options: WorkflowsOptions) {
    this.#options = options;
  }

  /** `repository`'s, read as `acting`, unless it's known. One that can't be read is asked again. */
  of(acting: Acting, repository: RepoRef): Promise<RepoWorkflow> {
    const { key } = repository;
    const known = this.#known.get(key);
    if (known) return known;
    const { github, log } = this.#options;
    const reading = github(acting, (client) => workflowFile(client, repository)).then(
      workflowIn,
      (error: unknown): RepoWorkflow => {
        this.#known.delete(key);
        const why = error instanceof Error ? error.message : String(error);
        log(`reading ${repository.toString()}'s overview workflow: ${why}`);
        return { kind: 'unknown' };
      },
    );
    this.#known.set(key, reading);
    return reading;
  }
}
