/**
 * grid/loanColumns.ts: build AG Grid column definitions from /api/loans/columns.
 *
 * Where it sits: GET /api/loans/columns -> [loanColumns] -> LoanGrid -> AG Grid.
 *
 * BUSINESS: the grid shows every tape field in tape order, with readable headers,
 *   loan_id pinned so a trader never loses track of which loan a row is, numbers
 *   lined up on the decimal point, and delinquent loans shown in red.
 * TECH: an AG Grid ColDef describes one column: field (which key of the row),
 *   headerName, how to format a value (valueFormatter), filter, alignment, pinning.
 *   The columns come from the API, so a new tape field appears in the grid without
 *   a front-end change. The column "kind" from the API decides the filter:
 *     text    -> agTextColumnFilter, contains / equals
 *     number  -> agNumberColumnFilter, equals / not equal / greater or less than (or
 *                equal) / between
 *     date, boolean -> sortable but not filterable yet (the API has no date or
 *                      boolean filter, so offering one would only produce errors)
 *   The filter options match exactly what backend/app/loan_query.py accepts.
 */
import type { CellClassParams, ColDef, ValueFormatterParams } from "ag-grid-community";
import type { ColumnInfo, LoanRow } from "../api/types";
import { columnTerms, termTooltip } from "../content/content";
import { bpsToPercent, formatBoolean, formatDate, formatNumber, numberFormatFor, percentToBpsText } from "./columnFormats";
import { BestexCell } from "./BestexCell";
import { BESTEX_COLUMN_WIDTHS, DEFAULT_COLUMN_WIDTHS, SLOT_COLUMN_WIDTHS } from "./gridConfig";
import { LoanIdCell } from "./LoanIdCell";
import { SlotCell } from "./SlotCell";
import { SpecStoriesCell } from "./SpecStoriesCell";

// BUSINESS: the loan key, pinned on the left.
export const PINNED_COLUMN = "loan_id";
// BUSINESS: the delinquency status column. Every status other than Current is
//   delinquent (30, 60, 90, 120+, FC, BK, REO). TECH: the same rule as
//   CURRENT_STATUS in backend/app/main.py, which the Delinquent loans tile counts.
export const DQ_COLUMN = "dq_status";
export const CURRENT_STATUS = "Current";
// BUSINESS: the two columns Product Slotting adds (Step 5b), drawn by their own cells
//   and tinted as the board's "new" columns. TECH: names as backend/app/slotting.py
//   GRID_COLUMNS.
export const SLOT_COLUMN = "slot";
export const SPEC_STORIES_COLUMN = "spec_stories";
// BUSINESS: the three columns Best Execution adds (Step 6f), tinted like the slot
//   columns. TECH: names as backend/app/bestex.py BESTEX_GRID_COLUMNS.
export const BESTEX_COLUMN = "best_execution";
export const BESTEX_COLUMNS = [BESTEX_COLUMN, "bestex_aip", "bestex_pickup_usd"];

// TECH: the AG Grid filter options the API supports, per column kind. The "or equal"
//   and "not equal" options were added in Step 4b, so an Ask the Tape filter such as
//   fico >= 700 opens in the grid exactly as written (backend/app/loan_query.py).
export const TEXT_FILTER_OPTIONS = ["contains", "equals"];
export const NUMBER_FILTER_OPTIONS = [
  "equals", "notEqual", "greaterThan", "greaterThanOrEqual", "lessThan", "lessThanOrEqual", "inRange",
];

type Formatter = (p: ValueFormatterParams<LoanRow>) => string;

/**
 * Is this dq_status delinquent?
 * BUSINESS: anything but Current needs the desk's attention: it prices lower and
 *   cannot go into most agency pools. TECH: blank (null) is not flagged.
 */
export function isDelinquent(status: unknown): boolean {
  return typeof status === "string" && status !== "" && status !== CURRENT_STATUS;
}

/**
 * The kind-specific part of a column: formatting, alignment and filter.
 * BUSINESS: numbers right-aligned so digits line up; filters a desk can use.
 * TECH: "rightAligned" is a built-in AG Grid column type that right-aligns both the
 *   cell and the header.
 */
function kindSettings(col: ColumnInfo): Partial<ColDef<LoanRow>> {
  switch (col.kind) {
    case "number": {
      const format = numberFormatFor(col.name);
      const formatter: Formatter = (p) => formatNumber(p.value, format);
      // BUSINESS: fee columns (Step 6d) are shown in bps, so their filter reads bps
      //   too. TECH: numberParser / numberFormatter are AG Grid number-filter hooks:
      //   the box shows and takes bps, the filter model keeps percent.
      const bpsFilter = format === "feeBps" ? { numberParser: bpsToPercent, numberFormatter: percentToBpsText } : {};
      return {
        type: "rightAligned",
        valueFormatter: formatter,
        filter: "agNumberColumnFilter",
        filterParams: { filterOptions: NUMBER_FILTER_OPTIONS, maxNumConditions: 2, ...bpsFilter },
      };
    }
    case "date": {
      const formatter: Formatter = (p) => formatDate(p.value);
      return { valueFormatter: formatter, filter: false };
    }
    case "boolean": {
      const formatter: Formatter = (p) => formatBoolean(p.value);
      return { valueFormatter: formatter, filter: false };
    }
    default:
      return {
        filter: "agTextColumnFilter",
        filterParams: { filterOptions: TEXT_FILTER_OPTIONS, maxNumConditions: 2 },
      };
  }
}

/**
 * Turn the API's column list into AG Grid column definitions.
 * BUSINESS: one grid column per tape field, ready to sort and filter. Fields the
 *   trader has not chosen to see are hidden, not removed, so "Columns" can bring
 *   them back without asking the server again.
 * TECH: input is the /api/loans/columns array in tape order; output keeps that order.
 *   `hidden` holds the names to hide (default: none); loan_id is never hidden.
 *   headerTooltip comes from the glossary through content/loan-columns.json "terms";
 *   columns with no term get no tooltip. dq_status gets the "dq-delinquent" class
 *   (red text, styles.css) through cellClassRules, which AG Grid re-checks per cell.
 *   loan_id gets "cell-mono" (a monospace font), so IDs line up character by character.
 *   From Step 5b loan_id is drawn by LoanIdCell (the slot card on hover), and slot and
 *   spec_stories by SlotCell and SpecStoriesCell, with the "col-slotting" class on
 *   header and cells; their widths come from SLOT_COLUMN_WIDTHS. From Step 6f the
 *   three Best Execution columns get the same class, widths from
 *   BESTEX_COLUMN_WIDTHS, and best_execution is drawn by BestexCell (its card on hover).
 */
export function buildColumnDefs(columns: ColumnInfo[], hidden: ReadonlySet<string> = new Set()): ColDef<LoanRow>[] {
  return columns.map((col) => {
    const term = columnTerms[col.name];
    const def: ColDef<LoanRow> = {
      field: col.name,
      colId: col.name,
      headerName: col.label,
      headerTooltip: term ? termTooltip(term) : undefined,
      sortable: true,
      hide: col.name !== PINNED_COLUMN && hidden.has(col.name),
      ...kindSettings(col),
    };
    // BUSINESS: default columns start at a width fitted to their content, so all 12
    //   fit at 1440 px (gridConfig.ts). TECH: minWidth drops with it, because the grid
    //   default minWidth (90 px) would otherwise widen FICO, State, LTV and DTI again.
    const width = DEFAULT_COLUMN_WIDTHS[col.name] ?? SLOT_COLUMN_WIDTHS[col.name] ?? BESTEX_COLUMN_WIDTHS[col.name];
    if (width !== undefined) {
      def.width = width;
      def.minWidth = width;
    }
    if (col.name === PINNED_COLUMN) {
      def.pinned = "left";
      def.lockPinned = true;
      def.cellClass = "cell-mono";
      def.cellRenderer = LoanIdCell;
    }
    if (col.name === SLOT_COLUMN || col.name === SPEC_STORIES_COLUMN) {
      def.cellRenderer = col.name === SLOT_COLUMN ? SlotCell : SpecStoriesCell;
      def.headerClass = "col-slotting";
      def.cellClass = "col-slotting";
    }
    if (BESTEX_COLUMNS.includes(col.name)) {
      if (col.name === BESTEX_COLUMN) def.cellRenderer = BestexCell;
      def.headerClass = "col-slotting";
      def.cellClass = "col-slotting";
    }
    if (col.name === DQ_COLUMN) {
      def.cellClassRules = {
        "dq-delinquent": (p: CellClassParams<LoanRow>) => isDelinquent(p.value),
      };
    }
    return def;
  });
}
