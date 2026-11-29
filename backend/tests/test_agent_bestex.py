"""Tests for Ask the Tape's Best Execution stage (Step 6g).

BUSINESS: what a visitor relies on when asking the agent about best execution:
  - before Best Execution has run (or after a new slotting run clears it) the agent
    knows it has not run, is told so in its prompt, and is not offered its tools;
  - once it has run, the agent's copy carries the same result as the Loan Tape, loan
    for loan, and its totals add up to the headline pickup;
  - bestex_summary names the price file and says when the result is stale;
  - explain_bestex gives the same ranked options as the hover card;
  - the stage follows the desk in the running app: known after a run, dropped by a
    new slotting run, back after the next run.
TECH: pytest. The desk (slotted and priced on the recorded November 2026 curve) is
  agent_fixtures.bestex_desk; full-app tests use main.create_app with FakeTreasury
  and a fixed clock (test_bestex_api.app_for).
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app import main
from app.agent import stages as st
from app.agent.providers.base import ToolCall
from app.agent.service import AskService
from app.agent.tape_db import AgentTape
from app.agent.tools import BESTEX_TOOLS
from app.bestex import AGENT_COLUMNS, add_agent_columns
from tests.agent_fixtures import bestex_desk, loan_store, make_service, tape_dir  # noqa: F401
from tests.pricing_fixtures import Clock, FakeTreasury, utc
from tests.test_bestex_api import DAY, app_for, run

WORKED = "LN10965477"


def priced_service(make_service: Callable[..., AskService], bestex: Any) -> AskService:  # noqa: F811
    """TECH: an agent that knows slotting and Best Execution, on the desk's result."""
    service = make_service(stages=True, bestex=bestex)
    service.tape.add_stage("slotting")
    service.tape.add_stage("bestex")
    return service


def call(service: AskService, name: str, **args: str) -> Any:
    """TECH: run one tool call the way the orchestrator does."""
    return service.tools.run(ToolCall("t1", name, dict(args)))


def stages_of(client: TestClient) -> dict[str, str]:
    """TECH: the scope strip's stage states from GET /api/ask/status."""
    return {s["id"]: s["state"] for s in client.get("/api/ask/status").json()["stages"]}


# =============================================================================
# The agent's copy holds the same result as the Loan Tape
# =============================================================================

def test_every_loan_on_the_copy_matches_the_result(make_service: Any, bestex_desk: Any) -> None:  # noqa: F811
    """BUSINESS: for every one of the 2,000 loans, the agent's columns say what the
      engine decided: priced or not, the winner's execution, family, side, coupon and
      AIP, and the pickup in dollars; so an answer from SQL is the Loan Tape's answer."""
    _, _, bestex = bestex_desk
    service = priced_service(make_service, bestex)
    rows = service.tools.con.execute(
        "SELECT loan_id, bestex_priced, bestex_execution, bestex_family, bestex_side, "
        "CAST(bestex_coupon AS VARCHAR), CAST(bestex_aip AS VARCHAR), CAST(bestex_pickup_usd AS VARCHAR) "
        "FROM loans").fetchall()
    results = bestex.current().results
    assert len(rows) == len(results) == 2000
    for loan_id, priced, execution, family, side, coupon, aip, pickup in rows:
        r = results[loan_id]
        assert priced == r.priced, loan_id
        if not r.priced:
            assert (execution, aip, pickup) == (None, None, None)
            continue
        w = r.winner
        assert (execution, family, side) == (w.execution, w.family, w.side), loan_id
        assert Decimal(coupon) == w.coupon and Decimal(aip) == w.aip, loan_id
        # BUSINESS: cents rounded half up, as on the Loan Tape ($735.625 -> $735.63).
        assert Decimal(pickup) == r.pickup_usd.quantize(Decimal("0.01"), ROUND_HALF_UP), loan_id


def test_the_column_adds_up_to_the_headline_pickup(make_service: Any, bestex_desk: Any) -> None:  # noqa: F811
    """BUSINESS: one pickup, however it is added up: the sum of the agent's column, the
      sum of the Loan Tape's Pickup ($) column and the run's headline are the same to
      the cent (Step 6g: the headline is the sum of each loan's cents)."""
    store, _, bestex = bestex_desk
    service = priced_service(make_service, bestex)
    agent_sum = service.tools.con.execute("SELECT SUM(bestex_pickup_usd) FROM loans").fetchone()[0]
    grid_sum = store.con.execute("SELECT SUM(bestex_pickup_usd) FROM loans_slotted").fetchone()[0]
    assert agent_sum == grid_sum == bestex.current().totals["pickup_usd"]


def test_every_bestex_column_has_a_label(loan_store: main.LoanStore) -> None:  # noqa: F811
    """BUSINESS: list_columns gives the model a readable label for every column."""
    labels = main.agent_labels({}, loan_store.slotting, {**main.load_slotting_words()})
    assert set(AGENT_COLUMNS) <= set(labels)
    assert labels["bestex_side"] == "Winning coupon side: buy_up or buy_down"


def test_a_clashing_column_stops_the_copy(bestex_desk: Any) -> None:  # noqa: F811
    """TECH: a Best Execution column that already exists on the copy is a wiring error."""
    import duckdb
    con = duckdb.connect()
    con.execute("CREATE TABLE loans AS SELECT 'LN00000001' AS loan_id, 1 AS bestex_aip")
    with pytest.raises(ValueError, match="clash"):
        add_agent_columns(con, bestex_desk[2].agent_frame())


# =============================================================================
# The prompt and the tools follow the stage
# =============================================================================

def test_prompt_and_tools_follow_the_stage(make_service: Any, bestex_desk: Any) -> None:  # noqa: F811
    """BUSINESS: after slotting alone the agent is told Best Execution has not run and
      gets none of its tools; once it has run it gets the Best Execution section and
      both tools. With no Best Execution on the server, the tools never appear."""
    slotted = st.system_prompt(frozenset({"tape", "slotting"}))
    priced = st.system_prompt(frozenset({"tape", "slotting", "bestex"}))
    assert st.read_prompt("bestex.pending.md") in slotted and st.read_prompt("bestex.md") not in slotted
    assert st.read_prompt("bestex.md") in priced and st.read_prompt("bestex.pending.md") not in priced
    # BUSINESS: Best Execution is no longer "not built"; the Price Grid stays out of
    #   the agent's reach, and it says so and points to the screen.
    planned = st.read_prompt("planned.md")
    assert "best execution" not in planned.lower() and "Price Grid screen" in planned
    service = make_service(stages=True, bestex=bestex_desk[2])
    service.tape.add_stage("slotting")
    assert not set(BESTEX_TOOLS) & {t.name for t in service.tools.specs()}
    service.tape.add_stage("bestex")
    assert set(BESTEX_TOOLS) <= {t.name for t in service.tools.specs()}
    bare = make_service(stages=True)
    assert not set(BESTEX_TOOLS) & {t.name for t in bare.tools.specs(frozenset({"tape", "slotting", "bestex"}))}


def test_bestex_tools_before_a_run_are_honest_misses(make_service: Any, bestex_desk: Any) -> None:  # noqa: F811
    """BUSINESS: asked for a Best Execution tool before the desk has run it, the agent
      gets "not available yet", which is not a guardrail failure."""
    service = make_service(stages=True, bestex=bestex_desk[2])
    service.tape.add_stage("slotting")
    out = call(service, "bestex_summary")
    assert out.result.is_error and "not available yet" in out.result.content and not out.rejected


# =============================================================================
# bestex_summary and explain_bestex
# =============================================================================

def test_bestex_summary_names_the_price_file_and_the_totals(make_service: Any, bestex_desk: Any) -> None:  # noqa: F811
    """BUSINESS: the summary starts with the price file it was priced from, says it is
      current, and gives the totals the Loan Tape's panel shows."""
    _, _, bestex = bestex_desk
    out = call(priced_service(make_service, bestex), "bestex_summary")
    text, t = out.result.content, bestex.current().totals
    assert not out.result.is_error
    assert text.startswith("Priced from the price file Illustrative, as of 2026-11-25, Current Dec 2026 for every product")
    assert "The result is current" in text
    assert f"{t['priced']:,}".replace(",", "") in text and "(4.71 bps of priced UPB)" in text
    assert out.result.data["pickup_usd"] == str(t["pickup_usd"])
    assert "Winners TBA: 1179 loans" in text and "Not priced, by reason: no_agency 312, product 85, status 136" in text


def test_explain_bestex_ranks_the_worked_loans_options(make_service: Any, bestex_desk: Any) -> None:  # noqa: F811
    """BUSINESS: the agent explains LN10965477 from the same card as the hover: the
      buy-down 6.0 LLB 200K option first at 97-16, the pickup 6.5/32 ($353.10)."""
    out = call(priced_service(make_service, bestex_desk[2]), "explain_bestex", loan_id=WORKED.lower())
    lines = out.result.content.splitlines()
    assert lines[0] == f"{WORKED}: UMBS 30 6.0 · LLB 200K"
    assert lines[2].startswith("#1 Buy-down 6.0 LLB 200K: TBA 98-25+, pay-up 6.5/32, coupon gap -1.500 pts, AIP 97-16")
    assert lines[-1] == "Pickup over the best TBA option: 6.500000/32, $353.10."
    assert out.result.data["best_execution"] == "UMBS 30 6.0 · LLB 200K" and out.event["loan_id"] == WORKED


def test_explain_bestex_on_a_gnma_and_a_delinquent_loan(make_service: Any, bestex_desk: Any) -> None:  # noqa: F811
    """BUSINESS: a GNMA II loan's buy-down coupon comes with Ginnie Mae's reason; a
      delinquent loan says why it is not priced, in slotting's words."""
    service = priced_service(make_service, bestex_desk[2])
    results = bestex_desk[2].current().results
    gnma = next(k for k, r in sorted(results.items()) if r.agency == "GNMA II" and r.priced)
    dq = next(k for k, r in sorted(results.items()) if r.reason == "status")
    assert "at least 25 bps above its pool coupon" in call(service, "explain_bestex", loan_id=gnma).result.content
    text = call(service, "explain_bestex", loan_id=dq).result.content
    assert "Not priced: Delinquent" in text and "Agency pools take current loans only" in text


@pytest.mark.parametrize("loan_id, rejected, message", [
    ("12345", True, "LN followed by 8 digits"),
    ("LN00000000", False, "No loan LN00000000"),
])
def test_explain_bestex_refuses_a_bad_or_unknown_id(make_service: Any, bestex_desk: Any,  # noqa: F811
                                                    loan_id: str, rejected: bool, message: str) -> None:
    """TECH: a malformed id is a guardrail failure; an id not on the tape is an honest miss."""
    out = call(priced_service(make_service, bestex_desk[2]), "explain_bestex", loan_id=loan_id)
    assert out.result.is_error and message in out.result.content and out.rejected is rejected


def test_a_stale_result_says_so(tape_dir: Path) -> None:  # noqa: F811
    """BUSINESS: the next New York day brings a newer price file: the agent still
      answers from the last run, and the summary and the card both say it is stale."""
    clock = Clock(DAY)
    with TestClient(app_for(tape_dir, clock)) as c:
        run(c, "/api/slotting/run")
        run(c)
        c.app.state.ask.tape.wait()
        clock.now = DAY + timedelta(days=1)
        tools = c.app.state.ask.tools
        summary = tools.run(ToolCall("t1", "bestex_summary", {})).result.content
        assert "The result is STALE: today's price file is newer" in summary
        card = tools.run(ToolCall("t2", "explain_bestex", {"loan_id": WORKED})).result.content
        assert "This result is STALE" in card


# =============================================================================
# The stage follows the desk in the running app
# =============================================================================

def test_the_stage_follows_the_desk(tape_dir: Path) -> None:  # noqa: F811
    """BUSINESS: the scope strip and the agent's copy follow the desk: Best Execution
      is known after it runs, dropped (not run) by a new slotting run, and known again
      after the next run, always with the result the Loan Tape shows."""
    with TestClient(app_for(tape_dir)) as c:
        tape = c.app.state.ask.tape
        run(c, "/api/slotting/run")
        tape.wait()
        assert stages_of(c)["bestex"] == "not_run"
        run(c)
        tape.wait()
        assert stages_of(c)["bestex"] == "known" and "bestex_aip" in c.app.state.ask.tools.columns
        run(c, "/api/slotting/run")
        tape.wait()
        after = stages_of(c)
        assert (after["slotting"], after["bestex"]) == ("known", "not_run")
        assert "bestex_aip" not in c.app.state.ask.tools.columns
        run(c)
        tape.wait()
        assert stages_of(c)["bestex"] == "known"
        worked = c.app.state.ask.tools.con.execute(
            "SELECT best_execution FROM loans WHERE loan_id = ?", [WORKED]).fetchone()[0]
        assert worked == "UMBS 30 6.0 · LLB 200K"


def test_sync_reads_the_stages_when_it_builds(tape_dir: Path) -> None:  # noqa: F811
    """TECH: sync() rebuilds to whatever `desired` says at build time, so a stage can be
      dropped as well as added; without `desired` it keeps the stages it has."""
    tape = AgentTape(tape_dir / main.TAPE_FILE, {})
    try:
        tape.sync()
        assert tape.stages == frozenset({"tape"})
        want = {"stages": frozenset({"tape", "slotting"})}
        tape.desired = lambda: want["stages"]
        tape.sync()
        assert tape.stages == frozenset({"tape", "slotting"})
        want["stages"] = frozenset({"tape"})
        tape.sync_async().join()
        assert tape.stages == frozenset({"tape"})
    finally:
        tape.close()


def test_the_eval_desk_prices_from_the_recorded_curve() -> None:
    """BUSINESS: the live eval asks the Best Execution questions on a fixed price file
      (2026-11-25, Current Dec 2026), so its true answers never move with the market.
    TECH: scripts/eval_agent.py's fetch and clock, without the network."""
    from scripts import eval_agent
    from tests.pricing_fixtures import slotting_rules
    service = main.build_pricing(slotting_rules(), main.load_slotting_words(), eval_agent.recorded_fetch,
                                 eval_agent.EVAL_CLOCK)
    assert service is not None
    pf = service.source.price_file()
    assert (pf.as_of.isoformat(), pf.trade_date.isoformat()) == ("2026-11-25", "2026-11-27")


def test_fake_treasury_and_the_eval_fetch_agree() -> None:
    """TECH: the eval's recorded fetch serves the same November curve FakeTreasury does."""
    from scripts import eval_agent
    url = "https://example.test/?data=daily_treasury_yield_curve&field_tdr_date_value_month=202611"
    assert eval_agent.recorded_fetch(url) == FakeTreasury()(url)
    assert eval_agent.EVAL_CLOCK() == utc(2026, 11, 27, 15)
