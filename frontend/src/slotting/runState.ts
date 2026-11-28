/**
 * slotting/runState.ts: the Product Slotting run dialog's state.
 *
 * Where it sits: stageRun/runState.ts (the shared reducer) -> [runState]
 * -> SlottingContext -> SlottingDialog.
 *
 * BUSINESS: the dialog's stages, as on the "5 · Product Slotting" board:
 *   closed -> confirm (Run Product Slotting?) -> running (commentary, line by line)
 *   -> done (Loan Tape updated) -> closed. A refused or failed run shows "error".
 * TECH: since Step 6f the reducer is shared with Best Execution
 *   (stageRun/runState.ts); this file names its slotting version, with the done
 *   event carrying a SlottingStatus, so slotting code and tests read as before.
 */
import type { SlottingStatus } from "../api/types";
import {
  INITIAL_RUN as STAGE_INITIAL, runReducer as stageReducer, type RunAction as StageRunAction,
  type RunState as StageRunState,
} from "../stageRun/runState";

export { progress } from "../stageRun/runState";
export type { Stage } from "../stageRun/runState";

/** BUSINESS: the slotting dialog's state; its result is the slotting status. */
export type RunState = StageRunState<SlottingStatus>;
/** TECH: the actions the slotting dialog's reducer takes. */
export type RunAction = StageRunAction<SlottingStatus>;

/**
 * TECH: the closed dialog and the reducer, typed for slotting, so useReducer infers
 *   a SlottingStatus result (the shared ones are generic).
 */
export const INITIAL_RUN: RunState = STAGE_INITIAL;
export const runReducer: (state: RunState, action: RunAction) => RunState = stageReducer;
