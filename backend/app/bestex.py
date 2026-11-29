"""Best execution: price every slotted loan's options and pick the highest all-in price.

Where it sits:
    `slots` table (Product Slotting, Step 5a) + today's price file (Step 6a/6b)
    + pricing.toml [bestex] -> [bestex: POST /api/bestex/run] -> one result per loan
    -> GET /api/loans/{loan_id}/bestex (ranked options); the Loan Tape in Step 6f;
    -> Ask the Tape's flat columns and two tools in Step 6g (agent_frame)

BUSINESS:
    Slotting says where a loan CAN go: its agency product (UMBS 30, GNMA II 15, ...),
    two pass-through coupons from its net rate, and every spec story it fits. Best
    execution says where it SHOULD go: the option that pays the seller the most.
    For each slotted loan the options are
        {buy-up coupon, buy-down coupon} x {TBA, each spec story the loan fits}
    and each option's all-in price (AIP), in points per $100 of balance, is
        AIP = TBA price at that coupon                        (Current month)
            + the story's pay-up at that coupon / 32          (0 for TBA)
            + excess (percent) x buy_up_multiple              at the buy-up coupon
            - shortfall (percent) x buy_down_multiple         at the buy-down coupon
    A loan goes into one pool, so pay-ups never stack: one story per option.
    The highest AIP wins; a tie goes to TBA (the more liquid trade), then to the
    lower coupon, then to the story listed first in spec_stories.toml.
    Pickup = winner's AIP - the best TBA option's AIP: what spec pools and the
    choice of coupon add over delivering everything TBA, in 32nds and in dollars
    (points / 100 x current UPB).
    GNMA II has no buy-down (pricing.toml [bestex]): its buy-down coupon is listed
    as not allowed and never priced. A loan slotting did not slot is "Not priced"
    with slotting's reason; a coupon missing from the price file is "No price".
    Every multiple and price is illustrative; worked loans are in
    docs/domain/best-execution.md.

TECH:
    - Pure Python Decimal, no floats: the same tape and the same price file always
      give the same answer, to the last digit. AIPs stay exact; only display text
      (32nds) and dollars (cents) are rounded, once, at the end.
    - The slots come out of DuckDB in loan_id order with one parameter-free SELECT
      over LoanIQ's own table names; DuckDB hands DECIMAL columns to Python as
      Decimal, so nothing passes through a float on the way.
    - A run is a generator of step events, like slotting's: one pass prices every
      loan, later steps report counts from that pass, and the last step publishes.
      The server never sleeps; the screen paces the commentary.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator, Sequence
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

import duckdb

import pandas as pd

from app.pricing.config import Execution
from app.pricing.model import PriceCell, PriceFile, ProductPrices
from app.slotting import GRID_VIEW, SLOTS, and_list, fmt
from app.slotting import REASONS as SLOT_REASONS

# BUSINESS: the generic execution, the two coupons, the month best execution prices.
TBA, BUY_UP, BUY_DOWN, CURRENT = "TBA", "buy_up", "buy_down", "Current"
# BUSINESS: why a loan is not priced: slotting's reasons, then best execution's own.
NO_PRICE = "no_price"
NOT_PRICED_REASONS = (*SLOT_REASONS, NO_PRICE)
# BUSINESS: why a coupon is listed but not priced (GNMA II's buy-down).
BUY_DOWN_NOT_ALLOWED = "buy_down_not_allowed"
CENT, BP = Decimal("0.01"), Decimal("0.01")
# BUSINESS: the three columns the Loan Tape gains once best execution has run (Step
#   6f): the winner in words, its all-in price (points; the grid shows 32nds) and the
#   pickup over the best TBA option (dollars). TECH: LoanIQ's own table name, and the
#   columns with their DuckDB types, as slotting.GRID_COLUMNS does for Slot.
BESTEX_TABLE = "bestex"
BESTEX_GRID_COLUMNS = {"best_execution": "VARCHAR", "bestex_aip": "DECIMAL(12,6)",
                       "bestex_pickup_usd": "DECIMAL(14,2)"}


# =============================================================================
# Inputs: one slotted loan, and the price file arranged for lookups
# =============================================================================

@dataclass(frozen=True)
class SlotRow:
    """One loan's slot, as Product Slotting wrote it, plus its current UPB.

    BUSINESS: down_coupon is the buy-up coupon and up_coupon the buy-down coupon
      (percent); excess_bps and shortfall_bps are the net rate's gaps to them
      (bps); stories are every spec story the loan fits, by name ("LLB_85K").
    TECH: coupons and bps are None for a loan that is not slotted; reason is then
      slotting's code. current_upb in dollars.
    """
    loan_id: str
    eligible: bool
    reason: str | None
    agency: str | None
    term: str | None
    down_coupon: Decimal | None
    up_coupon: Decimal | None
    excess_bps: Decimal | None
    shortfall_bps: Decimal | None
    stories: tuple[str, ...]
    current_upb: Decimal


# TECH: the exact numbers come out as text and become Decimal in Python. DuckDB's
#   own DECIMAL -> Python Decimal conversion is about three times slower (1.1 s vs
#   0.3 s on a 50,000-loan tape); text is just as exact, digit for digit. The
#   story list comes out joined with commas (story names never hold one).
SLOT_SQL = (f"SELECT s.loan_id, s.eligible, s.reason, s.agency, s.term, "
            f"CAST(s.down_coupon AS VARCHAR), CAST(s.up_coupon AS VARCHAR), "
            f"CAST(s.excess_bps AS VARCHAR), CAST(s.shortfall_bps AS VARCHAR), "
            f"array_to_string(s.stories, ','), CAST(l.current_upb AS VARCHAR) "
            f"FROM {SLOTS} s JOIN loans l USING (loan_id) ORDER BY s.loan_id")


def exact(text: str | None) -> Decimal | None:
    """TECH: DuckDB's text of a DECIMAL -> Decimal ("5.5" -> Decimal("5.5")); NULL -> None."""
    return None if text is None else Decimal(text)


def fetch_slot_rows(cur: duckdb.DuckDBPyConnection) -> list[SlotRow]:
    """Every loan's slot, in loan_id order.

    TECH: the SQL has no values in it at all (only LoanIQ's own table names), so
      there is nothing to bind. Raises duckdb.CatalogException if slotting has
      never run (no `slots` table); the service checks for a slotting run first.
    """
    return [SlotRow(r[0], r[1], r[2], r[3], r[4], exact(r[5]), exact(r[6]), exact(r[7]), exact(r[8]),
                    tuple(r[9].split(",")) if r[9] else (), Decimal(r[10]))
            for r in cur.execute(SLOT_SQL).fetchall()]


@dataclass(frozen=True)
class PriceBook:
    """The price file arranged for best execution's lookups.

    BUSINESS: rows finds a loan's grid row from its slot (UMBS + 30Y -> UMBS 30);
      cells holds each row's Current price per coupon; payups each story's pay-up
      per product and coupon (32nds); families and order give each story's family
      and its place in spec_stories.toml (the last tie-break).
    TECH: Decimal keys compare by value, so coupon 5.5 finds 5.50.
    """
    file: PriceFile
    rows: dict[tuple[str, str], ProductPrices]
    cells: dict[str, dict[Decimal, PriceCell]]
    payups: dict[tuple[str, str], dict[Decimal, Decimal]]
    families: dict[str, str]
    order: dict[str, int]

    @classmethod
    def from_file(cls, pf: PriceFile) -> PriceBook:
        """Index one price file. TECH: raises ValueError if it has no Current month."""
        if CURRENT not in pf.months:
            raise ValueError(f"The price file has no {CURRENT} month")
        rows = {(r.product.agency, r.product.term): r for r in pf.products}
        cells = {r.product.name: {c.coupon: c for c in r.months[CURRENT]} for r in pf.products}
        payups = {(p.product, p.story): dict(zip(pf.coupons, p.payups_32nds)) for p in pf.payups}
        families = {p.story: p.family for p in pf.payups}
        order = {name: i for i, name in enumerate(dict.fromkeys(p.story for p in pf.payups))}
        return cls(pf, rows, cells, payups, families, order)


# =============================================================================
# Options, and one loan's result
# =============================================================================

@dataclass(frozen=True)
class Option:
    """One way to sell a loan: a coupon and an execution (TBA or one spec story).

    BUSINESS: tba_price in points; payup_32nds in 32nds (0 for TBA); gap is the
      coupon's excess (buy-up) or shortfall (buy-down) and what it is worth (see
      CouponGap); model_only when the coupon is outside today's traded band (still
      priced, flagged).
    TECH: every amount is exact Decimal. aip is worked once, in __post_init__, and
      kept, because ranking compares it many times (a 50,000-loan run sorts about
      120,000 options). object.__setattr__ is how a frozen dataclass sets a field
      after construction; compare=False because aip follows from the other fields.
    """
    side: str
    coupon: Decimal
    execution: str
    family: str
    tba_price: Decimal
    payup_32nds: Decimal
    gap: CouponGap
    model_only: bool
    aip: Decimal = field(init=False, compare=False)

    def __post_init__(self) -> None:
        """BUSINESS: all-in price, points: TBA price + pay-up + the coupon gap's value."""
        object.__setattr__(self, "aip", self.tba_price + self.payup_pts + self.gap.points)

    @property
    def payup_pts(self) -> Decimal:
        """BUSINESS: the pay-up in points: 16/32 = 0.5 points."""
        return self.payup_32nds / 32


@dataclass(frozen=True)
class CouponGap:
    """What the gap between a loan's net rate and one coupon is worth.

    BUSINESS: bps is the excess (buy-up coupon) or shortfall (buy-down coupon);
      multiple is its price in points per 1.00 percent; points is its value:
      + excess sold at the buy-up coupon, - shortfall bought at the buy-down:
      12.5 bps x 4.0 = +0.5 points; 37.5 bps x 5.0 = -1.875 points.
    TECH: worked once per coupon and shared by that coupon's TBA and story
      options. bps / 100 = percent, times points per percent.
    """
    side: str
    coupon: Decimal
    bps: Decimal
    multiple: Decimal
    points: Decimal = field(init=False)

    def __post_init__(self) -> None:
        """TECH: the sign follows the side: buy-up earns, buy-down costs."""
        value = self.bps / 100 * self.multiple
        object.__setattr__(self, "points", value if self.side == BUY_UP else -value)


@dataclass(frozen=True)
class Blocked:
    """A coupon slotting offers that the agency does not allow (GNMA II's buy-down).

    BUSINESS: listed on the loan's detail so a reader sees why it was skipped.
    """
    side: str
    coupon: Decimal
    reason: str


@dataclass(frozen=True)
class LoanResult:
    """One loan's best execution, or why it is not priced.

    BUSINESS: options are ranked, winner first. product is the price-grid row
      ("UMBS 30"); reason is None when priced, otherwise slotting's code or
      no_price. no_price_coupon names the coupon the price file lacked.
    """
    loan_id: str
    current_upb: Decimal
    agency: str | None
    term: str | None
    product: str | None
    options: tuple[Option, ...] = ()
    blocked: tuple[Blocked, ...] = ()
    reason: str | None = None
    no_price_coupon: Decimal | None = None

    @property
    def priced(self) -> bool:
        """BUSINESS: has a winning execution."""
        return self.reason is None

    @property
    def winner(self) -> Option:
        """BUSINESS: the highest all-in price. TECH: only for a priced loan."""
        return self.options[0]

    @property
    def best_tba(self) -> Option:
        """BUSINESS: the better of the two TBA options: what all-TBA delivery would get."""
        return next(o for o in self.options if o.execution == TBA)

    @property
    def pickup_pts(self) -> Decimal:
        """BUSINESS: winner's AIP - best TBA AIP, points; 0 when TBA wins."""
        return self.winner.aip - self.best_tba.aip

    @property
    def pickup_usd(self) -> Decimal:
        """BUSINESS: pickup in dollars = points / 100 x current UPB (exact, not rounded)."""
        return self.pickup_pts / 100 * self.current_upb


def rank_key(option: Option, order: dict[str, int]) -> tuple[Decimal, bool, Decimal, int]:
    """Sort key: highest AIP first; ties to TBA, then the lower coupon, then config order.

    BUSINESS: on a tie the desk takes TBA, the most liquid trade, and the lower
      coupon; the story order only makes the ranking repeatable.
    TECH: False sorts before True, so `execution != TBA` puts TBA first.
    """
    return (-option.aip, option.execution != TBA, option.coupon, order.get(option.execution, -1))


def coupon_sides(slot: SlotRow, ex: Execution) -> tuple[list[CouponGap], list[Blocked]]:
    """The coupons to price, each with its gap's value, and those not allowed.

    BUSINESS: always the buy-up coupon; the buy-down coupon only where the agency
      allows a buy-down (not GNMA II).
    """
    assert slot.down_coupon is not None and slot.up_coupon is not None  # TECH: eligible slots only
    sides = [CouponGap(BUY_UP, slot.down_coupon, slot.excess_bps or Decimal(0), ex.buy_up_multiple)]
    if ex.buy_down_multiple is None:
        return sides, [Blocked(BUY_DOWN, slot.up_coupon, BUY_DOWN_NOT_ALLOWED)]
    sides.append(CouponGap(BUY_DOWN, slot.up_coupon, slot.shortfall_bps or Decimal(0), ex.buy_down_multiple))
    return sides, []


def coupon_options(slot: SlotRow, book: PriceBook, product: str, gap: CouponGap) -> list[Option]:
    """TBA plus one option per spec story the loan fits, at one coupon.

    BUSINESS: one pay-up per option, so pay-ups never stack.
    TECH: a story with no pay-up row on this product is a config mismatch between
      slotting and pricing; it raises ValueError instead of quietly dropping it.
    """
    cell = book.cells[product][gap.coupon]
    out = [Option(gap.side, gap.coupon, TBA, TBA, cell.price, Decimal(0), gap, cell.model_only)]
    for story in slot.stories:
        payups = book.payups.get((product, story))
        if payups is None:
            raise ValueError(f"No pay-up for spec story {story} on {product}")
        out.append(Option(gap.side, gap.coupon, story, book.families[story], cell.price, payups[gap.coupon],
                          gap, cell.model_only))
    return out


def price_loan(slot: SlotRow, book: PriceBook, executions: dict[str, Execution]) -> LoanResult:
    """One loan's ranked options, or why it is not priced.

    BUSINESS: see the module docstring for the AIP formula and the tie rule.
    TECH: a loan slotting did not slot keeps slotting's reason. A product with no
      grid row, or a coupon off the ladder, is no_price (not on today's tape: the
      ladder runs 1.0 to 13.0, but the code does not assume it).
    """
    base = dict(loan_id=slot.loan_id, current_upb=slot.current_upb, agency=slot.agency, term=slot.term)
    if not slot.eligible or slot.agency is None or slot.term is None:
        return LoanResult(**base, product=None, reason=slot.reason)
    row = book.rows.get((slot.agency, slot.term))
    sides, blocked = coupon_sides(slot, executions[slot.agency])
    if row is None:
        return LoanResult(**base, product=None, reason=NO_PRICE, no_price_coupon=sides[0].coupon)
    product = row.product.name
    missing = [g.coupon for g in sides if g.coupon not in book.cells[product]]
    if missing:
        return LoanResult(**base, product=product, reason=NO_PRICE, no_price_coupon=missing[0])
    options = [o for gap in sides for o in coupon_options(slot, book, product, gap)]
    options.sort(key=lambda o: rank_key(o, book.order))
    return LoanResult(**base, product=product, options=tuple(options), blocked=tuple(blocked))


# =============================================================================
# The run summary
# =============================================================================

def bucket() -> dict[str, Any]:
    """TECH: an empty {loans, upb} counter; upb in dollars, exact, starting at 0.00 so
    an empty bucket still reads as dollars and cents."""
    return {"loans": 0, "upb": Decimal("0.00")}


def add(b: dict[str, Any], upb: Decimal) -> None:
    """TECH: count one loan and its UPB in a bucket."""
    b["loans"] += 1
    b["upb"] += upb


def execution_buckets(book: PriceBook) -> dict[str, dict[str, Any]]:
    """BUSINESS: TBA first, then each story family in config order; a family with
      several stories (the LLB tiers) gets a bucket per tier inside it."""
    out: dict[str, dict[str, Any]] = {TBA: {**bucket(), "tiers": {}}}
    members: dict[str, list[str]] = {}
    for story in book.order:
        members.setdefault(book.families[story], []).append(story)
    for fam, stories in members.items():
        out[fam] = {**bucket(), "tiers": {s: bucket() for s in stories} if len(stories) > 1 else {}}
    return out


def summarize(results: Sequence[LoanResult], book: PriceBook) -> dict[str, Any]:
    """The run's totals.

    BUSINESS: loans and UPB priced; pickup over all-TBA in dollars and bps
      (total pickup $ / priced UPB x 10,000); winners by execution and by coupon
      side; model-only winners; not priced by reason, with UPB.
    TECH: the total pickup is the sum of each loan's pickup in cents (Step 6g), so it
      is exactly the sum of the Loan Tape's Pickup ($) column and of Ask the Tape's
      bestex_pickup_usd: one number however it is added up. bps are rounded to 0.01
      once, here.
    """
    by_exec = execution_buckets(book)
    by_side = {BUY_UP: bucket(), BUY_DOWN: bucket()}
    not_priced = {r: bucket() for r in NOT_PRICED_REASONS}
    priced, pickup, model_only = bucket(), Decimal(0), 0
    for r in results:
        if not r.priced:
            add(not_priced[r.reason or NO_PRICE], r.current_upb)
            continue
        w = r.winner
        add(priced, r.current_upb)
        add(by_exec[w.family], r.current_upb)
        if by_exec[w.family]["tiers"]:
            add(by_exec[w.family]["tiers"][w.execution], r.current_upb)
        add(by_side[w.side], r.current_upb)
        pickup += r.pickup_usd.quantize(CENT, ROUND_HALF_UP)
        model_only += w.model_only
    bps = pickup / priced["upb"] * 10_000 if priced["upb"] else Decimal(0)
    return {"loans": len(results), "priced": priced["loans"], "not_priced": len(results) - priced["loans"],
            "priced_upb": priced["upb"], "pickup_usd": pickup.quantize(CENT, ROUND_HALF_UP),
            "pickup_bps": bps.quantize(BP, ROUND_HALF_UP), "model_only_winners": model_only,
            "options": sum(len(r.options) for r in results),
            "blocked": sum(len(r.blocked) for r in results),
            "by_execution": by_exec, "by_side": by_side, "not_priced_by_reason": not_priced}


# =============================================================================
# The Loan Tape's three columns (Step 6f)
# =============================================================================

def current_text(pf: PriceFile, words: dict[str, Any]) -> str:
    """Which SIFMA month Current is, for every product, in one phrase.

    BUSINESS: "Dec 2026 for every product", or "Dec 2026 for UMBS 30, ...; Jan 2027
      for ..." when the classes have rolled on different days. The run's commentary
      and the confirm dialog both say it.
    TECH: products grouped by their Current label, in price-file order.
    """
    months: dict[str, list[str]] = {}
    for row in pf.products:
        months.setdefault(row.roll.current.label, []).append(row.product.name)
    if len(months) == 1:
        return words["current"]["one"].format(label=next(iter(months)))
    return "; ".join(words["current"]["item"].format(label=k, products=", ".join(v)) for k, v in months.items())


def grid_text(r: LoanResult, words: dict[str, Any], labels: dict[str, str], slot_short: dict[str, str]) -> str:
    """The Best Execution cell's words for one loan.

    BUSINESS: "UMBS 30 6.0 · LLB 200K" (product, winning coupon, execution), or
      "Not priced: Delinquent" with slotting's own short reason, or "Not priced: No
      price". labels: story name -> its display label ("LLB_200K" -> "LLB 200K").
    """
    g = words["grid"]
    if r.priced:
        w = r.winner
        execution = words["executions"][TBA] if w.execution == TBA else labels.get(w.execution, w.execution)
        return g["priced"].format(product=r.product, coupon=w.coupon, execution=execution)
    short = words["reasons"][NO_PRICE]["short"] if r.reason == NO_PRICE else slot_short.get(r.reason or "", r.reason)
    return words["reasons"]["not_slotted"].format(short=short)


def grid_frame(results: Sequence[LoanResult], words: dict[str, Any], labels: dict[str, str],
               slot_short: dict[str, str]) -> pd.DataFrame:
    """One row per loan for the `bestex` table: loan_id, the cell's words, AIP, pickup.

    TECH: AIP (points) and pickup (dollars, rounded to cents) go in as TEXT and are
      cast to exact DECIMALs inside DuckDB (write_grid), so no value passes through
      a float. Not-priced loans have no AIP or pickup (NULL).
    """
    return pd.DataFrame({
        "loan_id": [r.loan_id for r in results],
        "best_execution": [grid_text(r, words, labels, slot_short) for r in results],
        "aip": [str(r.winner.aip) if r.priced else None for r in results],
        "pickup": [str(r.pickup_usd.quantize(CENT, ROUND_HALF_UP)) if r.priced else None for r in results],
    })


def write_grid(con: duckdb.DuckDBPyConnection, frame: pd.DataFrame) -> None:
    """Publish the three columns: the `bestex` table and the Loan Tape's view with them.

    BUSINESS: the Loan Tape then shows Best Execution, AIP and Pickup ($) beside Slot
      and Spec Stories, sortable and filterable like any column.
    TECH: con.register makes the pandas DataFrame readable as a table for one
      statement (DuckDB scans it in place). One transaction swaps the table and
      rebuilds `loans_slotted`, so a grid request sees the old columns or the new
      ones, never half. The next slotting run rebuilds the view without them
      (slotting.step_write), which is how a new slotting clears best execution from
      the grid.
    """
    cur = con.cursor()
    cur.register("bestex_rows", frame)
    cur.execute("BEGIN TRANSACTION")
    try:
        cur.execute(f"CREATE OR REPLACE TABLE {BESTEX_TABLE} AS SELECT loan_id, best_execution, "
                    f"CAST(aip AS {BESTEX_GRID_COLUMNS['bestex_aip']}) AS bestex_aip, "
                    f"CAST(pickup AS {BESTEX_GRID_COLUMNS['bestex_pickup_usd']}) AS bestex_pickup_usd "
                    f"FROM bestex_rows")
        cur.execute(f"CREATE OR REPLACE VIEW {GRID_VIEW} AS SELECT l.*, s.slot, s.spec_stories, "
                    f"b.best_execution, b.bestex_aip, b.bestex_pickup_usd FROM loans l "
                    f"LEFT JOIN {SLOTS} s USING (loan_id) LEFT JOIN {BESTEX_TABLE} b USING (loan_id)")
        cur.execute("COMMIT")
    except duckdb.Error:
        cur.execute("ROLLBACK")
        raise
    finally:
        cur.unregister("bestex_rows")
        cur.close()


# =============================================================================
# Ask the Tape's view of best execution (Step 6g)
# =============================================================================
# BUSINESS: once Best Execution has run, Ask the Tape can answer "what is the total
#   pickup?", "how many loans win a spec pool?" or "why does this loan go into the LLB
#   pool?" from the same result the Loan Tape shows.
# TECH: the agent's SQL guard allows one table and no joins, so the result goes onto
#   its copy of `loans` as FLAT columns, like slotting's. The three the Loan Tape also
#   shows keep the grid's names and types, so "Open in Loan Tape" can filter on them.

AGENT_COLUMNS = {
    "best_execution": BESTEX_GRID_COLUMNS["best_execution"],
    "bestex_priced": "BOOLEAN",
    "bestex_not_priced_reason": "VARCHAR",
    "bestex_execution": "VARCHAR",
    "bestex_family": "VARCHAR",
    "bestex_side": "VARCHAR",
    "bestex_coupon": "DECIMAL(6,3)",
    "bestex_aip": BESTEX_GRID_COLUMNS["bestex_aip"],
    "bestex_pickup_32nds": "DECIMAL(10,4)",
    "bestex_pickup_usd": BESTEX_GRID_COLUMNS["bestex_pickup_usd"],
    "bestex_model_only": "BOOLEAN",
}


def agent_frame(results: Sequence[LoanResult], words: dict[str, Any], labels: dict[str, str],
                slot_short: dict[str, str]) -> pd.DataFrame:
    """One row per loan with the agent's flat columns, from a published result.

    BUSINESS (per loan): the winner (execution, family, coupon side and coupon), its
      AIP, the pickup in 32nds and dollars, the model-only flag; or, for a loan that
      is not priced, the short reason in slotting's words ("Delinquent", "No price").
    TECH: exact numbers go in as text and are cast to DECIMAL in add_agent_columns,
      as write_grid does; pickup dollars rounded to cents, 32nds to 4 decimals.
    """
    def win(r: LoanResult, f: Callable[[Option], Any]) -> Any:
        return f(r.winner) if r.priced else None

    def reason(r: LoanResult) -> str | None:
        if r.priced:
            return None
        return words["reasons"][NO_PRICE]["short"] if r.reason == NO_PRICE else slot_short.get(r.reason or "", r.reason)
    return pd.DataFrame({
        "loan_id": [r.loan_id for r in results],
        "best_execution": [grid_text(r, words, labels, slot_short) for r in results],
        "bestex_priced": [r.priced for r in results],
        "bestex_not_priced_reason": [reason(r) for r in results],
        "bestex_execution": [win(r, lambda o: o.execution) for r in results],
        "bestex_family": [win(r, lambda o: o.family) for r in results],
        "bestex_side": [win(r, lambda o: o.side) for r in results],
        "bestex_coupon": [win(r, lambda o: str(o.coupon)) for r in results],
        "bestex_aip": [win(r, lambda o: str(o.aip)) for r in results],
        "bestex_pickup_32nds": [str((r.pickup_pts * 32).quantize(Decimal("0.0001"))) if r.priced else None
                                for r in results],
        "bestex_pickup_usd": [str(r.pickup_usd.quantize(CENT, ROUND_HALF_UP)) if r.priced else None for r in results],
        "bestex_model_only": [win(r, lambda o: o.model_only) for r in results],
    })


def add_agent_columns(con: duckdb.DuckDBPyConnection, frame: pd.DataFrame) -> None:
    """Add Best Execution's flat columns to the agent's copy of `loans`.

    BUSINESS: the same result as the Loan Tape's three columns and hover card.
    TECH: runs on the copy's WRITE connection while it is built (tape_db.py), after
      slotting's columns. `loans` is rebuilt as the tape plus these columns (a LEFT
      JOIN, so every loan stays), with the text cast to exact DECIMALs. Raises
      ValueError if a column would clash with one already on the copy.
    """
    existing = [r[0] for r in con.execute("DESCRIBE loans").fetchall()]
    clash = set(existing) & set(AGENT_COLUMNS)
    if clash:
        raise ValueError(f"Best execution: agent columns clash with existing columns: {sorted(clash)}")
    cols = ", ".join(f"CAST(b.{name} AS {kind}) AS {name}" for name, kind in AGENT_COLUMNS.items())
    con.register("bestex_agent_rows", frame)
    try:
        con.execute(f"CREATE TABLE _agent_loans AS SELECT l.*, {cols} FROM loans l "
                    "LEFT JOIN bestex_agent_rows b USING (loan_id)")
    finally:
        con.unregister("bestex_agent_rows")
    con.execute("DROP TABLE loans")
    con.execute("ALTER TABLE _agent_loans RENAME TO loans")


# =============================================================================
# The run: one pass, then a step event per stage, then publish
# =============================================================================

@dataclass
class RunEvent:
    """One server-sent event of a run. TECH: type is "step" or "done"; data is JSON."""
    type: str
    data: dict[str, Any]


def money(value: Decimal) -> str:
    """BUSINESS: dollars as a desk writes them: 1234567.891 -> "1,234,567.89"."""
    return f"{value.quantize(CENT, ROUND_HALF_UP):,}"


def multiple_text(value: Decimal) -> str:
    """BUSINESS: a multiple as written in pricing.toml: Decimal("4.0") -> "4.0"."""
    return f"{value:.1f}"


@dataclass
class BestexRun:
    """One best execution run over the published slots and one price file.

    BUSINESS: nine steps a visitor watches: load the slots, load the price file,
      build the options, TBA, pay-ups, the coupon gap, winners, pickup, publish.
    TECH: price_file is called once, in its step, so the whole run prices from
      one file. on_publish(results, totals, book) is the service's hook; it runs
      only when the last step is reached, so a run stopped early changes nothing.
    """
    con: duckdb.DuckDBPyConnection
    price_file: Callable[[], PriceFile]
    executions: dict[str, Execution]
    words: dict[str, Any]
    on_publish: Callable[[dict[str, LoanResult], dict[str, Any], PriceBook], None] = lambda *_: None
    slots: list[SlotRow] = field(default_factory=list)
    book: PriceBook | None = None
    results: list[LoanResult] = field(default_factory=list)
    totals: dict[str, Any] = field(default_factory=dict)

    PLAN = ("load_slots", "load_prices", "options", "tba", "payups", "coupon_gap", "winners",
            "pickup", "write")

    def events(self) -> Iterator[RunEvent]:
        """Run every step, yielding a step event after each, then the done event.

        TECH: percent = step / steps x 100, rounded (9 steps: 11, 22, ... 100).
        """
        cur = self.con.cursor()
        try:
            for i, kind in enumerate(self.PLAN, start=1):
                values = getattr(self, f"step_{kind}")(cur)
                words = self.words["steps"][kind]
                yield RunEvent("step", {"step": i, "steps": len(self.PLAN), "kind": kind,
                                        "name": words["name"], "percent": round(100 * i / len(self.PLAN)),
                                        "line": words["line"].format(**values)})
            yield RunEvent("done", {"totals": self.totals})
        finally:
            cur.close()

    def priced(self) -> list[LoanResult]:
        """TECH: the loans with a winner, in loan_id order."""
        return [r for r in self.results if r.priced]

    # -- the steps -------------------------------------------------------------
    # TECH: each returns the values its commentary template needs.

    def step_load_slots(self, cur: duckdb.DuckDBPyConnection) -> dict[str, str]:
        """BUSINESS: the tape as Product Slotting left it."""
        self.slots = fetch_slot_rows(cur)
        slotted = sum(s.eligible for s in self.slots)
        return {"loans": fmt(len(self.slots)), "slotted": fmt(slotted),
                "not_slotted": fmt(len(self.slots) - slotted)}

    def step_load_prices(self, _cur: duckdb.DuckDBPyConnection) -> dict[str, str]:
        """BUSINESS: today's price file, its curve date, and which month Current is.

        TECH: the month phrase comes from current_text, shared with the confirm dialog.
        """
        self.book = PriceBook.from_file(self.price_file())
        pf = self.book.file
        return {"as_of": pf.as_of.isoformat(), "source": pf.source,
                "status": self.words["curve_status"][pf.curve_status], "current": current_text(pf, self.words)}

    def step_options(self, _cur: duckdb.DuckDBPyConnection) -> dict[str, str]:
        """The one pass: every loan priced and ranked; then the option counts."""
        assert self.book is not None  # TECH: set by the step before
        self.results = [price_loan(s, self.book, self.executions) for s in self.slots]
        self.totals = summarize(self.results, self.book)
        blocked = [r for r in self.results if r.blocked]
        agencies = list(dict.fromkeys(r.agency or "" for r in blocked))
        return {"options": fmt(self.totals["options"]), "priced": fmt(self.totals["priced"]),
                "buy_up_only": fmt(len(blocked)), "agencies": and_list(agencies) or "-",
                "no_price": fmt(self.totals["not_priced_by_reason"][NO_PRICE]["loans"])}

    def step_tba(self, _cur: duckdb.DuckDBPyConnection) -> dict[str, str]:
        """BUSINESS: the TBA prices used, and how many options sit on model-only coupons."""
        options = [o for r in self.priced() for o in r.options]
        coupons = {(r.product, o.coupon) for r in self.priced() for o in r.options}
        return {"coupons": fmt(len(coupons)), "model_only": fmt(sum(o.model_only for o in options))}

    def step_payups(self, _cur: duckdb.DuckDBPyConnection) -> dict[str, str]:
        """BUSINESS: spec-story options, and how many earn nothing (discount coupons)."""
        stories = [o for r in self.priced() for o in r.options if o.execution != TBA]
        return {"story_options": fmt(len(stories)), "zero": fmt(sum(o.payup_32nds == 0 for o in stories))}

    def step_coupon_gap(self, _cur: duckdb.DuckDBPyConnection) -> dict[str, str]:
        """BUSINESS: the multiples in force, per agency."""
        w = self.words["steps"]["coupon_gap"]
        items = [w["item"].format(agency=a, up=multiple_text(e.buy_up_multiple),
                                  down=multiple_text(e.buy_down_multiple))
                 if e.buy_down_multiple is not None else
                 w["item_up_only"].format(agency=a, up=multiple_text(e.buy_up_multiple))
                 for a, e in self.executions.items()]
        return {"multiples": "; ".join(items)}

    def step_winners(self, _cur: duckdb.DuckDBPyConnection) -> dict[str, str]:
        """BUSINESS: how many loans win TBA vs a spec pool, and at which coupon."""
        t = self.totals
        tba = t["by_execution"][TBA]["loans"]
        return {"tba": fmt(tba), "spec": fmt(t["priced"] - tba),
                "buy_up": fmt(t["by_side"][BUY_UP]["loans"]), "buy_down": fmt(t["by_side"][BUY_DOWN]["loans"])}

    def step_pickup(self, _cur: duckdb.DuckDBPyConnection) -> dict[str, str]:
        """BUSINESS: what best execution adds over delivering every loan TBA."""
        t = self.totals
        return {"pickup_usd": money(t["pickup_usd"]), "pickup_bps": f"{t['pickup_bps']:.2f}",
                "priced_upb": money(t["priced_upb"])}

    def step_write(self, _cur: duckdb.DuckDBPyConnection) -> dict[str, str]:
        """Publish: hand the results to the service in one call."""
        assert self.book is not None
        self.on_publish({r.loan_id: r for r in self.results}, self.totals, self.book)
        return {"priced": fmt(self.totals["priced"]), "not_priced": fmt(self.totals["not_priced"])}
