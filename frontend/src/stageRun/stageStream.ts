/**
 * stageRun/stageStream.ts: start a desk stage's run and read its events as they stream.
 *
 * Where it sits: SlottingContext / BestexContext -> [stageStream]
 * -> POST /api/slotting/run or /api/bestex/run (Server-Sent Events,
 * backend/app/slotting_api.py, backend/app/bestex_api.py) -> each event -> the dialog.
 *
 * BUSINESS: the visitor watches the run step by step: each step with what it found
 *   ("312 Jumbo and Non-QM loans have no agency pool", "Built 4,753 options for
 *   1,467 loans"), then the totals.
 * TECH:
 *   - Both stages stream the same three event types (step, done, error), so one
 *     reader serves both; generic in R, the done event's status type. Moved here
 *     from slotting/slottingStream.ts in Step 6f.
 *   - Same wire format as Ask the Tape's stream, so the block splitter and parser are
 *     reused from ask/askStream.ts. fetch() rather than EventSource, because the run
 *     is a POST.
 *   - A run already going is an HTTP 409 before any stream starts, which becomes an
 *     ApiError with the server's message.
 *   - The event shapes are written here by hand: OpenAPI describes JSON responses, not
 *     the events inside a stream. They mirror the back end's run classes (SlottingRun,
 *     BestexRun: done = the status; error = a message); the e2e tests run them end to end.
 */
import { readJson } from "../api/client";
import { parseSseBlock, splitSseBlocks } from "../ask/askStream";

/**
 * One finished step.
 * BUSINESS: name says what was done ("Checking products"); line what it found.
 * TECH: step counts from 1 to steps; percent is the server's, 0 to 100.
 */
export interface StepEvent {
  step: number;
  steps: number;
  kind: string;
  name: string;
  percent: number;
  line: string;
}

/** BUSINESS: a run's events: each step, then the totals (or why it stopped). */
export type StageEvent<R> =
  | { type: "step"; data: StepEvent }
  | { type: "done"; data: R }
  | { type: "error"; data: { message: string } };

/**
 * Run a stage at `url`; call onEvent for each event as it arrives.
 * TECH: resolves when the stream ends. Throws ApiError for an HTTP error before the
 *   stream (409: a run is already going), and the AbortError if the caller aborts.
 */
export async function runStage<R>(url: string, onEvent: (event: StageEvent<R>) => void,
  signal?: AbortSignal): Promise<void> {
  const res = await fetch(url, {
    method: "POST",
    headers: { Accept: "text/event-stream" },
    signal,
  });
  if (!res.ok || !res.body) {
    await readJson(res); // TECH: throws ApiError with the server's "detail"
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    // TECH: stream: true keeps a multi-byte character (the "·") split across chunks intact.
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const { blocks, rest } = splitSseBlocks(done ? `${buffer}\n\n` : buffer);
    buffer = rest;
    for (const block of blocks) {
      const event = parseSseBlock(block) as StageEvent<R> | null;
      if (event) onEvent(event);
    }
    if (done) return;
  }
}
