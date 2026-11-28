/**
 * slotting/slottingStream.ts: start a Product Slotting run and read its events as they stream.
 *
 * Where it sits: SlottingContext -> [slottingStream] -> stageRun/stageStream.ts
 * -> POST /api/slotting/run (Server-Sent Events, backend/app/slotting_api.py).
 *
 * BUSINESS: the visitor watches the run step by step: each check with what it found
 *   ("312 Jumbo and Non-QM loans have no agency pool"), then the totals.
 * TECH: since Step 6f the stream reader is shared with Best Execution
 *   (stageRun/stageStream.ts); this file is the slotting call, with the done event
 *   typed as a SlottingStatus. The event shapes mirror backend/app/slotting.py
 *   (SlottingRun) and slotting_api.py (done = the status; error = a message).
 */
import type { SlottingStatus } from "../api/types";
import { runStage, type StageEvent } from "../stageRun/stageStream";

export type { StepEvent } from "../stageRun/stageStream";

/** BUSINESS: the run's events: each step, then the totals (or why it stopped). */
export type SlottingEvent = StageEvent<SlottingStatus>;

/**
 * Run Product Slotting; call onEvent for each event as it arrives.
 * TECH: resolves when the stream ends. Throws ApiError for an HTTP error before the
 *   stream (409: a run is already going), and the AbortError if the caller aborts.
 */
export function runSlotting(onEvent: (event: SlottingEvent) => void, signal?: AbortSignal): Promise<void> {
  return runStage<SlottingStatus>("/api/slotting/run", onEvent, signal);
}
