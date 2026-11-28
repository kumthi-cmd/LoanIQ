/**
 * grid/BestexCell.tsx: the Best Execution cell: "UMBS 30 6.0 · LLB 200K", or a grey
 * "Not priced: Delinquent"; it opens the loan's ranked options on hover.
 *
 * Where it sits: GET /api/loans (best_execution) -> buildColumnDefs -> [BestexCell]
 * -> LoanTapeScreen's onBestexHover -> BestexCard (GET /api/loans/{loan_id}/bestex).
 *
 * BUSINESS: where the loan should go: its product, the winning coupon and the
 *   execution (TBA or a spec pool). Hovering shows every option it had, best first,
 *   with each part of the price, so a trader sees why this one won. A loan that is
 *   not priced reads in grey, with slotting's reason; it still opens the card, which
 *   says why in full.
 * TECH: an AG Grid cell renderer, like LoanIdCell; the hover callback comes through
 *   AG Grid's `context`. Keyboard users get the same card by focusing the cell
 *   (LoanGrid.tsx). The "Not priced" prefix comes from content/bestex.json, the
 *   template the server fills.
 */
import type { CustomCellRendererProps } from "ag-grid-react";
import type { LoanRow } from "../api/types";
import { bestexNotPricedPrefix } from "../content/content";
import type { LoanGridContext } from "./LoanIdCell";

/** The Best Execution cell. */
export function BestexCell(props: CustomCellRendererProps<LoanRow, string | null, LoanGridContext>) {
  const value = props.value ?? "";
  const id = String(props.data?.loan_id ?? "");
  const hover = props.context?.onBestexHover;
  const muted = value.startsWith(bestexNotPricedPrefix);
  if (!hover || !value) return <span className={muted ? "muted" : undefined}>{value}</span>;
  return (
    <span className={muted ? "bestex-hover muted" : "bestex-hover"} data-loan-id={id}
      onMouseEnter={(e) => hover(id, e.currentTarget.getBoundingClientRect())}
      onMouseLeave={() => hover(null, null)}>
      {value}
    </span>
  );
}
