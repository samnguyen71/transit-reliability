# Transit reliability planner

How late do buses really run, and which trip gets you there on time? This
project collects Durham Region Transit's live GTFS-realtime feeds, measures
actual delays against the schedule, and plans trips by their odds of arriving
on time.

**[See the live map](https://drt-reliability.northcentralus.cloudapp.azure.com)** ·
[API docs](https://drt-reliability.northcentralus.cloudapp.azure.com/api/docs)

[![The map: every route colored by how its on-time rate compares with the network's, beside the network's on time by hour and a list of routes](docs/network-map.png)](https://drt-reliability.northcentralus.cloudapp.azure.com)

**Live now:** on time for the network, every route and every stop, by hour and
day type, with live departures, and a [trip planner](https://drt-reliability.northcentralus.cloudapp.azure.com/#/plan) that gives
each way there its record: how many past days it got there in time.

## Notable findings

From 587,794 timed stop visits on 39 days, 19 October to 29 November 2026.

1. **Two buses in three are on time, but not in the afternoon rush.** Overall,
   67.8% of visits were on time, 26.7% were more than 5 minutes late and 5.5%
   left early. At 6 am, 86% are on time. That falls through the day to 45% at
   5 pm, when more than half (52.8%) are over 5 minutes late. By 9 pm it's back
   to 75%.
2. **The worst trip is route 917's 5:21 pm weekday run to Oshawa Centre
   Terminal.** 218 of its 221 timed departures were more than 5 minutes late,
   and it reached the terminal late on all 23 weekdays its arrival was
   recorded: 23 minutes late typically, 50 at worst. Route 920's 3:50 pm run
   to North Campus arrives later still, 26 minutes typically. All 15 trips
   latest at their last stop were late there on every weekday they were
   recorded, and 14 of them start between 2 pm and 6:15 pm.
3. **Routes 920 and 407 are the least reliable, and both serve North Campus.**
   They were on time 54.5% of the time, against 67.8% for the whole network,
   and more than 5 minutes late 41% of the time. Route 920's 12:30, 3:50 and
   5:20 pm weekday runs reached North Campus late on every day recorded.

How these were measured:
- **On time** means leaving a timepoint between 1 minute early and 5 minutes
  late, or reaching the last stop no more than 5 minutes late. The rule is in
  [pipeline/OBSERVED_TIMES.md](pipeline/OBSERVED_TIMES.md).
- **Coverage:** 93.5% of scheduled timed visits were observed; the lowest day
  kept is 13 November, at 80%.
- **Left out:** 15–17 November, when DRT's feed was down.
- **Timetable:** the whole of DRT's October 2026 timetable, which ran from
  19 October to 29 November.

To regenerate the numbers, run this from `pipeline/` with the VM's data copied
into `data/` (on Windows PowerShell, put it on one line without the `\`):

```bash
python findings.py ../data ../data/raw/static_gtfs/latest/20261123T204002Z.zip \
    --from 2026-10-19 --to 2026-11-29 \
    --exclude 2026-11-15,2026-11-16,2026-11-17 --min-days 15 --max-abs-delay 0
```

## Planning by the odds

The planner finds ways between two stops by a deadline on the timetable, with a
connection scan. A change takes at least 2 minutes, and walks of up to 400 m
between stops count. Then it replays each way on every past day its buses ran,
with the times they were observed that day. The answer is a count of days, not
a model. Legs from the same day stay together, so a late first bus and the
change it made you miss show up together, as they happened.

From Whitby Station to North Campus by 9 am on Thursday 26 November, replayed on
the days from 19 October to 25 November:

| Leave | Buses | Arrive (scheduled) | Made it |
| --- | --- | --- | --- |
| 8:23 | 302, 920 | 8:59 | 11 of 24 days: late on 8, missed the change on 5 |
| 8:20 | 905, and a 6-minute walk | 8:55 | 18 of 26 days: late on 8 |
| 8:05 | 905, 920 | 8:39 | 17 of 23 days: missed the change on 6 |
| 7:55 | 302, 916, 901 | 8:36 | 10 of 25 days: missed a change on 15 |

The latest way to leave made it less than half the time, and so did the earliest,
with two changes. Leaving 18 minutes earlier, on the 905 and then the 920, made it
on about 3 days in 4. The list stops at the first way that made it on 90% of 5 or
more days, or after four; here no way did. A day on which a time the replay needs
wasn't observed is left out, so the counts differ.

Days are matched by trip and stop, not by the stop's number in the trip: DRT
re-publishes a timetable with stops added or taken out, which renumbers the rest.
The 920's North Campus stop went from 50th to 51st on 6 November. The planner's
rules are in [api/transit_api/odds.py](api/transit_api/odds.py), and it doesn't
yet prefer fewer changes.

## How it works

```mermaid
flowchart LR
    drt["DRT's live feeds<br>and timetable"] -->|every 30 s| logger["Logger<br>(Python)"]
    logger --> raw[("Snapshots")]
    raw -->|nightly| pipeline["Pipeline<br>(Python, DuckDB)"]
    raw -->|timetable, nightly| pg[("Postgres")]
    pg --> pipeline
    pipeline --> rollups[("Visits and rollups<br>(Parquet)")]
    rollups --> api["API<br>(FastAPI)"]
    pg --> api
    raw -->|live departures| api
    api --> caddy["Caddy"]
    page["Map<br>(React, MapLibre)"] --> caddy
    caddy --> you(("You"))
```

1. **Log.** DRT's live feeds only cover the buses running now, so the
   logger saves a copy every 30 seconds.
2. **Measure.** Each night the pipeline works out when each bus really left each
   stop, compares it with the timetable, and adds up the results by route, stop
   and hour.
3. **Show.** The API reads those totals, and the map shows them.
4. **Plan.** The API finds ways between stops on the timetable and replays each
   one on the days its buses ran, against the times observed.

All of it runs on one 1 GB Azure VM. GitHub Actions tests every push and
builds the images the VM runs.

| Folder | What's in it |
| --- | --- |
| [`logger/`](logger/README.md) | Polls the live feeds every 30 s and archives every snapshot. Running now. |
| [`pipeline/`](pipeline/OBSERVED_TIMES.md) | Phase 1: turns snapshots into a delay for every stop visit |
| [`api/`](api/README.md), [`web/`](web/README.md), `proxy/` | Phase 2: the FastAPI backend, the React map, and Caddy in front of both |
| [`api/transit_api/csa.py`](api/transit_api/csa.py), [`odds.py`](api/transit_api/odds.py) | Phase 3: the trip planner (a connection scan over the timetable, then a replay of each way on past days) |
| `data/` | The collected data, on the VM only (not in git) |

Start with [logger/README.md](logger/README.md).

Contains public sector information made available under The Regional
Municipality of Durham's
[Open Data Licence](https://durham.ca/en/regional-government/open-data.aspx).
This project isn't affiliated with Durham Region Transit.
