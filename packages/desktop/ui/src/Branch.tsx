import { withoutBidi } from './controls.ts';
import { Tooltip } from './Tooltip.tsx';

export interface BranchProps {
  /** The branch's name, as GitHub has it. */
  name: string;
  /** The branch a pull request merges into, a step quieter than the one it merges from. */
  base?: boolean | undefined;
}

/**
 * A branch's name, in code type, cut short with its whole name as its tooltip while it's cut. A
 * name is the pull request author's text, so it's drawn without the characters that turn text
 * around.
 */
export function Branch({ name, base = false }: BranchProps) {
  const shown = withoutBidi(name);
  return (
    <Tooltip label={shown} cut>
      {/* A flex box, so the name is centred in it, and it sits on the line of a sentence it's in: a
          box that cut the name itself would stand on that line by its bottom edge. */}
      <span
        className={`lo-selectable inline-flex h-20 max-w-tab-w min-w-0 items-center rounded-xs bg-hover px-6 code-small ${base ? 'text-fg-muted' : 'text-fg'}`}
      >
        <span className="min-w-0 truncate">{shown}</span>
      </span>
    </Tooltip>
  );
}
