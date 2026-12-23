"""Response models. Every endpoint returns one of these, so /docs shows the real shape."""

from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, Field

from transit_api.rollups import DayType

Kind = Literal["first_stop", "timepoint", "last_stop"]


class Route(BaseModel):
    route_id: str
    short_name: str | None
    long_name: str | None
    color: str | None = Field(description="hex without #, as in routes.txt")


class Reliability(BaseModel):
    """One slice of the rollups: the counts summed over its rows and dates, and the rates
    worked out from those sums (never an average of daily rates)."""
    kind: Kind
    days: int = Field(description="service dates with at least one row in the slice")
    scheduled: int = Field(description="scored visits, all statuses")
    observed: int
    on_time: int = Field(description="departures -60..+300 s; last-stop arrivals <= +300 s")
    early: int
    late: int
    cancelled: int
    skipped: int
    lost: int
    no_data: int
    not_seen: int
    on_time_rate: float | None = Field(description="on_time / observed")
    coverage: float | None = Field(
        description="observed / (scheduled - cancelled - skipped): the share of the service "
                    "that ran that has an observed time")
    median_delay_s: int | None = Field(
        description="from the summed delay histogram, to within its 60 s bins; clamped to "
                    "-300..1800")
    p90_delay_s: int | None


class DirectionReliability(BaseModel):
    direction_id: int | None
    kinds: list[Reliability] = Field(description="first_stop, timepoint, last_stop, if any")


class ExcludedDay(BaseModel):
    service_date: date
    coverage: float = Field(description="network-wide observed / visits that ran")


class Window(BaseModel):
    """The service dates an answer covers."""
    start: date
    end: date
    day_type: DayType | None = Field(description="weekday or weekend (holidays run weekend "
                                                 "service); null for every day")
    dates: int = Field(description="service dates with rollups in the window, after the "
                                   "exclusions")
    excluded: list[ExcludedDay] = Field(
        description="dates in the window and day type left out because the feed covered "
                    "too little of the day (MIN_DAY_COVERAGE)")


class RouteReliability(Window):
    route: Route
    directions: list[DirectionReliability]


class RouteKinds(BaseModel):
    route: Route
    kinds: list[Reliability]


class RouteIdKinds(BaseModel):
    route_id: str
    kinds: list[Reliability]


class NetworkReliability(Window):
    network: list[Reliability] = Field(description="every route together, by kind")
    routes: list[RouteIdKinds] = Field(description="by route_id; names and colors come "
                                                   "from /routes")


class HourKinds(BaseModel):
    hour: int = Field(description="of the scheduled time, local; trips after midnight stay "
                                  "on their service date, under hours 0-3")
    kinds: list[Reliability]


class HourReliability(Window):
    route_id: str | None
    direction_id: int | None
    hours: list[HourKinds]


class RollupStatus(BaseModel):
    version: str | None = Field(description="the ETag of every reliability answer")
    first_date: date | None
    last_date: date | None
    dates: int
    excluded: list[ExcludedDay] = Field(description="every low-coverage date, in any window")
    rule_version: str | None = Field(description="observe's rule, from the newest file")
    rule_versions: dict[str, int] = Field(
        description="service dates per observe rule version (by_route); more than one "
                    "while a rebuild after a rule change is under way")
    rollup_version: str | None
    written_at: str | None = Field(description="when observe wrote the newest file's input")
    scanned_at: datetime


class RealtimeStatus(BaseModel):
    """The TripUpdates snapshot live departures use."""
    status: Literal["ok", "stale", "empty", "missing"] = Field(
        description="ok: its predictions are used. stale: its feed timestamp is older than "
                    "LIVE_STALE_S (a frozen feed, a DRT outage or a stopped logger). empty: "
                    "no entities (DRT serves these around its 03:00 changeover). missing: "
                    "no snapshot file. Unless ok, departures are scheduled times only.")
    file: str | None = Field(description="the logger's snapshot file")
    feed_timestamp: AwareDatetime | None = Field(description="the feed's header timestamp")
    age_s: int | None = Field(description="now - feed_timestamp; normally about 20 s")
    trips: int = Field(description="trips in the snapshot")


class Health(BaseModel):
    status: Literal["ok", "degraded"] = Field(description="degraded: no rollups, or the "
                                                          "database is set but unreachable "
                                                          "(realtime doesn't count: DRT's "
                                                          "own gaps would flap it)")
    database: Literal["ok", "unset", "error"]
    static_feed_id: int | None = Field(description="the feed covering today")
    rollups: RollupStatus
    realtime: RealtimeStatus


class Stop(BaseModel):
    stop_id: str
    stop_name: str
    stop_lat: float
    stop_lon: float
    parent_station: str | None = None
    stop_code: str | None = Field(None, description="the number on the stop's sign")


class StopSearchResponse(BaseModel):
    query: str
    results: list[Stop] = Field(description="an exact stop_code match first, then by how "
                                            "well the name matches every word")


class StopRoute(BaseModel):
    """A route and direction that serve a stop."""
    route: Route
    direction_id: int | None
    headsigns: list[str] = Field(description="the trips' headsigns at this stop, most "
                                             "common first")
    trips: int = Field(description="trips that stop here on service_date")


class StopDetail(Stop):
    service_date: date
    routes: list[StopRoute] = Field(description="routes stopping here on service_date, in "
                                                "route order; empty if none do")


class PatternStop(Stop):
    stop_sequence: int
    timepoint: bool = Field(description="timepoint 1, or blank in a feed that marks no "
                                        "timepoints (observe.py's rule)")


class RouteDirection(BaseModel):
    direction_id: int | None
    headsign: str | None = Field(description="the main pattern's most common headsign")
    trips: int = Field(description="all trips in this direction on service_date")
    pattern_trips: int = Field(description="of those, the trips that follow the main pattern")
    stops: list[PatternStop] = Field(description="the main pattern: the most common stop "
                                                 "sequence on service_date")
    shape: list[tuple[float, float]] = Field(
        description="the main pattern's path as [lon, lat] pairs (GeoJSON order); empty if "
                    "its trips have no shape")


class DirectionShape(BaseModel):
    direction_id: int | None
    shape: list[tuple[float, float]] = Field(description="[lon, lat] pairs, simplified "
                                                         "to within 10 m")


class NetworkRoute(BaseModel):
    route: Route
    shapes: list[DirectionShape] = Field(description="each direction's most used path "
                                                     "over the coming week")


class RouteDetail(BaseModel):
    route: Route
    service_date: date | None = Field(
        description="the day the patterns come from: today, or the route's next service day "
                    "within a week; null if it has none")
    directions: list[RouteDirection]


class StopReliability(Window):
    stop: Stop
    all_routes: list[Reliability] = Field(description="every route at the stop together, "
                                                      "by kind")
    routes: list[RouteKinds]


DepartureStatus = Literal["live", "not_started", "scheduled", "no_realtime", "cancelled",
                          "skipped"]


class Departure(BaseModel):
    trip_id: str = Field(description="the static trip_id (an overnight run's early copy)")
    service_date: date
    route: Route
    direction_id: int | None
    headsign: str | None
    scheduled: AwareDatetime
    predicted: AwareDatetime | None = Field(description="the feed's time, for live and "
                                                        "not_started; otherwise null")
    delay_s: int | None = Field(description="predicted - scheduled")
    status: DepartureStatus = Field(
        description="live: the trip is under way; predicted is the feed's time. "
                    "not_started: a prediction made before the trip's first departure "
                    "(69% equal the schedule; the rest carry a late bus from its previous "
                    "trip). scheduled: no prediction expected (trips enter the feed 60 min "
                    "before they start), or the feed isn't usable (see realtime). "
                    "no_realtime: the trip starts within the hour but the feed has nothing "
                    "for this stop. cancelled, skipped: as the feed says; scheduled is the "
                    "departure that won't run.")
    vehicle_id: str | None
    timepoint: bool = Field(description="timepoint 1, or blank in a feed that marks no "
                                        "timepoints (observe.py's rule)")


class StopDepartures(BaseModel):
    stop: Stop
    now: AwareDatetime
    horizon_min: int
    realtime: RealtimeStatus
    departures: list[Departure] = Field(
        description="by predicted time, else scheduled, from a minute ago to horizon_min "
                    "ahead. Not departures at a trip's last stop.")


class StopRef(BaseModel):
    stop_id: str
    stop_name: str | None
    stop_code: str | None = Field(description="the number on the stop's sign")


class RideLeg(BaseModel):
    kind: Literal["ride"] = "ride"
    route: Route
    trip_id: str
    headsign: str | None
    from_stop: StopRef
    departs: AwareDatetime = Field(description="scheduled")
    to_stop: StopRef
    arrives: AwareDatetime = Field(description="scheduled")


class WalkLeg(BaseModel):
    kind: Literal["walk"] = "walk"
    from_stop: StopRef
    to_stop: StopRef
    seconds: int = Field(description="straight-line distance at 1 m/s (about 1.3 m/s on the "
                                     "streets); at most 400 m")


class PlanOdds(BaseModel):
    """The option replayed on every past day its buses ran, against the times observed
    that day (api/transit_api/odds.py): a count, not a model."""
    made_it: int = Field(description="days it got there by arrive_by")
    days: int = Field(description="days with a known outcome")
    rate: float | None = Field(description="made_it / days")
    late: int = Field(description="caught every bus, got there after arrive_by")
    left_early: int = Field(description="the first bus had left before you got to the stop "
                                        "2 minutes ahead of its scheduled time")
    missed_change: int = Field(description="the next bus had left before you got to it")
    not_run: int = Field(description="a bus was cancelled, or skipped a stop you needed")
    unknown: int = Field(description="days left out: a time the replay needs wasn't observed")


class PlanOption(BaseModel):
    departs: AwareDatetime = Field(description="when to leave from_stop: the first bus, or "
                                               "setting off to walk to it")
    arrives: AwareDatetime = Field(description="at to_stop, on schedule")
    changes: int
    legs: list[Annotated[RideLeg | WalkLeg, Field(discriminator="kind")]]
    odds: PlanOdds | None = Field(description="null for an option that's only a walk")


class PlanHistory(BaseModel):
    first_date: date | None = Field(description="the oldest service date replayed")
    last_date: date | None
    excluded: list[ExcludedDay] = Field(description="earlier dates left out because the "
                                                    "feed covered too little of the day")


class Plan(BaseModel):
    service_date: date
    arrive_by: AwareDatetime
    from_stop: Stop
    to_stop: Stop
    options: list[PlanOption] = Field(
        description="the latest-leaving first; each next one leaves earlier and arrives at "
                    "least a minute earlier. They stop at the first one that made it on at "
                    "least 90% of 5 or more days, or at max_options. Empty if nothing gets "
                    "there by arrive_by within 4 hours.")
    history: PlanHistory
