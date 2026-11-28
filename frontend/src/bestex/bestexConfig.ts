/**
 * bestex/bestexConfig.ts: how fast the Best Execution dialog shows its steps.
 *
 * Where it sits: [bestexConfig] -> BestexContext.tsx (the pacing timer).
 *
 * BUSINESS: the server prices the whole tape in well under a second and sends every
 *   step at once. The dialog shows one commentary line at a time, so a visitor can
 *   read what each step found. ILLUSTRATIVE display choices, not engine timings
 *   (docs/decisions.md, "The server runs at full speed; the screen paces the
 *   commentary").
 * TECH: times in milliseconds. Nine steps at stepMs 400 show the run in about 3.6 s;
 *   Best Execution's lines are longer than slotting's (350 ms), so each stays a little
 *   longer. doneHoldMs is how long the summary, with its pickup, stays before the
 *   dialog closes by itself. With prefers-reduced-motion every line shows at once.
 */
export const bestexConfig = {
  stepMs: 400,
  doneHoldMs: 2500,
} as const;
