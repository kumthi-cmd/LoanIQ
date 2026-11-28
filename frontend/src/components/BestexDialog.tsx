/**
 * components/BestexDialog.tsx: the Best Execution dialog: confirm, run with
 * commentary, done (Step 6f).
 *
 * Where it sits: App layout -> [BestexDialog] <- BestexContext (run state, actions)
 * <- POST /api/bestex/run (via bestexStream.ts). Opened by the sidebar action, the
 * Slotting & Best Execution panel's button, or the stale notice.
 *
 * BUSINESS: the same three stages as Product Slotting:
 *   1. Confirm: what will be priced (the slotted loans; the rest show as Not
 *      priced), from which price file and Current month, at which multiples, and
 *      that a rerun replaces the last result.
 *   2. Running: the progress bar, "Step 3 of 9 · Building each loan's options", and
 *      one commentary line per finished step with the counts the server found.
 *   3. Done: loans priced, TBA vs spec winners, how many at the buy-down coupon, and
 *      the pickup over delivering everything TBA; then the dialog closes itself and
 *      the Loan Tape shows the three new columns ("Go now" skips the wait).
 *   A refused or failed run (already running, not slotted, no price file) shows why,
 *   and the tape keeps the last finished result.
 * TECH: the frame (RunDialogFrame), the facts list (DialogFacts) and the progress
 *   block (RunProgress) are shared with SlottingDialog. Escape cancels the confirm or
 *   error stage and acts as "Go now" during the run. The slotted and not-slotted counts
 *   come from Product Slotting's status, already in the app; the price file and the
 *   multiples from Best Execution's.
 */
import type { ReactNode } from "react";
import type { BestexStatus, SlottingStatus } from "../api/types";
import { bestexContent, fillCaption } from "../content/content";
import { formatNumber } from "../grid/columnFormats";
import { useBestex } from "../bestex/BestexContext";
import { donePickup, doneSummary, multiplesLine } from "../bestex/bestexText";
import { useSlotting } from "../slotting/SlottingContext";
import { formatRunTime } from "../slotting/slottingText";
import { DialogFacts } from "./DialogFacts";
import { RunDialogFrame } from "./RunDialogFrame";
import { RunProgress } from "./RunProgress";

const words = bestexContent.dialog;
const TITLE_ID = "bestex-dialog-title";

/**
 * The dialog.
 * BUSINESS: run Best Execution and watch the tape being priced.
 */
export function BestexDialog() {
  const { run, status, cancel, start, finish } = useBestex();
  const slotting = useSlotting().status;
  if (run.stage === "closed") return null;

  const onEscape = () => (run.stage === "confirm" || run.stage === "error" ? cancel() : finish());
  const totals = run.result?.totals;
  return (
    <RunDialogFrame stage={run.stage} labelledBy={TITLE_ID} onEscape={onEscape} className="slotting-dialog">
      {run.stage === "confirm" && <ConfirmStage status={status} slotting={slotting} onCancel={cancel} onRun={start} />}
      {(run.stage === "running" || run.stage === "done") && (
        <>
          <RunProgress run={run} words={words} titleId={TITLE_ID} />
          {run.stage === "done" && totals && (
            <>
              <div className="run-summary">
                <strong>{doneSummary(totals)}</strong>
                <span>{donePickup(totals)}</span>
              </div>
              <div className="dialog-actions">
                <span className="muted">{words.opening}</span>
                <button type="button" className="btn btn-accent" onClick={finish}>{words.goNow}</button>
              </div>
            </>
          )}
        </>
      )}
      {run.stage === "error" && (
        <div className="dialog-section">
          <h2 id={TITLE_ID}>{words.errorTitle}</h2>
          <p role="alert">{run.error}</p>
          <div className="dialog-actions">
            <button type="button" className="btn" onClick={cancel}>{words.close}</button>
          </div>
        </div>
      )}
    </RunDialogFrame>
  );
}

interface ConfirmProps {
  status: BestexStatus | null;
  slotting: SlottingStatus | null;
  onCancel: () => void;
  onRun: () => void;
}

/**
 * BUSINESS: "Run Best Execution?" with what will run.
 * TECH: "…" while a status is loading; "No price file today" when the server has none
 *   (the run would stop with the reason, so the visitor learns it before starting).
 */
function ConfirmStage({ status, slotting, onCancel, onRun }: ConfirmProps) {
  const totals = slotting?.totals;
  const loans = totals
    ? fillCaption(words.loansValue, {
      slotted: formatNumber(totals.slotted, "count"), notSlotted: formatNumber(totals.not_slotted, "count"),
    })
    : "…";
  const today = status?.today;
  const prices = status ? today?.label ?? words.noPrices : "…";
  const rows: [string, ReactNode][] = [
    [words.rows.loans, loans],
    [words.rows.prices, prices],
    [words.rows.current, today?.current ?? (status ? "-" : "…")],
    [words.rows.multiples, <>{status ? multiplesLine(status.multiples) : "…"} <code className="mono">{words.multiplesFile}</code></>],
    [words.rows.takes, words.takesValue],
  ];
  return (
    <>
      <div className="dialog-section">
        <h2 id={TITLE_ID}>{words.confirmTitle}</h2>
        <p>{words.confirmText}</p>
      </div>
      <DialogFacts rows={rows} />
      {status?.run && status.run_at && (
        <p className="dialog-warn">{fillCaption(words.replaces, { time: formatRunTime(status.run_at) })}</p>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onCancel}>{words.cancel}</button>
        <button type="button" className="btn btn-primary" onClick={onRun}>{words.run}</button>
      </div>
    </>
  );
}
