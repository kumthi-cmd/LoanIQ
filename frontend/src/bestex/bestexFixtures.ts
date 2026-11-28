/**
 * bestex/bestexFixtures.ts: sample Best Execution API answers for the front-end tests.
 *
 * BUSINESS: the seeded tape's real run on the 2026-11-25 price file, copied from the
 *   API (backend/tests/test_bestex_api.py and test_bestex_grid.py check these numbers
 *   against the engine): 1,467 of 2,000 priced, 1,179 TBA and 288 in a spec pool, 847
 *   at the buy-down coupon, pickup $162,040.17 (4.71 bps). Cards: the worked loan
 *   LN10965477 (docs/domain/best-execution.md), a GNMA II loan with its buy-down not
 *   allowed, and a delinquent loan that is not priced.
 * TECH: test data only; no screen imports it. Shapes are the generated API types, so
 *   a change to the back end's models breaks the type check here, not silently.
 *   Decimals are strings, as the API sends them.
 */
import type { BestexOption, BestexStatus, LoanBestex, PriceFileRef } from "../api/types";
import type { StepEvent } from "../stageRun/stageStream";

export const PRICE_FILE: PriceFileRef = {
  as_of: "2026-11-25", trade_date: "2026-11-27", source: "model", curve_status: "live",
  label: "Illustrative, as of 2026-11-25", current: "Dec 2026 for every product",
};

const MULTIPLES: BestexStatus["multiples"] = [
  { agency: "UMBS", buy_up: "4.0", buy_down: "5.0" }, { agency: "GNMA II", buy_up: "3.5", buy_down: null },
];

export const NOT_RUN: BestexStatus = {
  run: false, running: false, run_at: null, price_file: null, stale: false, stale_reason: null, totals: null,
  today: PRICE_FILE, multiples: MULTIPLES, illustrative: true,
};

const bucket = (loans: number, upb: string) => ({ loans, upb });

export const RUN: BestexStatus = {
  run: true, running: false, run_at: "2026-11-28T22:55:06Z", price_file: PRICE_FILE, stale: false,
  stale_reason: null, today: PRICE_FILE, multiples: MULTIPLES, illustrative: true,
  totals: {
    loans: 2000, priced: 1467, not_priced: 533, priced_upb: "344366902.64", pickup_usd: "162040.17",
    pickup_bps: "4.71", model_only_winners: 100, options: 4753, blocked: 455,
    by_execution: {
      TBA: { ...bucket(1179, "272335995.86"), tiers: {} },
      LLB: { ...bucket(212, "39365441.53"), tiers: { LLB_85K: bucket(3, "200456.01") } },
      NY: { ...bucket(11, "4451587.00"), tiers: {} },
      PR: { ...bucket(1, "222346.34"), tiers: {} },
      LOW_FICO: { ...bucket(64, "27991531.91"), tiers: {} },
    },
    by_side: { buy_up: bucket(620, "127914553.36"), buy_down: bucket(847, "216452349.28") },
    not_priced_by_reason: {
      no_agency: bucket(312, "233275943.96"), product: bucket(85, "33240693.15"), status: bucket(136, "27454213.30"),
      fee: bucket(0, "0.00"), no_price: bucket(0, "0.00"),
    },
  },
};

/** BUSINESS: the same result the next day: a newer price file is out. */
export const STALE: BestexStatus = {
  ...RUN, stale: true, stale_reason: "price_file", today: { ...PRICE_FILE, trade_date: "2026-11-28" },
};

/** BUSINESS: after a new slotting run: the three columns are cleared. */
export const CLEARED: BestexStatus = { ...RUN, stale: true, stale_reason: "slotting" };

/** BUSINESS: three of the run's nine steps, enough to watch the pacing. */
export const STEPS: StepEvent[] = [
  { step: 1, steps: 3, kind: "load_slots", name: "Loading the slotted tape", percent: 33,
    line: "Loaded 2,000 loans: 1,467 slotted to price, 533 not slotted and so not priced" },
  { step: 2, steps: 3, kind: "options", name: "Building each loan's options", percent: 67,
    line: "Built 4,753 options for 1,467 loans: buy-up and buy-down coupon x TBA and each spec story" },
  { step: 3, steps: 3, kind: "write", name: "Publishing the result", percent: 100,
    line: "Best execution ready for 1,467 loans; 533 not priced" },
];

/** The run's stream body: the steps, then done. */
export function streamText(steps: StepEvent[] = STEPS, done: BestexStatus = RUN): string {
  return steps.map((s) => `event: step\ndata: ${JSON.stringify(s)}\n\n`).join("")
    + `event: done\ndata: ${JSON.stringify(done)}\n\n`;
}

const option = (rank: number, side: "buy_up" | "buy_down", coupon: string, execution: string, label: string,
  tba: string, payup: string, gap: string, aip: string): BestexOption => ({
  rank, winner: rank === 1, side, side_label: side === "buy_up" ? "Buy-up" : "Buy-down", coupon, execution, label,
  family: execution.startsWith("LLB") ? "LLB" : execution, tba_price: tba, tba_price_32nds: "", payup_32nds: payup,
  payup_pts: "0", gap_bps: "0", multiple: side === "buy_up" ? "4.0" : "5.0", gap_pts: gap, aip, aip_32nds: "",
  vs_winner_32nds: "0", model_only: false,
});

/** BUSINESS: the worked loan: buy-down 6.0 in the LLB $200K pool, 6.5/32 = $353.10 over TBA. */
export const WORKED_CARD: LoanBestex = {
  loan_id: "LN10965477", run_at: RUN.run_at!, price_file: PRICE_FILE, stale: false, priced: true,
  agency: "UMBS", term: "30Y", product: "UMBS 30", current_month: "Dec 2026", current_upb: "173836.24",
  options: [
    option(1, "buy_down", "6.0", "LLB_200K", "LLB 200K", "98.796875", "6.5", "-1.500", "97.500000"),
    option(2, "buy_down", "6.0", "NY", "NY", "98.796875", "4.0", "-1.500", "97.421875"),
    option(3, "buy_down", "6.0", "TBA", "TBA", "98.796875", "0", "-1.500", "97.296875"),
    option(4, "buy_up", "5.5", "LLB_200K", "LLB 200K", "95.796875", "1.0", "0.800", "96.628125"),
    option(5, "buy_up", "5.5", "NY", "NY", "95.796875", "0.5", "0.800", "96.612500"),
    option(6, "buy_up", "5.5", "TBA", "TBA", "95.796875", "0", "0.800", "96.596875"),
  ],
  blocked: [], pickup_32nds: "6.500000", pickup_usd: "353.10", not_priced: null, illustrative: true,
};

/** BUSINESS: a GNMA II loan: TBA at the buy-up coupon; the buy-down is not deliverable. */
export const GNMA_CARD: LoanBestex = {
  loan_id: "LN10110974", run_at: RUN.run_at!, price_file: PRICE_FILE, stale: false, priced: true,
  agency: "GNMA II", term: "30Y", product: "GNMA II 30", current_month: "Dec 2026", current_upb: "713237.07",
  options: [option(1, "buy_up", "6.5", "TBA", "TBA", "101.906250", "0", "0.0", "101.906250")],
  blocked: [{ side: "buy_down", side_label: "Buy-down", coupon: "7.0", reason: "buy_down_not_allowed",
    text: "Not deliverable: a Ginnie Mae II loan's note rate must be at least 25 bps above its pool coupon "
      + "(19 bps servicing + 6 bps guaranty fee), and this coupon is above the loan's net rate." }],
  pickup_32nds: "0.000000", pickup_usd: "0.00", not_priced: null, illustrative: true,
};

/** BUSINESS: a delinquent loan: not priced, in slotting's words. */
export const DQ_CARD: LoanBestex = {
  loan_id: "LN10477627", run_at: RUN.run_at!, price_file: PRICE_FILE, stale: false, priced: false,
  agency: "UMBS", term: "30Y", product: null, current_month: "Dec 2026", current_upb: "171171.46",
  options: [], blocked: [], pickup_32nds: null, pickup_usd: null, illustrative: true,
  not_priced: { reason: "status", short: "Not priced: Delinquent", text: "MBA status REO. Agency pools take current loans only." },
};
