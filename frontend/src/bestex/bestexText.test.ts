/**
 * Tests for bestex/bestexText.ts: the Best Execution sentences built from API data.
 *
 * BUSINESS: what the dialog, panel and notices say must be the API's numbers in
 *   content's words: the multiples in force (GNMA II with no buy-down), the winners
 *   split into TBA and spec pools, the pickup in whole dollars and bps, and whether
 *   the result is stale or its columns cleared.
 * TECH: pure functions on the seeded run's real answers (bestexFixtures.ts).
 */
import { describe, expect, it } from "vitest";
import { CLEARED, NOT_RUN, RUN, STALE } from "./bestexFixtures";
import { bps, columnsShown, dollars, donePickup, doneSummary, isStale, multiplesLine, winnerSplit } from "./bestexText";

describe("bestexText", () => {
  // BUSINESS: the confirm dialog's Multiples row, from pricing.toml [bestex].
  it("states the multiples per agency, GNMA II with no buy-down", () => {
    expect(multiplesLine(NOT_RUN.multiples)).toBe("UMBS buy-up 4.0x, buy-down 5.0x; GNMA II buy-up 3.5x, no buy-down");
  });

  // BUSINESS: winners are TBA or in a spec pool; together they are the priced loans.
  it("splits the winners into TBA and spec pools", () => {
    expect(winnerSplit(RUN.totals!)).toEqual({ tba: 1179, spec: 288 });
  });

  it("writes the done summary and the pickup from the totals", () => {
    expect(doneSummary(RUN.totals!)).toBe(
      "1,467 of 2,000 loans priced: 1,179 TBA, 288 in a spec pool; 847 at the buy-down coupon.");
    expect(donePickup(RUN.totals!)).toMatch(/^Pickup over delivering everything TBA: \$162,040 \(4\.71 bps\)\./);
  });

  // BUSINESS: Decimal strings from the API read as a desk writes them.
  it("formats dollars and bps from Decimal strings", () => {
    expect(dollars("162040.17")).toBe("162,040");
    expect(dollars(null)).toBe("");
    expect(bps("4.7")).toBe("4.70");
    expect(bps(undefined)).toBe("");
  });

  // BUSINESS: stale after a newer price file or a new slotting; the three columns
  //   stay with an older price file but are cleared by a new slotting.
  it("tells a stale result and a cleared one apart", () => {
    expect([isStale(NOT_RUN), isStale(RUN), isStale(STALE), isStale(CLEARED)]).toEqual([false, false, true, true]);
    expect([columnsShown(null), columnsShown(NOT_RUN), columnsShown(RUN), columnsShown(STALE), columnsShown(CLEARED)])
      .toEqual([false, false, true, true, false]);
  });
});
