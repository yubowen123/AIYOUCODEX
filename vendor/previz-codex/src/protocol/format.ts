/** Tidy numbers for what gets written into files. */

/** Deep copy with every number rounded, so files stay small and diffs stay quiet. */
export function roundNumbers<T>(value: T, digits = 4): T {
  const factor = 10 ** digits;
  const visit = (input: unknown): unknown => {
    if (typeof input === 'number') {
      const rounded = Math.round(input * factor) / factor;
      return Object.is(rounded, -0) ? 0 : rounded;
    }
    if (Array.isArray(input)) return input.map(visit);
    if (input !== null && typeof input === 'object') {
      const output: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(input)) {
        if (item !== undefined) output[key] = visit(item);
      }
      return output;
    }
    return input;
  };
  return visit(value) as T;
}
