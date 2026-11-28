/**
 * bestex/BestexContext.tsx: Best Execution's shared state for the whole app (Step 6f).
 *
 * Where it sits: App layout -> SlottingProvider -> [BestexProvider] -> Sidebar (the
 * action), BestexDialog, Loan Tape (panel, notices, three columns, hover cards).
 *
 * BUSINESS: one Best Execution for every part of the screen: the sidebar says "Last
 *   run 4:12 PM" or "Stale: run again", the dialog runs it, and the Loan Tape gains
 *   its three columns and summary when the run finishes, wherever the visitor started
 *   it from. Best Execution prices slots, so it waits for Product Slotting, and a new
 *   slotting run makes it stale.
 * TECH:
 *   - React context, like SlottingContext: a provider puts the value in the tree and
 *     any component below reads it with useBestex().
 *   - status comes from GET /api/bestex/status when the app opens, and again whenever
 *     Product Slotting's run time changes (a new slotting clears the three columns on
 *     the server, and the status then says stale_reason "slotting"). This provider
 *     sits inside SlottingProvider so it can read that time.
 *   - The run, the pacing timer and the done hold work as in SlottingContext, with the
 *     shared reducer (stageRun/runState.ts) and Best Execution's pacing (bestexConfig.ts).
 *   - A failed status fetch leaves status null: the sidebar says nothing about a last
 *     run, and the dialog still works.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { ApiError, fetchBestexStatus } from "../api/client";
import type { BestexStatus } from "../api/types";
import { useSlotting } from "../slotting/SlottingContext";
import { INITIAL_RUN as STAGE_INITIAL, runReducer as stageReducer, type RunAction, type RunState } from "../stageRun/runState";
import { bestexConfig } from "./bestexConfig";
import { runBestex } from "./bestexStream";

/** TECH: the shared reducer and closed state, typed for Best Execution. */
type BestexRun = RunState<BestexStatus>;
const INITIAL_RUN: BestexRun = STAGE_INITIAL;
const reducer: (state: BestexRun, action: RunAction<BestexStatus>) => BestexRun = stageReducer;

export interface BestexApi {
  /** BUSINESS: the last run, whether it is stale, today's price file; null until known. */
  status: BestexStatus | null;
  /** The run dialog's state. */
  run: BestexRun;
  /** BUSINESS: the "Loan Tape updated" notice's run, until the visitor closes it. */
  notice: BestexStatus | null;
  /** BUSINESS: has Product Slotting run? Best Execution needs its slots. */
  slotted: boolean;
  open: () => void;
  cancel: () => void;
  start: () => void;
  finish: () => void;
  closeNotice: () => void;
}

const BestexContext = createContext<BestexApi | null>(null);

/**
 * BUSINESS: does the visitor's system ask for less motion?
 * TECH: matchMedia may be missing (old browsers, some test set-ups): then no.
 */
function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * The provider.
 * BUSINESS: holds the one Best Execution the whole app shares.
 * TECH: useReducer for the dialog; useState for status and notice. The
 *   AbortController cancels the stream if the app unmounts mid-run.
 */
export function BestexProvider({ children }: { children: ReactNode }) {
  const slotting = useSlotting();
  const slottingRunAt = slotting.status?.run_at ?? null;
  const slotted = Boolean(slotting.status?.run);
  const [status, setStatus] = useState<BestexStatus | null>(null);
  const [notice, setNotice] = useState<BestexStatus | null>(null);
  const [run, dispatch] = useReducer(reducer, INITIAL_RUN);
  const navigate = useNavigate();
  const location = useLocation();
  const streamCtrl = useRef<AbortController | null>(null);

  // TECH: the status when the app opens, and again after each slotting run (which
  //   may have cleared the three columns). A slotting run also closes an open notice.
  useEffect(() => {
    const ctrl = new AbortController();
    fetchBestexStatus(ctrl.signal).then(setStatus).catch(() => undefined);
    return () => ctrl.abort();
  }, [slottingRunAt]);
  useEffect(() => setNotice(null), [slottingRunAt]);

  // TECH: on leaving the app mid-run, stop reading the stream.
  useEffect(() => () => streamCtrl.current?.abort(), []);

  const open = useCallback(() => {
    // BUSINESS: refresh status, so the price file and "This replaces ..." are current.
    fetchBestexStatus().then(setStatus).catch(() => undefined);
    dispatch({ type: "open" });
  }, []);
  const cancel = useCallback(() => dispatch({ type: "cancel" }), []);

  const start = useCallback(() => {
    dispatch({ type: "start" });
    const ctrl = new AbortController();
    streamCtrl.current = ctrl;
    runBestex((event) => {
      if (event.type === "step") dispatch({ type: "step", step: event.data });
      else if (event.type === "done") dispatch({ type: "done", result: event.data });
      else dispatch({ type: "failed", message: event.data.message });
    }, ctrl.signal).catch((err: unknown) => {
      if (ctrl.signal.aborted) return;
      dispatch({ type: "failed", message: err instanceof ApiError || err instanceof Error ? err.message : String(err) });
    });
  }, []);

  // BUSINESS: the run's result is the new status, shown everywhere at once.
  // TECH: the done event is sent while the server still holds its run lock, so it says
  //   running: true; the screen marks it finished, then asks the server to be sure.
  const finish = useCallback(() => {
    if (run.result) {
      const finished = { ...run.result, running: false };
      setStatus(finished);
      setNotice(finished);
      fetchBestexStatus().then(setStatus).catch(() => undefined);
      if (location.pathname !== "/") navigate("/");
    }
    dispatch({ type: "close" });
  }, [run.result, location.pathname, navigate]);

  // TECH: the pacing timer, as in SlottingContext: one more line every stepMs; with
  //   reduced motion each new event shows at once.
  const [reduced] = useState(prefersReducedMotion);
  useEffect(() => {
    if (run.stage !== "running" || reduced) return;
    const timer = window.setInterval(() => dispatch({ type: "tick" }), bestexConfig.stepMs);
    return () => window.clearInterval(timer);
  }, [run.stage, reduced]);
  useEffect(() => {
    if (run.stage === "running" && reduced) dispatch({ type: "showAll" });
  }, [run.stage, reduced, run.received.length, run.result]);

  // TECH: the done summary stays doneHoldMs, then the dialog closes by itself.
  useEffect(() => {
    if (run.stage !== "done") return;
    const timer = window.setTimeout(finish, bestexConfig.doneHoldMs);
    return () => window.clearTimeout(timer);
  }, [run.stage, finish]);

  const closeNotice = useCallback(() => setNotice(null), []);
  const value = useMemo<BestexApi>(
    () => ({ status, run, notice, slotted, open, cancel, start, finish, closeNotice }),
    [status, run, notice, slotted, open, cancel, start, finish, closeNotice],
  );
  return <BestexContext.Provider value={value}>{children}</BestexContext.Provider>;
}

/**
 * Read Best Execution from any component under the provider.
 * TECH: throws if used outside it, so a missing provider fails loudly in tests.
 */
export function useBestex(): BestexApi {
  const api = useContext(BestexContext);
  if (!api) throw new Error("useBestex must be used inside BestexProvider");
  return api;
}
