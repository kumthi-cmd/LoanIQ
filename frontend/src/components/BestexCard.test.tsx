/**
 * Tests for components/BestexCard.tsx: one loan's best execution on hover.
 *
 * BUSINESS: the card a trader reads to see why a loan goes where it goes:
 *   - every option, best first, with TBA price and AIP in 32nds, the pay-up in 32nds
 *     and the coupon gap in points; the winner marked;
 *   - the pickup over the best TBA option in 32nds and dollars (the worked loan:
 *     6.5/32, $353);
 *   - a GNMA II loan's buy-down coupon listed as not deliverable, with Ginnie Mae's
 *     reason; "TBA is the best execution" when there is no pickup;
 *   - a loan that is not priced says why, in slotting's words;
 *   - the price file it came from; cached per run, so a second hover asks nothing.
 * TECH: fetch is mocked per loan ID with the seeded run's real answers.
 */
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoanBestex } from "../api/types";
import { DQ_CARD, GNMA_CARD, RUN, WORKED_CARD } from "../bestex/bestexFixtures";
import { BestexCard, plain } from "./BestexCard";

const CARDS: Record<string, LoanBestex> = { [WORKED_CARD.loan_id]: WORKED_CARD, [GNMA_CARD.loan_id]: GNMA_CARD,
  [DQ_CARD.loan_id]: DQ_CARD };
const anchor = { top: 100, left: 100, right: 300, bottom: 120, width: 200, height: 20 } as DOMRect;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn((url: string) => {
    const id = String(url).split("/")[3];
    return Promise.resolve(new Response(JSON.stringify(CARDS[id]), { status: 200 }));
  }));
});
afterEach(() => vi.unstubAllGlobals());

// TECH: a run time of its own per test, so the module's card cache never answers.
let n = 0;
const runAt = () => `${RUN.run_at}-${(n += 1)}`;

describe("BestexCard", () => {
  it("ranks the worked loan's options, winner first, with each part of the price", async () => {
    render(<BestexCard loanId="LN10965477" anchor={anchor} runAt={runAt()} />);
    const table = await screen.findByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(6);
    expect(rows[0]).toHaveClass("bestex-winner");
    expect(within(rows[0]).getAllByRole("cell").map((c) => c.textContent)).toEqual(
      ["1", "Buy-down 6.0", "LLB 200K", "98-25+", "6.5", "-1.5", "97-16"]);
    expect(within(rows[3]).getAllByRole("cell").map((c) => c.textContent)).toEqual(
      ["4", "Buy-up 5.5", "LLB 200K", "95-25+", "1", "+0.8", "96-20"]);
    expect(screen.getByText("Pickup over the best TBA option: 6.5/32 · $353")).toBeInTheDocument();
    expect(screen.getByText("Illustrative, as of 2026-11-25 · Current Dec 2026")).toBeInTheDocument();
    expect(screen.getByRole("tooltip")).toHaveTextContent("UMBS 30");
  });

  it("lists a GNMA II loan's buy-down as not deliverable, and TBA with no pickup", async () => {
    render(<BestexCard loanId="LN10110974" anchor={anchor} runAt={runAt()} />);
    const table = await screen.findByRole("table");
    expect(within(table).getByText("Buy-down 7.0")).toBeInTheDocument();
    expect(within(table).getByText(/at least 25 bps above its pool coupon/)).toBeInTheDocument();
    expect(screen.getByText("TBA is the best execution: no pickup.")).toBeInTheDocument();
  });

  it("says why a loan is not priced", async () => {
    render(<BestexCard loanId="LN10477627" anchor={anchor} runAt={runAt()} />);
    expect(await screen.findByText("Not priced: Delinquent")).toBeInTheDocument();
    expect(screen.getByText("MBA status REO. Agency pools take current loans only.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("asks the server once per run and loan", async () => {
    const key = runAt();
    const { unmount } = render(<BestexCard loanId="LN10965477" anchor={anchor} runAt={key} />);
    await screen.findByRole("table");
    unmount();
    render(<BestexCard loanId="LN10965477" anchor={anchor} runAt={key} />);
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
  });

  // BUSINESS: numbers as a trader writes them, a + on a gain.
  it("writes Decimal strings plainly", () => {
    expect([plain("6.500000"), plain("-1.500", true), plain("0.800", true), plain("0")]).toEqual(["6.5", "-1.5", "+0.8", "0"]);
  });
});
