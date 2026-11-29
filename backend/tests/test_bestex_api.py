"""Tests for the Best Execution routes (app/bestex_api.py) on the seeded tape.

BUSINESS: what a desk relies on once it presses Best Execution:
  - it runs only after Product Slotting, against today's price file, and streams
    nine steps of commentary with real counts;
  - every slotted loan is priced, every other loan is Not priced with slotting's
    reason, and the totals add up;
  - every loan's winner matches an independent reading of the price grid, so the
    result is the best execution and not just a plausible one;
  - the same tape and price file give the same answer twice;
  - a newer price file, or a new slotting run, marks the result stale;
  - one loan's detail lists every option, winner first, each part of its price.
TECH: pytest and FastAPI's TestClient over the seeded tape (tests/agent_fixtures).
  FakeTreasury serves the recorded November 2026 curve and Clock fixes the New York
  day, so no test touches the network and every price is known.
"""

from __future__ import annotations

import time
import tomllib
from collections.abc import Iterator
from datetime import timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import bestex_api, main
from app import loan_tape_gen as gen
from app.bestex import BestexRun
from app.pricing.config import PRICING_PATH
from app.pricing.sources import FilePriceSource
from tests.agent_fixtures import tape_dir  # noqa: F401
from tests.pricing_fixtures import Clock, FakeTreasury, utc
from tests.test_slotting import sse

D = Decimal
PERF = main.API_CONFIG["performance"]
# TECH: a Friday in New York; Current is December 2026 for every SIFMA class.
DAY = utc(2026, 11, 27, 15)


def app_for(folder: Path, clock: Clock | None = None) -> FastAPI:
    """The real app over a tape folder, with the recorded curve and a fixed clock."""
    return main.create_app(folder, price_fetch=FakeTreasury(), price_clock=clock or Clock(DAY))


def run(client: TestClient, path: str = "/api/bestex/run") -> list[tuple[str, dict[str, Any]]]:
    """POST a run and return its events. TECH: asserts HTTP 200."""
    resp = client.post(path)
    assert resp.status_code == 200, resp.text
    return sse(resp.text)


@pytest.fixture(scope="module")
def client(tape_dir: Path) -> Iterator[TestClient]:  # noqa: F811
    """The app over the seeded tape, slotted, then best-executed once by `events`."""
    with TestClient(app_for(tape_dir)) as c:
        run(c, "/api/slotting/run")
        yield c


@pytest.fixture(scope="module")
def events(client: TestClient) -> list[tuple[str, dict[str, Any]]]:
    """The events of one full best execution run on the seeded tape."""
    return run(client)


@pytest.fixture(scope="module")
def totals(events: list[tuple[str, dict[str, Any]]]) -> dict[str, Any]:
    """The done event's totals."""
    kind, data = events[-1]
    assert kind == "done"
    return data["totals"]


def published(client: TestClient) -> bestex_api.Published:
    """TECH: the service's published result (read-only in tests)."""
    pub = client.app.state.bestex.published
    assert pub is not None
    return pub


# =============================================================================
# The run
# =============================================================================

def test_a_run_streams_nine_steps_then_done(events: list[tuple[str, dict[str, Any]]]) -> None:
    """BUSINESS: nine steps, each with a commentary line, then the new status."""
    steps = [d for k, d in events if k == "step"]
    assert [s["kind"] for s in steps] == list(BestexRun.PLAN)
    assert [s["percent"] for s in steps][-1] == 100 and steps[0]["percent"] == 11
    done = events[-1][1]
    assert done["run"] is True and done["stale"] is False and done["illustrative"] is True
    assert done["price_file"]["as_of"] == "2026-11-25" and done["price_file"]["trade_date"] == "2026-11-27"


def test_commentary_carries_the_real_counts(events: list[tuple[str, dict[str, Any]]]) -> None:
    """BUSINESS: the lines a visitor reads are the run's own numbers: the 1,467 loans
      slotting slotted, the price file's date and month, GNMA II at the buy-up only,
      and the multiples in force."""
    lines = [d["line"] for k, d in events if k == "step"]
    assert lines[0] == "Loaded 2,000 loans: 1,467 slotted to price, 533 not slotted and so not priced"
    assert lines[1] == ("Price file as of 2026-11-25 (model, today's Treasury curve): "
                        "Current is Dec 2026 for every product")
    assert "455 GNMA II loans priced at the buy-up coupon only" in lines[2]
    assert lines[5].endswith("UMBS buy-up 4.0x, buy-down 5.0x; GNMA II buy-up 3.5x, no buy-down")
    assert lines[8] == "Best execution ready for 1,467 loans; 533 not priced"


def test_totals_add_up(totals: dict[str, Any]) -> None:
    """BUSINESS: priced + not priced = loans; not priced matches slotting's own
      reasons (312 no agency pool, 85 ARMs, 136 delinquent); every GNMA II loan has
      its buy-down blocked; winners by execution and by side both sum to priced."""
    assert (totals["loans"], totals["priced"], totals["not_priced"]) == (2000, 1467, 533)
    reasons = {k: v["loans"] for k, v in totals["not_priced_by_reason"].items()}
    assert reasons == {"no_agency": 312, "product": 85, "status": 136, "fee": 0, "no_price": 0}
    assert totals["blocked"] == 455
    assert sum(b["loans"] for b in totals["by_execution"].values()) == 1467
    assert sum(b["loans"] for b in totals["by_side"].values()) == 1467
    llb = totals["by_execution"]["LLB"]
    assert sum(t["loans"] for t in llb["tiers"].values()) == llb["loans"]
    assert D(totals["pickup_usd"]) > 0 and D(totals["pickup_bps"]) > 0


def independent_best(grid: dict[str, Any], slot: tuple[Any, ...], multiples: dict[str, Any]) -> Decimal:
    """The best AIP for one slotted loan, worked from the price grid API alone.

    TECH: reads prices and pay-ups from GET /api/prices/grid and the multiples
      straight from pricing.toml with tomllib, not from the engine's own loaders.
    """
    agency, term, down, up, excess, shortfall, stories = slot
    row = next(p for p in grid["products"] if p["agency"] == agency and p["term"] == term)
    price = {D(c["coupon"]): D(c["price"]) for c in row["months"][0]["cells"]}
    payup = {(p["story"], D(c["coupon"])): D(c["payup_32nds"]) for p in grid["payups"]
             if p["product"] == row["name"] for c in p["cells"]}
    m = multiples[agency]
    sides = [(down, excess / 100 * D(str(m["buy_up_multiple"])))]
    if m["buy_down_allowed"]:
        sides.append((up, -shortfall / 100 * D(str(m["buy_down_multiple"]))))
    return max(price[c] + gap + max([D(0)] + [payup[(s, c)] / 32 for s in stories]) for c, gap in sides)


def test_every_winner_matches_an_independent_reading(client: TestClient, events: Any) -> None:
    """BUSINESS: for every one of the 1,467 priced loans, the winner's AIP is the
      highest AIP worked independently from the price grid and the multiples, so
      no loan is left on a worse execution."""
    grid = client.get("/api/prices/grid").json()
    with PRICING_PATH.open("rb") as f:
        multiples = tomllib.load(f)["bestex"]
    rows = client.app.state.store.con.execute(
        "SELECT loan_id, agency, term, down_coupon, up_coupon, excess_bps, shortfall_bps, stories "
        "FROM slots WHERE eligible").fetchall()
    results = published(client).results
    assert len(rows) == 1467
    for loan_id, *slot in rows:
        assert results[loan_id].winner.aip == independent_best(grid, tuple(slot), multiples), loan_id


def test_the_same_tape_and_price_file_give_the_same_answer(client: TestClient, totals: dict[str, Any]) -> None:
    """BUSINESS: run it again on the same inputs: the same totals, and the same
      winner, coupon and AIP for every loan."""
    first = {k: (r.winner.side, r.winner.coupon, r.winner.execution, r.winner.aip)
             for k, r in published(client).results.items() if r.priced}
    again = run(client)[-1][1]["totals"]
    second = {k: (r.winner.side, r.winner.coupon, r.winner.execution, r.winner.aip)
              for k, r in published(client).results.items() if r.priced}
    assert again == totals and second == first


# =============================================================================
# Status and stale results
# =============================================================================

def test_before_slotting_a_run_says_slot_first(tape_dir: Path) -> None:  # noqa: F811
    """BUSINESS: best execution prices slots, so it refuses to run on an unslotted tape."""
    with TestClient(app_for(tape_dir)) as c:
        events = run(c)
        assert events == [("error", {"message": "Run Product Slotting first: Best Execution prices each loan's slots."})]
        assert c.get("/api/bestex/status").json()["run"] is False


def test_a_newer_price_file_or_slotting_run_marks_the_result_stale(tape_dir: Path) -> None:  # noqa: F811
    """BUSINESS: a result belongs to the price file it was priced from. The next New
      York day brings a new trade date (a newer file): stale until the desk runs
      again. A new slotting run makes it stale too."""
    clock = Clock(DAY)
    with TestClient(app_for(tape_dir, clock)) as c:
        run(c, "/api/slotting/run")
        run(c)
        assert c.get("/api/bestex/status").json()["stale"] is False
        clock.now = DAY + timedelta(days=1)
        status = c.get("/api/bestex/status").json()
        assert (status["stale"], status["stale_reason"]) == (True, "price_file")
        assert status["price_file"]["trade_date"] == "2026-11-27"
        run(c)
        assert c.get("/api/bestex/status").json()["price_file"]["trade_date"] == "2026-11-28"
        assert c.get("/api/bestex/status").json()["stale"] is False
        run(c, "/api/slotting/run")
        assert c.get("/api/bestex/status").json()["stale_reason"] == "slotting"


def test_no_price_file_stops_the_run_and_flags_the_result(tape_dir: Path) -> None:  # noqa: F811
    """BUSINESS: with no price file today, a run stops with the reason, the last
      result stays, and it is flagged because nothing can confirm it is current."""
    with TestClient(app_for(tape_dir)) as c:
        run(c, "/api/slotting/run")
        run(c)
        c.app.state.bestex.source = FilePriceSource()
        kind, data = run(c)[-1]
        assert kind == "error" and data["message"].startswith("No price file today:")
        status = c.get("/api/bestex/status").json()
        assert status["run"] is True and status["stale_reason"] == "no_price_file"


def test_one_run_at_a_time(client: TestClient, events: Any) -> None:
    """BUSINESS: two runs cannot overlap: the second is refused with 409."""
    lock = client.app.state.bestex.lock
    lock.acquire()
    try:
        resp = client.post("/api/bestex/run")
        assert resp.status_code == 409 and "already running" in resp.json()["detail"]
    finally:
        lock.release()


# =============================================================================
# One loan's detail
# =============================================================================

def pick(client: TestClient, test: Any) -> str:
    """TECH: the first loan id, in loan_id order, whose result passes `test`."""
    return next(k for k, r in sorted(published(client).results.items()) if test(r))


def test_a_spec_winner_lists_every_option_winner_first(client: TestClient, events: Any) -> None:
    """BUSINESS: the detail ranks every option, winner first; each AIP is the sum of
      its parts; the pickup is the winner over the best TBA option."""
    loan_id = pick(client, lambda r: r.priced and r.winner.execution != "TBA" and r.agency == "UMBS")
    body = client.get(f"/api/loans/{loan_id}/bestex").json()
    opts = body["options"]
    assert body["priced"] and opts[0]["winner"] and not any(o["winner"] for o in opts[1:])
    assert [o["rank"] for o in opts] == list(range(1, len(opts) + 1))
    assert all(D(a["aip"]) >= D(b["aip"]) for a, b in zip(opts, opts[1:]))
    for o in opts:
        assert D(o["aip"]) == D(o["tba_price"]) + D(o["payup_pts"]) + D(o["gap_pts"])
    best_tba = next(o for o in opts if o["execution"] == "TBA")
    assert D(body["pickup_32nds"]) == (D(opts[0]["aip"]) - D(best_tba["aip"])) * 32 > 0
    assert D(opts[0]["vs_winner_32nds"]) == 0 and body["current_month"] == "Dec 2026"
    assert body["price_file"]["label"] == "Illustrative, as of 2026-11-25"


def test_the_worked_loan_in_the_docs(client: TestClient, events: Any) -> None:
    """BUSINESS: docs/domain/best-execution.md works LN10965477 by hand on the
      2026-11-25 file: net 5.700, buy-down 6.0 with LLB $200K wins at 97.500000
      (97-16), over NY 97.421875 and TBA 97.296875; pickup 6.5/32 = $353.10."""
    body = client.get("/api/loans/LN10965477/bestex").json()
    got = [(o["side"], o["coupon"], o["execution"], D(o["aip"])) for o in body["options"]]
    assert got == [("buy_down", "6.0", "LLB_200K", D("97.5")), ("buy_down", "6.0", "NY", D("97.421875")),
                   ("buy_down", "6.0", "TBA", D("97.296875")), ("buy_up", "5.5", "LLB_200K", D("96.628125")),
                   ("buy_up", "5.5", "NY", D("96.6125")), ("buy_up", "5.5", "TBA", D("96.596875"))]
    assert body["options"][0]["aip_32nds"] == "97-16" and body["options"][0]["tba_price_32nds"] == "98-25+"
    assert D(body["pickup_32nds"]) == D("6.5") and body["pickup_usd"] == "353.10"


def test_a_gnma_loan_shows_its_buy_down_as_not_allowed(client: TestClient, events: Any) -> None:
    """BUSINESS: a GNMA II loan's buy-down coupon is listed with Ginnie Mae's reason,
      and no option is priced at it."""
    loan_id = pick(client, lambda r: r.agency == "GNMA II" and r.priced)
    body = client.get(f"/api/loans/{loan_id}/bestex").json()
    assert {o["side"] for o in body["options"]} == {"buy_up"}
    (blocked,) = body["blocked"]
    assert blocked["side"] == "buy_down" and "at least 25 bps" in blocked["text"]


def test_a_delinquent_loan_is_not_priced_with_slottings_reason(client: TestClient, events: Any) -> None:
    """BUSINESS: the same reason, in the same words, as the slotting hover card."""
    loan_id = pick(client, lambda r: r.reason == "status")
    body = client.get(f"/api/loans/{loan_id}/bestex").json()
    assert body["priced"] is False and body["options"] == []
    assert body["not_priced"]["short"] == "Not priced: Delinquent"
    assert body["not_priced"]["text"].startswith("MBA status ")


def test_loan_detail_errors(tape_dir: Path, client: TestClient, events: Any) -> None:  # noqa: F811
    """TECH: 400 for a malformed id, 404 for an id not on the tape, 409 before a run."""
    assert client.get("/api/loans/12345/bestex").status_code == 400
    assert client.get("/api/loans/LN00000000/bestex").status_code == 404
    with TestClient(app_for(tape_dir)) as c:
        assert c.get("/api/loans/LN00000000/bestex").status_code == 409


def test_no_service_is_503() -> None:
    """TECH: an app built without prices has no best execution (main.build_bestex)."""
    app = FastAPI()
    app.include_router(bestex_api.router)
    assert TestClient(app).get("/api/bestex/status").status_code == 503


def test_routes_are_in_the_openapi_spec(client: TestClient) -> None:
    """TECH: the front end's types are generated from the spec (Step 6f will use them)."""
    paths = client.get("/openapi.json").json()["paths"]
    assert {"/api/bestex/run", "/api/bestex/status", "/api/loans/{loan_id}/bestex"} <= set(paths)


# =============================================================================
# Timing
# =============================================================================

@pytest.fixture(scope="module")
def big_client(tmp_path_factory: pytest.TempPathFactory) -> Iterator[TestClient]:
    """The app over a 50,000-loan tape (size from api.toml, fixed seed), slotted.

    TECH: since Step 6g a slotting run also rebuilds Ask the Tape's copy of the tape
      in the background (about 2 s on 50,000 loans); the fixture waits for it, so
      the timing below measures the Best Execution run alone, not a leftover rebuild.
    """
    folder = tmp_path_factory.mktemp("big_bestex_tape")
    gen.write_tape(gen.generate_tape(n=PERF["timing_tape_loans"], seed=7), folder)
    with TestClient(app_for(folder)) as c:
        run(c, "/api/slotting/run")
        c.app.state.ask.tape.wait()
        yield c


def test_a_run_is_fast_on_50k_loans(big_client: TestClient) -> None:
    """BUSINESS: pricing a large seller tape takes moments on the server; the screen
      paces the commentary. Whole run under bestex_run_budget_ms (api.toml)."""
    start = time.perf_counter()
    events = run(big_client)
    elapsed_ms = (time.perf_counter() - start) * 1000
    assert events[-1][0] == "done"
    assert elapsed_ms < PERF["bestex_run_budget_ms"], f"{elapsed_ms:.0f} ms"
