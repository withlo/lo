import { exactly } from './formats.ts';
import { useTip } from './Tips.tsx';

export interface TimeProps {
  /** The time, in ISO 8601, as GitHub gives one. */
  at: string;
  /** What it says in a line: "2 h ago". */
  children: string;
  /** What its tooltip says of the exact time: "Edited Nov 12, 2026, 14:05". That alone, without. */
  says?: ((exact: string) => string) | undefined;
}

/**
 * When something happened, in a few words, with the day and time in the tooltip it shares with what's
 * around it (`TipsProvider`), and as its description to a screen reader.
 */
export function Time({ at, children, says = (exact) => exact }: TimeProps) {
  const exact = exactly(Date.parse(at));
  const tip = useTip(exact === '' ? undefined : says(exact));
  return (
    <time dateTime={at} {...tip}>
      {children}
    </time>
  );
}
