## Business
Product Slotting answers "where can this loan go?" before the desk prices a tape. For every
loan it checks four things in order: does its program have an agency pool (UMBS for
conventional loans, GNMA II for FHA, VA and USDA), does its product trade as a TBA coupon
(30-, 20- and 15-year fixed), is it current, and does the tape give its servicing fee and
guarantee fee. A loan that fails a check is not slotted, and the first check it failed is
the reason.

Each loan pays a servicing fee (SFEE) to whoever collects its payments and a guarantee fee
(GFEE) to the agency. What is left of the note rate is the net rate, and the pool coupons
come from it: the buy-up coupon is the net rate rounded down to the half point, leaving
some excess rate the seller can sell; the buy-down coupon is one step higher, and the
seller pays the agency up front for the shortfall. For example, a 6.375 note with a 25 bps
SFEE and a 50 bps GFEE nets 5.625: a 5.5 coupon with 12.5 bps to spare, or a 6.0 coupon
37.5 bps short. Guarantee fees differ by seller, so two loans at the same note rate can
reach different coupons. Hover a loan ID to see the sum.

Each slotted loan also gets every spec story it qualifies for: low loan balance tiers (the
lowest tier it fits), New York, Puerto Rico and low FICO. A loan with no story is generic
TBA.

A loan can fit several stories but goes into one pool, so pay-ups never stack. Best
Execution (next) prices each slot and picks the highest all-in price. Every rule and fee is
illustrative. GNMA II loans get both coupons here, as UMBS loans do, but Ginnie Mae allows
no buy-down, so Best Execution prices them at the buy-up coupon only.

## Technical
Product Slotting is an action on the Loan Tape, not a screen of its own. The sidebar
button and the Slotting & Best Execution panel open the run dialog. `POST /api/slotting/run` slots the
whole tape in one DuckDB pass, then streams one server-sent event per step with real counts
and a done event with the totals. The server never pauses; the dialog shows one line at a
time so a visitor can read it.

The rules live in `backend/app/config/slotting.toml` and `spec_stories.toml`, checked when
the server starts. The fees are tape columns (`sfee_pct`, `gfee_pct`, from
`loan_tape_gen.toml` `[fees]`), so slotting reads them per loan; the SQL turns the note rate
and both fees into whole units of 0.0001% so the net rate, excess and shortfall are exact.
The hover card's sum ("Note 6.375 - SFEE 25 - GFEE 50 = net 5.625 -> ...") is built once
on the server, so Ask the Tape's explain_slot says it the same way. The result is shared by every visitor and lives in memory, behind a lock
so two runs cannot overlap. Once it exists, `/api/loans` adds the Slot and Spec Stories
columns, which sort and filter in DuckDB like any other, and hovering a loan ID fetches
`GET /api/loans/{loan_id}/slots` for the card.
