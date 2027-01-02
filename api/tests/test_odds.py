"""odds.py: replaying a two-bus journey on hand-made days, one rule each; then
load_history on Parquet files laid out as realtime.observe writes them."""

from __future__ import annotations

from datetime import date

import duckdb
import pyarrow as pa
import pyarrow.parquet as pq
import pytest
from test_csa import hm

from transit_api import odds
from transit_api.csa import Journey, Ride, Walk
from transit_api.odds import Day, Odds

# Bus 1 from A at 8:00 to B at 8:20, a minute's walk to B2, bus 2 at 8:25, due at C at
# 8:45. Wanted there by 8:50.
BUS1 = Ride("1.1", "1", "A", 1, hm("8:00"), "B", 3, hm("8:20"))
BUS2 = Ride("2.1", "2", "B2", 2, hm("8:25"), "C", 5, hm("8:45"))
TRIP = Journey((BUS1, Walk("B", "B2", 60), BUS2), hm("8:00"), hm("8:45"))
BY = hm("8:50")


def visits(on1: int | str = 0, off1: int | str = 0, on2: int | str = 0,
           off2: int | str = 0) -> dict:
    """The four visits TRIP needs: a delay in seconds (observed), or a status."""
    def v(x):
        return ("observed", x) if isinstance(x, int) else (x, None)
    return {("1.1", "A", 1): v(on1), ("1.1", "B", 1): v(off1), ("2.1", "B2", 1): v(on2),
            ("2.1", "C", 1): v(off2)}


def day(**kw) -> tuple[str, int | None]:
    return odds.replay_day(TRIP, BY, visits(**kw))


def test_on_time():
    assert odds.needs(TRIP) == [("1.1", "A", 1), ("1.1", "B", 1), ("2.1", "B2", 1),
                                ("2.1", "C", 1)]
    assert day() == ("made_it", hm("8:45"))


def test_you_are_at_the_first_stop_two_minutes_early():
    assert day(on1=-120)[0] == "made_it"     # left 7:58, as you got there
    assert day(on1=-121)[0] == "left_early"  # a second earlier: gone


def test_a_walk_to_the_first_stop_changes_nothing():
    walk_first = Journey((Walk("O", "A", 300), BUS1, Walk("B", "B2", 60), BUS2),
                         hm("7:55"), hm("8:45"))
    assert odds.replay_day(walk_first, BY, visits(on1=-120))[0] == "made_it"
    assert odds.replay_day(walk_first, BY, visits(on1=-121))[0] == "left_early"


def test_a_change_is_made_or_missed_on_the_day():
    assert day(off1=240)[0] == "made_it"         # in 8:24, walk to 8:25, bus 2 leaves 8:25
    assert day(off1=241)[0] == "missed_change"
    assert day(off1=240, on2=-1)[0] == "missed_change"  # bus 2 left a second early
    assert day(on2=-240)[0] == "made_it"         # 4 min early, but you were there at 8:21
    # Late together, so still connecting: in 8:25, at B2 8:26, bus 2 gone 8:27.
    assert day(off1=300, on2=120, off2=120) == ("made_it", hm("8:47"))


def test_late():
    assert day(off2=300) == ("made_it", hm("8:50"))  # arriving at the deadline is in time
    assert day(off2=301) == ("late", hm("8:50") + 1)


def test_not_run():
    assert day(on1="cancelled")[0] == "not_run"
    assert day(off2="skipped")[0] == "not_run"   # couldn't get off there


def test_unknown_unless_already_settled():
    for status in ("lost", "no_data", "not_seen"):
        assert day(off2=status) == ("unknown", None)
    assert day(on1=-300, off2="lost")[0] == "left_early"  # missed before it mattered


def test_replay_and_summarize():
    history = {
        date(2026, 10, 21): visits(off2=301),
        date(2026, 10, 19): visits(),
        date(2026, 10, 20): {**visits(), ("1.1", "B", 1): ("lost", None)},
        # Route 2's trip didn't run this day (another service): not a day for TRIP.
        date(2026, 10, 24): {("1.1", "A", 1): ("observed", 0),
                             ("1.1", "B", 1): ("observed", 0)},
        date(2026, 10, 22): visits(on1=-200),
    }
    days = odds.replay(TRIP, BY, history)
    assert days == [Day(date(2026, 10, 19), "made_it", hm("8:45")),
                    Day(date(2026, 10, 20), "unknown", None),
                    Day(date(2026, 10, 21), "late", hm("8:50") + 1),
                    Day(date(2026, 10, 22), "left_early", None)]
    o = odds.summarize(days)
    assert o == Odds(made_it=1, days=3, unknown=1, outcomes={
        "made_it": 1, "late": 1, "left_early": 1, "missed_change": 0, "not_run": 0})
    assert o.rate == pytest.approx(1 / 3)
    assert odds.summarize([]).rate is None


def test_walking_only_has_no_odds():
    walk = Journey((Walk("A", "B", 300),), hm("8:00"), hm("8:05"))
    assert odds.replay(walk, BY, {date(2026, 10, 19): visits()}) == []


def test_enough_options():
    def o(made_it, days):
        return Odds(made_it, days, 0, {})
    assert odds.enough([o(5, 10), o(9, 10), o(10, 10)]) == 2   # 90% on 10 days
    assert odds.enough([o(4, 4), o(8, 10)]) == 2               # 4 of 4 is too few days
    assert odds.enough([o(1, 2), o(5, 10)]) == 2               # none good enough: all
    assert odds.enough([]) == 0


# load_history ---------------------------------------------------------------------------

def write_visits(folder, d: date, rows: list[tuple]) -> None:
    """rows: (trip_id, stop_sequence, stop_id, status, delay_s), with the other columns the
    real files have around them."""
    (folder / "visits").mkdir(parents=True, exist_ok=True)
    pq.write_table(pa.table({
        "service_date": pa.array([d] * len(rows), pa.date32()),
        "trip_id": [r[0] for r in rows],
        "route_id": ["1"] * len(rows),
        "stop_sequence": pa.array([r[1] for r in rows], pa.int32()),
        "stop_id": [r[2] for r in rows],
        "status": [r[3] for r in rows],
        "delay_s": pa.array([r[4] for r in rows], pa.int32()),
    }), folder / "visits" / f"{d.isoformat()}.parquet")


def test_load_history(tmp_path):
    # Trip 1.1 is a loop: A, B, A again. The 10-21 file is from a zip of the same timetable
    # that had a stop X before B, so B and the second A had other stop_sequences then.
    rows = [("1.1", 1, "A", "observed", -30), ("1.1", 2, "B", "observed", 15),
            ("1.1", 3, "A", "lost", None), ("2.1", 1, "A", "observed", 99)]
    older = [("1.1", 1, "A", "observed", -30), ("1.1", 2, "X", "observed", 0),
             ("1.1", 3, "B", "observed", 15), ("1.1", 4, "A", "lost", None),
             ("2.1", 1, "A", "observed", 99)]
    for d in (19, 20, 22):
        write_visits(tmp_path, date(2026, 10, d), rows)
    write_visits(tmp_path, date(2026, 10, 21), older[::-1])  # in any order
    (tmp_path / "visits" / "_tmp").mkdir()  # observe's scratch folder, and a stray file
    (tmp_path / "visits" / "notes.parquet").write_bytes(b"not a date")
    con = duckdb.connect()
    keys = [("1.1", "A", 1), ("1.1", "B", 1), ("1.1", "A", 2), ("1.1", "A", 1)]
    history = odds.load_history(con, tmp_path, keys, before=date(2026, 10, 22),
                                exclude={date(2026, 10, 20)})
    want = {("1.1", "A", 1): ("observed", -30), ("1.1", "B", 1): ("observed", 15),
            ("1.1", "A", 2): ("lost", None)}
    assert history == {date(2026, 10, 19): want, date(2026, 10, 21): want}
    assert odds.load_history(con, tmp_path, []) == {}
    assert odds.load_history(con, tmp_path / "nothing", [("1.1", "A", 1)]) == {}
