// What a merge takes with it, as the merge panel lists it, and how far it has got once it's sent: a
// GitHub stack's layers, bottom first, each with its title, its review and its checks; or a chain's
// base branch moves, in order.

import { LayerList, Steps, type LayerRow, type StepItem, type StepState } from '@lo/ui';
import type { ReactNode } from 'react';

import { withoutBidi } from '../../tab/window/shared.ts';
import type { JobView, MoveStatus, Offer, Progress } from '../contract.ts';
import { withBranch } from './chips.tsx';
import { chainSteps, layerLine, numbers } from './words.ts';

/**
 * What a stack's merge says of the layers above it: "#4824 stays open and moves onto main.", and
 * once it merged, "#4824 moved onto main."
 */
function aboveLine(above: readonly number[], base: string, moved: boolean): string | undefined {
  if (above.length === 0) return undefined;
  if (moved) return `${numbers(above)} moved onto ${base}.`;
  return above.length === 1
    ? `${numbers(above)} stays open and moves onto ${base}.`
    : `${numbers(above)} stay open and move onto ${base}.`;
}

/** A line under the list. */
function Note({ text, base }: { text: string; base: string }) {
  return <p className="m-0 text-fg-muted text-small">{withBranch(text, base)}</p>;
}

/** What the merge `offer` of pull request `number`, titled `title`, takes with it, if anything. */
export function Taking({
  offer,
  number,
  title,
}: {
  offer: Pick<Offer, 'base' | 'method' | 'together'>;
  number: number;
  title: string;
}): ReactNode {
  const { together, base, method } = offer;
  switch (together?.kind) {
    case undefined:
      return null;
    case 'stack': {
      const above = aboveLine(together.above, base, false);
      const layers: LayerRow[] = [
        ...together.below.map((layer) => ({
          number: layer.number,
          title: layer.title,
          state: 'todo' as const,
          detail: layerLine(layer),
        })),
        { number, title, state: 'now' },
      ];
      return (
        <>
          <LayerList label="Layers" layers={layers} />
          {above !== undefined && <Note text={above} base={base} />}
        </>
      );
    }
    case 'chain':
      return (
        <>
          <Steps
            label="Steps"
            steps={chainSteps({ number, base, method }, together).map((step) => ({
              key: step.key,
              state: 'todo' as const,
              title: withBranch(step.title, step.branch),
              detail: step.detail,
            }))}
          />
          {together.after.length > 0 && (
            <Note text="The layers above move once it has merged, while Lo is open." base="" />
          )}
        </>
      );
    default:
      together satisfies never;
      return null;
  }
}

/** How a move stands, as a step's ball shows it. */
function stepOf(status: MoveStatus): StepState {
  switch (status) {
    case 'todo':
      return 'todo';
    case 'now':
      return 'now';
    case 'done':
    case 'unchanged':
      return 'done';
    case 'failed':
    case 'unknown':
      return 'stopped';
    case 'skipped':
      return 'skipped';
    default:
      status satisfies never;
      return 'todo';
  }
}

/** How the merge of a chain's bottom layer stands, as its step says it. */
function mergeStep(
  job: JobView,
  progress: Extract<Progress, { kind: 'chain' }>,
): Pick<StepItem, 'state' | 'detail'> {
  switch (job.state.kind) {
    case 'checking':
      return { state: 'todo' };
    case 'notSent':
      return { state: 'stopped', detail: 'Not merged' };
    case 'sending':
      return { state: progress.phase === 'before' ? 'todo' : 'now' };
    case 'pending':
      return { state: 'now', detail: 'Merging…' };
    case 'merged':
      return { state: 'done', detail: 'Merged' };
    case 'enqueued':
      return progress.phase === 'waiting'
        ? { state: 'now', detail: 'In the merge queue' }
        : { state: 'done', detail: 'Merged' };
    case 'refused':
      return { state: 'stopped', detail: 'Not merged' };
    // While Lo still reads it, the reason says so: the step shows only where it stands.
    case 'unknown':
      return { state: 'stopped', detail: 'Not confirmed' };
    // Auto-merge's writes: a chain's merge is never one.
    case 'autoMergeOn':
    case 'autoMergeOff':
      return { state: 'todo' };
    default:
      job.state satisfies never;
      return { state: 'todo' };
  }
}

/** A chain's merge as it goes: its moves and the merge, each as it stands. */
function chainProgress(job: JobView, progress: Extract<Progress, { kind: 'chain' }>): StepItem[] {
  const moves = (before: boolean) =>
    progress.moves
      .filter((move) => move.before === before)
      .map(({ move, status, detail }) => ({
        key: `${move.pr}`,
        state: stepOf(status),
        title: withBranch(`Move #${move.pr} onto ${move.to}.`, move.to),
        detail: withoutBidi(detail ?? `From ${move.from}.`),
      }));
  return [
    ...moves(true),
    {
      key: 'merge',
      title: withBranch(`Merge #${job.number} into ${job.base}.`, job.base),
      ...mergeStep(job, progress),
    },
    ...moves(false),
  ];
}

/**
 * A stack's layers as its merge goes, as GitHub's Stacks API last said, the pull request's own by the
 * `own` title its tab has.
 */
function stackProgress(
  job: JobView,
  progress: Extract<Progress, { kind: 'stack' }>,
  own: string,
): LayerRow[] {
  const going = job.state.kind === 'sending' || job.state.kind === 'pending';
  const first = progress.layers.find((layer) => layer.state !== 'merged');
  return progress.layers.map((layer) => {
    const { number } = layer;
    const title = number === job.number ? own : layer.title;
    switch (layer.state) {
      case 'merged':
        return { number, title, state: 'done', detail: 'Merged' };
      case 'closed':
        return { number, title, state: 'stopped', detail: 'Closed' };
      case 'open':
      case null:
        if (going) {
          return layer === first
            ? { number, title, state: 'now', detail: 'Merging…', working: true }
            : { number, title, state: 'todo', detail: 'Waiting' };
        }
        return job.state.kind === 'merged' || job.state.kind === 'enqueued'
          ? { number, title, state: 'done', detail: 'Merged' }
          : { number, title, state: layer === first ? 'stopped' : 'skipped' };
      default:
        layer.state satisfies never;
        return { number, title, state: 'todo' };
    }
  });
}

/** How what the merge `job` of the pull request `title` takes with it goes, if it takes anything. */
export function Going({ job, title }: { job: JobView; title: string }): ReactNode {
  const { together: progress } = job;
  switch (progress?.kind) {
    case undefined:
      return null;
    case 'stack': {
      const above = aboveLine(progress.above, job.base, job.state.kind === 'merged');
      return (
        <>
          <LayerList label="Layers" layers={stackProgress(job, progress, title)} />
          {above !== undefined && <Note text={above} base={job.base} />}
        </>
      );
    }
    case 'chain':
      return <Steps label="Steps" steps={chainProgress(job, progress)} />;
    default:
      progress satisfies never;
      return null;
  }
}
