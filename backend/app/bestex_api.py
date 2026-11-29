"""The Best Execution routes: run it, ask whether it has run, and one loan's ranked options.

Where it sits:
    (Step 6f's Loan Tape action) -> [POST /api/bestex/run] -> bestex.BestexRun -> SSE stream
    -> [GET /api/bestex/status] -> last run, its price file, stale or not, and totals
    -> [GET /api/loans/{loan_id}/bestex] -> the loan's options, winner first, each
       part of the price, and the price file's as_of

BUSINESS: best execution prices every slotted loan's options against today's price
  file and picks the highest all-in price. Every visitor shares one result (same
  tape, same price file). A result belongs to the price file it was priced from:
  when a newer file arrives (a new Treasury curve, or a new trade date that rolls
  the Current month), or slotting runs again, the result is marked stale until
  the desk runs best execution again.
TECH:
  - Built like slotting_api.py: Server-Sent Events from a sync generator, one run
    at a time behind a threading.Lock (409 before streaming if busy), the result in
    memory (a restart forgets it).
  - The result is published as ONE frozen object (Published), swapped in with a
    single assignment, so a reader sees the old result or the new one, never half.
  - Decimals go out as JSON strings ("101.734375"), so no digit is lost.
  - Words come from content/bestex.json (and slotting's reasons from
    content/slotting.json).
"""

from __future__ import annotations

import json
import logging
import threading
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from typing import Annotated, Any, Literal

import duckdb
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.sse import EventSourceResponse, ServerSentEvent
from pydantic import BaseModel

from app.agent.tools import LOAN_ID_PATTERN
from app.bestex import (CENT, NO_PRICE, TBA, BestexRun, Blocked, LoanResult, Option, PriceBook, agent_frame,
                        current_text, grid_frame, grid_text, write_grid)
from app.pricing.config import Execution
from app.pricing.format32 import to_32nds
from app.pricing.model import PriceFile
from app.pricing.settlement import CalendarExhausted
from app.pricing.sources import PriceSource, PriceSourceNotConfigured
from app.slot_card import fetch_slot_row, not_slotted
from app.slotting_api import SlottingService

router = APIRouter()
log = logging.getLogger(__name__)
WORDS_PATH = Path(__file__).resolve().parents[2] / "content" / "bestex.json"


def load_bestex_words(path: Path = WORDS_PATH) -> dict[str, Any]:
    """The visitor-facing words in content/bestex.json."""
    return json.loads(path.read_text(encoding="utf-8"))


def money_text(value: Decimal) -> str:
    """BUSINESS: dollars for the agent's lines: Decimal("162040.17") -> "$162,040.17"."""
    return f"${value.quantize(CENT, ROUND_HALF_UP):,}"


# =============================================================================
# Response models
# =============================================================================

class Bucket(BaseModel):
    """BUSINESS: a count of loans and their current UPB (dollars)."""
    loans: int
    upb: Decimal


class ExecutionBucket(Bucket):
    """BUSINESS: winners of one execution (TBA or a story family); tiers splits a
    family with several stories (the LLB tiers), empty otherwise."""
    tiers: dict[str, Bucket] = {}


class BestexTotals(BaseModel):
    """The counts a finished run reports.

    BUSINESS: priced + not_priced = loans. pickup_usd (dollars, cents) and
      pickup_bps (of priced UPB) are what best execution adds over delivering every
      loan TBA. by_execution: winners by TBA / story family; by_side: winners at the
      buy-up vs the buy-down coupon; model_only_winners: winners on coupons outside
      today's traded band; options: every option priced; blocked: coupons listed
      but not allowed (GNMA II buy-downs); not_priced_by_reason: slotting's reasons
      plus no_price.
    """
    loans: int
    priced: int
    not_priced: int
    priced_upb: Decimal
    pickup_usd: Decimal
    pickup_bps: Decimal
    model_only_winners: int
    options: int
    blocked: int
    by_execution: dict[str, ExecutionBucket]
    by_side: dict[str, Bucket]
    not_priced_by_reason: dict[str, Bucket]


class PriceFileRef(BaseModel):
    """Which price file a result was priced from (or today's).

    BUSINESS: as_of is the Treasury curve's date, trade_date the New York date the
      Current months were picked for; label is the line price screens show
      ("Illustrative, as of 2026-11-25"); current says which SIFMA month Current is
      ("Dec 2026 for every product", Step 6f).
    """
    as_of: date
    trade_date: date
    source: str
    curve_status: Literal["live", "cached", "fixture"]
    label: str
    current: str


class MultipleOut(BaseModel):
    """One agency's multiples, for the confirm dialog (Step 6f).

    BUSINESS: points per 1.00% of coupon; buy_down is null where the agency allows no
      buy-down (GNMA II). Illustrative, from pricing.toml [bestex].
    """
    agency: str
    buy_up: Decimal
    buy_down: Decimal | None


StaleReason = Literal["price_file", "slotting", "no_price_file"]


class BestexStatus(BaseModel):
    """GET /api/bestex/status.

    BUSINESS: stale is true when today's price file is not the one the result was
      priced from (stale_reason "price_file"), slotting has run again since
      ("slotting"), or there is no price file today to compare ("no_price_file").
      today is the price file a run would use now, and multiples the agencies'
      multiples in force, so the confirm dialog can say what will run (Step 6f).
    TECH: run_at is UTC; price_file and totals are null until a run finishes; today
      is null when there is no price file today.
    """
    run: bool
    running: bool
    run_at: datetime | None = None
    price_file: PriceFileRef | None = None
    stale: bool = False
    stale_reason: StaleReason | None = None
    totals: BestexTotals | None = None
    today: PriceFileRef | None = None
    multiples: list[MultipleOut] = []
    illustrative: bool = True


class OptionOut(BaseModel):
    """One ranked option, with each part of its price.

    BUSINESS (points per $100 unless named): aip = tba_price + payup_pts + gap_pts.
      payup_32nds is the story's pay-up (0 for TBA); gap_bps is the excess
      (buy-up) or shortfall (buy-down), multiple its price per 1.00 percent, and
      gap_pts its value (+ at the buy-up coupon, - at the buy-down). vs_winner_32nds
      is how far below the winner it is (0 for the winner). The _32nds texts are
      rounded to the nearest 1/64 for display; the numbers are exact.
    """
    rank: int
    winner: bool
    side: str
    side_label: str
    coupon: Decimal
    execution: str
    label: str
    family: str
    tba_price: Decimal
    tba_price_32nds: str
    payup_32nds: Decimal
    payup_pts: Decimal
    gap_bps: Decimal
    multiple: Decimal
    gap_pts: Decimal
    aip: Decimal
    aip_32nds: str
    vs_winner_32nds: Decimal
    model_only: bool


class BlockedOut(BaseModel):
    """A coupon listed but not priced. BUSINESS: GNMA II's buy-down, with why."""
    side: str
    side_label: str
    coupon: Decimal
    reason: str
    text: str


class NotPricedOut(BaseModel):
    """Why a loan is not priced. TECH: reason is the code; short for a grid, text for a card."""
    reason: str
    short: str
    text: str


class LoanBestex(BaseModel):
    """GET /api/loans/{loan_id}/bestex.

    BUSINESS: product is the price-grid row ("UMBS 30"), current_month the SIFMA
      month Current stands for ("Dec 2026"). options are ranked, winner first.
      pickup_32nds and pickup_usd (dollars on current UPB) are the winner over the
      best TBA option. stale says the result is from an older price file.
    """
    loan_id: str
    run_at: datetime
    price_file: PriceFileRef
    stale: bool
    priced: bool
    agency: str | None = None
    term: str | None = None
    product: str | None = None
    current_month: str | None = None
    current_upb: Decimal
    options: list[OptionOut] = []
    blocked: list[BlockedOut] = []
    pickup_32nds: Decimal | None = None
    pickup_usd: Decimal | None = None
    not_priced: NotPricedOut | None = None
    illustrative: bool = True


# =============================================================================
# The shared result
# =============================================================================

@dataclass(frozen=True)
class Published:
    """One finished run. TECH: frozen and swapped in whole, so readers never see half."""
    run_at: datetime
    slotting_run_at: datetime | None
    book: PriceBook
    results: dict[str, LoanResult]
    totals: dict[str, Any]


def file_key(pf: PriceFile) -> tuple[str, date, date]:
    """BUSINESS: what makes a price file "newer": its source, curve date or trade date."""
    return (pf.source, pf.as_of, pf.trade_date)


@dataclass
class BestexService:
    """Everything the routes need: the slots, the prices, the multiples, the words, the result.

    BUSINESS: one result for every visitor.
    TECH: built in main.py's lifespan as app.state.bestex. slotting is the
      slotting service (its run_at says whether and when slotting ran). labels maps
      story name -> display label ("LOW_FICO" -> "Low FICO"). price_label is
      content/pricing.json "label". on_publish is main's hook that adds the three
      columns to the Loan Tape (Step 6f), called after they are written.
    """
    con: duckdb.DuckDBPyConnection
    source: PriceSource
    executions: dict[str, Execution]
    slotting: SlottingService
    words: dict[str, Any]
    slot_words: dict[str, Any]
    labels: dict[str, str]
    price_label: dict[str, str]
    on_publish: Callable[[], None] = lambda: None
    lock: threading.Lock = field(default_factory=threading.Lock)
    published: Published | None = None

    def price_file(self) -> PriceFile:
        """Today's price file. TECH: a run-out SIFMA calendar counts as no file."""
        try:
            return self.source.price_file()
        except CalendarExhausted as err:
            raise PriceSourceNotConfigured(str(err)) from err

    def stream(self) -> Iterator[ServerSentEvent]:
        """Run once, yielding each event as SSE; "error" if busy, not slotted, or failed.

        TECH: lock.acquire(blocking=False) returns False at once instead of waiting.
        """
        if not self.lock.acquire(blocking=False):
            yield self.error("busy")
            return
        try:
            if self.slotting.run_at is None:
                yield self.error("not_slotted")
                return
            yield from self.run_events(self.slotting.run_at)
        finally:
            self.lock.release()

    def run_events(self, slotting_run_at: datetime) -> Iterator[ServerSentEvent]:
        """The run's events; the done event carries the new status."""
        run = BestexRun(self.con, self.price_file, self.executions, self.words)
        run.on_publish = lambda results, totals, book: self.publish(results, totals, book, slotting_run_at)
        try:
            for event in run.events():
                if event.type == "done":
                    event.data = self.status().model_dump(mode="json")
                yield ServerSentEvent(event=event.type, data=event.data)
        except PriceSourceNotConfigured as err:
            yield self.error("no_prices", error=str(err))
        except (duckdb.Error, ValueError, KeyError):
            log.exception("Best Execution run failed")
            yield self.error("failed")

    def error(self, key: str, **values: str) -> ServerSentEvent:
        """TECH: an "error" event with the words' message."""
        return ServerSentEvent(event="error", data={"message": self.words["errors"][key].format(**values)})

    def publish(self, results: dict[str, LoanResult], totals: dict[str, Any], book: PriceBook,
                slotting_run_at: datetime | None) -> None:
        """BUSINESS: the new result is live, and the Loan Tape shows its three columns.

        TECH: the grid is written first (one DuckDB transaction), then the result is
          swapped in with one assignment, then main's hook switches the Loan Tape's
          column list. If slotting ran again while this run was pricing, the result
          is kept (it will read as stale) but the grid is not touched, so the Loan
          Tape never shows prices for a slotting they did not come from.
        """
        current_slotting = slotting_run_at == self.slotting.run_at
        if current_slotting:
            slot_short = {code: r["short"] for code, r in self.slot_words["reasons"].items()}
            write_grid(self.con, grid_frame(list(results.values()), self.words, self.labels, slot_short))
        self.published = Published(datetime.now(UTC), slotting_run_at, book, results, dict(totals))
        if current_slotting:
            self.on_publish()

    def today(self) -> PriceFile | None:
        """Today's price file, or None if there is none.

        TECH: fetching it may wait on Treasury once a New York day (the curve
          cache), as the price grid does.
        """
        try:
            return self.price_file()
        except PriceSourceNotConfigured:
            return None

    def stale(self, pub: Published, today: PriceFile | None) -> StaleReason | None:
        """BUSINESS: why the result no longer matches today's inputs, or None if it does."""
        if self.slotting.run_at != pub.slotting_run_at:
            return "slotting"
        if today is None:
            return "no_price_file"
        return None if file_key(today) == file_key(pub.book.file) else "price_file"

    def file_ref(self, pf: PriceFile) -> PriceFileRef:
        """The price file's identity, label and Current month for the API."""
        return PriceFileRef(as_of=pf.as_of, trade_date=pf.trade_date, source=pf.source,
                            curve_status=pf.curve_status,
                            label=self.price_label[pf.curve_status].format(as_of=pf.as_of.isoformat()),
                            current=current_text(pf, self.words))

    def multiples(self) -> list[MultipleOut]:
        """BUSINESS: each agency's multiples in force, in slotting's agency order."""
        return [MultipleOut(agency=a, buy_up=e.buy_up_multiple, buy_down=e.buy_down_multiple)
                for a, e in self.executions.items()]

    def status(self) -> BestexStatus:
        """BUSINESS: has best execution run, from which price file, is it stale, the
        totals; and what a run would use today."""
        today = self.today()
        base = dict(running=self.lock.locked(), today=self.file_ref(today) if today else None,
                    multiples=self.multiples())
        pub = self.published
        if pub is None:
            return BestexStatus(run=False, **base)
        reason = self.stale(pub, today)
        return BestexStatus(run=True, run_at=pub.run_at, price_file=self.file_ref(pub.book.file),
                            stale=reason is not None, stale_reason=reason, totals=BestexTotals(**pub.totals),
                            **base)

    def loan(self, pub: Published, loan_id: str) -> LoanBestex | None:
        """One loan's detail, or None for an id not on the tape."""
        result = pub.results.get(loan_id)
        if result is None:
            return None
        row = pub.book.rows.get((result.agency or "", result.term or ""))
        base = dict(loan_id=loan_id, run_at=pub.run_at, price_file=self.file_ref(pub.book.file),
                    stale=self.stale(pub, self.today()) is not None, priced=result.priced, agency=result.agency,
                    term=result.term, product=result.product, current_upb=result.current_upb,
                    current_month=row.roll.current.label if row else None,
                    blocked=[self.blocked_out(b, result) for b in result.blocked])
        if not result.priced:
            return LoanBestex(**base, not_priced=self.not_priced_out(result))
        win = result.winner
        return LoanBestex(**base, options=[self.option_out(i, o, win) for i, o in enumerate(result.options, 1)],
                          pickup_32nds=result.pickup_pts * 32,
                          pickup_usd=result.pickup_usd.quantize(CENT, ROUND_HALF_UP))

    # -- Ask the Tape's view (Step 6g) -------------------------------------------

    def current(self) -> Published | None:
        """BUSINESS: the result on the Loan Tape now: the last one, unless a new
        slotting run has cleared it (it was priced from slots that no longer exist).

        TECH: the agent knows the bestex stage exactly while this is not None
          (main.desk_stages).
        """
        pub = self.published
        return pub if pub is not None and pub.slotting_run_at == self.slotting.run_at else None

    def agent_frame(self) -> Any:
        """The agent's flat columns from the current result (bestex.agent_frame).

        TECH: raises ValueError when there is none, so a rebuild that races a new
          slotting run fails loudly (and is retried by the next sync) instead of
          giving the agent empty columns.
        """
        pub = self.current()
        if pub is None:
            raise ValueError("Best Execution has no current result to give Ask the Tape")
        slot_short = {code: r["short"] for code, r in self.slot_words["reasons"].items()}
        return agent_frame(list(pub.results.values()), self.words, self.labels, slot_short)

    def agent_summary(self) -> tuple[str, dict[str, Any]]:
        """BUSINESS: what Ask the Tape's bestex_summary tool says: the price file the
          result came from, whether it is stale and why, and the headline totals.
        TECH: (short lines for the model, the whole status as JSON data). Raises
          ValueError when there is no current result.
        """
        if self.current() is None:
            raise ValueError("Best Execution has not run on the current slotting")
        status = self.status()
        w, t, pf = self.words["agent"], status.totals, status.price_file
        assert t is not None and pf is not None  # TECH: a current result has both
        lines = [w["price_file"].format(label=pf.label, current=pf.current, run_at=status.run_at)]
        lines.append(w["stale"][status.stale_reason] if status.stale_reason else w["fresh"])
        lines.append(w["totals"].format(priced=t.priced, loans=t.loans, priced_upb=money_text(t.priced_upb),
                                        pickup_usd=money_text(t.pickup_usd), pickup_bps=t.pickup_bps))
        lines += [w["family"].format(family=fam, loans=b.loans, upb=money_text(b.upb)) for fam, b in t.by_execution.items()]
        lines += [w["side"].format(side=self.words["sides"][s], loans=b.loans) for s, b in t.by_side.items()]
        lines.append(w["not_priced"].format(reasons=", ".join(
            f"{code} {b.loans}" for code, b in t.not_priced_by_reason.items() if b.loans)))
        lines.append(w["model_only"].format(n=t.model_only_winners))
        data = status.model_dump(mode="json")
        data["pickup_bps"] = str(t.pickup_bps)
        data["pickup_usd"] = str(t.pickup_usd)
        return "\n".join(lines), data

    def agent_card(self, loan_id: str) -> tuple[str, dict[str, Any]] | None:
        """BUSINESS: what explain_bestex says about one loan: the same ranked options
          as the Loan Tape's hover card, as short lines.
        TECH: None for a loan not on the tape; raises ValueError with no current result.
        """
        pub = self.current()
        if pub is None:
            raise ValueError("Best Execution has not run on the current slotting")
        card = self.loan(pub, loan_id)
        if card is None:
            return None
        w = self.words["agent"]
        result = pub.results[loan_id]
        slot_short = {code: r["short"] for code, r in self.slot_words["reasons"].items()}
        text = grid_text(result, self.words, self.labels, slot_short)
        lines = [f"{loan_id}: {text}", w["price_file"].format(label=card.price_file.label,
                                                             current=card.current_month or card.price_file.current,
                                                             run_at=card.run_at)]
        if card.stale:
            lines.append(w["card_stale"])
        if card.not_priced:
            lines.append(card.not_priced.text)
        for o in card.options:
            lines.append(w["option"].format(
                rank=o.rank, side=o.side_label, coupon=o.coupon, execution=o.label, tba=o.tba_price_32nds,
                payup=o.payup_32nds, gap=o.gap_pts, aip=o.aip_32nds, aip_pts=o.aip,
                model_only=w["model_only_tag"] if o.model_only else ""))
        lines += [f"{b.side_label} {b.coupon}: {b.text}" for b in card.blocked]
        if card.priced:
            lines.append(w["pickup"].format(p32=card.pickup_32nds, usd=card.pickup_usd))
        data = card.model_dump(mode="json")
        data["best_execution"] = text
        return "\n".join(lines), data

    def option_out(self, rank: int, o: Option, winner: Option) -> OptionOut:
        """One option -> its response row."""
        return OptionOut(rank=rank, winner=rank == 1, side=o.side, side_label=self.words["sides"][o.side],
                         coupon=o.coupon, execution=o.execution,
                         label=self.words["executions"][TBA] if o.execution == TBA else self.labels.get(o.execution, o.execution),
                         family=o.family, tba_price=o.tba_price, tba_price_32nds=to_32nds(o.tba_price),
                         payup_32nds=o.payup_32nds, payup_pts=o.payup_pts, gap_bps=o.gap.bps,
                         multiple=o.gap.multiple, gap_pts=o.gap.points, aip=o.aip, aip_32nds=to_32nds(o.aip),
                         vs_winner_32nds=(winner.aip - o.aip) * 32, model_only=o.model_only)

    def blocked_out(self, b: Blocked, result: LoanResult) -> BlockedOut:
        """BUSINESS: the coupon not allowed, and the agency's reason in words."""
        w = self.words["blocked"][b.reason]
        agency = result.agency or ""
        return BlockedOut(side=b.side, side_label=self.words["sides"][b.side], coupon=b.coupon, reason=b.reason,
                          text=w.get("by_agency", {}).get(agency) or w["text"].format(agency=agency))

    def not_priced_out(self, result: LoanResult) -> NotPricedOut:
        """BUSINESS: slotting's own reason (same words as its hover card), or no price."""
        if result.reason == NO_PRICE:
            w = self.words["reasons"][NO_PRICE]
            return NotPricedOut(reason=NO_PRICE, short=w["short"],
                                text=w["text"].format(product=result.product or f"{result.agency} {result.term}",
                                                      coupon=result.no_price_coupon))
        row = fetch_slot_row(self.con, result.loan_id)
        assert row is not None  # TECH: every result came from a slots row
        why = not_slotted(row, self.slot_words)
        return NotPricedOut(reason=why.reason, short=self.words["reasons"]["not_slotted"].format(short=why.short),
                            text=why.text)


def get_service(request: Request) -> BestexService:
    """FastAPI dependency: the best execution service built at start-up (main.py lifespan).

    TECH: 503 when the app has no prices (a hand-built store without slotting rules).
    """
    service = getattr(request.app.state, "bestex", None)
    if service is None:
        raise HTTPException(503, "Best Execution is not set up on this server")
    return service


Service = Annotated[BestexService, Depends(get_service)]


def run_check(service: Service) -> BestexService:
    """BUSINESS: one run at a time. TECH: HTTP 409 before the stream starts if busy."""
    if service.lock.locked():
        raise HTTPException(409, service.words["errors"]["busy"])
    return service


# =============================================================================
# Routes
# =============================================================================

@router.post("/api/bestex/run", response_class=EventSourceResponse)
def run_bestex(service: Annotated[BestexService, Depends(run_check)]) -> Iterator[ServerSentEvent]:
    """BUSINESS: price every slotted loan, streaming each step with its counts.

    TECH: a plain (sync) generator that FastAPI runs on a worker thread. Event
      types: step (9), done (the new status), error (busy, not slotted, no price
      file, or failed).
    """
    yield from service.stream()


@router.get("/api/bestex/status", response_model=BestexStatus)
def bestex_status(service: Service) -> BestexStatus:
    """BUSINESS: "Priced 11:42 AM from the 2026-11-25 file" or "Not run"; stale or not."""
    return service.status()


@router.get("/api/loans/{loan_id}/bestex", response_model=LoanBestex)
def loan_bestex(loan_id: str, service: Service) -> LoanBestex:
    """BUSINESS: one loan's ranked options, winner first, and each part of the price.

    TECH: 400 for a malformed id (LN + 8 digits), 409 if best execution has not
      run, 404 for an id not on this tape.
    """
    if not LOAN_ID_PATTERN.match(loan_id):
        raise HTTPException(400, "A loan ID is LN followed by 8 digits")
    pub = service.published
    if pub is None:
        raise HTTPException(409, "Best Execution has not run on this tape yet")
    out = service.loan(pub, loan_id)
    if out is None:
        raise HTTPException(404, f"No loan {loan_id} on this tape")
    return out
