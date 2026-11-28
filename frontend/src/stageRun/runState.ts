/**
 * stageRun/runState.ts: a desk stage's run dialog state, as a reducer: what stage the
 * dialog is in and how many commentary lines it has shown so far.
 *
 * Where it sits: stageStream (events) and the pacing timer -> [runState]
 * -> SlottingContext / BestexContext -> SlottingDialog / BestexDialog.
 *
 * BUSINESS: every desk stage the visitor runs from the sidebar (Product Slotting from
 *   Step 5b, Best Execution from Step 6f) goes through the same dialog stages:
 *   closed -> confirm ("Run ...?") -> running (commentary, line by line)
 *   -> done ("Loan Tape updated") -> closed. A refused or failed run shows "error".
 * TECH:
 *   - A reducer is a pure function (state, action) -> new state. React's useReducer
 *     hook keeps the state and redraws the dialog after each action, and the
 *     function can be tested on its own, with no screen.
 *   - Generic in R, the stage's status type (SlottingStatus, BestexStatus): the done
 *     event carries it, and nothing here looks inside it. TypeScript generics (<R>)
 *     let one reducer serve both stages with full type checking.
 *   - The server sends every step at once, so "received" fills up almost instantly;
 *     "shown" counts how many of them the dialog has revealed. Each pacing tick
 *     reveals one more. The run is "done" only when every received step is shown
 *     AND the done event has arrived, whichever comes last.
 *   - Moved here from slotting/runState.ts in Step 6f; that file now names the
 *     slotting version of these types.
 */
import type { StepEvent } from "./stageStream";

export type Stage = "closed" | "confirm" | "running" | "done" | "error";

export interface RunState<R> {
  stage: Stage;
  /** Steps received from the server, in order. */
  received: StepEvent[];
  /** How many of them the dialog shows as finished. */
  shown: number;
  /** BUSINESS: the done event: the run time and the totals. */
  result: R | null;
  /** BUSINESS: why the run did not finish (a run already going, a failure). */
  error: string | null;
}

export type RunAction<R> =
  | { type: "open" }
  | { type: "cancel" }
  | { type: "start" }
  | { type: "step"; step: StepEvent }
  | { type: "done"; result: R }
  | { type: "failed"; message: string }
  | { type: "tick" }
  | { type: "showAll" }
  | { type: "close" };

/** TECH: the closed dialog. `never` fits every R, so one constant serves every stage. */
export const INITIAL_RUN: RunState<never> = { stage: "closed", received: [], shown: 0, result: null, error: null };

/**
 * TECH: running becomes done once every received step is shown and the result is in.
 */
function settle<R>(state: RunState<R>): RunState<R> {
  if (state.stage === "running" && state.result && state.shown >= state.received.length) {
    return { ...state, stage: "done" };
  }
  return state;
}

/**
 * The reducer.
 * BUSINESS: open shows the confirm question; start begins a fresh run; cancel and
 *   close put the dialog away. Steps and the result arrive from the stream; ticks
 *   reveal one line each. A failure stops the run with its message.
 * TECH: actions that do not fit the stage (a late tick after close) change nothing.
 */
export function runReducer<R>(state: RunState<R>, action: RunAction<R>): RunState<R> {
  switch (action.type) {
    case "open":
      return state.stage === "closed" || state.stage === "error" ? { ...INITIAL_RUN, stage: "confirm" } : state;
    case "cancel":
      return state.stage === "confirm" || state.stage === "error" ? INITIAL_RUN : state;
    case "start":
      return state.stage === "confirm" ? { ...INITIAL_RUN, stage: "running" } : state;
    case "step":
      return state.stage === "running" ? { ...state, received: [...state.received, action.step] } : state;
    case "done":
      return state.stage === "running" ? settle({ ...state, result: action.result }) : state;
    case "failed":
      return state.stage === "running" || state.stage === "confirm"
        ? { ...state, stage: "error", error: action.message } : state;
    case "tick":
      return state.stage === "running"
        ? settle({ ...state, shown: Math.min(state.shown + 1, state.received.length) }) : state;
    case "showAll":
      return state.stage === "running" ? settle({ ...state, shown: state.received.length }) : state;
    case "close":
      return INITIAL_RUN;
    default:
      return state;
  }
}

/**
 * What the progress line shows.
 * BUSINESS: "62%" and "Step 8 of 13 · Matching LLB tiers": the percent of the last
 *   line shown, and the step being worked on next (or "all done").
 * TECH: steps is the run's step count once any step has arrived (0 before).
 */
export function progress<R>(state: RunState<R>): { percent: number; current: StepEvent | null; steps: number } {
  const last = state.shown > 0 ? state.received[state.shown - 1] : null;
  const current = state.received[state.shown] ?? null;
  const steps = state.received[0]?.steps ?? 0;
  return { percent: state.stage === "done" ? 100 : last?.percent ?? 0, current, steps };
}
