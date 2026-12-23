"""What /plan needs from Postgres: one service date's timetable for csa.build_network, and
names for the journeys it finds."""

from __future__ import annotations

from datetime import date

import psycopg
from psycopg.rows import dict_row

from transit_api.queries.routes import ROUTE_COLS


def network_input(conn: psycopg.Connection, feed_id: int,
                  day: date) -> tuple[list[dict], dict[str, tuple[float, float]]]:
    """The date's stop visits, with gtfs.stop_times' pickup_type and drop_off_type (DRT
    restricts both mid-route on some routes), and every stop's (lat, lon) in the feed."""
    with conn.cursor(row_factory=dict_row) as cur:
        visits = cur.execute("""
            SELECT v.trip_id, v.route_id, v.stop_sequence, v.stop_id, v.arrival_secs,
                   v.departure_secs, st.pickup_type, st.drop_off_type
            FROM gtfs.scheduled_stop_visits(%(feed)s, %(day)s) v
            JOIN gtfs.stop_times st
              ON st.feed_id = %(feed)s AND st.trip_id = v.trip_id
             AND st.stop_sequence = v.stop_sequence
        """, {"feed": feed_id, "day": day}).fetchall()
    coords = {stop_id: (lat, lon) for stop_id, lat, lon in conn.execute(
        "SELECT stop_id, stop_lat, stop_lon FROM gtfs.stops WHERE feed_id = %s", [feed_id])}
    return visits, coords


def names(conn: psycopg.Connection, feed_id: int, stop_ids: list[str], trip_ids: list[str],
          route_ids: list[str]) -> tuple[dict[str, dict], dict[str, str | None], dict[str, dict]]:
    """(stops, headsigns, routes) by id, from the feed the plan used."""
    with conn.cursor(row_factory=dict_row) as cur:
        stops = {r["stop_id"]: r for r in cur.execute("""
            SELECT stop_id, stop_name, stop_code FROM gtfs.stops
            WHERE feed_id = %s AND stop_id = ANY(%s)
        """, [feed_id, stop_ids]).fetchall()}
        headsigns = {r["trip_id"]: r["trip_headsign"] for r in cur.execute("""
            SELECT trip_id, trip_headsign FROM gtfs.trips
            WHERE feed_id = %s AND trip_id = ANY(%s)
        """, [feed_id, trip_ids]).fetchall()}
        routes = {r["route_id"]: r for r in cur.execute(f"""
            SELECT {ROUTE_COLS} FROM gtfs.routes r
            WHERE r.feed_id = %s AND r.route_id = ANY(%s)
        """, [feed_id, route_ids]).fetchall()}
    return stops, headsigns, routes
