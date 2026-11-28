/**
 * components/BestexStaleNotice.tsx: "Best Execution is stale", on the Loan Tape when
 * the last result no longer matches today's inputs (Step 6f).
 *
 * Where it sits: BestexContext (status) -> Loan Tape screen -> [BestexStaleNotice].
 *
 * BUSINESS: a result belongs to the price file and the slotting it came from. The
 *   notice says which reason applies:
 *     price_file     priced from an older price file (a new Treasury curve, or a new
 *                    day that rolled the Current month); the columns stay, marked
 *     slotting       Product Slotting ran again, so the three columns were cleared
 *     no_price_file  no price file today to check the result against
 *   and offers to run Best Execution again.
 * TECH: role="status", amber (styles.css .bestex-stale): colour for meaning, a
 *   warning. It shows only while the status says stale, so it needs no close button:
 *   a new run clears it.
 */
import type { BestexStatus } from "../api/types";
import { bestexContent, fillCaption } from "../content/content";

const words = bestexContent.stale;

interface BestexStaleNoticeProps {
  status: BestexStatus;
  onRun: () => void;
}

/** The notice. TECH: renders nothing unless the status is stale. */
export function BestexStaleNotice({ status, onRun }: BestexStaleNoticeProps) {
  const reason = status.run && status.stale ? status.stale_reason : null;
  if (!reason) return null;
  const text = fillCaption(words[reason], { asOf: status.price_file?.as_of ?? "" });
  return (
    <div role="status" className="slotting-notice bestex-stale">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3l9.5 17h-19z M12 10v4.5 M12 17.5v.5" />
      </svg>
      <span>{text}</span>
      <button type="button" className="btn btn-small" onClick={onRun}>{words.run}</button>
    </div>
  );
}
