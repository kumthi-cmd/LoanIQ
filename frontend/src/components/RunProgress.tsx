/**
 * components/RunProgress.tsx: a run dialog's progress bar, step label and commentary.
 *
 * Where it sits: SlottingDialog, BestexDialog -> [RunProgress] <- the stage's run state.
 *
 * BUSINESS: while a stage runs the visitor sees "62%", "Step 8 of 13 · Matching LLB
 *   tiers" and one commentary line per finished step with the counts the server
 *   found; when it is done, "All 13 steps done" and the full bar. Product Slotting
 *   and Best Execution read the same way.
 * TECH: the commentary is an ordered list with aria-live="polite", so a screen reader
 *   reads each new line as it appears. Moved out of SlottingDialog.tsx in Step 6f.
 */
import { fillCaption } from "../content/content";
import { progress, type RunState } from "../stageRun/runState";

/** TECH: the words this block needs, which both stages' dialog words carry. */
export interface RunProgressWords {
  runningTitle: string;
  doneTitle: string;
  allDone: string;
  stepLabel: string;
  progress: string;
  commentary: string;
  keepOpen: string;
}

interface RunProgressProps<R> {
  run: RunState<R>;
  words: RunProgressWords;
  /** The id the dialog's heading gets, so the frame can name the dialog. */
  titleId: string;
}

/** The progress block. */
export function RunProgress<R>({ run, words, titleId }: RunProgressProps<R>) {
  const { percent, current, steps } = progress(run);
  const done = run.stage === "done";
  const label = done
    ? fillCaption(words.allDone, { steps })
    : current ? fillCaption(words.stepLabel, { step: current.step, steps: current.steps, name: current.name }) : "";
  return (
    <>
      <div className="dialog-section">
        <h2 id={titleId}>{done ? words.doneTitle : words.runningTitle}</h2>
        <div className="run-progress-line">
          <span className={done ? "run-percent run-percent-done" : "run-percent"}>{percent}%</span>
          <span className="muted">{label}</span>
        </div>
        <div role="progressbar" aria-label={words.progress} aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={percent} className="run-bar">
          <div className={done ? "run-bar-fill run-bar-done" : "run-bar-fill"} style={{ width: `${percent}%` }} />
        </div>
      </div>
      <div className="dialog-section">
        <span className="eyebrow">{words.commentary}</span>
        <ol className="run-lines" aria-live="polite">
          {run.received.slice(0, run.shown).map((s) => (
            <li key={s.step} className="run-line">{s.line}</li>
          ))}
          {!done && current && <li className="run-line run-line-current">{current.name}…</li>}
        </ol>
      </div>
      {!done && <p className="muted small dialog-note">{words.keepOpen}</p>}
    </>
  );
}
