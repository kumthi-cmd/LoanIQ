/**
 * Tests for grid/loanColumns.ts.
 * BUSINESS: the grid's columns follow the desk's display rules: loan_id always
 *   visible, numbers right-aligned and formatted by kind, only filters the server
 *   understands, header tooltips from the glossary, and delinquent loans in red.
 */
import type { CellClassParams, ColDef, ValueFormatterParams } from "ag-grid-community";
import { describe, expect, it } from "vitest";
import type { ColumnInfo, LoanRow } from "../api/types";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BestexCell } from "./BestexCell";
import { BESTEX_COLUMN_WIDTHS, DEFAULT_COLUMN_WIDTHS, SLOT_COLUMN_WIDTHS } from "./gridConfig";
import { LoanIdCell } from "./LoanIdCell";
import { SlotCell } from "./SlotCell";
import { SpecStoriesCell } from "./SpecStoriesCell";
import { buildColumnDefs, isDelinquent, NUMBER_FILTER_OPTIONS, TEXT_FILTER_OPTIONS } from "./loanColumns";

const COLUMNS: ColumnInfo[] = [
  { name: "loan_id", type: "VARCHAR", kind: "text", label: "Loan ID", default_visible: false },
  { name: "current_upb", type: "DECIMAL(14,2)", kind: "number", label: "Current UPB ($)", default_visible: false },
  { name: "note_rate", type: "DOUBLE", kind: "number", label: "Note Rate (%)", default_visible: false },
  { name: "gfee_pct", type: "DOUBLE", kind: "number", label: "GFEE (bps)", default_visible: false },
  { name: "ltv", type: "DOUBLE", kind: "number", label: "LTV (%)", default_visible: false },
  { name: "orig_date", type: "DATE", kind: "date", label: "Origination Date", default_visible: false },
  { name: "mod_flag", type: "BOOLEAN", kind: "boolean", label: "Modified", default_visible: false },
  { name: "dq_status", type: "VARCHAR", kind: "text", label: "DQ Status", default_visible: false },
  { name: "property_type", type: "VARCHAR", kind: "text", label: "Property Type", default_visible: false },
];

const defs = buildColumnDefs(COLUMNS);
const byName = (n: string) => defs.find((d) => d.field === n)!;

// TECH: call a column's valueFormatter the way AG Grid would.
function show(def: ColDef<LoanRow>, value: unknown): string {
  const fmt = def.valueFormatter as (p: ValueFormatterParams<LoanRow>) => string;
  return fmt({ value } as ValueFormatterParams<LoanRow>);
}

describe("fee columns in bps (Step 6d)", () => {
  it("shows the GFEE in bps and filters in bps while the filter model stays in percent", () => {
    // BUSINESS: the tape stores 0.50; the trader reads and types 50 (bps).
    const gfee = byName("gfee_pct");
    expect(show(gfee, 0.5)).toBe("50");
    const params = gfee.filterParams as { numberParser: (t: string) => number | null; numberFormatter: (n: number) => string };
    expect(params.numberParser("50")).toBe(0.5);
    expect(params.numberFormatter(0.5)).toBe("50");
  });

  it("leaves every other number filter on its raw values", () => {
    expect((byName("note_rate").filterParams as Record<string, unknown>).numberParser).toBeUndefined();
  });
});

describe("buildColumnDefs", () => {
  it("keeps tape order and readable headers", () => {
    expect(defs.map((d) => d.field)).toEqual(COLUMNS.map((c) => c.name));
    expect(byName("current_upb").headerName).toBe("Current UPB ($)");
  });

  it("pins loan_id on the left and nothing else", () => {
    expect(byName("loan_id").pinned).toBe("left");
    expect(defs.filter((d) => d.pinned)).toHaveLength(1);
  });

  it("right-aligns numbers only", () => {
    expect(byName("current_upb").type).toBe("rightAligned");
    expect(byName("ltv").type).toBe("rightAligned");
    expect(byName("property_type").type).toBeUndefined();
  });

  it("formats each column by its kind", () => {
    expect(show(byName("current_upb"), 412350.67)).toBe("412,351");
    expect(show(byName("note_rate"), 6.5)).toBe("6.500");
    expect(show(byName("ltv"), 80)).toBe("80.00");
    expect(show(byName("orig_date"), "2021-10-28")).toBe("2021-10-28");
    expect(show(byName("mod_flag"), true)).toBe("Yes");
  });

  it("offers only the filters the API accepts", () => {
    // TECH: anything else would come back from the server as HTTP 400.
    expect(byName("ltv").filter).toBe("agNumberColumnFilter");
    expect(byName("ltv").filterParams.filterOptions).toEqual(NUMBER_FILTER_OPTIONS);
    expect(byName("property_type").filter).toBe("agTextColumnFilter");
    expect(byName("property_type").filterParams.filterOptions).toEqual(TEXT_FILTER_OPTIONS);
    expect(byName("orig_date").filter).toBe(false);
    expect(byName("mod_flag").filter).toBe(false);
  });

  it("every column can be sorted on the server", () => {
    expect(defs.every((d) => d.sortable)).toBe(true);
  });

  it("explains glossary-backed headers on hover", () => {
    expect(byName("ltv").headerTooltip).toMatch(/Why it matters/);
    expect(byName("dq_status").headerTooltip).toBeTruthy();
    expect(byName("property_type").headerTooltip).toBeUndefined();
  });

  it("marks dq_status red unless it is Current", () => {
    const rule = byName("dq_status").cellClassRules!["dq-delinquent"] as (p: CellClassParams<LoanRow>) => boolean;
    const red = (value: unknown) => rule({ value } as CellClassParams<LoanRow>);
    expect(red("Current")).toBe(false);
    for (const s of ["30", "60", "90", "120+", "FC", "BK", "REO"]) expect(red(s)).toBe(true);
    expect(byName("property_type").cellClassRules).toBeUndefined();
  });
});

describe("isDelinquent", () => {
  it("treats every MBA status except Current as delinquent, and blank as unknown", () => {
    expect(isDelinquent("Current")).toBe(false);
    expect(isDelinquent("90")).toBe(true);
    expect(isDelinquent(null)).toBe(false);
    expect(isDelinquent("")).toBe(false);
  });
});

describe("buildColumnDefs with hidden columns", () => {
  it("hides the named columns but never the loan ID", () => {
    // BUSINESS: the loan ID always stays so every row can be identified.
    const hidden = buildColumnDefs(COLUMNS, new Set(["ltv", "loan_id"]));
    const hide = (n: string) => hidden.find((d) => d.field === n)!.hide;
    expect(hide("ltv")).toBe(true);
    expect(hide("loan_id")).toBe(false);
    expect(hide("note_rate")).toBe(false);
  });

  it("shows every column by default, and loan IDs in a monospace font", () => {
    expect(defs.every((d) => d.hide === false)).toBe(true);
    expect(byName("loan_id").cellClass).toBe("cell-mono");
  });
});

/**
 * The default column names from backend/app/config/api.toml [columns] default_visible.
 * TECH: the list lives in the back end since Step 4c (one list for both screens).
 *   Node's fs reads the TOML in the test only; a regex pulls the quoted names out of
 *   the default_visible = [ ... ] array, so no TOML package is needed.
 */
function configuredDefaultColumns(): string[] {
  const toml = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../backend/app/config/api.toml"), "utf8");
  const array = /default_visible\s*=\s*\[([^\]]*)\]/.exec(toml);
  if (!array) throw new Error("api.toml has no [columns] default_visible list");
  return [...array[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

describe("buildColumnDefs default widths (Step 1g)", () => {
  // BUSINESS: the default columns start fitted to their content, so all 12 show at
  //   1440 px with the explanation closed (e2e/tests/loan-tape-layout.spec.ts checks
  //   that in a real browser).
  it("starts each default column at its configured width, and no narrower", () => {
    expect(byName("loan_id").width).toBe(DEFAULT_COLUMN_WIDTHS.loan_id);
    expect(byName("note_rate").width).toBe(DEFAULT_COLUMN_WIDTHS.note_rate);
    expect(byName("ltv").minWidth).toBe(DEFAULT_COLUMN_WIDTHS.ltv);
  });

  // TECH: a column with no configured width keeps the grid default (LoanGrid.tsx).
  it("leaves other columns to the grid default", () => {
    expect(byName("orig_date").width).toBeUndefined();
    expect(byName("property_type").minWidth).toBeUndefined();
  });

  // BUSINESS: every default column has a width, and the tape's 12 add up to less than
  //   the grid's width at 1440 px with the explanation closed (about 1,150 px). Since
  //   Step 5b the default list also names Slot and Spec Stories, which appear only
  //   after Product Slotting and then scroll sideways (SLOT_COLUMN_WIDTHS), and since
  //   Step 6f the three Best Execution columns (BESTEX_COLUMN_WIDTHS); they are
  //   outside that budget by design.
  it("sizes all 12 default columns within the 1440 px budget", () => {
    const all = [...Object.keys(DEFAULT_COLUMN_WIDTHS), ...Object.keys(SLOT_COLUMN_WIDTHS),
      ...Object.keys(BESTEX_COLUMN_WIDTHS)];
    expect(all.sort()).toEqual(configuredDefaultColumns().sort());
    expect(Object.keys(DEFAULT_COLUMN_WIDTHS)).toHaveLength(12);
    const total = Object.values(DEFAULT_COLUMN_WIDTHS).reduce((a, b) => a + b, 0);
    expect(total).toBeLessThanOrEqual(1150);
  });

  // BUSINESS: the slot columns start wide enough for a slot and three story pills,
  //   drawn by their own cells and tinted as the board's new columns (Step 5b).
  it("gives Slot and Spec Stories their width, cell and tint", () => {
    const defs = buildColumnDefs([
      ...COLUMNS,
      { name: "slot", type: "VARCHAR", kind: "text", label: "Slot", default_visible: true },
      { name: "spec_stories", type: "VARCHAR", kind: "text", label: "Spec Stories", default_visible: true },
    ]);
    const slot = defs.find((d) => d.field === "slot")!;
    const stories = defs.find((d) => d.field === "spec_stories")!;
    expect([slot.width, stories.width]).toEqual([SLOT_COLUMN_WIDTHS.slot, SLOT_COLUMN_WIDTHS.spec_stories]);
    expect([slot.cellRenderer, stories.cellRenderer]).toEqual([SlotCell, SpecStoriesCell]);
    expect([slot.headerClass, stories.cellClass]).toEqual(["col-slotting", "col-slotting"]);
    expect(defs.find((d) => d.field === "loan_id")!.cellRenderer).toBe(LoanIdCell);
  });

  // BUSINESS: the three Best Execution columns (Step 6f) are sized, tinted like the
  //   slot columns, and the winner cell opens the loan's options; AIP reads in 32nds
  //   and the pickup in dollars, both right-aligned with a number filter.
  it("gives the Best Execution columns their width, cell, tint and formats", () => {
    const defs = buildColumnDefs([
      ...COLUMNS,
      { name: "best_execution", type: "VARCHAR", kind: "text", label: "Best Execution", default_visible: true },
      { name: "bestex_aip", type: "DECIMAL(12,6)", kind: "number", label: "AIP", default_visible: true },
      { name: "bestex_pickup_usd", type: "DECIMAL(14,2)", kind: "number", label: "Pickup ($)", default_visible: true },
    ]);
    const [winner, aip, pickup] = ["best_execution", "bestex_aip", "bestex_pickup_usd"]
      .map((n) => defs.find((d) => d.field === n)!);
    expect([winner.width, aip.width, pickup.width]).toEqual([
      BESTEX_COLUMN_WIDTHS.best_execution, BESTEX_COLUMN_WIDTHS.bestex_aip, BESTEX_COLUMN_WIDTHS.bestex_pickup_usd]);
    expect(winner.cellRenderer).toBe(BestexCell);
    expect([winner.headerClass, aip.cellClass, pickup.cellClass]).toEqual(["col-slotting", "col-slotting", "col-slotting"]);
    const fmt = (def: typeof aip, value: number) =>
      (def.valueFormatter as (p: { value: number }) => string)({ value });
    expect(fmt(aip, 97.5)).toBe("97-16");
    expect(fmt(pickup, 353.1)).toBe("353");
    expect([aip.type, aip.filter, pickup.filter]).toEqual(["rightAligned", "agNumberColumnFilter", "agNumberColumnFilter"]);
    expect(winner.headerTooltip).toContain("all-in price");
  });
});
