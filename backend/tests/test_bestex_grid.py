"""Tests for Best Execution's three Loan Tape columns (Step 6f, app/bestex.py write_grid).

BUSINESS: what a trader relies on once Best Execution has run:
  - the Loan Tape shows Best Execution, AIP and Pickup ($) beside Slot and Spec
    Stories, by default, for every loan;
  - each cell says the same thing as the loan's ranked options (the worked loan
    LN10965477: "UMBS 30 6.0 · LLB 200K", AIP 97.5, pickup $353.10), and a loan that
    is not priced says why, in slotting's words;
  - the columns sort and filter on the server like any other;
  - a new slotting run clears them (stale until Best Execution runs again), and a
    rerun brings them back;
  - the confirm dialog can say what a run will use: today's price file and the
    multiples.
TECH: pytest and FastAPI's TestClient over the seeded tape, with the recorded
  November 2026 curve and a fixed clock (tests/test_bestex_api.py's helpers).
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app import main
from app.bestex import BESTEX_GRID_COLUMNS
from tests.agent_fixtures import tape_dir  # noqa: F401
from tests.test_bestex_api import app_for, run

WORKED = "LN10965477"


def columns(client: TestClient) -> dict[str, dict[str, Any]]:
    """TECH: GET /api/loans/columns by name."""
    return {c["name"]: c for c in client.get("/api/loans/columns").json()}


def rows(client: TestClient, **params: Any) -> dict[str, Any]:
    """TECH: one page of /api/loans; a filter dict is sent as JSON."""
    if "filter" in params:
        params["filter"] = json.dumps(params["filter"])
    resp = client.get("/api/loans", params=params)
    assert resp.status_code == 200, resp.text
    return resp.json()


def one(client: TestClient, loan_id: str) -> dict[str, Any]:
    """TECH: one loan's grid row."""
    page = rows(client, filter={"loan_id": {"filterType": "text", "type": "equals", "filter": loan_id}})
    assert page["total"] == 1
    return page["rows"][0]


@pytest.fixture(scope="module")
def client(tape_dir: Path) -> Iterator[TestClient]:  # noqa: F811
    """The app over the seeded tape, slotted, then best-executed once."""
    with TestClient(app_for(tape_dir)) as c:
        run(c, "/api/slotting/run")
        run(c)
        yield c


def test_the_three_columns_show_by_default_after_a_run(client: TestClient) -> None:
    """BUSINESS: after a run the Loan Tape opens with Best Execution, AIP and Pickup ($),
      after Slot and Spec Stories, with their headers and header terms' labels."""
    cols = columns(client)
    names = list(cols)
    assert names[-5:] == ["slot", "spec_stories", "best_execution", "bestex_aip", "bestex_pickup_usd"]
    assert [cols[n]["label"] for n in BESTEX_GRID_COLUMNS] == ["Best Execution", "AIP", "Pickup ($)"]
    assert all(cols[n]["default_visible"] for n in BESTEX_GRID_COLUMNS)
    assert (cols["best_execution"]["kind"], cols["bestex_aip"]["kind"], cols["bestex_pickup_usd"]["kind"]) == (
        "text", "number", "number")


def test_the_worked_loan_reads_the_same_as_its_options(client: TestClient) -> None:
    """BUSINESS: the grid and the hover card say the same thing: LN10965477 goes into
      UMBS 30 at the 6.0 buy-down coupon in the LLB $200K pool, AIP 97.5 (97-16),
      pickup $353.10 (docs/domain/best-execution.md)."""
    row = one(client, WORKED)
    assert row["best_execution"] == "UMBS 30 6.0 · LLB 200K"
    assert row["bestex_aip"] == 97.5 and row["bestex_pickup_usd"] == 353.10


def test_a_loan_that_is_not_priced_says_why(client: TestClient) -> None:
    """BUSINESS: a delinquent loan reads "Not priced: Delinquent", slotting's own word,
      with no AIP or pickup; every loan on the tape has a Best Execution cell."""
    page = rows(client, filter={"dq_status": {"filterType": "text", "type": "equals", "filter": "30"}}, limit=1)
    row = page["rows"][0]
    assert row["best_execution"] == "Not priced: Delinquent"
    assert row["bestex_aip"] is None and row["bestex_pickup_usd"] is None
    con = client.app.state.store.con
    assert con.execute("SELECT COUNT(*), COUNT(best_execution) FROM loans_slotted").fetchone() == (2000, 2000)


def test_gnma_winners_are_always_at_the_buy_up_coupon(client: TestClient) -> None:
    """BUSINESS: a GNMA II loan's cell names its buy-up coupon (no buy-down allowed)."""
    con = client.app.state.store.con
    bad = con.execute("SELECT COUNT(*) FROM loans_slotted v JOIN slots s USING (loan_id) "
                      "WHERE s.agency = 'GNMA II' AND s.eligible "
                      "AND v.best_execution NOT LIKE '% ' || CAST(s.down_coupon AS VARCHAR) || ' · %'").fetchone()[0]
    assert bad == 0


def test_the_columns_sort_and_filter_on_the_server(client: TestClient) -> None:
    """BUSINESS: a trader sorts by the largest pickup, or filters to the LLB winners,
      across the whole tape, not just the rows on screen."""
    top = rows(client, sort="bestex_pickup_usd:desc", limit=3)["rows"]
    pickups = [r["bestex_pickup_usd"] for r in top]
    assert pickups == sorted(pickups, reverse=True) and pickups[0] > 0
    llb = rows(client, filter={"best_execution": {"filterType": "text", "type": "contains", "filter": "LLB"}})
    totals = client.get("/api/bestex/status").json()["totals"]
    assert llb["total"] == totals["by_execution"]["LLB"]["loans"]
    tba = rows(client, filter={"best_execution": {"filterType": "text", "type": "contains", "filter": "· TBA"}})
    assert tba["total"] == totals["by_execution"]["TBA"]["loans"]


def test_status_says_what_a_run_will_use(client: TestClient) -> None:
    """BUSINESS: the confirm dialog shows today's price file, its Current month and
      the multiples in force, before and after a run."""
    status = client.get("/api/bestex/status").json()
    assert status["today"]["label"] == "Illustrative, as of 2026-11-25"
    assert status["today"]["current"] == "Dec 2026 for every product"
    assert status["multiples"] == [{"agency": "UMBS", "buy_up": "4.0", "buy_down": "5.0"},
                                   {"agency": "GNMA II", "buy_up": "3.5", "buy_down": None}]


def test_a_new_slotting_run_clears_the_columns_until_best_execution_runs_again(tape_dir: Path) -> None:  # noqa: F811
    """BUSINESS: prices belong to the slotting they came from. A new slotting run
      removes the three columns and marks the result stale; running Best Execution
      again brings them back, fresh."""
    with TestClient(app_for(tape_dir)) as c:
        assert not set(BESTEX_GRID_COLUMNS) & set(columns(c))
        run(c, "/api/slotting/run")
        run(c)
        assert set(BESTEX_GRID_COLUMNS) <= set(columns(c))
        run(c, "/api/slotting/run")
        assert not set(BESTEX_GRID_COLUMNS) & set(columns(c))
        assert c.get("/api/bestex/status").json()["stale_reason"] == "slotting"
        assert "best_execution" not in one(c, WORKED)
        run(c)
        assert set(BESTEX_GRID_COLUMNS) <= set(columns(c))
        assert c.get("/api/bestex/status").json()["stale"] is False
        assert one(c, WORKED)["best_execution"] == "UMBS 30 6.0 · LLB 200K"


def test_a_result_from_an_older_slotting_leaves_the_grid_alone(client: TestClient) -> None:
    """BUSINESS: if slotting ran again while Best Execution was pricing, the result is
      kept (it reads as stale) but the Loan Tape never shows it.
    TECH: publish with a slotting time that is not the current one."""
    service = client.app.state.bestex
    pub, calls = service.published, []
    service.on_publish = lambda: calls.append(1)
    try:
        before = one(client, WORKED)["best_execution"]
        service.publish({}, pub.totals, pub.book, slotting_run_at=None)
        assert calls == [] and one(client, WORKED)["best_execution"] == before
    finally:
        service.published = pub
        service.on_publish = client.app.state.store.show_bestex


def test_labels_come_from_content() -> None:
    """BUSINESS: the headers are visitor words, kept in content/bestex.json with the
      slotting labels' pattern; loan-columns.json stays the tape's own fields."""
    labels = main.all_labels()
    assert {n: labels[n] for n in BESTEX_GRID_COLUMNS} == {
        "best_execution": "Best Execution", "bestex_aip": "AIP", "bestex_pickup_usd": "Pickup ($)"}
