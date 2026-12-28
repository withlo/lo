// What each line of a diff someone put in a post is. Anyone can write one, by hand or cut from a
// longer one, so a hunk's header is believed only as far as the lines after it bear it out, and out
// of a hunk a line goes by its first character, as GitHub has it.

/** What a line is: added, removed, one Git writes about those after it, or any other. */
export type DiffLine = 'added' | 'removed' | 'about' | 'same';

/** A hunk's header, with how many lines of the old and the new file it says it has. */
const HUNK = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/;

/** What Git writes over a file's hunks, a combined diff's too, and between a patch's parts. */
const ABOUT =
  /^(?:@@+ |diff --(?:git|cc|combined) |index [\da-f]+(?:,[\da-f]+)*\.\.|(?:old|new|deleted file|new file) mode |(?:rename|copy) (?:from|to) |(?:dis)?similarity index |Binary files |GIT binary patch|---?\s*$)/;

/** How `git format-patch` starts a patch: a commit's message comes next, up to its diff. */
const PATCH = /^From [\da-f]{40} /;

/** A diff's lines: a newline at its end adds none. */
export function linesOf(text: string): string[] {
  return text.replace(/\n$/, '').split('\n');
}

/** What each of `lines` is. */
export function diffLines(lines: readonly string[]): DiffLine[] {
  /** How many lines of the old file and of the new one the hunk still has. */
  let [old, fresh] = [0, 0];
  let isMessage = false;
  let isName = false;
  return lines.map((line, at) => {
    const next = lines[at + 1] ?? '';
    const hunk = HUNK.exec(line);
    if (hunk) {
      [old, fresh] = [Number(hunk[1] ?? 1), Number(hunk[2] ?? 1)];
      return 'about';
    }
    const sign = line.slice(0, 1);
    if (old > 0 || fresh > 0) {
      if (sign === '-' && old > 0) {
        old -= 1;
        return 'removed';
      }
      if (sign === '+' && fresh > 0) {
        fresh -= 1;
        return 'added';
      }
      if ((sign === ' ' || sign === '') && old > 0 && fresh > 0) {
        old -= 1;
        fresh -= 1;
        return 'same';
      }
      if (sign === '\\') return 'same';
      // It has fewer lines than its header says.
      [old, fresh] = [0, 0];
    }
    if (PATCH.test(line)) isMessage = true;
    else if (line.startsWith('diff --')) isMessage = false;
    // A file's two names. Written by hand, a removed line that starts `--` has no added one like it.
    const wasName = isName;
    isName = line.startsWith('--- ') && next.startsWith('+++ ');
    if (isName || (wasName && line.startsWith('+++ '))) return 'about';
    if (ABOUT.test(line)) return 'about';
    if (isMessage) return 'same';
    return sign === '+' ? 'added' : sign === '-' ? 'removed' : 'same';
  });
}
