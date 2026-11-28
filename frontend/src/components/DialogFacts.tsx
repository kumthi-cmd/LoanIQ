/**
 * components/DialogFacts.tsx: a run dialog's confirm-stage facts, label beside value.
 *
 * Where it sits: SlottingDialog, BestexDialog (confirm stage) -> [DialogFacts].
 *
 * BUSINESS: before a visitor runs a desk stage, it says what will run: the tape, the
 *   rules or prices, how long it takes.
 * TECH: a description list (dl > div > dt + dd), styled by .dialog-facts. Moved out of
 *   SlottingDialog.tsx in Step 6f so Best Execution's dialog uses the same one.
 */
import type { ReactNode } from "react";

/** The facts. TECH: rows are [label, value]; the label is also the React key. */
export function DialogFacts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="dialog-facts">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
