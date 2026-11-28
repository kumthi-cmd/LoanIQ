/**
 * Tests for grid/columnFormats.ts.
 * BUSINESS: a trader reads these numbers at a glance; each test protects one display
 *   rule: money in whole dollars with commas, rates to 3 decimals (eighths and
 *   sixteenths must stay distinct), LTV and DTI to 2, dates as YYYY-MM-DD, and no
 *   "NaN" or "null" ever on screen.
 */
import { describe, expect, it } from "vitest";
import {
  bpsToPercent, formatBoolean, formatDate, formatMillions, formatNumber, formatPrice32, formatShare, numberFormatFor,
  percentToBpsText,
} from "./columnFormats";

// BUSINESS: TBA prices and all-in prices are quoted in 32nds (Step 6f, the AIP
//   column and the Best Execution card): 101-23+ = 101 + 23.5/32 = 101.734375.
describe("prices in 32nds (Step 6f)", () => {
  it("writes whole points, two-digit 32nds and a + for half a 32nd", () => {
    expect(formatPrice32(97.5)).toBe("97-16");
    expect(formatPrice32(98.796875)).toBe("98-25+");
    expect(formatPrice32(101.734375)).toBe("101-23+");
    expect(formatPrice32(99.03125)).toBe("99-01");
    expect(formatPrice32(100)).toBe("100-00");
  });

  it("rounds to the nearest 1/64 and leaves non-prices blank", () => {
    expect(formatPrice32(96.628125)).toBe("96-20");
    expect(formatPrice32(-1)).toBe("");
    expect(formatPrice32(null)).toBe("");
    expect(formatNumber(97.5, "price32")).toBe("97-16");
  });

  it("formats the Best Execution columns", () => {
    expect(numberFormatFor("bestex_aip")).toBe("price32");
    expect(numberFormatFor("bestex_pickup_usd")).toBe("money");
  });
});

describe("formatNumber", () => {
  it("shows money with commas and no cents", () => {
    expect(formatNumber(412350.67, "money")).toBe("412,351");
    expect(formatNumber(1234567890.4, "money")).toBe("1,234,567,890");
    expect(formatNumber(0, "money")).toBe("0");
  });

  it("shows rates with exactly 3 decimals so 6.375 and 6.38 differ", () => {
    expect(formatNumber(6.375, "rate")).toBe("6.375");
    expect(formatNumber(6.38, "rate")).toBe("6.380");
    expect(formatNumber(7, "rate")).toBe("7.000");
  });

  it("shows LTV and DTI ratios with 2 decimals", () => {
    expect(formatNumber(80, "ratio")).toBe("80.00");
    expect(formatNumber(125.456, "ratio")).toBe("125.46");
  });

  it("shows counts as whole numbers and caps with 2 decimals", () => {
    expect(formatNumber(742, "count")).toBe("742");
    expect(formatNumber(12345, "count")).toBe("12,345");
    expect(formatNumber(5, "points")).toBe("5.00");
  });

  it("shows blank, never NaN, for missing values", () => {
    for (const v of [null, undefined, Number.NaN, "6.5", Infinity]) {
      expect(formatNumber(v, "rate")).toBe("");
    }
  });
});

describe("formatDate", () => {
  it("keeps YYYY-MM-DD and cuts timestamps to the date", () => {
    expect(formatDate("2026-11-18")).toBe("2026-11-18");
    expect(formatDate("2051-11-01T00:00:00")).toBe("2051-11-01");
  });

  it("does not shift dates by time zone", () => {
    // BUSINESS: a maturity date of the 1st must never show as the 31st.
    expect(formatDate("2051-01-01")).toBe("2051-01-01");
  });

  it("shows blank for missing dates", () => {
    expect(formatDate(null)).toBe("");
    expect(formatDate(undefined)).toBe("");
  });
});

describe("formatBoolean", () => {
  it("shows flags as Yes and No", () => {
    expect(formatBoolean(true)).toBe("Yes");
    expect(formatBoolean(false)).toBe("No");
    expect(formatBoolean(null)).toBe("");
  });
});

describe("fees in basis points (Step 6d)", () => {
  // BUSINESS: a desk quotes servicing and guarantee fees in bps; the tape stores percent.
  it("shows a percent fee in bps, without padding", () => {
    expect(formatNumber(0.25, "feeBps")).toBe("25");
    expect(formatNumber(0.19, "feeBps")).toBe("19"); // TECH: 19.000000000000004 in floating point
    expect(formatNumber(0.06, "feeBps")).toBe("6");
    expect(formatNumber(0.425, "feeBps")).toBe("42.5");
    expect(formatNumber(null, "feeBps")).toBe(""); // BUSINESS: Jumbo and Non-QM have no GFEE
  });

  it("shows a value already in bps as it is", () => {
    expect(formatNumber(12.5, "bps")).toBe("12.5");
    expect(formatNumber(0, "bps")).toBe("0");
  });

  it("reads a typed bps filter value back as percent, and shows it again in bps", () => {
    // BUSINESS: typing 50 in the GFEE filter finds the 0.50 loans on the tape.
    expect(bpsToPercent("50")).toBe(0.5);
    expect(bpsToPercent("42.5")).toBe(0.425);
    expect(bpsToPercent("")).toBeNull();
    expect(bpsToPercent("abc")).toBeNull();
    expect(bpsToPercent(null)).toBeNull();
    expect(percentToBpsText(0.5)).toBe("50");
    expect(percentToBpsText(null)).toBeNull();
  });

  it("maps the fee and net-rate columns to their formats", () => {
    expect(numberFormatFor("sfee_pct")).toBe("feeBps");
    expect(numberFormatFor("gfee_pct")).toBe("feeBps");
    expect(numberFormatFor("net_rate")).toBe("rate");
    expect(numberFormatFor("excess_bps")).toBe("bps");
    expect(numberFormatFor("shortfall_bps")).toBe("bps");
  });
});

describe("numberFormatFor", () => {
  it("maps tape columns to their format", () => {
    expect(numberFormatFor("current_upb")).toBe("money");
    expect(numberFormatFor("pi_payment")).toBe("money");
    expect(numberFormatFor("note_rate")).toBe("rate");
    expect(numberFormatFor("margin")).toBe("rate");
    for (const c of ["ltv", "cltv", "hcltv", "mtm_ltv", "dti"]) expect(numberFormatFor(c)).toBe("ratio");
    expect(numberFormatFor("fico")).toBe("count");
    expect(numberFormatFor("loan_age")).toBe("count");
  });
});

describe("panel formats", () => {
  it("shows dollars in millions with one decimal", () => {
    // BUSINESS: pool sizes are quoted in millions under a "$M" caption.
    expect(formatMillions(212_804_314.92)).toBe("212.8");
    expect(formatMillions(1_234_567_890)).toBe("1,234.6");
    expect(formatMillions(0)).toBe("0.0");
    expect(formatMillions(null)).toBe("");
  });

  it("shows a share of the whole, or a dash when there is no whole", () => {
    expect(formatShare(1848, 2000)).toBe("92.4%");
    expect(formatShare(0, 0)).toBe("—");
  });
});
