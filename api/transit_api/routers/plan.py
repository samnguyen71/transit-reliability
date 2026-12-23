"""Trip planning: /plan. csa.py finds the journeys; odds.py replays each on the days its
buses ran before."""

from __future__ import annotations

import itertools
from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Query, Request

from transit_api import csa, odds
from transit_api.deps import DbDep, DuckDep, SettingsDep, StoreDep, TodayDep
from transit_api.models import (
    ExcludedDay,
    Plan,
    PlanHistory,
    PlanOdds,
    PlanOption,
    RideLeg,
    Route,
    Stop,
    StopRef,
    WalkLeg,
)
from transit_api.queries import plan as q
from transit_api.queries import stops

router = APIRouter(tags=["plan"])

NETWORKS_KEPT = 2  # today's and one other date's. A DRT weekday keeps 24 MiB, and building
                   # one peaks at 77 MiB (2026-11-26, measured locally)


def service_secs(t: str) -> int:
    """'9:05' -> seconds into the service day; '25:30' is 1:30 the next morning."""
    h, m = t.split(":")
    return int(h) * 3600 + int(m) * 60


def service_time(day: date, secs: int, tz: ZoneInfo) -> datetime:
    """A GTFS time: secs after noon minus 12 h on the service date, the same instant as
    gtfs.service_time gives, DST nights included."""
    noon = datetime.combine(day, time(12), tz).astimezone(UTC)
    return (noon + timedelta(seconds=secs - 12 * 3600)).astimezone(tz)


def network(request: Request, conn: DbDep, feed_id: int, day: date) -> csa.Network:
    """The date's network, built on first use and kept for the next requests: 2.6 s for a
    DRT weekday locally, 1.9 s of it in Postgres. The lock makes a second request wait for
    the first build rather than start its own."""
    state = request.app.state
    with state.plan_lock:
        cache: dict = state.plan_networks
        net = cache.get((feed_id, day))
        if net is None:
            net = csa.build_network(*q.network_input(conn, feed_id, day))
            while len(cache) >= NETWORKS_KEPT:
                cache.pop(next(iter(cache)))
            cache[feed_id, day] = net
    return net


@router.get("/plan")
def plan(request: Request, conn: DbDep, cur: DuckDep, store: StoreDep, settings: SettingsDep,
         today: TodayDep,
         from_stop: Annotated[str, Query(alias="from", description="stop_id to leave from")],
         to_stop: Annotated[str, Query(alias="to", description="stop_id to get to")],
         arrive_by: Annotated[str, Query(
             pattern=r"^([01]?\d|2\d):[0-5]\d$",
             description="H:MM on the service date; past 24:00 for after midnight "
                         "(25:30 is 1:30 the next morning)")],
         service_date: Annotated[date | None, Query(alias="date",
                                                    description="default today")] = None,
         max_options: Annotated[int, Query(ge=1, le=8)] = odds.MOST_OPTIONS) -> Plan:
    """Ways to get from one stop to another by a deadline, the latest-leaving first, each
    with how often it made it in time on the days its buses ran before. Walks of up to
    400 m count, at the ends and between buses; a change takes at least 2 minutes."""
    day = service_date or today
    feed_id = conn.execute("SELECT gtfs.feed_for(%s)", [day]).fetchone()[0]
    if feed_id is None:
        raise HTTPException(404, f"no static feed has service on {day}")
    ends = {}
    for which, stop_id in (("from", from_stop), ("to", to_stop)):
        ends[which] = stops.get_stop(conn, feed_id, stop_id)
        if ends[which] is None:
            raise HTTPException(404, f"no stop {stop_id!r} in the static feed for {day}")
    if from_stop == to_stop:
        raise HTTPException(422, "from and to are the same stop")
    deadline = service_secs(arrive_by)

    net = network(request, conn, feed_id, day)
    journeys = list(itertools.islice(csa.options(net, from_stop, to_stop, deadline),
                                     max_options))
    snap = store.snapshot()
    excluded = sorted(d for d in snap.coverage if d < day and store.low_coverage(snap, d))
    history = odds.load_history(cur, settings.data_dir / "observed",
                                [k for j in journeys for k in odds.needs(j)],
                                before=day, exclude=excluded)
    results = [odds.summarize(odds.replay(j, deadline, history)) if j.rides else None
               for j in journeys]
    keep = odds.enough([r or odds.Odds(0, 0, 0, {}) for r in results])
    journeys, results = journeys[:keep], results[:keep]

    rides = [r for j in journeys for r in j.rides]
    stop_ids = sorted({s for j in journeys for leg in j.legs
                       for s in (leg.from_stop, leg.to_stop)})
    names, headsigns, routes = q.names(conn, feed_id, stop_ids, sorted({r.trip_id for r in rides}),
                                       sorted({r.route_id for r in rides}))
    tz = ZoneInfo(settings.timezone)

    def ref(stop_id: str) -> StopRef:
        s = names.get(stop_id, {})
        return StopRef(stop_id=stop_id, stop_name=s.get("stop_name"),
                       stop_code=s.get("stop_code"))

    def leg(x: csa.Leg) -> RideLeg | WalkLeg:
        if isinstance(x, csa.Walk):
            return WalkLeg(from_stop=ref(x.from_stop), to_stop=ref(x.to_stop), seconds=x.seconds)
        route = routes.get(x.route_id) or {"route_id": x.route_id, "short_name": None,
                                           "long_name": None, "color": None}
        return RideLeg(route=Route(**route), trip_id=x.trip_id, headsign=headsigns.get(x.trip_id),
                       from_stop=ref(x.from_stop), departs=service_time(day, x.departs, tz),
                       to_stop=ref(x.to_stop), arrives=service_time(day, x.arrives, tz))

    def chances(r: odds.Odds | None) -> PlanOdds | None:
        if r is None:
            return None
        return PlanOdds(made_it=r.made_it, days=r.days, rate=r.rate, unknown=r.unknown,
                        **{k: v for k, v in r.outcomes.items() if k != "made_it"})

    return Plan(
        service_date=day, arrive_by=service_time(day, deadline, tz),
        from_stop=Stop(**ends["from"]), to_stop=Stop(**ends["to"]),
        options=[PlanOption(departs=service_time(day, j.departs, tz),
                            arrives=service_time(day, j.arrives, tz),
                            changes=max(len(j.rides) - 1, 0), legs=[leg(x) for x in j.legs],
                            odds=chances(r))
                 for j, r in zip(journeys, results, strict=True)],
        history=PlanHistory(first_date=min(history, default=None),
                            last_date=max(history, default=None),
                            excluded=[ExcludedDay(service_date=d, coverage=snap.coverage[d])
                                      for d in excluded]))
