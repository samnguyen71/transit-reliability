"""csa.py: hand-built networks with known answers, one rule each; then random networks,
where nothing is known in advance but the two scans have to agree with each other and
every journey has to follow the timetable."""

from __future__ import annotations

import itertools
import random

import pytest

from transit_api import csa
from transit_api.csa import Journey, Ride, Walk
from transit_api.geometry import M_PER_DEG


def hm(t: str) -> int:
    """'8:05' in service-day seconds. '24:30' is the next morning; '8:13:40' has seconds."""
    h, m, *s = (int(x) for x in t.split(":"))
    return h * 3600 + m * 60 + (s[0] if s else 0)


def north(m: float) -> tuple[float, float]:
    """(lat, lon) m metres north of the first point: walks between them are m seconds."""
    return (43.9 + m / M_PER_DEG, -78.9)


def network(trips: dict, coords: dict | None = None) -> csa.Network:
    """trips: trip_id -> [(stop_id, time), ...] in order, a time being 'H:MM' or seconds,
    with pickup_type and drop_off_type after it if they aren't regular. The route is the
    trip_id up to its dot: '10.2' is a run of route 10. Stops not in coords have no walks."""
    visits = [{"trip_id": trip_id, "route_id": trip_id.split(".")[0], "stop_sequence": seq,
               "stop_id": stop_id, "arrival_secs": hm(at) if isinstance(at, str) else at,
               "departure_secs": hm(at) if isinstance(at, str) else at,
               "pickup_type": rules[0] if rules else None,
               "drop_off_type": rules[1] if rules else None}
              for trip_id, stops in trips.items()
              for seq, (stop_id, at, *rules) in enumerate(stops, start=1)]
    return csa.build_network(visits, coords or {})


def ride(trip_id: str, from_stop: str, from_seq: int, departs: str, to_stop: str,
         to_seq: int, arrives: str) -> Ride:
    return Ride(trip_id, trip_id.split(".")[0], from_stop, from_seq, hm(departs), to_stop,
                to_seq, hm(arrives))


# The network --------------------------------------------------------------------------

def test_footpaths():
    walks = csa.footpaths({"A": north(0), "B": north(300), "C": north(500), "D": north(500)})
    assert sorted(walks["A"]) == [("B", 300)]  # C is 500 m away
    assert sorted(walks["B"]) == [("A", 300), ("C", 200), ("D", 200)]
    assert sorted(walks["C"]) == [("B", 200), ("D", 0)]  # two stops on the same spot


def test_build_network():
    def visit(seq, stop, arr, dep, **rules):
        return {"trip_id": "t", "route_id": "10", "stop_sequence": seq, "stop_id": stop,
                "arrival_secs": arr, "departure_secs": dep, **rules}
    n = csa.build_network([  # out of order, as a query may return them
        visit(3, "C", 500, 500),            # due before it leaves B: a timetable error
        visit(1, "A", 0, 0),
        visit(4, "D", None, None),          # no times: left out
        visit(2, "B", 600, 660, pickup_type=1),
        {"trip_id": "u", "route_id": "11", "stop_sequence": 1, "stop_id": "A",
         "arrival_secs": 0, "departure_secs": 0},  # one stop: no hops
    ], {"Z": north(0), "A": north(100)})
    assert n.stops[:2] == ["Z", "A"]  # every stop with coordinates, served or not
    assert n.walks[n.stop_index["Z"]] == [(n.stop_index["A"], 100)]
    assert n.trips == [("t", "10")]
    hops = [(n.stops[c.dep_stop], c.dep, n.stops[c.arr_stop], c.arr, c.board, c.alight)
            for c in n.by_dep]
    assert hops == [("A", 0, "B", 600, True, True),
                    ("B", 660, "C", 660, False, True)]  # arrives when it leaves, not before
    assert n.by_arr == n.by_dep[::-1]
    assert n.nth == {}


def test_a_loop_numbers_its_visits():
    # Odds matches a ride's stops to the observed times by trip, stop and which visit to
    # the stop it is, so getting off at the end of a loop isn't the loop's start. A row
    # without times counts too, as it does in observe's visits.
    n = network({"7.1": [("T", "8:00"), ("X", "8:10"), ("T", None), ("Y", "8:20"),
                         ("T", "8:30")]})
    assert n.nth == {(0, 3): 2, (0, 5): 3}
    assert csa.plan(n, "X", "T", hm("9:00")).legs == (
        Ride("7.1", "7", "X", 2, hm("8:10"), "T", 5, hm("8:30"), from_nth=1, to_nth=3),)
    assert csa.plan(n, "T", "Y", hm("9:00")).legs == (
        ride("7.1", "T", 1, "8:00", "Y", 4, "8:20"),)


# Hand-built journeys: one rule each ---------------------------------------------------

def runs() -> csa.Network:
    """Route 10 from A to C every 15 minutes, 20 minutes each way."""
    return network({"10.1": [("A", "8:00"), ("C", "8:20")],
                    "10.2": [("A", "8:15"), ("C", "8:35")],
                    "10.3": [("A", "8:30"), ("C", "8:50")]})


def test_one_bus():
    n = network({"10.1": [("A", "8:00"), ("B", "8:10"), ("C", "8:20")]})
    j = csa.plan(n, "A", "C", hm("8:30"))
    assert j == Journey((ride("10.1", "A", 1, "8:00", "C", 3, "8:20"),), hm("8:00"),
                        hm("8:20"))
    assert csa.plan(n, "A", "C", hm("8:20")) == j  # arriving at the deadline is in time
    assert csa.plan(n, "A", "C", hm("8:19")) is None
    assert csa.plan(n, "C", "A", hm("9:00")) is None  # it only goes one way


def test_the_latest_run_that_makes_it():
    assert csa.plan(runs(), "A", "C", hm("8:45")).legs == (
        ride("10.2", "A", 1, "8:15", "C", 2, "8:35"),)


def change_at_b(second_bus_leaves: str) -> csa.Network:
    """A direct bus from A at 8:00, due at C at 8:50; or a later one to B and a change."""
    return network({"1.1": [("A", "8:00"), ("C", "8:50")],
                    "2.1": [("A", "8:20"), ("B", "8:30")],
                    "3.1": [("B", second_bus_leaves), ("C", "8:45")]})


def test_a_change_beats_the_direct_bus():
    assert csa.plan(change_at_b("8:35"), "A", "C", hm("8:50")).legs == (
        ride("2.1", "A", 1, "8:20", "B", 2, "8:30"),
        ride("3.1", "B", 1, "8:35", "C", 2, "8:45"))


def test_a_change_takes_change_s():
    n = change_at_b("8:31")  # a minute after the first bus gets in
    assert csa.plan(n, "A", "C", hm("8:50")).departs == hm("8:00")  # the direct bus
    assert csa.plan(n, "A", "C", hm("8:50"), change_s=60).departs == hm("8:20")


def test_staying_on_is_not_a_change():
    # Same-minute stops, as DRT has 14 times: staying on needs no change_s, and the scans
    # have to take tied hops in trip order.
    n = network({"10.1": [("A", "8:00"), ("B", "8:00"), ("C", "8:00"), ("D", "8:10")]})
    assert csa.plan(n, "A", "C", hm("8:00"), change_s=600).legs == (
        ride("10.1", "A", 1, "8:00", "C", 3, "8:00"),)
    assert csa.plan(n, "A", "D", hm("8:10"), change_s=600).legs == (
        ride("10.1", "A", 1, "8:00", "D", 4, "8:10"),)


def walk_to_b2(second_bus_leaves: str) -> csa.Network:
    """A bus to B, then one from B2, 100 m away."""
    return network({"1.1": [("A", "8:00"), ("B", "8:10")],
                    "2.1": [("B2", second_bus_leaves), ("C", "8:25")]},
                   {"A": north(0), "B": north(2000), "B2": north(2100), "C": north(5000)})


def test_walk_between_buses():
    assert csa.plan(walk_to_b2("8:14"), "A", "C", hm("8:30")).legs == (
        ride("1.1", "A", 1, "8:00", "B", 2, "8:10"), Walk("B", "B2", 100),
        ride("2.1", "B2", 1, "8:14", "C", 2, "8:25"))
    # Off at 8:10, then 100 s to walk and 120 s to change: on at 8:13:40 at the earliest.
    assert csa.plan(walk_to_b2("8:13:40"), "A", "C", hm("8:30")) is not None
    assert csa.plan(walk_to_b2("8:13:39"), "A", "C", hm("8:30")) is None


def test_walks_at_both_ends():
    n = network({"1.1": [("P", "8:00"), ("Q", "8:20")]},
                {"O": north(0), "P": north(150), "Q": north(5000), "T": north(5200)})
    j = csa.plan(n, "O", "T", hm("9:00"))
    assert j == Journey((Walk("O", "P", 150), ride("1.1", "P", 1, "8:00", "Q", 2, "8:20"),
                         Walk("Q", "T", 200)), hm("7:57:30"), hm("8:23:20"))
    assert csa.plan(n, "O", "T", hm("8:23:19")) is None


def test_gets_off_at_the_target_not_past_it():
    # The bus stops again 100 m past the target. Read off latest_departure's scan alone,
    # the journey would ride on to Y and walk back.
    n = network({"1.1": [("A", "8:00"), ("G", "8:20"), ("Y", "8:22")]},
                {"A": north(0), "G": north(3000), "Y": north(3100)})
    assert csa.plan(n, "A", "G", hm("8:30")).legs == (
        ride("1.1", "A", 1, "8:00", "G", 2, "8:20"),)


def test_no_pickup_or_no_drop_off():
    # Like 920's express stretches: no pickup at B, no drop-off at C.
    n = network({"920.1": [("A", "8:00"), ("B", "8:10", 1, 0), ("C", "8:20", 0, 1),
                           ("D", "8:30")]})
    for scan in (lambda o, g: csa.plan(n, o, g, hm("9:00")),
                 lambda o, g: csa.earliest_arrival(n, o, g, hm("7:00"))):
        assert scan("B", "D") is None  # can't get on at B
        assert scan("A", "C") is None  # nor off at C
    assert csa.plan(n, "A", "D", hm("9:00")).legs == (  # riding through both is fine
        ride("920.1", "A", 1, "8:00", "D", 4, "8:30"),)


def test_after_midnight():
    n = network({"N1.1": [("A", "24:30"), ("B", "25:00")]})
    assert csa.plan(n, "A", "B", hm("25:10")).departs == hm("24:30")


def test_looks_back_max_journey_s():
    n = network({"1.1": [("A", "6:00"), ("B", "6:30")]})
    assert csa.plan(n, "A", "B", hm("11:00")) is None  # 4 hours back is 7:00
    assert csa.plan(n, "A", "B", hm("11:00"), max_journey_s=6 * 3600) is not None


def test_options_go_back_a_run_at_a_time():
    found = list(csa.options(runs(), "A", "C", hm("9:00")))
    assert [j.departs for j in found] == [hm("8:30"), hm("8:15"), hm("8:00")]
    assert list(itertools.islice(csa.options(runs(), "A", "C", hm("9:00")), 2)) == found[:2]


def test_walking_all_the_way():
    n = network({"1.1": [("A", "8:00"), ("B", "8:01")]}, {"A": north(0), "B": north(300)})
    assert list(csa.options(n, "A", "B", hm("9:00"))) == [
        Journey((Walk("A", "B", 300),), hm("8:55"), hm("9:00"))]


def test_bad_queries():
    with pytest.raises(ValueError):
        csa.plan(runs(), "A", "A", hm("9:00"))
    with pytest.raises(KeyError):
        csa.plan(runs(), "A", "nowhere", hm("9:00"))
    with pytest.raises(ValueError):
        csa.plan(runs(), "A", "C", hm("9:00"), change_s=0)


# Random networks: the scans have to agree ---------------------------------------------

def random_trips(rng: random.Random) -> tuple[dict, dict]:
    """A few stops on a 1.5 km line, some within a walk of each other, some on the same
    spot. Trips with same-minute hops, loops back to their first stop, and stops where you
    can't get on or off."""
    coords = {f"s{i}": north(rng.randrange(0, 1500, 50)) for i in range(rng.randint(3, 8))}
    trips = {}
    for k in range(rng.randint(1, 12)):
        path = rng.sample(list(coords), rng.randint(2, len(coords)))
        if rng.random() < 0.2:
            path.append(path[0])
        at, stops = rng.randrange(7 * 3600, 10 * 3600, 60), []
        for stop in path:
            r = rng.random()
            stops.append((stop, at, *((1, None) if r < 0.1 else (None, 1) if r < 0.2
                                      else (None, None))))
            at += rng.choice([0, 0, 60, 120, 300, 600])
        trips[f"r{k % 3}.{k}"] = stops
    return trips, coords


def follows_timetable(n: csa.Network, trips: dict, j: Journey, origin: str,
                      target: str) -> None:
    """Each leg starts where the last one ended, each ride is in the timetable and allowed,
    each walk is one of the network's, and each change leaves time for it."""
    timetable = {(trip_id, seq): visit for trip_id, stops in trips.items()
                 for seq, visit in enumerate(stops, start=1)}
    here, now, rode, last = origin, j.departs, False, None
    for leg in j.legs:
        assert leg.from_stop == here
        if isinstance(leg, Walk):
            assert not isinstance(last, Walk)
            assert (n.stop_index[leg.to_stop], leg.seconds) in n.walks[n.stop_index[here]]
            now += leg.seconds
        else:
            on, off = timetable[leg.trip_id, leg.from_seq], timetable[leg.trip_id, leg.to_seq]
            assert (on[0], on[1], off[0], off[1]) == (leg.from_stop, leg.departs, leg.to_stop,
                                                      leg.arrives)
            assert leg.from_seq < leg.to_seq and not on[2] and not off[3]
            visited = [v[0] for v in trips[leg.trip_id]]
            assert (leg.from_nth, leg.to_nth) == (visited[:leg.from_seq].count(leg.from_stop),
                                                  visited[:leg.to_seq].count(leg.to_stop))
            assert leg.departs >= now + (csa.CHANGE_S if rode else 0)
            now, rode = leg.arrives, True
        here, last = leg.to_stop, leg
    assert (here, now) == (target, j.arrives)
    assert len({r.trip_id for r in j.rides}) == len(j.rides)  # no trip twice


def test_scans_agree_on_random_networks():
    rng = random.Random(20261222)
    day = 2 * 86400  # no window: compare the scans on everything
    planned = 0
    for _ in range(300):
        trips, coords = random_trips(rng)
        n = network(trips, coords)
        for _ in range(10):
            origin, target = rng.sample(list(coords), 2)
            deadline = rng.randrange(7 * 3600, 11 * 3600, 30)
            leave = csa.latest_departure(n, origin, target, deadline, max_journey_s=day)
            if leave is None:  # then nothing gets there by the deadline from any time
                j = csa.earliest_arrival(n, origin, target, 0, arrive_by=deadline)
                assert j is None or j.arrives > deadline
                continue
            # The forward scan from that time gets there in time, leaving right then...
            j = csa.earliest_arrival(n, origin, target, leave, arrive_by=deadline)
            assert j is not None and j.departs == leave and j.arrives <= deadline
            follows_timetable(n, trips, j, origin, target)
            # ...and a second later, it can't.
            later = csa.earliest_arrival(n, origin, target, leave + 1, arrive_by=deadline)
            assert later is None or later.arrives > deadline
            # Each option leaves earlier and arrives at least STEP_S earlier.
            found = list(csa.options(n, origin, target, deadline, max_journey_s=day))
            assert found[0].departs == leave
            for a, b in itertools.pairwise(found):
                assert b.departs < a.departs and b.arrives <= a.arrives - csa.STEP_S
            for o in found:
                follows_timetable(n, trips, o, origin, target)
            planned += 1
    assert planned > 500  # enough cases had a journey to check
