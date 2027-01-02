"""On-time odds for planned journeys (csa.Journey). Each journey is replayed on every past
day its trips ran, against the times observed that day (realtime.observe's visits). The
answer is a count, "made it on 13 of 15 days", not a model. Legs from the same day stay
together, so a late first bus and a late connection show up together, as they happened.

A day, leg by leg:
- You're at the first stop AT_STOP_EARLY_S before the scheduled departure. A bus that left
  before then is missed: left_early.
- At a change, you're at the stop when your last bus actually got in, plus the walk. A bus
  that left before then is missed: missed_change.
- A visit the journey needs that was cancelled or skipped: not_run.
- Otherwise you get there when your last bus actually got in, plus any walk: made_it if
  that's by the deadline, late if not.
- A visit with no observed time (lost, no_data, not_seen) makes the day unknown, unless an
  earlier leg already settled it. Unknown days aren't counted. A day on which one of the
  journey's trips wasn't scheduled isn't a day for this journey at all.

Times are the plan's scheduled service-day seconds plus each visit's delay_s, so no time
zones come in. Getting off mid-route uses that stop's observed departure, a few seconds
after you're off. A missed bus is a miss: the replay doesn't catch the next one.

Matching on trip_id gives the day type and the timetable version for free: a weekday
trip's history is the weekdays of its own timetable. It also means history starts again
with each timetable. Within a trip, a visit is matched by its stop and which visit to that
stop it is (the first, or a loop's second), not by stop_sequence: DRT re-publishes a
timetable's zip with the same trip_ids and a stop added or taken out, which renumbers the
stops after it. Between the 2026-10-27 and 2026-11-23 zips, 946 trips on 12 routes had a
stop_sequence that was another stop's.

Everything but load_history is pure.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from pathlib import Path

import duckdb

from transit_api.csa import Journey, Ride

AT_STOP_EARLY_S = 120  # 2.1% of non-timepoint departures leave earlier than this, 3.1% of
                       # timepoint ones (October timetable weekdays)
OUTCOMES = ("made_it", "late", "left_early", "missed_change", "not_run")
NOT_RUN = frozenset({"cancelled", "skipped"})
ENOUGH_RATE = 0.9      # options: stop at the first one that made it this often...
MIN_DAYS = 5           # ...on at least this many days
MOST_OPTIONS = 4

Key = tuple[str, str, int]  # (trip_id, stop_id, nth visit of the trip to that stop)
# service_date -> Key -> (status, delay_s)
History = dict[date, dict[Key, tuple[str, int | None]]]


@dataclass(frozen=True, slots=True)
class Day:
    service_date: date
    outcome: str          # one of OUTCOMES, or "unknown"
    arrives: int | None   # made_it or late: when you got there, in service-day seconds


@dataclass(frozen=True, slots=True)
class Odds:
    made_it: int
    days: int             # days with a known outcome
    unknown: int          # days left out: a visit the journey needs has no observed time
    outcomes: dict[str, int]  # every one of OUTCOMES

    @property
    def rate(self) -> float | None:
        return self.made_it / self.days if self.days else None


def needs(journey: Journey) -> list[Key]:
    """The visits a replay looks up: where you get on and off each bus."""
    return [k for r in journey.rides
            for k in ((r.trip_id, r.from_stop, r.from_nth), (r.trip_id, r.to_stop, r.to_nth))]


def replay_day(journey: Journey, deadline: int,
               visits: Mapping[Key, tuple[str, int | None]]) -> tuple[str, int | None]:
    """(outcome, arrives) on one day; visits holds every key of needs(journey)."""
    now: int | None = None  # when you're at the stop you're at, really
    for leg in journey.legs:
        if not isinstance(leg, Ride):
            if now is not None:  # a walk before the first bus is set off early enough
                now += leg.seconds
            continue
        if now is None:
            now, missed = leg.departs - AT_STOP_EARLY_S, "left_early"
        else:
            missed = "missed_change"
        status, delay = visits[leg.trip_id, leg.from_stop, leg.from_nth]
        if status in NOT_RUN:
            return "not_run", None
        if status != "observed" or delay is None:
            return "unknown", None
        if leg.departs + delay < now:
            return missed, None
        status, delay = visits[leg.trip_id, leg.to_stop, leg.to_nth]
        if status in NOT_RUN:
            return "not_run", None
        if status != "observed" or delay is None:
            return "unknown", None
        now = leg.arrives + delay
    if now is None:
        raise ValueError("a journey without a bus has nothing to replay")
    return ("made_it" if now <= deadline else "late"), now


def replay(journey: Journey, deadline: int, history: History) -> list[Day]:
    """The journey on every day in history on which all its trips were scheduled, oldest
    first. [] for a journey that's only a walk."""
    keys = needs(journey)
    if not keys:
        return []
    out = []
    for d in sorted(history):
        visits = history[d]
        if all(k in visits for k in keys):
            out.append(Day(d, *replay_day(journey, deadline, visits)))
    return out


def summarize(days: Iterable[Day]) -> Odds:
    counts = Counter(day.outcome for day in days)
    return Odds(made_it=counts["made_it"], days=sum(counts[o] for o in OUTCOMES),
                unknown=counts["unknown"], outcomes={o: counts[o] for o in OUTCOMES})


def enough(odds: Sequence[Odds], *, rate: float = ENOUGH_RATE,
           min_days: int = MIN_DAYS) -> int:
    """How many options to show, given each one's odds, latest first: up to and including
    the first that made it at least `rate` of the time on at least min_days days, or all
    of them if none did."""
    for i, o in enumerate(odds):
        if o.days >= min_days and o.made_it >= rate * o.days:
            return i + 1
    return len(odds)


def load_history(con: duckdb.DuckDBPyConnection, observed: Path, keys: Iterable[Key], *,
                 before: date | None = None, exclude: Collection[date] = ()) -> History:
    """The visits under keys from OBSERVED/visits/<date>.parquet, for dates before
    `before` and not in exclude (days with too little coverage, say). Only those dates'
    files are read. A trip's visits to a stop are numbered in stop_sequence order, as
    csa.build_network numbers them."""
    keys = sorted(set(keys))
    files = []
    for f in sorted((observed / "visits").glob("*.parquet")):
        try:
            d = date.fromisoformat(f.stem)
        except ValueError:
            continue
        if (before is None or d < before) and d not in exclude:
            files.append(str(f))
    if not keys or not files:
        return {}
    rows = con.execute("""
        WITH k AS (
            SELECT unnest(?::VARCHAR[]) AS trip_id, unnest(?::VARCHAR[]) AS stop_id,
                   unnest(?::INTEGER[]) AS nth
        ), v AS (
            SELECT service_date, trip_id, stop_id, status, delay_s,
                   row_number() OVER (PARTITION BY service_date, trip_id, stop_id
                                      ORDER BY stop_sequence) AS nth
            FROM read_parquet(?)
            WHERE trip_id IN (SELECT trip_id FROM k)
        )
        SELECT service_date, trip_id, stop_id, nth, status, delay_s
        FROM v JOIN k USING (trip_id, stop_id, nth)
    """, [[k[0] for k in keys], [k[1] for k in keys], [k[2] for k in keys],
          files]).fetchall()
    history: History = {}
    for d, trip_id, stop_id, nth, status, delay in rows:
        history.setdefault(d, {})[trip_id, stop_id, nth] = (status, delay)
    return history
