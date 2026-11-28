/**
 * components/BestexNotice.tsx: "Loan Tape updated by Best Execution", shown on the
 * Loan Tape right after a run (Step 6f).
 *
 * Where it sits: BestexContext (notice) -> Loan Tape screen -> [BestexNotice].
 *
 * BUSINESS: tells the visitor what just changed: how many loans were priced, the
 *   pickup over delivering everything TBA, and that hovering a Best Execution cell
 *   now shows a loan's options. It stays until closed.
 * TECH: role="status" (a polite live region), styled like SlottingNotice. Green is
 *   used here for meaning: the run succeeded.
 */
import type { BestexStatus } from "../api/types";
import { bestexContent, fillCaption } from "../content/content";
import { formatNumber } from "../grid/columnFormats";
import { dollars } from "../bestex/bestexText";
import { formatRunTime } from "../slotting/slottingText";

const words = bestexContent.toast;

interface BestexNoticeProps {
  /** The run just finished. */
  run: BestexStatus;
  onClose: () => void;
}

/** The notice. */
export function BestexNotice({ run, onClose }: BestexNoticeProps) {
  const totals = run.totals;
  return (
    <div role="status" className="slotting-notice">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
      <strong>{words.title}</strong>
      {totals && (
        <span>
          {fillCaption(words.text, { priced: formatNumber(totals.priced, "count"), pickup: dollars(totals.pickup_usd) })}
        </span>
      )}
      <span className="slotting-notice-time">{formatRunTime(run.run_at)}</span>
      <button type="button" className="icon-btn" aria-label={words.close} onClick={onClose}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
          strokeLinecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  );
}
