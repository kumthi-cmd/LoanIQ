/**
 * bestex/bestexText.ts: the Best Execution sentences the screen assembles from API data
 * and the words in content/bestex.json.
 *
 * Where it sits: API data + content -> [bestexText] -> sidebar, dialog, panel, notices, card.
 *
 * BUSINESS: "UMBS buy-up 4.0x, buy-down 5.0x; GNMA II buy-up 3.5x, no buy-down";
 *   "1,467 of 2,000 loans priced: 1,179 TBA, 288 in a spec pool"; "$162,040 · 4.71 bps".
 *   Every number is the API's; every word is content's.
 * TECH: pure functions, so they are tested without a screen. The API sends Decimals
 *   as strings ("162040.17"); money is shown with commas and no cents, bps with two
 *   decimals, multiples with one, as the commentary does.
 */
import type { BestexStatus, BestexTotals } from "../api/types";
import { bestexContent, fillCaption } from "../content/content";
import { formatNumber } from "../grid/columnFormats";

const { dialog } = bestexContent;
const ONE_DECIMAL = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const TWO_DECIMALS = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** BUSINESS: dollars from a Decimal string: "162040.17" -> "162,040". */
export function dollars(value: string | number | null | undefined): string {
  return formatNumber(value === null || value === undefined ? null : Number(value), "money");
}

/** BUSINESS: bps from a Decimal string: "4.71" -> "4.71". */
export function bps(value: string | number | null | undefined): string {
  return value === null || value === undefined ? "" : TWO_DECIMALS.format(Number(value));
}

/**
 * BUSINESS: the multiples in force, per agency, for the confirm dialog.
 * TECH: buy_down null means the agency allows no buy-down (GNMA II).
 */
export function multiplesLine(multiples: BestexStatus["multiples"]): string {
  return (multiples ?? [])
    .map((m) => (m.buy_down === null || m.buy_down === undefined
      ? fillCaption(dialog.multipleUpOnly, { agency: m.agency, up: ONE_DECIMAL.format(Number(m.buy_up)) })
      : fillCaption(dialog.multipleItem, {
        agency: m.agency, up: ONE_DECIMAL.format(Number(m.buy_up)), down: ONE_DECIMAL.format(Number(m.buy_down)),
      })))
    .join("; ");
}

/** BUSINESS: winners that are TBA, and in a spec pool (every other execution). */
export function winnerSplit(totals: BestexTotals): { tba: number; spec: number } {
  const tba = totals.by_execution.TBA?.loans ?? 0;
  return { tba, spec: totals.priced - tba };
}

/** BUSINESS: "1,467 of 2,000 loans priced: 1,179 TBA, 288 in a spec pool; 847 at the buy-down coupon." */
export function doneSummary(totals: BestexTotals): string {
  const { tba, spec } = winnerSplit(totals);
  return fillCaption(dialog.doneSummary, {
    priced: formatNumber(totals.priced, "count"), loans: formatNumber(totals.loans, "count"),
    tba: formatNumber(tba, "count"), spec: formatNumber(spec, "count"),
    buyDown: formatNumber(totals.by_side.buy_down?.loans ?? 0, "count"),
  });
}

/** BUSINESS: "Pickup over delivering everything TBA: $162,040 (4.71 bps). Hover ..." */
export function donePickup(totals: BestexTotals): string {
  return fillCaption(dialog.donePickup, { pickup: dollars(totals.pickup_usd), bps: bps(totals.pickup_bps) });
}

/**
 * BUSINESS: is the result on screen still the desk's best execution? Stale after a
 *   newer price file, a new slotting run, or with no price file to check against.
 * TECH: the server decides (GET /api/bestex/status); this only reads it.
 */
export function isStale(status: BestexStatus | null): boolean {
  return Boolean(status?.run && status.stale);
}

/**
 * BUSINESS: are the three columns on the Loan Tape? Yes after a run, until slotting
 *   runs again (which clears them; the server then says stale_reason "slotting").
 */
export function columnsShown(status: BestexStatus | null): boolean {
  return Boolean(status?.run && status.stale_reason !== "slotting");
}
