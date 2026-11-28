## Business
Best Execution answers "how should each loan be sold?" once Product Slotting has said
where it can go. A slotted loan has two coupons, the buy-up coupon below its net rate
and the buy-down coupon above it. At each coupon it can go TBA or into any spec pool it
fits. Best Execution prices every one of those options from today's price file and
picks the highest all-in price.

The all-in price adds three things, in points: the TBA price at the coupon, the spec
pool's pay-up (none for TBA), and what the coupon gap is worth. At the buy-up coupon the
seller sells its excess rate; at the buy-down coupon it pays for its shortfall, at a
higher multiple. A loan goes into one pool, so pay-ups never stack. On a tie the desk
takes TBA, then the lower coupon.

GNMA II loans are priced at the buy-up coupon only. Ginnie Mae requires a loan's note
rate to sit at least 25 bps above its pool coupon, and a coupon above the net rate
would break that rule.

The run reports the desk's headline numbers: loans and balance priced, winners by
execution and by coupon, and the pickup over delivering everything TBA, in dollars and
in bps. Loans slotting did not slot are Not priced, with slotting's reason. A result
belongs to the price file it came from: when a newer file arrives, it is marked stale
until the desk runs it again. Every multiple and price is illustrative.

## Technical
Best Execution is a Loan Tape action, like Product Slotting: a sidebar button (disabled
until the tape is slotted) and the panel's button open the run dialog from any screen.
`POST /api/bestex/run` reads the published slots and today's price file once, prices
every loan in one pass, and streams nine server-sent events with real counts, then a
done event with the new status. The server never pauses; the dialog shows one line at
a time. The dialog, its stream reader and its state are shared with Product Slotting's
(`frontend/src/stageRun/`).

When a run publishes, the server writes a `bestex` table and rebuilds the Loan Tape's
view with three columns (Best Execution, AIP, Pickup ($)), which sort and filter in
DuckDB like any other. A new slotting run rebuilds the view without them. Hovering or
focusing a Best Execution cell fetches the loan's ranked options for its card, cached
per run.

The engine (`backend/app/bestex.py`) works in exact Decimal: the same tape and price
file always give the same answer. AIPs stay exact; only display text (32nds) and dollars
(cents) are rounded. The multiples live in `backend/app/config/pricing.toml` `[bestex]`,
checked at start-up. The result is one object shared by every visitor, swapped in whole
behind a lock, in memory like slotting's. `GET /api/bestex/status` compares today's
price file with the run's (source, curve date, trade date) to say whether it is stale.
`GET /api/loans/{loan_id}/bestex` lists a loan's options, winner first, with each part
of the price, the coupon not allowed for GNMA II, and the price file's as-of date. Rules
and a worked loan: `docs/domain/best-execution.md`.
