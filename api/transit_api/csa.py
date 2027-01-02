"""Trip planning on one service date's timetable with the Connection Scan Algorithm
(Dibbelt, Pajor, Strasser and Wagner). Pure: no database, no files, no clock.

The timetable is a list of connections, one per hop of a trip between consecutive stops,
in service-day seconds (past 24:00 for after-midnight runs, as gtfs.scheduled_stop_visits
gives them). Two scans run over it, each a single pass:

- latest_departure: the latest you can leave the origin and still reach the target by a
  deadline. Connections by arrival, latest first.
- earliest_arrival: the earliest you can reach the target leaving at a given time, and the
  journey that does it. Connections by departure, earliest first.

plan() runs the first, then the second from the time it found: of the journeys that leave
latest, the one that arrives first. A journey read off the first scan alone gets off each
bus as late as it can, so a bus that stops again within MAX_WALK_M past the target would
have you ride on and walk back. options() repeats plan() with earlier deadlines.

The rules, the same in both scans:
- Staying on a bus is free. Changing to another takes CHANGE_S, plus the walk if it
  leaves from another stop.
- Walks are straight lines of at most MAX_WALK_M at WALK_M_PER_S, one at a time: from the
  origin to a stop, between two buses, or from a stop to the target. Never two in a row.
- No buffer at either end: be at the origin when the bus leaves; arriving at the deadline
  is in time.
- You can't get on where pickup_type isn't regular (blank or 0), or off where
  drop_off_type isn't: 1 is never, 2 and 3 have to be arranged ahead. The 2026-11-23 zip
  has them mid-route, not only at trip ends, on routes 900, 905, 920, 921 and N1.
"""

from __future__ import annotations

import bisect
import itertools
import math
from collections import Counter, defaultdict
from collections.abc import Iterable, Iterator, Mapping
from dataclasses import dataclass
from typing import NamedTuple

from transit_api.geometry import M_PER_DEG

WALK_M_PER_S = 1.0         # along the straight line: 1.3 m/s on streets 30% longer than it
MAX_WALK_M = 400.0
CHANGE_S = 120             # from getting off one bus to getting on the next
MAX_JOURNEY_S = 4 * 3600   # how far before the deadline latest_departure looks
STEP_S = 60                # options(): each next journey arrives at least this much earlier

_CANT = -(1 << 60)         # latest_departure: can't make it from here
_NOT_YET = 1 << 60         # earliest_arrival: not reached


class Conn(NamedTuple):
    """One hop of a trip between consecutive stops. Stops and trips are indexes into
    Network.stops and Network.trips."""
    dep: int
    arr: int
    dep_stop: int
    arr_stop: int
    trip: int
    dep_seq: int      # stop_sequence at dep_stop
    arr_seq: int
    board: bool       # pickup at dep_stop
    alight: bool      # drop-off at arr_stop


@dataclass(frozen=True, slots=True)
class Network:
    """One service date's timetable, ready to scan. Make it with build_network."""
    stops: list[str]                    # index -> stop_id
    stop_index: dict[str, int]
    trips: list[tuple[str, str]]        # index -> (trip_id, route_id)
    by_dep: list[Conn]                  # earliest departure first
    by_arr: list[Conn]                  # latest arrival first
    deps: list[int]                     # by_dep's departures, to bisect
    neg_arrs: list[int]                 # by_arr's arrivals negated (so ascending), to bisect
    walks: list[list[tuple[int, int]]]  # stop -> [(stop within MAX_WALK_M, seconds)]
    # (trip, stop_sequence) -> n, for a trip's nth visit to a stop it visits more than
    # once (a loop), n > 1. Every other visit is the first.
    nth: dict[tuple[int, int], int]


@dataclass(frozen=True, slots=True)
class Ride:
    trip_id: str
    route_id: str
    from_stop: str
    from_seq: int     # stop_sequence in this date's feed
    departs: int      # scheduled, in service-day seconds
    to_stop: str
    to_seq: int
    arrives: int
    from_nth: int = 1  # which of the trip's visits to from_stop this is: 2 for a loop's
    to_nth: int = 1    # second pass. With trip_id and the stop, the visit odds looks up.


@dataclass(frozen=True, slots=True)
class Walk:
    from_stop: str
    to_stop: str
    seconds: int


Leg = Ride | Walk


@dataclass(frozen=True, slots=True)
class Journey:
    legs: tuple[Leg, ...]
    departs: int      # leave the origin: when the first bus leaves, or you set off to it
    arrives: int      # at the target

    @property
    def rides(self) -> list[Ride]:
        return [leg for leg in self.legs if isinstance(leg, Ride)]


def footpaths(coords: Mapping[str, tuple[float, float]], max_m: float = MAX_WALK_M,
              m_per_s: float = WALK_M_PER_S) -> dict[str, list[tuple[str, int]]]:
    """Walks between every two stops within max_m of each other, both ways, in whole
    seconds: stop_id -> [(stop_id, seconds)]. coords: stop_id -> (lat, lon). Flat-earth
    metres, as in geometry.py. Sorted by latitude, each stop is compared only with those
    less than max_m further north."""
    out: dict[str, list[tuple[str, int]]] = {s: [] for s in coords}
    north = sorted(coords, key=lambda s: coords[s][0])
    for i, a in enumerate(north):
        lat_a, lon_a = coords[a]
        m_per_deg_lon = M_PER_DEG * math.cos(math.radians(lat_a))
        for j in range(i + 1, len(north)):
            b = north[j]
            lat_b, lon_b = coords[b]
            dy = (lat_b - lat_a) * M_PER_DEG
            if dy > max_m:
                break
            d = math.hypot((lon_b - lon_a) * m_per_deg_lon, dy)
            if d <= max_m:
                s = round(d / m_per_s)
                out[a].append((b, s))
                out[b].append((a, s))
    return out


def build_network(visits: Iterable[Mapping], coords: Mapping[str, tuple[float, float]], *,
                  max_walk_m: float = MAX_WALK_M,
                  walk_m_per_s: float = WALK_M_PER_S) -> Network:
    """The network for one service date.

    visits: the date's rows of gtfs.scheduled_stop_visits, in any order: trip_id,
    route_id, stop_sequence, stop_id, arrival_secs and departure_secs, and pickup_type and
    drop_off_type from gtfs.stop_times (missing or NULL is regular). A row without times
    makes no connection, but still counts in Network.nth. A hop that would arrive before
    it leaves (a timetable error; DRT has none) arrives when it leaves.

    coords: stop_id -> (lat, lon), for the walks. Give every stop of the feed, so that a
    stop without service that day can still walk to one with some.
    """
    stops = list(coords)
    stop_index = {s: i for i, s in enumerate(stops)}

    def index(stop_id: str) -> int:
        i = stop_index.get(stop_id)
        if i is None:
            i = stop_index[stop_id] = len(stops)
            stops.append(stop_id)
        return i

    by_trip: dict[str, list[Mapping]] = defaultdict(list)
    for v in visits:
        by_trip[v["trip_id"]].append(v)
    trips: list[tuple[str, str]] = []
    conns: list[Conn] = []
    nth: dict[tuple[int, int], int] = {}
    for trip_id, rows in by_trip.items():
        rows.sort(key=lambda v: v["stop_sequence"])
        seen: Counter[str] = Counter()  # over every row, as observe's visits have them
        repeats = []
        for v in rows:
            seen[v["stop_id"]] += 1
            if seen[v["stop_id"]] > 1:
                repeats.append((v["stop_sequence"], seen[v["stop_id"]]))
        rows = [v for v in rows
                if v["arrival_secs"] is not None and v["departure_secs"] is not None]
        if len(rows) < 2:
            continue
        t = len(trips)
        trips.append((trip_id, rows[0]["route_id"]))
        nth.update(((t, seq), n) for seq, n in repeats)
        for a, b in itertools.pairwise(rows):
            dep = a["departure_secs"]
            conns.append(Conn(dep, max(b["arrival_secs"], dep), index(a["stop_id"]),
                              index(b["stop_id"]), t, a["stop_sequence"], b["stop_sequence"],
                              not a.get("pickup_type"), not b.get("drop_off_type")))

    # Ties go in trip order: a trip's same-second hops must be scanned stop by stop. Ties
    # between trips don't matter, as a change always takes at least a second.
    by_dep = sorted(conns, key=lambda c: (c.dep, c.arr, c.dep_seq))
    by_arr = sorted(conns, key=lambda c: (-c.arr, -c.dep, -c.dep_seq))
    walks: list[list[tuple[int, int]]] = [[] for _ in stops]
    for a, near in footpaths(coords, max_walk_m, walk_m_per_s).items():
        walks[stop_index[a]] = [(stop_index[b], s) for b, s in near]
    return Network(stops, stop_index, trips, by_dep, by_arr, [c.dep for c in by_dep],
                   [-c.arr for c in by_arr], walks, nth)


def latest_departure(net: Network, origin: str, target: str, deadline: int, *,
                     change_s: int = CHANGE_S,
                     max_journey_s: int = MAX_JOURNEY_S) -> int | None:
    """The latest time you can leave origin and still reach target by deadline, or None.
    Only connections arriving within max_journey_s before the deadline count."""
    o, g = _ends(net, origin, target, change_s)
    walks = net.walks
    # latest[s]: the latest you can get off a bus at s and still make it, the change to
    # the next bus included. on_trip[t]: staying on trip t makes it.
    latest = [_CANT] * len(net.stops)
    on_trip = [False] * len(net.trips)
    latest[g] = deadline
    for y, w in walks[g]:
        latest[y] = deadline - w
    from_origin = dict(walks[o])
    best = deadline - from_origin[g] if g in from_origin else _CANT  # walking all the way
    conns = net.by_arr
    stop_before = deadline - max_journey_s
    for i in range(bisect.bisect_left(net.neg_arrs, -deadline), len(conns)):
        dep, arr, s, a, trip, _, _, board, alight = conns[i]
        if arr < best or arr < stop_before:
            break  # nothing further down leaves later than best
        if not on_trip[trip]:
            if not alight or arr > latest[a]:
                continue
            on_trip[trip] = True
        if not board:
            continue
        # Getting on here makes it.
        if s == o:
            best = max(best, dep)
        elif s in from_origin:
            best = max(best, dep - from_origin[s])
        t = dep - change_s
        if t > latest[s]:
            latest[s] = t
            for y, w in walks[s]:
                latest[y] = max(latest[y], t - w)
    return None if best == _CANT else best


def earliest_arrival(net: Network, origin: str, target: str, depart_at: int, *,
                     arrive_by: int | None = None, change_s: int = CHANGE_S,
                     max_journey_s: int = MAX_JOURNEY_S) -> Journey | None:
    """The journey that reaches target first, leaving origin at depart_at or later, or None.
    Only connections leaving by arrive_by (default: max_journey_s after depart_at) count."""
    o, g = _ends(net, origin, target, change_s)
    walks = net.walks
    last = depart_at + max_journey_s if arrive_by is None else arrive_by
    # ready[s]: the earliest you can get on a bus at s. got[s]: how you got there, as
    # (by_dep index where you got on, where you got off, seconds walked after), or
    # (None, None, seconds) for a walk from the origin. boarded[t]: where you first could
    # get on trip t.
    ready = [_NOT_YET] * len(net.stops)
    got: list[tuple[int | None, int | None, int] | None] = [None] * len(net.stops)
    boarded: list[int | None] = [None] * len(net.trips)
    arrives, last_leg = _NOT_YET, None
    ready[o] = depart_at
    for z, w in walks[o]:
        if z == g:
            arrives, last_leg = depart_at + w, (None, None, w)
        else:
            ready[z], got[z] = depart_at + w, (None, None, w)
    conns = net.by_dep
    for i in range(bisect.bisect_left(net.deps, depart_at), len(conns)):
        dep, arr, s, a, trip, _, _, board, alight = conns[i]
        if dep >= arrives or dep > last:
            break
        b = boarded[trip]
        if b is None:
            if not board or ready[s] > dep:
                continue
            b = boarded[trip] = i
        if not alight:
            continue
        if a == g:
            if arr < arrives:
                arrives, last_leg = arr, (b, i, 0)
            continue
        t = arr + change_s
        if t < ready[a]:
            ready[a], got[a] = t, (b, i, 0)
        for z, w in walks[a]:
            if z == g:
                if arr + w < arrives:
                    arrives, last_leg = arr + w, (b, i, w)
            elif t + w < ready[z]:
                ready[z], got[z] = t + w, (b, i, w)
    if last_leg is None:
        return None
    return _journey(net, o, g, arrives, last_leg, got)


def plan(net: Network, origin: str, target: str, deadline: int, *,
         change_s: int = CHANGE_S, max_journey_s: int = MAX_JOURNEY_S) -> Journey | None:
    """Of the journeys that reach target by deadline, the one that leaves origin latest,
    and of those, the one that arrives first; or None."""
    leave = latest_departure(net, origin, target, deadline, change_s=change_s,
                             max_journey_s=max_journey_s)
    if leave is None:
        return None
    journey = earliest_arrival(net, origin, target, leave, arrive_by=deadline,
                               change_s=change_s)
    if journey is None or journey.arrives > deadline:  # the scans disagree: a bug
        raise RuntimeError(f"latest_departure leaves {origin} at {leave} to reach {target} "
                           f"by {deadline}, but earliest_arrival finds no such journey")
    return journey


def options(net: Network, origin: str, target: str, deadline: int, *,
            change_s: int = CHANGE_S, max_journey_s: int = MAX_JOURNEY_S,
            step_s: int = STEP_S) -> Iterator[Journey]:
    """Journeys that reach target by deadline, the one leaving latest first. Each next one
    leaves earlier and arrives at least step_s earlier: it trades time for slack. Take as
    many as you need. They end when there's no earlier one, or after a journey that's only
    a walk, since an earlier one would just walk earlier."""
    while (journey := plan(net, origin, target, deadline, change_s=change_s,
                           max_journey_s=max_journey_s)) is not None:
        yield journey
        if not journey.rides:
            return
        deadline = journey.arrives - step_s


def _ends(net: Network, origin: str, target: str, change_s: int) -> tuple[int, int]:
    if origin == target:
        raise ValueError("origin and target are the same stop")
    if change_s < 1:  # with no time to change, journeys could loop on same-second hops
        raise ValueError("change_s must be at least 1 s")
    return net.stop_index[origin], net.stop_index[target]


def _journey(net: Network, o: int, g: int, arrives: int,
             last_leg: tuple[int | None, int | None, int],
             got: list[tuple[int | None, int | None, int] | None]) -> Journey:
    """Follows earliest_arrival's pointers back from the target. Each bus boarded leaves
    at least change_s after the one before arrives, so this ends at the origin."""
    conns, stops = net.by_dep, net.stops
    legs: list[Leg] = []
    here, (b, e, w) = g, last_leg
    while True:
        if b is None:  # walked from the origin
            legs.append(Walk(stops[o], stops[here], w))
            break
        on, off = conns[b], conns[e]
        if off.arr_stop != here:
            legs.append(Walk(stops[off.arr_stop], stops[here], w))
        trip_id, route_id = net.trips[on.trip]
        legs.append(Ride(trip_id, route_id, stops[on.dep_stop], on.dep_seq, on.dep,
                         stops[off.arr_stop], off.arr_seq, off.arr,
                         net.nth.get((on.trip, on.dep_seq), 1),
                         net.nth.get((off.trip, off.arr_seq), 1)))
        here = on.dep_stop
        if here == o:
            break
        b, e, w = got[here]
    legs.reverse()
    first = legs[0]
    if isinstance(first, Ride):
        departs = first.departs
    elif len(legs) > 1:
        departs = legs[1].departs - first.seconds
    else:
        departs = arrives - first.seconds
    return Journey(tuple(legs), departs, arrives)
