/**
 * Makes something three times: what the last gave, and how long the quickest took, in milliseconds.
 * For a test that work stays small: a busy machine can pause any one run for longer than it takes.
 */
export async function quickest<T>(
  make: () => T | Promise<T>,
): Promise<{ made: T; elapsed: number }> {
  const run = async () => {
    const started = performance.now();
    const made = await make();
    return { made, elapsed: performance.now() - started };
  };
  const [first, second, last] = [await run(), await run(), await run()];
  return { made: last.made, elapsed: Math.min(first.elapsed, second.elapsed, last.elapsed) };
}
