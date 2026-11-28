/**
 * grid/columnFormats.ts: how each kind of number and date is displayed.
 *
 * Where it sits: /api/loans/columns -> loanColumns.ts (column definitions)
 * -> [columnFormats] -> each cell's text, plus the KPI tiles.
 *
 * BUSINESS: traders read numbers at a glance, so each kind always looks the same:
 *   money  $  412,350          commas, no cents (a tape is read in whole dollars)
 *   rate   %  6.375            3 decimals: note rates move in eighths (0.125)
 *                              and sixteenths, so 6.375 and 6.38 are different loans
 *   ratio  %  80.00            LTV family and DTI, 2 decimals
 *   date      2026-11-18       YYYY-MM-DD, sorts the same way it reads
 *   count     742, 360         whole numbers (FICO, months, units)
 *   points    5.00             ARM rate caps, in percentage points
 *   feeBps    25, 42.5         servicing and guarantee fees (Step 6d): stored in
 *                              percent (0.25), shown in basis points (x 100), the
 *                              way a desk quotes fees; at most 1 decimal
 *   bps       12.5, 0          a value already in bps (excess, shortfall)
 *   price32   97-16, 98-25+    a price in points shown in 32nds (Step 6f, the AIP
 *                              column): whole points, a dash, two-digit 32nds, and
 *                              "+" for half a 32nd (101-23+ = 101 + 23.5/32)
 * TECH: COLUMN_FORMATS names the columns that need a special format; every other
 *   number is a count and every other date a date. Display only: the grid sorts and
 *   filters on the raw values from the API (a feeBps filter parses what the trader
 *   types in bps back to percent: bpsToPercent). Intl.NumberFormat objects are built once
 *   because creating them is slow, and the grid formats thousands of cells.
 *   null or undefined (for example margin on a fixed-rate loan) shows as blank.
 */

export type NumberFormat = "money" | "rate" | "ratio" | "count" | "points" | "feeBps" | "bps" | "price32";

/** BUSINESS: one basis point is 0.01%, so a percent fee x 100 is its bps (0.25% = 25 bps). */
export const BPS_PER_PERCENT = 100;

/** TECH: the columns whose format is not the default for their kind. */
export const COLUMN_FORMATS: Record<string, NumberFormat> = {
  orig_upb: "money",
  current_upb: "money",
  pi_payment: "money",
  appraised_value: "money",
  current_value: "money",
  note_rate: "rate",
  margin: "rate",
  // BUSINESS: Step 6d fees on the tape, and the net rate and its gaps (Ask the Tape).
  sfee_pct: "feeBps",
  gfee_pct: "feeBps",
  net_rate: "rate",
  excess_bps: "bps",
  shortfall_bps: "bps",
  ltv: "ratio",
  cltv: "ratio",
  hcltv: "ratio",
  mtm_ltv: "ratio",
  dti: "ratio",
  initial_cap: "points",
  periodic_cap: "points",
  lifetime_cap: "points",
  // BUSINESS: Best Execution's columns (Step 6f): the winning all-in price in 32nds,
  //   the pickup over TBA in dollars.
  bestex_aip: "price32",
  bestex_pickup_usd: "money",
};

/**
 * A price in points as the desk quotes it, in 32nds.
 * BUSINESS: 97.5 -> "97-16"; 98.796875 -> "98-25+" (98 + 25.5/32); 101.71875 ->
 *   "101-23". A TBA price is never negative.
 * TECH: rounded to the nearest 1/64 of a point first (Math.round: half up; the back
 *   end's format32.py rounds half-even, which differs only exactly on a 1/128 tie,
 *   for display only). Blank for a non-number or a negative, like formatNumber.
 */
export function formatPrice32(points: unknown): string {
  if (typeof points !== "number" || !Number.isFinite(points) || points < 0) return "";
  const sixtyFourths = Math.round(points * 64);
  const whole = Math.floor(sixtyFourths / 64);
  const rest = sixtyFourths - whole * 64;
  return `${whole}-${String(Math.floor(rest / 2)).padStart(2, "0")}${rest % 2 ? "+" : ""}`;
}

/** TECH: en-US formatters, one per format, built once (price32 has its own function). */
const FORMATTERS: Record<Exclude<NumberFormat, "price32">, Intl.NumberFormat> = {
  money: new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }),
  rate: new Intl.NumberFormat("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 }),
  ratio: new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  count: new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }),
  points: new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  feeBps: new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }),
  bps: new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }),
};

/**
 * Format one number.
 * BUSINESS: formatNumber(412350.67, "money") -> "412,351"; (6.375, "rate") -> "6.375";
 *   (0.25, "feeBps") -> "25".
 * TECH: blank for null, undefined or a non-number (never "NaN" on a desk screen).
 *   Money rounds half away from zero to the dollar, as Intl does. feeBps multiplies
 *   by 100 first; 0.19 x 100 is 19.000000000000004 in floating point, which the
 *   1-decimal formatter shows as "19".
 */
export function formatNumber(value: unknown, format: NumberFormat): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "";
  if (format === "price32") return formatPrice32(value);
  const shown = format === "feeBps" ? value * BPS_PER_PERCENT : value;
  return FORMATTERS[format].format(shown);
}

/**
 * What a trader types into a feeBps column's filter, in bps, as the percent the API
 * filters on.
 * BUSINESS: typing 50 in the GFEE filter means 50 bps, which is 0.50 on the tape.
 * TECH: AG Grid's number filter calls this as its numberParser, so the filter model
 *   (and the URL Ask the Tape opens) stays in percent like the tape. Blank or
 *   unreadable text -> null (no filter), as AG Grid's own parser does.
 */
export function bpsToPercent(text: string | null): number | null {
  if (text === null || text.trim() === "") return null;
  const bps = Number(text.replace(/,/g, ""));
  return Number.isFinite(bps) ? bps / BPS_PER_PERCENT : null;
}

/**
 * A feeBps filter's stored percent, shown back in the filter box in bps.
 * TECH: AG Grid's numberFormatter; the inverse of bpsToPercent (0.5 -> "50").
 */
export function percentToBpsText(percent: number | null): string | null {
  return percent === null ? null : formatNumber(percent, "feeBps").replace(/,/g, "");
}

/**
 * Format a date as YYYY-MM-DD.
 * TECH: the API already sends "2026-11-18"; a longer ISO timestamp is cut to its date
 *   part. Parsing with new Date() is avoided on purpose: it shifts dates by the
 *   browser's time zone, which can move a maturity date back one day.
 */
export function formatDate(value: unknown): string {
  if (typeof value !== "string") return "";
  return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : value;
}

/** BUSINESS: flags (first-time buyer, modified, forbearance) read Yes or No. */
export function formatBoolean(value: unknown): string {
  if (value === true) return "Yes";
  if (value === false) return "No";
  return "";
}

// TECH: one decimal, with commas; built once like the formatters above.
const ONE_DECIMAL = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/**
 * Dollars shown in millions, for the summary panels.
 * BUSINESS: a desk quotes pool sizes in millions: 212,804,314.92 -> "212.8" (under a
 *   "$M" caption). TECH: blank for a non-number, like formatNumber.
 */
export function formatMillions(dollars: unknown): string {
  if (typeof dollars !== "number" || !Number.isFinite(dollars)) return "";
  return ONE_DECIMAL.format(dollars / 1_000_000);
}

/**
 * A part as a percent of a whole, one decimal: (1848, 2000) -> "92.4%".
 * BUSINESS: "92.4% of loans are Current". TECH: "—" when the whole is 0 (an empty
 *   tape has no share, and 0% would be a false statement).
 */
export function formatShare(part: number, whole: number): string {
  if (!whole) return "—";
  return `${ONE_DECIMAL.format((part / whole) * 100)}%`;
}

/** TECH: the number format for a column, falling back to a whole-number count. */
export function numberFormatFor(column: string): NumberFormat {
  return COLUMN_FORMATS[column] ?? "count";
}
