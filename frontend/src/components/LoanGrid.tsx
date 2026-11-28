/**
 * components/LoanGrid.tsx: the loan tape grid.
 *
 * Where it sits: Loan Tape screen -> [LoanGrid] -> AG Grid (Infinite Row Model)
 * -> loanDatasource.ts -> GET /api/loans, 100 loans per request.
 *
 * BUSINESS: the trader's view of every loan: scroll the whole tape, sort by any
 *   field, filter (LTV greater than 125, state equals NY), and see at once how many
 *   loans match. Delinquent loans stand out in red.
 * TECH:
 *   - AgGridReact is AG Grid's React component. rowModelType="infinite" means the
 *     grid never holds the whole tape: it asks the datasource for blocks of
 *     cacheBlockSize rows as the user scrolls, and drops old blocks beyond
 *     maxBlocksInCache. Sorting and filtering reset the blocks and ask again.
 *   - The datasource and column definitions are created with useMemo (a React
 *     hook that keeps a value between redraws), so the grid is not rebuilt on every
 *     redraw of the screen.
 *   - Rows are virtualized (only rows on screen, plus rowBuffer, are drawn), but
 *     columns are not (suppressColumnVirtualisation). A tape has a fixed ~41
 *     columns, so drawing all of them costs little, and every header and filter box
 *     is then in the page for keyboard users, screen readers and Playwright.
 *   - A failed request (say a filter the server refuses) shows an alert above the
 *     grid with the server's message; the next successful request clears it.
 *   - The desk question (chip) is part of the datasource. When it changes, useMemo
 *     builds a new datasource, AG Grid sees a new `datasource` prop, drops its blocks
 *     and asks again from row 0, keeping the trader's sort and column filters.
 *   - Hidden columns (the "Columns" picker) only change each column's `hide` flag;
 *     the rows already loaded stay, because every row already holds every field.
 *   - initialFilter and initialSort (Step 4b, from the URL when Ask the Tape opens
 *     an answer here) go into AG Grid's initialState, which the grid reads once
 *     when it is created, before its first request. The screen re-creates the grid
 *     (a new React key) when the URL changes, so a new link applies cleanly.
 *   - onLoanHover (Step 5b, after Product Slotting has run) goes into AG Grid's
 *     `context`, which every cell renderer receives: LoanIdCell calls it on mouse
 *     hover. For keyboard users, focusing a Loan ID cell (arrow keys) opens the same
 *     card, and Escape or focusing another cell closes it. onBestexHover (Step 6f,
 *     after Best Execution has run) does the same for the Best Execution cell and
 *     its card of ranked options.
 */
import type { CellFocusedEvent, CellKeyDownEvent, ColDef, GridState, SortModelItem } from "ag-grid-community";
import { AgGridReact } from "ag-grid-react";
import { useMemo, useState } from "react";
import type { ColumnInfo, LoanRow } from "../api/types";
import { gridConfig } from "../grid/gridConfig";
import { loanIqGridTheme } from "../grid/gridTheme";
import { BESTEX_COLUMN, buildColumnDefs, PINNED_COLUMN } from "../grid/loanColumns";
import { createLoanDatasource } from "../grid/loanDatasource";
import type { LoanGridContext } from "../grid/LoanIdCell";

/**
 * Settings every column shares.
 * BUSINESS: a filter box under each header (a "floating filter"), so a trader types
 *   "NY" under State without opening a menu. Text boxes use "contains", number boxes
 *   "equals"; the header menu offers the other options (greater than, between).
 * TECH: defined outside the component so it is one stable object, not a new one
 *   per redraw (a new object would make AG Grid re-apply every column).
 */
const DEFAULT_COL_DEF: ColDef<LoanRow> = { minWidth: 90, width: 130, resizable: true, floatingFilter: true };

interface LoanGridProps {
  /** The tape's columns from /api/loans/columns. */
  columns: ColumnInfo[];
  /** BUSINESS: called with the number of loans matching the current filter and chip. */
  onRowCount: (count: number) => void;
  /** The desk question (chip) that is on, or null. */
  question?: string | null;
  /** Column names the trader has hidden with the Columns picker. */
  hiddenColumns?: ReadonlySet<string>;
  /** BUSINESS: column filters to open with (an Ask the Tape answer's). TECH: AG Grid filter model. */
  initialFilter?: Record<string, unknown> | null;
  /** BUSINESS: the sort to open with ("largest balance first"). */
  initialSort?: SortModelItem[];
  /** BUSINESS: show a loan's slot card (Step 5b); absent before Product Slotting has run. */
  onLoanHover?: LoanGridContext["onLoanHover"];
  /** BUSINESS: show a loan's Best Execution card (Step 6f); absent before a run. */
  onBestexHover?: LoanGridContext["onBestexHover"];
}

/**
 * The on-screen box of a focused cell, for placing a card.
 * TECH: AG Grid marks each row with row-index and each cell with col-id. colId is one
 *   of LoanIQ's own column names, never user input.
 */
function focusedCellBox(rowIndex: number | null, colId: string): DOMRect | null {
  if (rowIndex === null) return null;
  const cell = document.querySelector(`[row-index="${rowIndex}"] [col-id="${colId}"]`);
  return cell ? cell.getBoundingClientRect() : null;
}

// TECH: one shared empty set, so the default prop is the same object every redraw
//   and does not rebuild the column definitions.
const NO_HIDDEN: ReadonlySet<string> = new Set();

/**
 * The tape grid.
 * BUSINESS: the desk's main working view of a tape.
 * TECH: getRowId uses loan_id so AG Grid can track rows across blocks.
 */
export function LoanGrid({
  columns, onRowCount, question = null, hiddenColumns = NO_HIDDEN, initialFilter = null, initialSort, onLoanHover,
  onBestexHover,
}: LoanGridProps) {
  const [error, setError] = useState<string | null>(null);
  // TECH: read once by AG Grid at creation; useState keeps the first value so a
  //   redraw never hands the grid a "new" initial state.
  const [initialState] = useState<GridState | undefined>(() =>
    initialFilter || initialSort?.length
      ? { filter: { filterModel: initialFilter ?? {} }, sort: { sortModel: initialSort ?? [] } }
      : undefined,
  );
  const columnDefs = useMemo(() => buildColumnDefs(columns, hiddenColumns), [columns, hiddenColumns]);
  const datasource = useMemo(
    () =>
      createLoanDatasource(
        {
          onTotal: (total) => {
            setError(null);
            onRowCount(total);
          },
          onError: (err) => setError(err.message),
        },
        question,
      ),
    [onRowCount, question],
  );

  // TECH: one context object per pair of callbacks, so cells are not redrawn needlessly.
  const context = useMemo<LoanGridContext>(() => ({ onLoanHover, onBestexHover }), [onLoanHover, onBestexHover]);
  // BUSINESS: keyboard users open the slot card by moving onto a Loan ID cell, and
  //   the Best Execution card by moving onto a Best Execution cell (Step 6f); moving
  //   anywhere else closes whichever card is open.
  const onCellFocused = (e: CellFocusedEvent<LoanRow>) => {
    const col = typeof e.column === "object" && e.column ? e.column.getColId() : e.column;
    const row = e.rowIndex === null ? undefined : e.api.getDisplayedRowAtIndex(e.rowIndex)?.data;
    const id = row ? String(row.loan_id) : null;
    if (onLoanHover) {
      if (col === PINNED_COLUMN && id) onLoanHover(id, focusedCellBox(e.rowIndex, PINNED_COLUMN));
      else onLoanHover(null, null);
    }
    if (onBestexHover) {
      if (col === BESTEX_COLUMN && id) onBestexHover(id, focusedCellBox(e.rowIndex, BESTEX_COLUMN));
      else onBestexHover(null, null);
    }
  };
  const onCellKeyDown = (e: CellKeyDownEvent<LoanRow>) => {
    if ((e.event as KeyboardEvent | null)?.key !== "Escape") return;
    onLoanHover?.(null, null);
    onBestexHover?.(null, null);
  };

  return (
    <div className="grid-wrap">
      {error && (
        <div role="alert" className="grid-error">
          Could not load loans: {error}
        </div>
      )}
      <div className="grid-host" data-testid="loan-grid">
        <AgGridReact<LoanRow>
          theme={loanIqGridTheme}
          columnDefs={columnDefs}
          defaultColDef={DEFAULT_COL_DEF}
          rowModelType="infinite"
          datasource={datasource}
          initialState={initialState}
          cacheBlockSize={gridConfig.blockSize}
          maxBlocksInCache={gridConfig.maxBlocksInCache}
          tooltipShowDelay={gridConfig.tooltipShowDelayMs}
          getRowId={(p) => String(p.data.loan_id)}
          suppressColumnVirtualisation
          rowBuffer={gridConfig.rowBuffer}
          context={context}
          onCellFocused={onCellFocused}
          onCellKeyDown={onCellKeyDown}
        />
      </div>
    </div>
  );
}
