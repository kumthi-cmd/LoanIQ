/**
 * components/BestexCard.tsx: the hover card that shows one loan's best execution: every
 * option it had, best first, with each part of the price (Step 6f).
 *
 * Where it sits: BestexCell / LoanGrid (hover or focus on a Best Execution cell)
 * -> Loan Tape screen -> [BestexCard] -> GET /api/loans/{loan_id}/bestex.
 *
 * BUSINESS: why this loan goes where it goes. A table of its options, ranked:
 *     #  Coupon        Execution  TBA     Pay-up  Gap     AIP
 *     1  Buy-down 6.0  LLB 200K   98-25+  6.5     -1.500  97-16
 *   (TBA price and AIP in 32nds; pay-up in 32nds; the coupon gap in points: + excess
 *   sold at the buy-up coupon, - shortfall bought at the buy-down), the winner
 *   highlighted, model-only coupons flagged; a GNMA II loan's buy-down coupon listed
 *   as not allowed, with Ginnie Mae's reason; the pickup over the best TBA option in
 *   32nds and dollars; and the price file it came from. A loan that is not priced
 *   says why, in slotting's words.
 * TECH:
 *   - Cached per run (run time + loan ID), like SlotCard, so hovering again is instant.
 *   - role="tooltip", placed with SlotCard's cardPlacement (same width, same rules).
 *   - The API sends Decimals as strings; prices go through formatPrice32, and the
 *     pay-up and gap are shown as sent, trimmed of trailing zeros.
 */
import { useEffect, useState } from "react";
import { fetchLoanBestex } from "../api/client";
import type { BestexOption, LoanBestex } from "../api/types";
import { bestexContent, fillCaption } from "../content/content";
import { formatPrice32 } from "../grid/columnFormats";
import { dollars } from "../bestex/bestexText";
import { cardPlacement } from "./SlotCard";

const words = bestexContent.card;
// TECH: the card's width in CSS pixels: room for the seven-column options table.
const WIDTH = 470;

// TECH: run time + loan ID -> card, for the life of the page.
const cache = new Map<string, LoanBestex>();

interface BestexCardProps {
  loanId: string;
  /** The hovered cell's box on screen. */
  anchor: DOMRect;
  /** The run the card belongs to (status.run_at), part of the cache key. */
  runAt: string;
}

/**
 * BUSINESS: a number as a trader writes it: "6.50" -> "6.5", "-1.500" -> "-1.5", "0" -> "0".
 * TECH: Decimal strings from the API; a "+" is added for a positive gap.
 */
export function plain(value: string, signed = false): string {
  const n = Number(value);
  const text = String(Number.isFinite(n) ? n : value);
  return signed && n > 0 ? `+${text}` : text;
}

/**
 * The Best Execution card.
 * BUSINESS: this loan's options, best first, or why it is not priced.
 */
export function BestexCard({ loanId, anchor, runAt }: BestexCardProps) {
  const key = `${runAt}|${loanId}`;
  const [card, setCard] = useState<LoanBestex | null>(cache.get(key) ?? null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const cached = cache.get(key);
    setError(null);
    if (cached) {
      setCard(cached);
      return;
    }
    setCard(null);
    const ctrl = new AbortController();
    fetchLoanBestex(loanId, ctrl.signal)
      .then((c) => {
        cache.set(key, c);
        setCard(c);
      })
      .catch((e: Error) => {
        if (!ctrl.signal.aborted) setError(e.message);
      });
    return () => ctrl.abort();
  }, [key, loanId]);

  const place = cardPlacement(anchor, window.innerWidth, window.innerHeight, WIDTH);
  return (
    <div id="bestex-card" role="tooltip" className="slot-card bestex-card" style={place}>
      {!card && !error && <span className="muted">{words.loading}</span>}
      {error && <span role="alert">{fillCaption(words.failed, { error })}</span>}
      {card && <CardBody card={card} />}
    </div>
  );
}

/** The card's content once loaded. */
function CardBody({ card }: { card: LoanBestex }) {
  return (
    <>
      <div className="slot-card-head">
        <span className="mono slot-card-id">{card.loan_id}</span>
        <span className={card.priced ? "slot-pill slot-pill-yes" : "slot-pill slot-pill-no"}>
          {card.priced ? words.priced : words.notPriced}
        </span>
        {card.stale && <span className="slot-pill slot-pill-no bestex-stale-pill">{words.stale}</span>}
      </div>
      {card.product && <strong>{card.product}</strong>}
      {card.priced ? <PricedPart card={card} /> : (
        <div className="slot-why-not">
          <strong>{card.not_priced?.short}</strong>
          <span>{card.not_priced?.text}</span>
        </div>
      )}
      <span className="muted small">
        {fillCaption(words.priceFile, { label: card.price_file.label, month: card.current_month ?? card.price_file.current })}
      </span>
    </>
  );
}

/**
 * BUSINESS: the ranked options table, the blocked coupon, the pickup and the formula.
 * TECH: the winner's row gets .bestex-winner (bold, accent); a model-only option a tag.
 */
function PricedPart({ card }: { card: LoanBestex }) {
  const pickup = Number(card.pickup_32nds ?? 0);
  return (
    <>
      <span className="eyebrow">{fillCaption(words.options, { n: card.options.length })}</span>
      <table className="bestex-options">
        <thead>
          <tr>
            <th scope="col">{words.rank}</th>
            <th scope="col">{words.coupon}</th>
            <th scope="col">{words.execution}</th>
            <th scope="col" className="num">{words.tba}</th>
            <th scope="col" className="num">{words.payup}</th>
            <th scope="col" className="num">{words.gap}</th>
            <th scope="col" className="num">{words.aip}</th>
          </tr>
        </thead>
        <tbody>
          {card.options.map((o) => <OptionRow key={`${o.side}|${o.execution}`} option={o} />)}
          {card.blocked.map((b) => (
            <tr key={`blocked|${b.side}`} className="bestex-blocked">
              <td />
              <td>{b.side_label} {b.coupon}</td>
              <td colSpan={5} className="muted">{b.text}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <span className="small">
        {pickup > 0
          ? fillCaption(words.pickup, { p32: plain(card.pickup_32nds ?? "0"), usd: dollars(card.pickup_usd) })
          : words.pickupNone}
      </span>
      <span className="muted small">{words.footnote}</span>
    </>
  );
}

/** One option's row. */
function OptionRow({ option: o }: { option: BestexOption }) {
  return (
    <tr className={o.winner ? "bestex-winner" : undefined}>
      <td>{o.rank}</td>
      <td>{o.side_label} {o.coupon}{o.model_only && <span className="tag">{words.modelOnly}</span>}</td>
      <td>{o.label}</td>
      <td className="num">{formatPrice32(Number(o.tba_price))}</td>
      <td className="num">{plain(o.payup_32nds)}</td>
      <td className="num">{plain(o.gap_pts, true)}</td>
      <td className="num">{formatPrice32(Number(o.aip))}</td>
    </tr>
  );
}
