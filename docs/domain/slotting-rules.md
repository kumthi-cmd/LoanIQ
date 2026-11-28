# Product slotting rules
Product slotting decides, for every loan on the tape, which agency pool it can go into,
at which pass-through coupons, and which spec stories it fits. It sits between the loan
tape and best execution: Step 6 prices each slot and picks the best one. There is no
slotting screen; a run updates the Loan Tape, which gains two columns (Slot and Spec
Stories) and a hover card per loan.

Everything here is illustrative. The rules and their numbers live in one place,
`backend/app/config/slotting.toml`, with the spec stories in
`backend/app/config/spec_stories.toml`. Sources are in `docs/public-sources.md`, which
also lists the rules that have no recorded source. Visitor-facing words are in
`content/slotting.json`. This page explains how the rules fit together; it does not
repeat their numbers, and the examples quote today's config.

```mermaid
flowchart TD
    L["Loan on the tape"] --> A{"Program has an agency pool?<br/>[agencies]"}
    A -- no --> N1["Not slotted: no agency pool"]
    A -- "UMBS or GNMA II" --> P{"Product trades TBA?<br/>[products]"}
    P -- no --> N2["Not slotted: no TBA product"]
    P -- yes --> S{"Current?<br/>[status]"}
    S -- no --> N3["Not slotted: delinquent"]
    S -- yes --> F{"SFEE and GFEE on the tape?<br/>sfee_pct, gfee_pct"}
    F -- no --> N4["Not slotted: no servicing<br/>or guarantee fee"]
    F -- yes --> C["Slotted: buy-up and buy-down coupons<br/>from the net rate, every spec story it fits"]
```

## The checks, in the order they run
The first check a loan fails is its reason, so every not-slotted loan is counted once.

1. **Agency.** `[agencies]` maps each loan program to UMBS or GNMA II, or to `none`.
   Every program the tape generator can produce must be in exactly one list; a missing
   or doubled program stops the app.
2. **Product.** `[products]` lists the products that trade as TBA coupons, with the
   term label each slot shows (`30Y Fixed` -> `30Y`). ARMs and interest-only loans
   are not listed, so they are not slotted.
3. **Status.** `[status]` names the one MBA status agency pools take (`Current`).
4. **Fees (Step 6d).** The loan needs both its servicing fee (`sfee_pct`) and its
   guarantee fee (`gfee_pct`) on the tape, or there is no net rate to set a coupon
   from. The generated tape always has both for agency loans; Jumbo and Non-QM have no
   GFEE, but they already failed check 1. A tape without the two columns stops the app.

Known simplification: modified loans, loans in forbearance and high-LTV refinances are
slotted if they pass these checks (docs/decisions.md, 2026-11-25).

## The coupon rule
Each loan carries its own servicing fee (SFEE) and guarantee fee (GFEE) on the tape
(Step 6d). Their values are set by agency, and for UMBS by seller, in
`backend/app/config/loan_tape_gen.toml` `[fees]`. In percent, with the coupon step from
`slotting.toml` `[coupons]`:

    net rate        = note rate - SFEE - GFEE
    buy-up coupon   = FLOOR(net rate / coupon step) x coupon step     (down_coupon)
    excess          = (net rate - buy-up coupon) x 100                bps
    buy-down coupon = buy-up coupon + coupon step                     (up_coupon)
    shortfall       = (buy-down coupon - net rate) x 100              bps

The fees come out of the note rate before investors are paid, so the net rate is what
a pool can pass through. At the buy-up coupon the seller has excess rate it can sell;
at the buy-down coupon it pays the agency up front to cover the shortfall. Excess plus
shortfall is always one step (50 bps). Best Execution prices both coupons.

| Agency | Note rate | SFEE | GFEE | Net rate | Buy-up (excess) | Buy-down (shortfall) |
| --- | --- | --- | --- | --- | --- | --- |
| UMBS | 6.375 | 0.25 | 0.50 | 5.625 | 5.5 (12.5 bps) | 6.0 (37.5 bps) |
| UMBS, exactly on a coupon | 6.250 | 0.25 | 0.50 | 5.500 | 5.5 (0 bps) | 6.0 (50 bps) |
| UMBS, a 0.425 GFEE seller | 6.375 | 0.25 | 0.425 | 5.700 | 5.5 (20 bps) | 6.0 (30 bps) |
| GNMA II | 6.375 | 0.19 | 0.06 | 6.125 | 6.0 (12.5 bps) | 6.5 (37.5 bps) |
| UMBS, the board's loan LN78265415 | 3.125 | 0.25 | 0.60 | 2.275 | 2.0 (27.5 bps) | 2.5 (22.5 bps) |

GNMA II loans get both coupons from the same rule as UMBS. Ginnie Mae has no
guarantee-fee buy-up or buy-down, and the buy-down coupon breaks Ginnie's rule that the
note rate sits 25 to 75 bps above the pool coupon, so Best Execution (Step 6e) lists it
as not allowed and prices GNMA II at the buy-up coupon only
(`docs/domain/best-execution.md`; docs/decisions.md, 2026-11-28).

The arithmetic is exact: the SQL turns the note rate and both fees into whole units of
0.0001% and rounds down with integers, because DuckDB divides DECIMALs as binary
floating point. Net rate, excess and shortfall come from the same integers.

The hover card shows the sum on one line, fees in bps:
`Note 6.375 - SFEE 25 - GFEE 50 = net 5.625 -> buy-up 5.5 (+12.5 bps), buy-down 6.0 (-37.5 bps)`.

## Spec stories
Only slotted loans carry stories, and only for the products each story lists in
`spec_stories.toml`.
- **A loan can carry several stories.** A $60,000 loan in New York with a 650 FICO fits
  LLB, NY and Low FICO. It still goes into one pool, so pay-ups never stack; Best
  Execution picks the best one.
- **LLB keeps only the lowest tier a loan fits.** A $268,800 loan fits the $275K tier
  only; a $60,000 loan fits every tier and shows LLB 85K, the tightest pool, which a
  desk quotes first.
- A slotted loan with no story is **generic TBA**.

## How a run works
`POST /api/slotting/run` streams one event per step, then the totals:

1. Load the tape, then load the rules (validated when the app started).
2. One pass in DuckDB writes a staging table, one row per loan: `loan_id`,
   `eligible`, `reason`, `agency`, `term`, `down_coupon`, `up_coupon`, `net_rate`,
   `excess_bps`, `shortfall_bps`, `stories`,
   plus the grid's text columns `slot` and `spec_stories`.
3. Count queries over that table give each step's commentary: the four checks, the
   eligible loans by agency, the coupon range, one step per story family, the
   overlaps.
4. The last step publishes in one transaction: the staging table becomes `slots`,
   and the view `loans_slotted` (the tape plus Slot and Spec Stories) becomes what
   the Loan Tape pages.

With four story families that is 14 steps; a new family in `spec_stories.toml` adds one
step by itself. The result is shared by every visitor and lives in memory, like the
tape: after a restart `GET /api/slotting/status` says not run.
