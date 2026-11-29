# Best execution rules
Step 6e. Best execution answers "how should this loan be sold?" after slotting has said
where it can go (`docs/domain/slotting-rules.md`). It prices every option a slotted loan
has against today's price file and picks the highest all-in price. Engine:
`backend/app/bestex.py`; routes: `backend/app/bestex_api.py`; multiples:
`backend/app/config/pricing.toml` `[bestex]`; words: `content/bestex.json`. Every
multiple and price is illustrative; sources are in `docs/public-sources.md`.

## Inputs
- **The slots** Product Slotting published: each loan's agency product, its buy-up
  coupon (with excess) and buy-down coupon (with shortfall) from its net rate, and the
  spec stories it fits (only the lowest LLB tier).
- **Today's price file** (Steps 6a and 6b), Current month only: the TBA price of every
  coupon and every story's pay-up at every coupon.
- **The multiples** per agency: what 1.00% of coupon a year is worth in points today.

## Options
For each slotted loan, on its product (for example UMBS 30):

    options = {buy-up coupon, buy-down coupon} x {TBA, each spec story the loan fits}

A loan goes into one pool, so each option carries at most one pay-up: pay-ups never
stack. A loan with two stories at two coupons has six options.

## All-in price (AIP)
In points per $100 of balance:

    buy-up coupon:   AIP = TBA price + pay-up / 32 + excess (percent)    x buy_up_multiple
    buy-down coupon: AIP = TBA price + pay-up / 32 - shortfall (percent) x buy_down_multiple

Excess and shortfall come from slotting in bps; 12.5 bps is 0.125 percent. At the buy-up
coupon the seller keeps excess rate it can sell (UMBS) or keep as extra servicing
(GNMA II); at the buy-down coupon it pays up front to cover the shortfall.

| Agency | buy_up_multiple | buy_down_multiple |
| --- | --- | --- |
| UMBS | 4.0 | 5.0 |
| GNMA II | 3.5 | not allowed |

Buying down costs more per bp than buying up earns: the desk pays cash today for a strip
whose value falls if the loan prepays.

**GNMA II has no buy-down.** A Ginnie Mae II loan's note rate must be at least 25 and at
most 75 bps above its pool coupon (Ginnie Mae MBS Guide, chapter 24, Part 2). The tape's
GNMA II loans carry exactly the 19 bps minimum servicing and the 6 bps guaranty fee, so a
coupon above the net rate would leave less than 25 bps. Best execution lists that coupon
as "not allowed" and prices the buy-up coupon only. The buy-up coupon always fits the
window: note - coupon = 25 bps + excess, and the excess is under 50 bps.

## The winner
- The highest AIP wins.
- A tie goes to TBA (the more liquid trade), then to the lower coupon, then to the story
  listed first in `spec_stories.toml` (only so the order is repeatable).
- Options on a coupon outside today's traded band are still priced and flagged
  `model_only`.

## Pickup
    pickup (points)  = winner's AIP - the best TBA option's AIP
    pickup (32nds)   = pickup (points) x 32
    pickup (dollars) = pickup (points) / 100 x current UPB, rounded to the cent
    run's pickup     = the sum of every loan's pickup in cents (Step 6g), so it is
                       exactly the sum of the Loan Tape's Pickup ($) column

The best TBA option is the better of the two TBA coupons, so the pickup is what spec
pools add over delivering everything TBA at its best coupon. It is 0 when TBA wins. The
run's pickup in bps is total pickup dollars / priced UPB x 10,000.

## Not priced
- A loan slotting did not slot is **Not priced**, with slotting's reason: no agency
  pool, no TBA product, delinquent, or no servicing or guarantee fee.
- A loan whose coupon has no Current price in the price file is **No price**. It cannot
  happen on today's tape (the ladder runs 1.0 to 13.0), but the engine checks.

## A worked loan
LN10965477 on the seeded tape: Larkspur Hollow Mortgage, New York, note 6.500, SFEE
0.25, GFEE 0.55, original balance $178,900, current UPB $173,836.24. Price file as of
2026-11-25 (UMBS 30 current coupon 6.20), Current = December 2026.

Slotting: net rate 6.500 - 0.25 - 0.55 = 5.700, so buy-up 5.5 with 20 bps excess and
buy-down 6.0 with 30 bps shortfall. Stories: LLB $200K (its lowest tier) and NY.

Both coupons sit just below the 6.20 current coupon, where the pay-up S-curve has
started but is far from full, so the stories earn a little.

| Rank | Coupon | Execution | TBA price | Pay-up | Coupon gap | AIP |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | buy-down 6.0 | LLB 200K | 98.796875 (98-25+) | 6.5/32 = 0.203125 | -0.30 x 5.0 = -1.500 | **97.500000** (97-16) |
| 2 | buy-down 6.0 | NY | 98.796875 | 4/32 = 0.125 | -1.500 | 97.421875 |
| 3 | buy-down 6.0 | TBA | 98.796875 | 0 | -1.500 | 97.296875 (best TBA) |
| 4 | buy-up 5.5 | LLB 200K | 95.796875 (95-25+) | 1/32 = 0.03125 | +0.20 x 4.0 = +0.800 | 96.628125 |
| 5 | buy-up 5.5 | NY | 95.796875 | 0.5/32 = 0.015625 | +0.800 | 96.612500 |
| 6 | buy-up 5.5 | TBA | 95.796875 | 0 | +0.800 | 96.596875 |

- **Why the buy-down coupon wins:** the 6.0 coupon is 3 points higher than the 5.5,
  and the 30 bps shortfall costs only 1.5 points. On a premium coupon, where the price
  curve flattens, the buy-up usually wins instead.
- **Why LLB beats NY:** the $200K tier's pay-up is larger than NY's at every coupon.
  The loan goes into the LLB pool only; NY's pay-up is not added.
- **Pickup:** 97.500000 - 97.296875 = 0.203125 points = 6.5/32 =
  0.203125 / 100 x $173,836.24 = **$353.10**.

These numbers move with each day's Treasury curve; the tests pin them with the recorded
November 2026 curve (`backend/tests/test_bestex_api.py`, hand-worked loans in
`backend/tests/test_bestex.py`).

## In Ask the Tape (Step 6g)
Once Best Execution has run, Ask the Tape knows it: the agent's copy of the tape gets
the result as flat columns (`best_execution`, `bestex_priced`, `bestex_family`,
`bestex_side`, `bestex_coupon`, `bestex_aip`, `bestex_pickup_32nds`,
`bestex_pickup_usd`, ...), and two tools: `bestex_summary` (the price file, stale or
not, and the totals) and `explain_bestex` (one loan's ranked options, the same card as
the Loan Tape's hover). The agent always names the price file and says when the result
is stale. A new slotting run takes the stage away until Best Execution runs again. The
agent cannot run it.

## Results and stale results
One result for every visitor, in memory, like slotting's. It belongs to the price file
it was priced from (its source, curve date and trade date). When today's file differs (a
new Treasury curve, or a new New York day that rolls the Current month), when slotting
runs again, or when there is no price file today, `GET /api/bestex/status` says the
result is stale and why. Running best execution again clears it.

Known simplification: the buy-down rule is set per agency (`buy_down_allowed`), not
worked out from each loan's servicing. It holds because every GNMA II loan on the tape
is at the 19 bps minimum; a tape with higher GNMA II servicing would need the 25 bps
window checked loan by loan.
