/**
 * Tests for grid/BestexCell.tsx: the Best Execution cell.
 *
 * BUSINESS: a priced loan reads "UMBS 30 6.0 · LLB 200K" and opens its options on
 *   hover; a loan that is not priced reads in grey and still opens its card (which
 *   says why); before a run there is nothing to hover.
 * TECH: the cell rendered on its own with AG Grid's props stubbed (value, data, context).
 */
import { fireEvent, render, screen } from "@testing-library/react";
import type { CustomCellRendererProps } from "ag-grid-react";
import { describe, expect, it, vi } from "vitest";
import type { LoanRow } from "../api/types";
import { BestexCell } from "./BestexCell";
import type { LoanGridContext } from "./LoanIdCell";

type Props = CustomCellRendererProps<LoanRow, string | null, LoanGridContext>;
const props = (value: string | null, context: LoanGridContext = {}) =>
  ({ value, data: { loan_id: "LN10965477" }, context }) as unknown as Props;

describe("BestexCell", () => {
  it("shows the winner and opens the card on hover, closing it on leave", () => {
    const hover = vi.fn();
    render(<BestexCell {...props("UMBS 30 6.0 · LLB 200K", { onBestexHover: hover })} />);
    const cell = screen.getByText("UMBS 30 6.0 · LLB 200K");
    expect(cell).toHaveClass("bestex-hover");
    expect(cell).not.toHaveClass("muted");
    fireEvent.mouseEnter(cell);
    expect(hover).toHaveBeenCalledWith("LN10965477", expect.any(Object));
    fireEvent.mouseLeave(cell);
    expect(hover).toHaveBeenLastCalledWith(null, null);
  });

  it("greys out a loan that is not priced", () => {
    render(<BestexCell {...props("Not priced: Delinquent", { onBestexHover: vi.fn() })} />);
    expect(screen.getByText("Not priced: Delinquent")).toHaveClass("muted");
  });

  it("is plain text before a run", () => {
    render(<BestexCell {...props("UMBS 30 6.0 · TBA")} />);
    expect(screen.getByText("UMBS 30 6.0 · TBA")).not.toHaveClass("bestex-hover");
  });
});
