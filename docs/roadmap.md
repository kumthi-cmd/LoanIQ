# Roadmap
Current step: Step 6g done (2026-11-28), and with it Step 6: Ask the Tape knows Best
Execution once it has run (flat columns copied from the result, tools bestex_summary
and explain_bestex), always names the price file and says when it is stale, cannot run
it, and forgets it when slotting runs again. Ten new golden questions on a fixed price
file. docs/decisions.md, 2026-11-28. Next: Step 7, the blotter and position monitor.
Step 6f (2026-11-28): Best Execution on the Loan Tape. A sidebar
action (disabled until the tape is slotted) runs it in a dialog with paced commentary;
the Loan Tape gains Best Execution, AIP (32nds) and Pickup ($) columns, a summary in
the "Slotting & Best Execution" panel, a hover card with each loan's ranked options,
and a stale notice (newer price file, or a new slotting, which clears the columns).
Step 6e (2026-11-28): the best execution engine (back end). Every
slotted loan's options ({buy-up, buy-down coupon} x {TBA, each spec story}) are priced
from today's price file at the Current month, AIP = TBA price + pay-up + excess x the
buy-up multiple (or - shortfall x the buy-down multiple), highest AIP wins; GNMA II is
priced at the buy-up coupon only (Ginnie Mae MBS Guide ch. 24). Routes: POST
/api/bestex/run, GET /api/bestex/status, GET /api/loans/{loan_id}/bestex
(docs/domain/best-execution.md; docs/decisions.md, 2026-11-28).
Step 6d (2026-11-28): per-loan servicing and guarantee fees, and
slotting's coupons from the net rate. Every loan on the tape carries `sfee_pct` and
`gfee_pct` (UMBS GFEE by seller, illustrative; GNMA II from the Ginnie Mae MBS Guide),
and slotting gives each loan a buy-up coupon (net rate rounded down) and a buy-down
coupon (one step up), with the excess and shortfall in bps, in place of the single
0.50 strip (docs/decisions.md, 2026-11-28).
Step 6c (2026-11-28): the Price Grid screen at `/prices`. It shows
the price file's product cards, TBA prices and drops, and spec pay-ups, built to the
"6 · Price Grid" design. Step 6b (2026-11-27) added the SIFMA calendar and the rolling
Current month: Current is each product's next SIFMA delivery month, rolling the day
after the 48-hour notification date, and every coupon carries its drop to the month
after. Step 6a (2026-11-27) built the price file: an illustrative model anchored to
Treasury's daily par yield curve, TBA prices for six products at 25 coupons and spec
pay-ups, at `GET /api/prices/grid` (`backend/app/pricing/`,
`backend/app/config/pricing.toml`).
Step 5 (5a engine, 5b Loan Tape action, 5c agent) is done.
Hosting is done: LoanIQ is live at https://www.loaniqlabs.com, deployed from `main`
after CI passes. Step 1 delivered: 1a synthetic loan tape generator, 1b loan API,
1c SPA and loan grid, 1d Loan Tape screen to the design board (panels, desk
questions, explain tabs), 1e LoanIQ Labs brand (house-and-coin flask from
2026-11-23), 1f About and How it was built pages (with "By the numbers" from
content/build-facts.json), 1g the Loan Tape layout at 1440 px (the 1d follow-ups).
"My take" entries in content/build-log.md are still to write.

| Step | Status | Estimate (active hours) | Actual (active hours) |
| --- | --- | --- | --- |
| 0 Setup | Done | 0.5 | 1 |
| Hosting: live site, deploy on every push | Done | 4-6 | 1 |
| 1 Loan tape, fast grid, About page | Done | 10-11 | 11 |
| 4 Ask the Tape agent | Done: 4a engine, 4b screen, 4c answer columns, 4d Agent mark, 4e live eval | 5-7 | 10.5 (4a: 3, 4b: 4, 4c: 1, 4d: 1.5, 4e: 1) |
| 5 Slotting rules engine on the Loan Tape | Done: 5a engine, 5b Loan Tape action, 5c agent stages | 3-4 | 8 (5a: 3, 5b: 1, 5c: 4) |
| 6 Price file and best execution on the Loan Tape | Done: 6a price file, 6b SIFMA calendar and drop (back end), 6c Price Grid screen, 6d per-loan SFEE and GFEE, coupons from the net rate, 6e best execution engine (back end), 6f best execution on the Loan Tape, 6g best execution's Ask the Tape stage | 5-7 | 6a: to fill in; 6b: to fill in; 6c: to fill in; 6d: to fill in; 6e: to fill in; 6f: to fill in; 6g: to fill in |
| 2 Tape upload and parser | Not started | 3-4 | |
| 3 Explorer | Not started | 2-3 | |
| 7 Blotter and position monitor | Not started | 6-8 | |
| 8 Optimizer and pool candidates | Not started | 7-10 | |
| 9 Polish and publish | Not started | 3-4 | |

## Pace and forecast
Estimates set 2026-11-19, after Step 1d; re-forecast 2026-11-25 after Step 4 ran 50%
over its estimate (10.5 active hours against 5-7), and again 2026-11-25 after Step 5
ran twice its estimate (8 against 3-4). Most of Step 5's overrun is scope added along
the way, not slower work: 5c (the agent's scope growing with the desk, 4 hours) was not
in the original estimate. Active hours are time spent building, including design and
review.

- Pace so far: Steps 4 and 5 took 18.5 active hours against estimates of 8-11, about
  1.7 times the estimate. Steps 0 to 1 ran close to theirs.
- Left at the estimates: about 26-36 active hours (Steps 6, 2, 3, 7, 8 and 9), plus
  about 2-3 for the simple Postgres planned before trading (docs/decisions.md).
- Forecast at 4 hours a day, weekdays from 2026-11-30 (Thanksgiving Thursday and Friday,
  2026-11-26 and 27, off): at the estimates, around 2026-12-09 to 2026-12-11; if later
  steps also run about 1.5 times over, around 2026-12-14 to 2026-12-18.
- At 2.5 hours a day: around 2026-12-15 to 2026-12-21 at the estimates, and around
  2026-12-22 to 2026-12-31 at 1.5 times.
- The high end of each estimate assumes a design pass like the Loan Tape screen's.
  The design canvas has boards for Ask the Tape, Slotting & Best Execution,
  Blotter & Positions and the Optimizer.
- Hosting comes early, so every later step goes live on push and deployment problems
  show up while the app is small (decided 2026-11-19). On 2026-11-20 it moved ahead of
  the About page: one Docker container on Render (docs/decisions.md). Render's free
  plan for now. Before the link goes on any application: upgrade to Starter
  ($7/month; change `plan` in render.yaml).
- Risk: plan usage limits can slow the agent (Step 4) and optimizer (Step 8)
  steps. Run routine sub-steps on Sonnet.

## Open follow-ups
Small items noted at the end of a step, to come back to.

From Hosting (2026-11-20):
- Timing tests fail on battery power (the Surface slows its CPU). Run `test.ps1`
  plugged in.
- The image holds the test tools from requirements.txt (pytest and friends, a few
  MB). Split into a runtime and a dev requirements file if the image size matters.

From Step 1f (About and How it was built, 2026-11-23):
- Commit content/build-facts.json after each green `test.ps1` run, so the live site's
  "By the numbers" stays current.
- Redesign How it was built around three parts: approach, architecture and design.

From Step 4a (Ask the Tape engine, 2026-11-23):
- Done: ANTHROPIC_API_KEY set in the Render dashboard (Environment).
- Done (Step 4e, 2026-11-25): ran `backend\scripts\eval_agent.py` on Claude Haiku 5.5
  and Sonnet 5.5 (docs/evals/2026-11-25.json).
- Stream the answer word by word if the whole-answer event feels slow on screen.

From Step 5a (slotting engine, 2026-11-25):
- Done (Step 5b): the sidebar's "Slotting" item is the Product Slotting action; Slot
  and Spec Stories show by default after a run; the screen paces the commentary.
- Slot and Spec Stories have no glossary tooltips on their headers yet: the grid reads
  tooltips from content/loan-columns.json only.
- Done (Step 5c): Ask the Tape sees Product Slotting once it has run, with six golden
  questions on slots.
- Not modelled: modified, forbearance and high-LTV loans treated separately; seasoning;
  per-agency fees; ARM pools; pool-level limits (pooling is Step 8).
- Find public sources for the three rules listed under "Rules without a recorded
  source" in docs/public-sources.md.

From Step 5c (Ask the Tape's stages, 2026-11-25):
- Done: content/agent.md says the agent learns each step of the desk's workflow, and
  lists explain_slot.
- Done: live eval on Claude Haiku 5.5, 27 of 28 (docs/evals/2026-11-25-5c.json). The
  miss was "Twenty" written in words; the prompt now asks for digits, and the rerun
  got 28 of 28 (docs/evals/2026-11-25-5c-digits.json).
- Step 6 plugs best execution into the same stages: a contribution in main.py, a
  prompt file, its tools and golden questions.
- Results live in memory: a restart forgets slotting and the agent's stages until the
  desk reruns it. A simple Postgres comes with the paid Render plan, before Step 7.

From Step 6g (Best Execution in Ask the Tape, 2026-11-28):
- Live eval of the 40 golden questions on Claude Haiku 5.5: see the build log and
  docs/evals/2026-11-28-6g.json.
- The offline (built-in rules) answers do not know Best Execution: without a model,
  a Best Execution question gets the usual "try a desk question" reply.
- Ask the Tape's prompts list in the screen's empty state has no Best Execution
  question yet ("Which loans have the biggest pickup?" would be a natural one).

From Step 6f (Best Execution on the Loan Tape, 2026-11-28):
- Done (6g): best execution's Ask the Tape stage.
- The Pickup ($) column shows whole dollars, like the tape's other money columns; the
  hover card and the panel give the same pickup.
- The planned `/best-ex` route is gone from the sidebar (Best Execution is an action),
  as `/slotting` never was a route.
- There is still no design board for Best Execution; the screen follows Product
  Slotting's board.

From Step 6e (the best execution engine, 2026-11-28):
- Done (6f): the Best Execution action on the Loan Tape.
- 6g: best execution's Ask the Tape stage (left unbuilt in 6e).
- The 50,000-loan timing test runs at about 3.1 to 3.7 s against a 5,000 ms budget;
  watch it on CI. The next speed-up would be fewer Python objects per option.
- The buy-down rule is per agency (`buy_down_allowed`), not per loan's servicing; fine
  while every GNMA II loan is at the 19 bps minimum.

From Step 6d (per-loan fees and the net-rate coupons, 2026-11-28):
- The "5 · Product Slotting" design board still shows the board's loan LN78265415 at
  UMBS 2.5 / 3.0; under the net-rate rule it is 2.0 / 2.5 (net 2.275). Redraw the
  board's card, or pick a board loan that did not move.
- Done (6e): Best Execution prices the buy-up coupon plus the excess and the buy-down
  coupon less the shortfall, at illustrative multiples (no recorded source).
- Done (6e): GNMA II is priced at the buy-up coupon only (Ginnie Mae MBS Guide ch. 24,
  25-75 bps window); slotting still gives it both coupons.
- A local `data/loan_tape.parquet` from before 6d stops the app ("the tape has no
  ['gfee_pct', 'sfee_pct'] column"). Regenerate it with
  `.venv\Scripts\python.exe -m app.loan_tape_gen` from backend\ (CI and the Docker
  image always build a fresh tape).
- Done: live eval of the 6d golden questions on Claude Haiku 5.5, 30 of 30
  (docs/evals/2026-11-28-6d.json).

From Step 6c (the Price Grid screen, 2026-11-28):
- Best Execution (6e/6f) can link each priced slot back to its cell on the Price Grid.
- The design canvas has a "6 · Price Grid" board now; the screen draws rates with three
  decimals where the board shows two (frontend rule).
- Pay-ups are the same for UMBS and GNMA II for now (from 6a), so the six products'
  pay-up tables differ only through their current coupons.

From Step 6b (SIFMA calendar and the drop, 2026-11-27):
- SIFMA's dates run to December 2027. `test_sifma_calendar_has_months_left` fails from
  about October 2027: copy SIFMA's next year into `pricing.toml` `[settlement]`.
- Done (Step 6c): glossary entries for Current month, notification date, settlement
  date, drop, CPR and SMM, with the 6a terms and SIFMA class and financing rate.
- The drop leaves out scheduled principal (about 0.1% a month).

From Step 6a (the price file, 2026-11-27):
- The Fannie Mae LLB papers (2018, 2023) returned HTTP 403 to automated downloads, so
  the pay-up sizes in `spec_stories.toml` are illustrative and not read from them.
  Check them against the papers in a browser and adjust.
- Done (Step 6c): glossary entries for current coupon, par, 32nds, pay-up and
  model-only.
- Done (Step 6b): the rolling Current month and the drop. Pay-ups are the same for
  UMBS and GNMA II for now.
- The first request of a New York day waits for Treasury (up to the 5 s timeout).
  Warm the cache at start-up in a background thread if that shows on screen.

From Step 5b (Product Slotting on the Loan Tape, 2026-11-25):
- The board's "NEW" badges on the Slot and Spec Stories headers are not drawn (they
  need a custom AG Grid header component); the two columns are tinted instead.
- components/NoteRatePanel.tsx and its tests are kept but no longer drawn; decide in
  Step 6 whether the note-rate buckets come back (the API still sends them).
- The confirm dialog shows loans and fields, not the board's as-of date and seed: the
  generator could write them beside the tape if wanted.

From Step 4b (Ask the Tape screen, 2026-11-24):
- A chart for grouped answers (the board's "90+ by seller" bars); every result is a
  table for now.
- "Open in Loan Tape" cannot show a list of more than two values in one column
  (for example the five 90+ statuses). A grid "in list" filter would cover it.
- Check a failed model call on Render shows the new `provider_error` log line with
  the provider's message.

At the end of each step, update its status and actual hours. If a step runs more
than 25% over its estimate, re-forecast the finish date.
