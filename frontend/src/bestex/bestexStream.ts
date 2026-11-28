/**
 * bestex/bestexStream.ts: start a Best Execution run and read its events as they stream.
 *
 * Where it sits: BestexContext -> [bestexStream] -> stageRun/stageStream.ts
 * -> POST /api/bestex/run (Server-Sent Events, backend/app/bestex_api.py).
 *
 * BUSINESS: the visitor watches the tape being priced, step by step: the slots
 *   loaded, the price file and its Current month, the options built, then the winners
 *   and the pickup over TBA.
 * TECH: the shared stage reader (stageRun/stageStream.ts) with the done event typed as
 *   a BestexStatus. The event shapes mirror backend/app/bestex.py (BestexRun: nine
 *   steps) and bestex_api.py (done = the status; error = a message: busy, not
 *   slotted, no price file, failed).
 */
import type { BestexStatus } from "../api/types";
import { runStage, type StageEvent } from "../stageRun/stageStream";

/** BUSINESS: the run's events: each step, then the totals (or why it stopped). */
export type BestexEvent = StageEvent<BestexStatus>;

/**
 * Run Best Execution; call onEvent for each event as it arrives.
 * TECH: resolves when the stream ends. Throws ApiError for an HTTP error before the
 *   stream (409: a run is already going), and the AbortError if the caller aborts.
 */
export function runBestex(onEvent: (event: BestexEvent) => void, signal?: AbortSignal): Promise<void> {
  return runStage<BestexStatus>("/api/bestex/run", onEvent, signal);
}
