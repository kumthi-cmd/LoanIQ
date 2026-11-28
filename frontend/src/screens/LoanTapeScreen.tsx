/**
 * screens/LoanTapeScreen.tsx: the Loan Tape screen (route "/").
 *
 * Where it sits: the first step of the desk's flow:
 *   [loan tape] -> slotting -> best execution -> positions and optimizer -> pool candidates
 *
 * BUSINESS: a trader's first look at a seller's tape, top to bottom:
 *   1. the title line: how wide the tape is (fields) and how many sellers are in it;
 *   2. the headline numbers (KPI tiles): loans, balance, WAC, WA FICO, WA LTV, late loans;
 *   3. three panels on its shape: program mix (who can buy it), slotting (which spec
 *      stories it carries, after Product Slotting; it took the note-rate panel's
 *      place in Step 5b), MBA delinquency (how much is late);
 *   4. desk-question chips (LTV over 125, New York, ...) that filter the grid in one click;
 *   5. the grid of every loan, sorted and filtered on the server.
 *   The "Explain this screen" button opens a panel on the right that says what all of
 *   this means. It starts closed so the grid has room for every default column.
 *   Every number is computed by the API from the real (synthetic) tape.
 * TECH:
 *   - On first draw, five API calls start together (columns, summary, breakdowns,
 *     question counts, tape line); none depends on another. useEffect (a React hook)
 *     runs them after the screen appears; the AbortController cancels them if the
 *     visitor leaves first. Any failure shows one alert instead of a blank screen.
 *   - The screen owns the UI state the pieces share: which chip is on, which columns
 *     are hidden, whether the explanation is open, and the grid's matching count.
 *     The count also goes up to the header through the layout's outlet context.
 *   - Layout is flex with wrapping: at narrow widths the explanation moves under the
 *     grid and the three panels stack (styles.css).
 *   - The URL can carry a filter, sort and desk question (Step 4b): Ask the Tape's
 *     "Open in Loan Tape" links here as /?filter=...&sort=... (ask/loanTapeUrl.ts).
 *     useSearchParams (React Router) reads the URL's query string. The grid gets a
 *     React key made from it, so a new link builds a fresh grid with that filter;
 *     "Show the whole tape" removes the parameters and the grid opens on the whole tape again.
 *     Columns the link filters or sorts on are shown even if hidden by default.
 *   - Product Slotting (Step 5b, slotting/SlottingContext.tsx): when a run finishes
 *     its run time changes, so the columns are fetched again (now with Slot and
 *     Spec Stories) and the grid is rebuilt (its key includes the run time). The
 *     notice says what changed. Once slotted, hovering or focusing a loan ID opens
 *     its SlotCard; the screen holds which loan and where.
 *   - Best Execution (Step 6f, bestex/BestexContext.tsx) works the same way: when a
 *     run finishes, the columns are fetched again (now with Best Execution, AIP and
 *     Pickup ($)) and the grid is rebuilt; its run time joins the grid's key. Its
 *     summary sits in the "Slotting & Best Execution" panel, its notice and stale
 *     notice above the panels, and hovering or focusing a Best Execution cell opens
 *     its BestexCard. One hover at a time: the screen holds which card, which loan
 *     and where.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useOutletContext, useSearchParams } from "react-router";
import { fetchBreakdowns, fetchColumns, fetchQuestionCounts, fetchSummary, fetchTapeInfo } from "../api/client";
import type { Breakdowns, ColumnInfo, QuestionCount, Summary, TapeInfo } from "../api/types";
import { ColumnPicker } from "../components/ColumnPicker";
import { DelinquencyPanel } from "../components/DelinquencyPanel";
import { DeskQuestionChips } from "../components/DeskQuestionChips";
import { ExplainPanel } from "../components/ExplainPanel";
import { KpiTiles } from "../components/KpiTiles";
import { LoanGrid } from "../components/LoanGrid";
import { ProgramMixPanel } from "../components/ProgramMixPanel";
import { BestexCard } from "../components/BestexCard";
import { BestexNotice } from "../components/BestexNotice";
import { BestexStaleNotice } from "../components/BestexStaleNotice";
import { BestexSummary } from "../components/BestexSummary";
import { SlotCard } from "../components/SlotCard";
import { SlottingNotice } from "../components/SlottingNotice";
import { SlottingPanel } from "../components/SlottingPanel";
import { useBestex } from "../bestex/BestexContext";
import { columnsShown } from "../bestex/bestexText";
import { useSlotting } from "../slotting/SlottingContext";
import { columnsInUse, readLoanTapeParams } from "../ask/loanTapeUrl";
import { bestexContent, deskQuestionLabels, fillCaption, loanTapeContent, slottingContent } from "../content/content";
import { formatNumber } from "../grid/columnFormats";
import { gridConfig } from "../grid/gridConfig";
import type { LayoutContext } from "../App";

/**
 * The hidden-column set for a freshly loaded column list.
 * BUSINESS: the grid opens on the fields a trader reads first. The list lives once,
 *   in backend/app/config/api.toml [columns], and Ask the Tape shows the same fields
 *   beside every loan-level answer (Step 4c).
 * TECH: the API marks each column default_visible; every other column starts hidden.
 *   A missing flag counts as hidden.
 */
function defaultHidden(columns: ColumnInfo[]): Set<string> {
  return new Set(columns.filter((c) => !c.default_visible).map((c) => c.name));
}

/** TECH: the desk-question ids a URL may name (content/desk-questions.json). */
const QUESTION_IDS = deskQuestionLabels.map((q) => q.id);

/** TECH: "…" until a count is known, else the count with commas. */
const countOrDots = (n: number | null | undefined) => (n === null || n === undefined ? "…" : formatNumber(n, "count"));

/**
 * The Loan Tape screen.
 * BUSINESS: tape summary, shape, desk questions and the full, server-paged loan grid.
 * TECH: setState functions from useState are stable, so the effect runs once.
 */
export function LoanTapeScreen() {
  const { setRowCount } = useOutletContext<LayoutContext>();
  const [columns, setColumns] = useState<ColumnInfo[] | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [summary, setSummary] = useState<Summary | null>(null);
  const [breakdowns, setBreakdowns] = useState<Breakdowns | null>(null);
  const [questionCounts, setQuestionCounts] = useState<QuestionCount[] | null>(null);
  const [tape, setTape] = useState<TapeInfo | null>(null);
  const [question, setQuestion] = useState<string | null>(null);
  const [matching, setMatching] = useState<number | null>(null);
  // BUSINESS: the explanation starts closed, so the grid gets the full width and all
  //   12 default columns show at 1440 px; "Explain this screen" opens it (Step 1g).
  const [explainOpen, setExplainOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  // BUSINESS: Product Slotting's last run, its notice, and the loan being hovered.
  const slotting = useSlotting();
  const runAt = slotting.status?.run_at ?? null;
  // BUSINESS: Best Execution's last run, while its three columns are on the tape
  //   (a new slotting clears them).
  const bestex = useBestex();
  const bestexRunAt = columnsShown(bestex.status) ? bestex.status?.run_at ?? null : null;
  // TECH: one card at a time: the slot card (loan ID) or the Best Execution card.
  const [hovered, setHovered] = useState<{ card: "slot" | "bestex"; loanId: string; anchor: DOMRect } | null>(null);
  const onLoanHover = useCallback((loanId: string | null, anchor: DOMRect | null) => {
    setHovered((h) => (loanId && anchor ? { card: "slot", loanId, anchor } : h?.card === "slot" ? null : h));
  }, []);
  const onBestexHover = useCallback((loanId: string | null, anchor: DOMRect | null) => {
    setHovered((h) => (loanId && anchor ? { card: "bestex", loanId, anchor } : h?.card === "bestex" ? null : h));
  }, []);
  // BUSINESS: the filter, sort and chip an Ask the Tape answer opened the grid with.
  const fromUrl = useMemo(
    () => readLoanTapeParams(searchParams, QUESTION_IDS, columns?.map((c) => c.name) ?? []),
    [searchParams, columns],
  );
  const linked = fromUrl.filter !== null || fromUrl.sort.length > 0;

  // BUSINESS: a desk question in the URL turns its chip on; a new URL resets it.
  useEffect(() => setQuestion(fromUrl.question), [fromUrl.question]);

  // BUSINESS: every column the link filters or sorts on is visible, so the trader
  //   sees what is filtering the grid. TECH: runs again once the columns load.
  useEffect(() => {
    const used = columnsInUse(fromUrl);
    if (used.length === 0) return;
    setHidden((prev) => (used.some((c) => prev.has(c)) ? new Set([...prev].filter((c) => !used.includes(c))) : prev));
  }, [fromUrl]);

  useEffect(() => {
    // TECH: start every request together; each fills its own piece of the screen.
    const ctrl = new AbortController();
    const fail = (e: Error) => {
      if (!ctrl.signal.aborted) setError(e.message);
    };
    fetchSummary(ctrl.signal).then(setSummary).catch(fail);
    fetchBreakdowns(ctrl.signal).then(setBreakdowns).catch(fail);
    fetchQuestionCounts(ctrl.signal).then(setQuestionCounts).catch(fail);
    fetchTapeInfo(ctrl.signal).then(setTape).catch(fail);
    // TECH: on leaving the screen, cancel requests and clear the header count.
    return () => {
      ctrl.abort();
      setRowCount(null);
    };
  }, [setRowCount]);

  // BUSINESS: the grid's columns, fetched again after a Product Slotting run, which
  //   adds Slot and Spec Stories, and after a Best Execution run, which adds its
  //   three (all shown by default, api.toml [columns]).
  // TECH: both times are null before any run, so this also runs once on first draw.
  useEffect(() => {
    const ctrl = new AbortController();
    setHovered(null);
    fetchColumns(ctrl.signal)
      .then((cols) => {
        setHidden(defaultHidden(cols));
        setColumns(cols);
      })
      .catch((e: Error) => {
        if (!ctrl.signal.aborted) setError(e.message);
      });
    return () => ctrl.abort();
  }, [runAt, bestexRunAt]);

  // BUSINESS: the grid's matching count shows in the header and the grid footer.
  // TECH: useCallback keeps one function between redraws, so LoanGrid's datasource
  //   (which depends on it) is not rebuilt on every redraw.
  const onRowCount = useCallback(
    (n: number) => {
      setMatching(n);
      setRowCount(n);
    },
    [setRowCount],
  );

  const { captions } = loanTapeContent;
  return (
    <div className="screen">
      <div className="screen-title-row">
        <div className="screen-title">
          <span className="eyebrow">{loanTapeContent.eyebrow}</span>
          <h2>Loan Tape</h2>
        </div>
        <span className="muted tape-line">
          {fillCaption(loanTapeContent.tapeLine, { fields: countOrDots(tape?.fields), sellers: countOrDots(tape?.sellers) })}
        </span>
        <div className="title-actions">
          {columns && <ColumnPicker columns={columns} hidden={hidden} onChange={setHidden} />}
          <button type="button" className="btn" disabled>
            Export CSV <span className="tag">Planned</span>
          </button>
          <button type="button" className="btn btn-accent" aria-expanded={explainOpen}
            onClick={() => setExplainOpen((o) => !o)}>
            {explainOpen ? "Hide explanation" : "Explain this screen"}
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="grid-error">
          Could not reach the loan API: {error}
        </div>
      )}

      {slotting.notice && <SlottingNotice run={slotting.notice} onClose={slotting.closeNotice} />}
      {bestex.notice && <BestexNotice run={bestex.notice} onClose={bestex.closeNotice} />}
      {bestex.status && bestex.slotted && <BestexStaleNotice status={bestex.status} onRun={bestex.open} />}

      <div className="screen-body">
        <div className="screen-main">
          <KpiTiles summary={summary} />
          <div className="panels">
            <ProgramMixPanel programs={breakdowns?.programs ?? null} />
            <SlottingPanel status={slotting.status} onRun={slotting.open}>
              {slotting.status && <BestexSummary status={bestex.status} slotted={bestex.slotted} onRun={bestex.open} />}
            </SlottingPanel>
            <DelinquencyPanel statuses={breakdowns?.dq_status ?? null} />
          </div>
          <DeskQuestionChips counts={questionCounts} active={question} onChange={setQuestion} />
          <p className="panel-note">{captions.panelsScope}</p>
          {linked && (
            <p className="linked-filter" data-testid="linked-filter">
              <span>{captions.fromAsk}</span>
              <button type="button" className="btn btn-small" onClick={() => setSearchParams({})}>
                {captions.clearLinked}
              </button>
            </p>
          )}
          <section className="grid-card" aria-label="Loan grid">
            {columns && (
              <LoanGrid key={`${searchParams.toString()}|${runAt ?? ""}|${bestexRunAt ?? ""}`} columns={columns}
                onRowCount={onRowCount} question={question} hiddenColumns={hidden} initialFilter={fromUrl.filter}
                initialSort={fromUrl.sort} onLoanHover={runAt ? onLoanHover : undefined}
                onBestexHover={bestexRunAt ? onBestexHover : undefined} />
            )}
            <div className="grid-foot">
              <span data-testid="grid-showing">
                {fillCaption(captions.gridShowing, { matching: countOrDots(matching), total: countOrDots(tape?.loans) })}
                {" · "}
                {fillCaption(captions.gridPaging, { blockSize: gridConfig.blockSize })}
              </span>
              <span>
                {bestexRunAt ? bestexContent.grid.hoverHint : runAt ? slottingContent.grid.hoverHint : captions.gridServer}
              </span>
            </div>
          </section>
        </div>
        {explainOpen && (
          <ExplainPanel screen="loan-tape" onClose={() => setExplainOpen(false)}
            choicesLabel={slottingContent.explain.switchLabel}
            choices={[{ screen: "loan-tape", label: slottingContent.explain.loanTape },
              { screen: "product-slotting", label: slottingContent.explain.slotting },
              { screen: "best-execution", label: bestexContent.explain.bestex }]} />
        )}
        {hovered?.card === "slot" && runAt && <SlotCard loanId={hovered.loanId} anchor={hovered.anchor} runAt={runAt} />}
        {hovered?.card === "bestex" && bestexRunAt && (
          <BestexCard loanId={hovered.loanId} anchor={hovered.anchor} runAt={bestexRunAt} />
        )}
      </div>
    </div>
  );
}
