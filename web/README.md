# Map

The page: a map of each route with how often its buses run on time, stop search, live
departures, on time by hour, and a trip planner. React, TypeScript and [MapLibre](https://maplibre.org),
built with Vite. The base map is [OpenFreeMap](https://openfreemap.org) (OpenStreetMap
data, no key). Everything it shows comes from the API at `/api`.

## Run it on your computer

Start the API first (see `api/README.md`), then:

```bash
npm install
npm run dev          # http://localhost:5173
```

Vite passes `/api/...` to the API at http://127.0.0.1:8000. To use the VM's data
instead, which has live departures (yours has no `raw/` snapshots):

```bash
API_URL=https://drt-reliability.northcentralus.cloudapp.azure.com/api npm run dev
```

`npm test` runs the tests (Vitest), and `npm run build` typechecks and writes `dist/`. CI
runs both on every push. If the tests fail on Windows with "Cannot read properties of
undefined (reading 'config')", the terminal's path starts with a small `c:`; `cd` to the
same folder with a capital `C:`.

## On the VM

`web/Dockerfile` builds the page and copies it into Caddy's image; the `proxy` service
in `docker-compose.yml` is that image. CI builds it and the VM pulls it: see "Deploy" in
[api/README.md](../api/README.md).

## How it's laid out

| File | What it does |
| --- | --- |
| `src/App.tsx` | The panel and the map; which view is open (`#/route/917`, `#/stop/93622`, `#/plan?from=2576&to=698&by=09:00`, `#/about`) |
| `src/Home.tsx` | The network's on time, overall and by hour; stop search; routes by number or least on time |
| `src/About.tsx` | How it's measured |
| `src/RouteView.tsx` | A route: first stop, timepoints and last stop per direction, by hour |
| `src/StopView.tsx` | A stop: next departures (refreshed every 30 s) and on time per route |
| `src/PlanView.tsx` | The trip planner: two stops and an arrive-by time, then ways there with how often each made it |
| `src/MapView.tsx` | The map: the route's path and stops, the selected stop |
| `src/HourChart.tsx` | On time by scheduled hour, with a table view |
| `src/format.ts` | How numbers read: percentages, delays, the map's color bands, the planner's times and odds |
| `src/hooks.ts` | Fetching from the API, and the view in the URL's `#` |
| `src/api.ts` | The API's response types (from `api/transit_api/models.py`) and `getJSON` |

**On time** is the README's measure: departures from timepoints between 1 minute early
and 5 minutes late, and last-stop arrivals no more than 5 minutes late. Rates are summed
counts over the window (the API's last 28 days by default), never averages of daily rates.
