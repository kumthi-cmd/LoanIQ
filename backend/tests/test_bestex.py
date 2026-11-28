"""Tests for the best execution engine (app/bestex.py) and its multiples (pricing.toml [bestex]).

BUSINESS: what a desk relies on when it picks how to sell each loan:
  - every option is {buy-up, buy-down coupon} x {TBA, each story the loan fits},
    priced AIP = TBA price + pay-up + excess x buy-up multiple (or - shortfall x
    buy-down multiple), and the highest AIP wins;
  - TBA wins on discount coupons, where spec stories earn nothing;
  - a deeper LLB tier beats New York on a premium coupon, and pay-ups never stack;
  - the buy-down coupon wins only when its higher TBA price pays for the shortfall;
  - ties go to TBA, then the lower coupon;
  - GNMA II never buys down (Ginnie Mae MBS Guide, ch. 24: note rate at least
    25 bps over the pool coupon);
  - a loan slotting did not slot is Not priced, with slotting's reason;
  - pickup over the best TBA option is exact, in 32nds and dollars;
  - a bad multiple stops the app.
TECH: pytest. The loans are hand-made SlotRows and the prices a hand-built
  PriceFile with round numbers, so every expected AIP below is worked by hand in
  its comment. Config errors are tested on a changed copy of pricing.toml.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest

from app import bestex as bx
from app.pricing.config import PRICING_PATH
from app.pricing.model import PayupRow, PriceCell, PriceFile, ProductPrices
from app.pricing.settlement import roll_for
from tests.pricing_fixtures import pricing_config, slotting_rules

D = Decimal
CFG = pricing_config()
EX = CFG.executions
REPO = Path(__file__).resolve().parents[2]
SOURCES = (REPO / "docs" / "public-sources.md").read_text(encoding="utf-8")
FAMILIES = {"LLB_85K": "LLB", "LLB_110K": "LLB", "NY": "NY", "LOW_FICO": "LOW_FICO"}


# =============================================================================
# Helpers: a hand-built price file and hand-made loans
# =============================================================================

def product(name: str) -> ProductPrices:
    """TECH: a product row placeholder; cells are filled in by hand_file."""
    cfg = next(p for p in CFG.products if p.name == name)
    roll = roll_for(CFG.calendar, cfg.sifma_class, date(2026, 11, 27))
    return ProductPrices(cfg, D("4.85"), D("6.2"), {}, roll, D("4.0"))


def hand_file(prices: dict[str, dict[str, str]], payups: dict[tuple[str, str], dict[str, str]] | None = None,
              model_only: frozenset[tuple[str, str]] = frozenset()) -> PriceFile:
    """A price file with only the given cells: {product: {coupon: price}} in points,
    {(product, story): {coupon: pay-up 32nds}} (a missing coupon is 0).

    TECH: pay-up rows are listed in FAMILIES order, the tie-break order.
    """
    coupons = tuple(sorted({D(c) for cells in prices.values() for c in cells}))
    rows = []
    for name, cells in prices.items():
        base = product(name)
        current = tuple(PriceCell(D(c), D(p), (name, c) in model_only, D(0)) for c, p in cells.items())
        rows.append(ProductPrices(base.product, base.anchor_yield, base.current_coupon,
                                  {"Current": current}, base.roll, base.financing_rate))
    payup_rows = []
    for story in FAMILIES:
        for (prod, s), cells in (payups or {}).items():
            if s == story:
                payup_rows.append(PayupRow(prod, s, FAMILIES[s], D(max(cells.values(), default="0")),
                                           tuple(D(cells.get(str(c), "0")) for c in coupons)))
    return PriceFile(date(2026, 11, 25), date(2026, 11, 27), "live", None, "model", ("Current",),
                     coupons, tuple(rows), tuple(payup_rows))


def loan(down: str, up: str, excess: str, shortfall: str, stories: tuple[str, ...] = (),
         agency: str = "UMBS", term: str = "30Y", upb: str = "200000.00") -> bx.SlotRow:
    """A slotted loan: buy-up / buy-down coupons (percent), excess / shortfall (bps)."""
    return bx.SlotRow("LN00000001", True, None, agency, term, D(down), D(up), D(excess), D(shortfall),
                      stories, D(upb))


def best(slot: bx.SlotRow, pf: PriceFile) -> bx.LoanResult:
    """TECH: price one loan with the real multiples (UMBS 4.0 / 5.0, GNMA II 3.5)."""
    return bx.price_loan(slot, bx.PriceBook.from_file(pf), EX)


def picked(r: bx.LoanResult) -> tuple[str, str, str]:
    """TECH: (side, coupon, execution) of the winner, for short asserts."""
    return r.winner.side, str(r.winner.coupon), r.winner.execution


# =============================================================================
# The multiples in pricing.toml
# =============================================================================

def test_multiples_are_the_agreed_illustrative_values() -> None:
    """BUSINESS: UMBS buys up at 4.0 and down at 5.0 points per 1% of coupon; GNMA II
      buys up at 3.5 and never down. Buy-down costs more than buy-up earns."""
    assert (EX["UMBS"].buy_up_multiple, EX["UMBS"].buy_down_multiple) == (D("4.0"), D("5.0"))
    assert (EX["GNMA II"].buy_up_multiple, EX["GNMA II"].buy_down_multiple) == (D("3.5"), None)
    assert EX["UMBS"].buy_down_allowed and not EX["GNMA II"].buy_down_allowed


@pytest.mark.parametrize("old, new, message", [
    ("buy_down_multiple = 5.0", "buy_down_multiple = 4.0", "above buy_up_multiple"),
    ("buy_down_multiple = 5.0", "buy_down_multiple = 3.0", "above buy_up_multiple"),
    ('buy_up_multiple = 3.5\nbuy_down_allowed = false',
     'buy_up_multiple = 3.5\nbuy_down_allowed = false\nbuy_down_multiple = 4.5', "keys must be exactly"),
    ("buy_down_allowed = true\nbuy_down_multiple = 5.0", "buy_down_allowed = true", "keys must be exactly"),
    ("buy_down_allowed = false", "buy_down_allowed = 0", "true or false"),
    ("buy_up_multiple = 4.0", "buy_up_multiple = 0", "above 0"),
    ("buy_up_multiple = 4.0", "buy_up_multiple = 4.0\nbuy_up_multple = 4.0", "keys must be exactly"),
    ('[bestex."GNMA II"]\nbuy_up_multiple = 3.5\nbuy_down_allowed = false\n', "", "one table per agency"),
    ('[bestex."GNMA II"]', '[bestex.FHLMC]\nbuy_up_multiple = 1.0\nbuy_down_allowed = false\n\n[bestex."GNMA II"]',
     "one table per agency"),
])
def test_a_bad_multiple_stops_the_app(tmp_path: Path, old: str, new: str, message: str) -> None:
    """BUSINESS: a buy-down cheaper than a buy-up, a GNMA II buy-down multiple no one
      uses, a missing or unknown agency, or a typo stops the app instead of
      mispricing every loan."""
    text = PRICING_PATH.read_text(encoding="utf-8")
    assert old in text
    path = tmp_path / "pricing.toml"
    path.write_text(text.replace(old, new, 1), encoding="utf-8")
    with pytest.raises(ValueError, match=message):
        pricing_config(path)


def test_multiples_are_flagged_and_the_gnma_rule_is_sourced() -> None:
    """BUSINESS: every rule traces to a public source or is flagged as having none:
      the multiples have none; GNMA II's no-buy-down rule comes from the Ginnie Mae
      MBS Guide's 25 bps minimum note-rate spread, already a recorded source."""
    recorded, flagged = SOURCES.split("## Rules without a recorded source", 1)
    assert "buy_up_multiple" in flagged and "buy_down_multiple" in flagged
    ginnie = next(line for line in recorded.splitlines() if "Ginnie Mae MBS Guide" in line)
    assert "25" in ginnie and "best execution" in ginnie.lower()


# =============================================================================
# Hand-worked loans
# =============================================================================

def test_tba_wins_at_a_discount_coupon() -> None:
    """BUSINESS: on discount coupons a spec story earns no pay-up, so NY ties TBA and
      the tie goes to TBA. Net 5.625 on UMBS 30: buy-up 5.5 (+12.5 bps), buy-down
      6.0 (-37.5 bps); both coupons below the 6.2 current coupon.
        buy-up   95-00 + 0.125 x 4.0 = 95.500
        buy-down 97-00 - 0.375 x 5.0 = 95.125
      The buy-up wins, as TBA, with no pickup."""
    pf = hand_file({"UMBS 30": {"5.5": "95.0", "6.0": "97.0"}}, {("UMBS 30", "NY"): {}})
    r = best(loan("5.5", "6.0", "12.50", "37.50", ("NY",)), pf)
    assert picked(r) == ("buy_up", "5.5", "TBA")
    assert r.winner.aip == D("95.500") and r.pickup_pts == 0 and r.pickup_usd == 0
    assert [o.execution for o in r.options] == ["TBA", "NY", "TBA", "NY"]


def test_llb_beats_ny_at_a_premium_and_pay_ups_never_stack() -> None:
    """BUSINESS: at a premium coupon the full pay-ups apply. The loan fits LLB 85K
      (64/32), LLB 110K (48/32) and NY (12/32); it goes into ONE pool, so the best
      single story wins and nothing adds up. Net 7.125: buy-up 7.0, buy-down 7.5.
        buy-up LLB 85K   103-00 + 2.000 + 0.125 x 4.0 = 105.500   winner
        buy-up LLB 110K  103-00 + 1.500 + 0.500       = 105.000
        buy-up NY        103-00 + 0.375 + 0.500       = 103.875
        buy-up TBA       103-00 + 0.500               = 103.500   best TBA
        buy-down LLB 85K 104-00 + 2.000 - 0.375 x 5.0 = 104.125
      Pickup = 105.500 - 103.500 = 2 points = 64/32 = $4,000 on $200,000."""
    full = {"7.0": "64", "7.5": "64"}
    pf = hand_file({"UMBS 30": {"7.0": "103.0", "7.5": "104.0"}},
                   {("UMBS 30", "LLB_85K"): full, ("UMBS 30", "LLB_110K"): {"7.0": "48", "7.5": "48"},
                    ("UMBS 30", "NY"): {"7.0": "12", "7.5": "12"}})
    r = best(loan("7.0", "7.5", "12.50", "37.50", ("LLB_85K", "LLB_110K", "NY")), pf)
    assert picked(r) == ("buy_up", "7.0", "LLB_85K")
    assert [o.aip for o in r.options[:4]] == [D("105.5"), D("105.0"), D("104.125"), D("103.875")]
    # BUSINESS: no stacking: the winner carries one pay-up, never 64 + 48 + 12.
    assert r.winner.aip == D("103.0") + D(64) / 32 + D("0.5")
    assert r.best_tba.aip == D("103.500") and r.pickup_pts * 32 == 64 and r.pickup_usd == D("4000")
    assert len(r.options) == 8  # 2 coupons x (TBA + 3 stories)


def test_buy_down_wins_when_its_higher_price_pays_for_the_shortfall() -> None:
    """BUSINESS: deep in the discount the price climbs 6 points per 1% of coupon, so
      half a point of coupon is worth 3 points, more than the shortfall costs.
        buy-up   92-00 + 0.125 x 4.0 = 92.500
        buy-down 95-00 - 0.375 x 5.0 = 93.125   winner
      Both options are TBA, so the winner IS the best TBA option: pickup 0."""
    r = best(loan("5.0", "5.5", "12.50", "37.50"), hand_file({"UMBS 30": {"5.0": "92.0", "5.5": "95.0"}}))
    assert picked(r) == ("buy_down", "5.5", "TBA")
    assert r.winner.aip == D("93.125") and r.options[1].aip == D("92.500") and r.pickup_pts == 0


def test_buy_up_wins_when_the_price_curve_flattens() -> None:
    """BUSINESS: at a premium the price curve flattens toward its cap, so the next
      coupon adds less than the shortfall costs.
        buy-up   102-00 + 0.125 x 4.0 = 102.500   winner
        buy-down 103-00 - 0.375 x 5.0 = 101.125"""
    r = best(loan("6.5", "7.0", "12.50", "37.50"), hand_file({"UMBS 30": {"6.5": "102.0", "7.0": "103.0"}}))
    assert picked(r) == ("buy_up", "6.5", "TBA") and r.options[1].aip == D("101.125")


def test_a_tie_between_coupons_goes_to_the_lower_coupon() -> None:
    """BUSINESS: equal AIPs at both coupons: the desk keeps the lower coupon.
        buy-up   95-00    + 0.125 x 4.0 = 95.500
        buy-down 97-12    - 0.375 x 5.0 = 95.500   (97.375 = 97-12)"""
    r = best(loan("5.5", "6.0", "12.50", "37.50"), hand_file({"UMBS 30": {"5.5": "95.0", "6.0": "97.375"}}))
    assert r.options[0].aip == r.options[1].aip == D("95.500")
    assert picked(r) == ("buy_up", "5.5", "TBA")


def test_a_tie_between_tba_and_a_story_goes_to_tba() -> None:
    """BUSINESS: a story worth 0 (a discount coupon) never beats TBA: TBA is the more
      liquid trade. Same AIP, TBA listed first, at both coupons."""
    pf = hand_file({"UMBS 30": {"5.5": "95.0", "6.0": "99.0"}}, {("UMBS 30", "LOW_FICO"): {}})
    r = best(loan("5.5", "6.0", "12.50", "37.50", ("LOW_FICO",)), pf)
    assert [(o.side, o.execution) for o in r.options] == [
        ("buy_down", "TBA"), ("buy_down", "LOW_FICO"), ("buy_up", "TBA"), ("buy_up", "LOW_FICO")]


def test_on_a_coupon_exactly_the_buy_up_has_no_excess() -> None:
    """BUSINESS: net 6.000 on a 0.5 ladder: buy-up 6.0 with 0 excess, buy-down 6.5
      a full 50 bps short (-2.5 points). 101-00 + 0 vs 102-16 - 2.5 = 100.000."""
    r = best(loan("6.0", "6.5", "0.00", "50.00"), hand_file({"UMBS 30": {"6.0": "101.0", "6.5": "102.5"}}))
    assert picked(r) == ("buy_up", "6.0", "TBA") and r.winner.gap.points == 0
    assert r.options[1].aip == D("100.000")


def test_gnma_ii_is_priced_at_the_buy_up_coupon_only() -> None:
    """BUSINESS: a Ginnie Mae II note rate must stay at least 25 bps over the pool
      coupon, so the buy-down coupon is listed as not allowed and never priced,
      however good its price. 6.375 - 19 - 6 bps = net 6.125: buy-up 6.0 at 3.5.
        buy-up 100-00 + 0.125 x 3.5 = 100.4375"""
    pf = hand_file({"GNMA II 30": {"6.0": "100.0", "6.5": "110.0"}})
    r = best(loan("6.0", "6.5", "12.50", "37.50", agency="GNMA II"), pf)
    assert {o.side for o in r.options} == {"buy_up"}
    assert r.winner.aip == D("100.4375")
    assert r.blocked == (bx.Blocked("buy_down", D("6.5"), bx.BUY_DOWN_NOT_ALLOWED),)


def test_model_only_coupons_are_priced_and_flagged() -> None:
    """BUSINESS: a coupon outside today's traded band still gets a model price, but
      every option on it says so."""
    pf = hand_file({"UMBS 30": {"2.0": "75.0", "2.5": "78.0"}}, model_only=frozenset({("UMBS 30", "2.0")}))
    r = best(loan("2.0", "2.5", "25.00", "25.00"), pf)
    assert {(str(o.coupon), o.model_only) for o in r.options} == {("2.0", True), ("2.5", False)}


def test_pickup_in_dollars_uses_current_upb() -> None:
    """BUSINESS: pickup $ = points / 100 x current UPB. NY's 12/32 at a premium on
      $333,333.33: 0.375 / 100 x 333,333.33 = $1,249.9999875, kept exact."""
    pf = hand_file({"UMBS 30": {"7.0": "103.0", "7.5": "103.5"}}, {("UMBS 30", "NY"): {"7.0": "12", "7.5": "12"}})
    r = best(loan("7.0", "7.5", "12.50", "37.50", ("NY",), upb="333333.33"), pf)
    assert r.winner.execution == "NY" and r.pickup_pts == D("0.375")
    assert r.pickup_usd == D("1249.9999875")


# =============================================================================
# Loans that are not priced
# =============================================================================

@pytest.mark.parametrize("reason", ["no_agency", "product", "status", "fee"])
def test_a_loan_slotting_did_not_slot_keeps_slotting_reason(reason: str) -> None:
    """BUSINESS: best execution prices only slotted loans; the rest are Not priced
      with the reason slotting gave."""
    slot = bx.SlotRow("LN00000002", False, reason, None, None, None, None, None, None, (), D("1.00"))
    r = best(slot, hand_file({"UMBS 30": {"5.5": "95.0"}}))
    assert not r.priced and r.reason == reason and r.options == ()


def test_a_coupon_off_the_price_file_is_no_price() -> None:
    """BUSINESS: if the price file has no Current price for a loan's coupon, the loan
      is Not priced ("No price") rather than priced from a guess."""
    r = best(loan("13.5", "14.0", "10.00", "40.00"), hand_file({"UMBS 30": {"13.0": "105.0"}}))
    assert r.reason == bx.NO_PRICE and r.no_price_coupon == D("13.5") and r.product == "UMBS 30"


def test_a_product_with_no_price_row_is_no_price() -> None:
    """BUSINESS: a slot whose agency and term have no row in the price file is No price."""
    r = best(loan("5.5", "6.0", "12.50", "37.50", term="15Y"), hand_file({"UMBS 30": {"5.5": "95.0"}}))
    assert r.reason == bx.NO_PRICE and r.product is None


def test_a_story_with_no_pay_up_row_is_an_error() -> None:
    """BUSINESS: a story slotting tags but pricing cannot price is a config mismatch;
      the run stops instead of quietly ignoring the story."""
    with pytest.raises(ValueError, match="No pay-up for spec story NY on UMBS 30"):
        best(loan("5.5", "6.0", "12.50", "37.50", ("NY",)), hand_file({"UMBS 30": {"5.5": "95.0", "6.0": "97.0"}}))


def test_a_price_file_without_a_current_month_is_refused() -> None:
    """TECH: best execution prices the Current month only."""
    pf = hand_file({"UMBS 30": {"5.5": "95.0"}})
    with pytest.raises(ValueError, match="no Current month"):
        bx.PriceBook.from_file(PriceFile(pf.as_of, pf.trade_date, pf.curve_status, None, pf.source,
                                         ("Dec",), pf.coupons, pf.products, pf.payups))


# =============================================================================
# The run summary
# =============================================================================

def test_summary_counts_winners_pickup_and_reasons() -> None:
    """BUSINESS: the run summary adds up: priced + not priced = loans; winners by
      execution (LLB tiers inside LLB) and by coupon side; pickup $ and bps of
      priced UPB; not priced by reason with UPB.
      Loan 1 wins LLB 85K, +2 points on $200,000 = $4,000; loan 2 wins TBA; loan 3
      is delinquent. Pickup bps = 4,000 / 400,000 x 10,000 = 100.00."""
    pf = hand_file({"UMBS 30": {"7.0": "103.0", "7.5": "104.0"}},
                   {("UMBS 30", "LLB_85K"): {"7.0": "64", "7.5": "64"}, ("UMBS 30", "LLB_110K"): {},
                    ("UMBS 30", "NY"): {}})
    book = bx.PriceBook.from_file(pf)
    slots = [loan("7.0", "7.5", "12.50", "37.50", ("LLB_85K",)), loan("7.0", "7.5", "12.50", "37.50"),
             bx.SlotRow("LN00000003", False, "status", None, None, None, None, None, None, (), D("50000.00"))]
    t = bx.summarize([bx.price_loan(s, book, EX) for s in slots], book)
    assert (t["loans"], t["priced"], t["not_priced"]) == (3, 2, 1)
    assert t["priced_upb"] == D("400000.00") and t["pickup_usd"] == D("4000.00") and t["pickup_bps"] == D("100.00")
    assert t["by_execution"]["LLB"]["loans"] == 1 and t["by_execution"]["LLB"]["tiers"]["LLB_85K"]["loans"] == 1
    assert t["by_execution"]["TBA"]["loans"] == 1 and t["by_execution"]["NY"]["tiers"] == {}
    assert t["by_side"]["buy_up"]["loans"] == 2 and t["by_side"]["buy_down"]["loans"] == 0
    assert t["not_priced_by_reason"]["status"] == {"loans": 1, "upb": D("50000.00")}
    assert set(t["not_priced_by_reason"]) == set(bx.NOT_PRICED_REASONS)


def test_the_same_inputs_give_the_same_answer() -> None:
    """BUSINESS: same tape + same price file = same answer, option for option."""
    pf = hand_file({"UMBS 30": {"7.0": "103.0", "7.5": "104.0"}},
                   {("UMBS 30", "LLB_85K"): {"7.0": "64", "7.5": "64"}, ("UMBS 30", "NY"): {"7.0": "12"}})
    slot = loan("7.0", "7.5", "12.50", "37.50", ("LLB_85K", "NY"))
    assert best(slot, pf) == best(slot, pf)


def test_the_explanation_terms_are_all_in_the_glossary() -> None:
    """BUSINESS: one fact in one place: every term the Best Execution explanation
      offers is defined once, in content/glossary.json (the SPA reads it from 6f)."""
    import json
    glossary = {g["term"] for g in json.loads((REPO / "content" / "glossary.json").read_text(encoding="utf-8"))}
    screen = json.loads((REPO / "content" / "screens" / "best-execution.json").read_text(encoding="utf-8"))
    assert [t for t in screen["terms"] if t not in glossary] == []
    md = (REPO / "content" / "screens" / "best-execution.md").read_text(encoding="utf-8")
    assert md.startswith("## Business\n") and "\n## Technical\n" in md


def test_the_words_cover_every_step_and_reason() -> None:
    """BUSINESS: every commentary step and every reason a loan can be Not priced has
      visitor-facing words in content/bestex.json (slotting's reasons in its own)."""
    from app.bestex_api import load_bestex_words
    from app.slotting import load_slotting_words
    words, slot_words = load_bestex_words(), load_slotting_words()
    assert set(words["steps"]) == set(bx.BestexRun.PLAN)
    assert bx.NO_PRICE in words["reasons"] and bx.BUY_DOWN_NOT_ALLOWED in words["blocked"]
    assert all(r in slot_words["reasons"] for r in bx.NOT_PRICED_REASONS if r != bx.NO_PRICE)
    assert {"buy_up", "buy_down"} == set(words["sides"]) and set(CFG.executions) == set(slotting_rules().agency_names)
