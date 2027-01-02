"""GET /plan on Postgres (conftest.py's feeds), with observed visits written as
realtime.observe lays them out. Route 10 leaves stop 1 at 8:00 (t1) and 9:00 (t2), each
due at Oshawa Centre Terminal (stop 4) 20 minutes later; t5 leaves the terminal at 10:00
for stop 3; Gardenia Court (stop 6) is 100 m from the terminal."""

from __future__ import annotations

from datetime import date
from zoneinfo import ZoneInfo

import psycopg
import pytest
from fastapi.testclient import TestClient
from rollup_files import hist, row, write
from test_odds import write_visits

from transit_api import deps
from transit_api.main import create_app
from transit_api.routers import plan as plan_router
from transit_api.settings import Settings

WED = date(2026, 11, 25)
ON_TIME = [("t1", 1, "observed", 0), ("t1", 3, "observed", 0),
           ("t2", 1, "observed", 0), ("t2", 3, "observed", 0)]
STOPS = {1: "1", 3: "4"}  # t1's and t2's stop_sequence -> stop_id


@pytest.fixture
def api(static_dsn, tmp_path):
    app = create_app(Settings(data_dir=tmp_path, database_url=static_dsn, rollup_rescan_s=0))
    app.dependency_overrides[deps.get_today] = lambda: WED
    with TestClient(app) as c:
        c.data = tmp_path
        yield c


def plan(api, frm="1", to="4", by="9:30", **params):
    return api.get("/plan", params={"from": frm, "to": to, "arrive_by": by, **params})


def rows(*changes: tuple) -> list[tuple]:
    """ON_TIME with changes replacing rows by (trip_id, stop_sequence), as write_visits
    takes them."""
    by_key = {(r[0], r[1]): r for r in ON_TIME + list(changes)}
    return [(t, seq, STOPS[seq], status, delay) for t, seq, status, delay in by_key.values()]


def visits(api, d: date, *changes: tuple) -> None:
    write_visits(api.data / "observed", d, rows(*changes))


def test_plan(api):
    visits(api, date(2026, 11, 18))
    visits(api, date(2026, 11, 19), ("t2", 3, "observed", 11 * 60))  # in at 9:31: late
    visits(api, date(2026, 11, 20), ("t2", 1, "observed", -180))     # gone at 8:57
    visits(api, date(2026, 11, 23), ("t2", 3, "lost", None))         # unknown
    visits(api, date(2026, 11, 24), ("t2", 3, "observed", 3600))     # an outage day: left out
    write(api.data, date(2026, 11, 24), [row(date(2026, 11, 24), h=hist(b6=5), on_time=5,
                                             scheduled=100, no_data=95)])
    visits(api, WED, ("t2", 3, "observed", 3600))                    # not before the date
    r = plan(api)
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["service_date"], body["arrive_by"]) == ("2026-11-25", "2026-11-25T09:30:00-05:00")
    assert (body["from_stop"]["stop_name"], body["to_stop"]["stop_name"]) == (
        "Garden Northbound @ Bassett", "Oshawa Centre Terminal")
    first, second = body["options"]
    assert first == {
        "departs": "2026-11-25T09:00:00-05:00", "arrives": "2026-11-25T09:20:00-05:00",
        "changes": 0,
        "legs": [{"kind": "ride", "trip_id": "t2", "headsign": "Oshawa Centre",
                  "route": {"route_id": "10", "short_name": "10", "long_name": "Simcoe",
                            "color": "006633"},
                  "from_stop": {"stop_id": "1", "stop_name": "Garden Northbound @ Bassett",
                                "stop_code": "1001"},
                  "departs": "2026-11-25T09:00:00-05:00",
                  "to_stop": {"stop_id": "4", "stop_name": "Oshawa Centre Terminal",
                              "stop_code": "1004"},
                  "arrives": "2026-11-25T09:20:00-05:00"}],
        "odds": {"made_it": 1, "days": 3, "rate": pytest.approx(1 / 3), "late": 1,
                 "left_early": 1, "missed_change": 0, "not_run": 0, "unknown": 1}}
    assert second["departs"] == "2026-11-25T08:00:00-05:00"
    assert second["odds"]["made_it"] == second["odds"]["days"] == 4  # too few days to stop
    assert body["history"] == {"first_date": "2026-11-18", "last_date": "2026-11-23",
                               "excluded": [{"service_date": "2026-11-24", "coverage": 0.05}]}


def test_stops_at_the_first_safe_option(api):
    for d in (2, 3, 4, 5, 6):
        visits(api, date(2026, 11, d))
    options = plan(api).json()["options"]
    assert [o["odds"]["made_it"] for o in options] == [5]  # 5 of 5: no need to go earlier
    assert len(plan(api, max_options=1).json()["options"]) == 1


def test_stops_renumbered_since(api):
    # 11-05 and 11-06 were observed under an earlier zip of the same timetable, with a
    # stop (3) before the terminal that has since been taken out: the terminal was
    # stop_sequence 4 then. The trips' visits to stop 4 count, not whatever was 3.
    for d in (2, 3, 4):
        visits(api, date(2026, 11, d))
    older = [(t, 4 if seq == 3 else seq, *rest) for t, seq, *rest in rows()]
    older += [("t1", 3, "3", "observed", 3600), ("t2", 3, "3", "observed", 3600)]
    for d in (5, 6):
        write_visits(api.data / "observed", date(2026, 11, d), older)
    options = plan(api).json()["options"]
    assert [(o["odds"]["made_it"], o["odds"]["days"]) for o in options] == [(5, 5)]


def test_change_and_walk(api):
    # To stop 3: the 9:00 to the terminal, then t5 at 10:00.
    legs = plan(api, to="3", by="12:30").json()["options"][0]["legs"]
    assert [(x["trip_id"], x["from_stop"]["stop_id"], x["to_stop"]["stop_id"]) for x in legs] == [
        ("t2", "1", "4"), ("t5", "4", "3")]
    # To Gardenia Court: off at the terminal, then 100 m on foot.
    option = plan(api, to="6", by="8:30").json()["options"][0]
    assert [x["kind"] for x in option["legs"]] == ["ride", "walk"]
    assert option["legs"][1]["seconds"] == 100
    assert option["arrives"] == "2026-11-25T08:21:40-05:00"
    assert option["odds"] == {"made_it": 0, "days": 0, "rate": None, "late": 0,
                              "left_early": 0, "missed_change": 0, "not_run": 0, "unknown": 0}
    # From the terminal to Gardenia Court: only a walk, with no odds.
    walk = plan(api, frm="4", to="6", by="8:30").json()["options"]
    assert [(o["departs"], o["odds"]) for o in walk] == [("2026-11-25T08:28:20-05:00", None)]


def test_no_pickup(api, static_dsn):
    with psycopg.connect(static_dsn, autocommit=True) as conn:
        sql = ("UPDATE gtfs.stop_times SET pickup_type = %s WHERE trip_id = 't2' "
               "AND stop_sequence = 1 AND feed_id = (SELECT gtfs.feed_for(%s))")
        conn.execute(sql, [1, WED])
        try:
            assert plan(api).json()["options"][0]["departs"] == "2026-11-25T08:00:00-05:00"
        finally:
            conn.execute(sql, [None, WED])


def test_after_midnight(api):
    # t9 runs only on Tuesday 12-01, at 24:30: half past midnight on the 2nd.
    option = plan(api, to="2", by="24:50", date="2026-12-01", max_options=1).json()["options"]
    assert option[0]["legs"][0]["trip_id"] == "t9"
    assert option[0]["departs"] == "2026-12-02T00:30:00-05:00"


def test_no_way_there(api):
    body = plan(api, frm="4", to="1", by="8:00").json()  # t5 leaves at 10:00
    assert body["options"] == [] and body["history"]["first_date"] is None


def test_bad_requests(api):
    assert plan(api, frm="nowhere").status_code == 404
    assert plan(api, to="1").status_code == 422
    for by in ("9", "9:5", "30:00", "9:60"):
        assert plan(api, by=by).status_code == 422, by
    assert plan(api, date="2030-01-01").status_code == 404  # no feed has service


def test_networks_are_kept(api):
    plan(api)
    plan(api, by="8:30")
    networks = api.app.state.plan_networks
    assert [d for _, d in networks] == [WED]
    plan(api, date="2026-11-26")
    plan(api, date="2026-11-27")
    assert [d for _, d in networks] == [date(2026, 11, 26), date(2026, 11, 27)]


def test_service_time_matches_postgres(static_dsn):
    tz = ZoneInfo("America/Toronto")
    cases = [(date(2026, 11, 25), s) for s in (0, 9 * 3600, 25 * 3600 + 900)]
    cases += [(d, s) for d in (date(2026, 11, 1), date(2026, 3, 8))  # fall back, spring forward
              for s in (3600 + 1800, 2 * 3600 + 1800, 9 * 3600, 26 * 3600)]
    with psycopg.connect(static_dsn) as conn:
        for d, s in cases:
            want = conn.execute("SELECT gtfs.service_time(%s, %s, 'America/Toronto')",
                                [d, s]).fetchone()[0]
            # Instants: Python never finds a repeated hour's time equal to one in another
            # zone (PEP 495), and psycopg answers in the session's zone.
            assert plan_router.service_time(d, s, tz).timestamp() == want.timestamp(), (d, s)
