/**
 * components/SlottingDialog.tsx: the Product Slotting dialog: confirm, run with
 * commentary, done.
 *
 * Where it sits: App layout -> [SlottingDialog] <- SlottingContext (run state, actions)
 * <- POST /api/slotting/run (via slottingStream.ts). Opened by the sidebar action or
 * the Slotting panel's button.
 *
 * BUSINESS: the board's three stages:
 *   1. Confirm: what will run (the tape, the rules in force, the coupon rule), that no
 *      prices are set yet, and that a rerun replaces the last result.
 *   2. Running: the progress bar, "Step 8 of 13 · Matching LLB tiers", and one
 *      commentary line per finished step with the counts the server found.
 *   3. Done: the totals, then the dialog closes itself and the Loan Tape shows the
 *      new columns ("Go now" skips the wait).
 *   A refused run (already running) or a failed one shows why, and the tape keeps
 *   the last finished result.
 * TECH:
 *   - The modal frame (focus, Tab trap, Escape) is RunDialogFrame and the progress
 *     block RunProgress, shared with Best Execution's dialog since Step 6f.
 *   - Escape cancels the confirm or error stage; during the run it acts as "Go now",
 *     since the server has already published the result.
 *   - The tape line (loans and fields) comes from GET /api/tape when the dialog opens.
 */
import { useState, type ReactNode } from "react";
import { fetchTapeInfo } from "../api/client";
import type { TapeInfo } from "../api/types";
import { fillCaption, slottingContent } from "../content/content";
import { formatNumber } from "../grid/columnFormats";
import { useSlotting } from "../slotting/SlottingContext";
import { doneNotSlotted, doneSummary, formatRunTime, rulesLine } from "../slotting/slottingText";
import { DialogFacts } from "./DialogFacts";
import { RunDialogFrame } from "./RunDialogFrame";
import { RunProgress } from "./RunProgress";

const words = slottingContent.dialog;
const TITLE_ID = "slotting-dialog-title";

/**
 * The dialog.
 * BUSINESS: run Product Slotting and watch it work.
 */
export function SlottingDialog() {
  const { run, status, cancel, start, finish } = useSlotting();
  const [tape, setTape] = useState<TapeInfo | null>(null);
  if (run.stage === "closed") return null;

  const onEscape = () => (run.stage === "confirm" || run.stage === "error" ? cancel() : finish());
  const onOpen = (signal: AbortSignal) => {
    fetchTapeInfo(signal).then(setTape).catch(() => undefined);
  };
  const totals = run.result?.totals;
  return (
    <RunDialogFrame stage={run.stage} labelledBy={TITLE_ID} onEscape={onEscape} onOpen={onOpen}
      className="slotting-dialog">
      {run.stage === "confirm" && (
        <ConfirmStage tape={tape} replacesAt={status?.run ? status.run_at ?? null : null}
          rules={status?.rules ? rulesLine(status.rules) : null} onCancel={cancel} onRun={start} />
      )}
      {(run.stage === "running" || run.stage === "done") && (
        <>
          <RunProgress run={run} words={words} titleId={TITLE_ID} />
          {run.stage === "done" && totals && (
            <>
              <div className="run-summary">
                <strong>{doneSummary(totals)}</strong>
                <span>{doneNotSlotted(totals)}</span>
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
  tape: TapeInfo | null;
  /** BUSINESS: the last run's time, if a run exists (it will be replaced). */
  replacesAt: string | null;
  rules: string | null;
  onCancel: () => void;
  onRun: () => void;
}

/** BUSINESS: "Run Product Slotting?" with what will run. */
function ConfirmStage({ tape, replacesAt, rules, onCancel, onRun }: ConfirmProps) {
  const tapeValue = tape
    ? fillCaption(words.tapeValue, { loans: formatNumber(tape.loans, "count"), fields: formatNumber(tape.fields, "count") })
    : "…";
  const rows: [string, ReactNode][] = [
    [words.rows.tape, tapeValue],
    [words.rows.rules, <>{rules ?? "…"} <code className="mono">{words.rulesFile}</code></>],
    [words.rows.coupons, words.couponsValue],
    [words.rows.prices, words.pricesValue],
    [words.rows.takes, words.takesValue],
  ];
  return (
    <>
      <div className="dialog-section">
        <h2 id={TITLE_ID}>{words.confirmTitle}</h2>
        <p>{words.confirmText}</p>
      </div>
      <DialogFacts rows={rows} />
      {replacesAt && <p className="dialog-warn">{fillCaption(words.replaces, { time: formatRunTime(replacesAt) })}</p>}
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onCancel}>{words.cancel}</button>
        <button type="button" className="btn btn-primary" onClick={onRun}>{words.run}</button>
      </div>
    </>
  );
}
