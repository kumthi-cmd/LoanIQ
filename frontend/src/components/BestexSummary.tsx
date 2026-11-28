/**
 * components/BestexSummary.tsx: Best Execution's part of the Loan Tape's "Slotting &
 * Best Execution" panel (Step 6f).
 *
 * Where it sits: GET /api/bestex/status -> BestexContext -> Loan Tape screen
 * -> SlottingPanel -> [BestexSummary], under the spec-story bars.
 *
 * BUSINESS: the desk's headline after pricing a tape: the pickup over delivering
 *   everything TBA, in dollars and bps; how many loans win TBA, how many a spec pool,
 *   how many are not priced; and which price file and Current month it came from,
 *   flagged Stale when a newer file is out. Before a run (and once the tape is
 *   slotted) it offers to run it; before slotting it says to slot first.
 * TECH: a plain component fed by props (the screen reads the context), so it is
 *   tested on its own. Every number is the server's; money and bps through
 *   bestexText. Grey for counts that are not a gain (TBA, not priced), the accent
 *   colour for the pickup.
 */
import type { BestexStatus } from "../api/types";
import { bestexContent, fillCaption } from "../content/content";
import { formatNumber } from "../grid/columnFormats";
import { bps, columnsShown, dollars, isStale, winnerSplit } from "../bestex/bestexText";

const words = bestexContent.panel;

interface BestexSummaryProps {
  /** Best Execution's last run; null while loading. */
  status: BestexStatus | null;
  /** BUSINESS: has Product Slotting run? */
  slotted: boolean;
  /** Open the run dialog. */
  onRun: () => void;
}

/** The summary. */
export function BestexSummary({ status, slotted, onRun }: BestexSummaryProps) {
  const totals = status?.totals;
  const shown = columnsShown(status) && totals;
  return (
    <section className="bestex-summary" aria-label={words.title}>
      <span className="eyebrow">{words.title}</span>
      {!slotted && <span className="muted small">{words.needsSlotting}</span>}
      {slotted && !shown && (
        <div className="slotting-not-run">
          <span className="muted">{words.notRun}</span>
          <button type="button" className="btn btn-accent" onClick={onRun}>{words.run}</button>
        </div>
      )}
      {slotted && shown && totals && (
        <>
          <div className="bestex-pickup">
            <span>{words.pickup}</span>
            <strong>{fillCaption(words.pickupValue, { usd: dollars(totals.pickup_usd), bps: bps(totals.pickup_bps) })}</strong>
          </div>
          <dl className="bestex-counts">
            {([[words.tba, winnerSplit(totals).tba], [words.spec, winnerSplit(totals).spec],
              [words.notPriced, totals.not_priced]] as [string, number][]).map(([label, n]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{formatNumber(n, "count")}</dd>
              </div>
            ))}
          </dl>
          <span className="panel-note">
            {status?.price_file && fillCaption(words.pricedFrom, {
              label: status.price_file.label, current: status.price_file.current,
            })}
            {isStale(status) && <span className="slot-pill slot-pill-no bestex-stale-pill">{words.stale}</span>}
          </span>
        </>
      )}
    </section>
  );
}
