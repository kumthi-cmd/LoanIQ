/**
 * components/BestexNavButton.tsx: the sidebar's "6 Best Execution" action (Step 6f).
 *
 * Where it sits: nav.ts (action: "best-execution") -> Sidebar -> [BestexNavButton]
 * -> BestexContext.open() -> BestexDialog.
 *
 * BUSINESS: like Product Slotting, Best Execution is something the desk does to the
 *   Loan Tape, not a screen it visits (docs/decisions.md), so the sidebar entry is a
 *   button. It prices slots, so until Product Slotting has run it is disabled and
 *   says "Slot the tape first". After a run it says "Last run 4:12 PM", or
 *   "Stale: run again" once a newer price file or a new slotting makes the result
 *   out of date.
 * TECH: a real <button> with aria-haspopup="dialog". Disabled, it still shows its
 *   reason as text under the name, so a visitor knows why. Works from any screen.
 */
import { bestexContent, fillCaption } from "../content/content";
import { useBestex } from "../bestex/BestexContext";
import { isStale } from "../bestex/bestexText";
import { formatRunTime } from "../slotting/slottingText";

const words = bestexContent.nav;

/** The sidebar action. TECH: step is the roadmap step shown in the number column. */
export function BestexNavButton({ step }: { step: number | null }) {
  const { status, run, open, slotted } = useBestex();
  const busy = run.stage === "running" || run.stage === "done";
  let sub = "";
  if (!slotted) sub = words.needsSlotting;
  else if (busy || status?.running) sub = words.running;
  else if (isStale(status)) sub = words.stale;
  else if (status?.run) sub = fillCaption(words.lastRun, { time: formatRunTime(status.run_at) });
  else if (status) sub = words.notRun;
  return (
    <button type="button" className="nav-link nav-action" aria-haspopup="dialog" disabled={!slotted}
      aria-expanded={run.stage !== "closed"} onClick={open}>
      <span className="nav-step-no" aria-hidden="true">{step ?? ""}</span>
      <span className="nav-action-text">
        <span>{words.label}</span>
        {sub && <span className={isStale(status) && slotted ? "nav-action-sub nav-action-stale" : "nav-action-sub"}>{sub}</span>}
      </span>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="nav-action-icon">
        <path d="M8 5l11 7-11 7z" />
      </svg>
    </button>
  );
}
