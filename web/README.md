# Map

The page: a map of each route with how often its buses run on time, stop search, live
departures, and on time by hour. React, TypeScript and [MapLibre](https://maplibre.org),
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

`npm run build` typechecks and writes `dist/`. CI runs it on every push.

## On the VM

`web/Dockerfile` builds the page and copies it into Caddy's image; the `proxy` service
in `docker-compose.yml` is that image. After pulling a change to `web/`:

```bash
docker compose up -d --build proxy
```

`npm ci` and the build run on the VM. Avoid 00:30 UTC, when the nightly job needs most
of its memory.

## How it's laid out

| File | What it does |
| --- | --- |
| `src/App.tsx` | The panel and the map; which view is open (`#/route/917`, `#/stop/93622`) |
| `src/Home.tsx` | The network's on time, stop search, routes by number or least on time |
| `src/RouteView.tsx` | A route: first stop, timepoints and last stop per direction, by hour |
| `src/StopView.tsx` | A stop: next departures (refreshed every 30 s) and on time per route |
| `src/MapView.tsx` | The map: the route's path and stops, the selected stop |
| `src/HourChart.tsx` | On time by scheduled hour, with a table view |
| `src/api.ts` | The API's response types (from `api/transit_api/models.py`) and `getJSON` |

**On time** is the README's measure: departures from timepoints between 1 minute early
and 5 minutes late, and last-stop arrivals no more than 5 minutes late. Rates are summed
counts over the window (the API's last 28 days by default), never averages of daily rates.
