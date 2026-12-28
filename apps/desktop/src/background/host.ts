// The process's side of each port, to the window or to main: every message is checked before a job
// runs, since the window shows untrusted content and this process has Node, and main's are held to
// the same.

import { z } from 'zod';

import type { Result } from '../ipc/contract.ts';
import { jobPath, plainDataProblem, type JobReply, type Working } from '../ipc/jobs.ts';
import { findJob, type Limits, type Runner } from './runners.ts';

const request = z.strictObject({
  id: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  job: z.string().regex(jobPath),
  input: z.unknown().optional(),
});

/** Runs a job, already checked, under its limits, until `signal` says to stop it. */
export type Execute = (
  job: string,
  input: unknown,
  limits: Limits,
  signal?: AbortSignal,
) => Promise<Result<unknown>>;

const cancel = z.strictObject({
  cancel: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});

/**
 * Counts what the process is at, over every port: call it as a message comes, and what it gives once
 * that's answered. `tell` hears as the first comes, and once none is left.
 */
export function atWork(tell: (working: Working) => void): () => () => void {
  let left = 0;
  return () => {
    left += 1;
    if (left === 1) tell('busy');
    return () => {
      left -= 1;
      if (left === 0) tell('idle');
    };
  };
}

/**
 * One port's side of the process: answers each job sent on it, and stops one its sender cancels,
 * waiting or running, which then answers as `cancelled`.
 */
export function host(runners: readonly Runner[], execute: Execute) {
  const running = new Map<number, AbortController>();
  return {
    /** Takes a message from the window: what to answer it with, if anything. */
    async receive(message: unknown): Promise<JobReply | undefined> {
      const stop = cancel.safeParse(message);
      if (stop.success) {
        running.get(stop.data.cancel)?.abort();
        return undefined;
      }
      const id = idOf(message);
      const controller = new AbortController();
      if (id !== undefined) running.set(id, controller);
      try {
        return await answer(runners, execute, message, controller.signal);
      } finally {
        if (id !== undefined && running.get(id) === controller) running.delete(id);
      }
    },
  };
}

/**
 * Answers a message from the window: the job's result, or why it didn't run. A message without
 * an id to answer under gets no answer. Before any schema looks at it, the message must be plain
 * data within limits, so a small message can't expand into a huge check (an array with holes, say).
 */
export async function answer(
  runners: readonly Runner[],
  execute: Execute,
  message: unknown,
  signal?: AbortSignal,
): Promise<JobReply | undefined> {
  const problem = plainDataProblem(message);
  if (problem) {
    const id = idOf(message);
    return id === undefined
      ? undefined
      : fail(id, 'invalid', `The job request can’t be read: ${problem}.`);
  }
  const parsed = request.safeParse(message);
  if (!parsed.success) {
    const id = idOf(message);
    return id === undefined ? undefined : fail(id, 'invalid', 'The job request is malformed.');
  }
  const { id, job, input } = parsed.data;
  const found = findJob(runners, job);
  if (!found) return fail(id, 'unavailable', `There’s no job named ${job}.`);
  const checked = found.spec.input.safeParse(input);
  if (!checked.success) {
    const where = checked.error.issues.map((issue) => issue.path.join('.') || 'input');
    return fail(id, 'invalid', `${job} got malformed input (${where.join(', ')}).`);
  }
  if (signal?.aborted) return fail(id, 'cancelled', `${job} was cancelled.`);
  return { id, ...(await execute(job, checked.data, found.limits, signal)) };
}

function fail(id: number, code: string, message: string): JobReply {
  return { id, ok: false, error: { code, message } };
}

/** The id a message asks to be answered under, if it has a usable one. */
export function idOf(message: unknown): number | undefined {
  if (typeof message !== 'object' || message === null || !('id' in message)) return undefined;
  const { id } = message;
  return typeof id === 'number' && Number.isSafeInteger(id) && id >= 0 ? id : undefined;
}
