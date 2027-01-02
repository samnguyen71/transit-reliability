import { GeoJSONSource, LngLatBounds, Map, NavigationControl, Popup, setWorkerUrl } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// MapLibre finds its worker next to its own file, which a bundle moves; point it at the
// copy Vite emits instead.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { useEffect, useRef, useState } from "react";
import type { NetworkRoute, RouteDetail, Stop } from "./api";
import { band, BANDS, NO_DATA_COLOR, pct, points, routeColor, routeName } from "./format";

setWorkerUrl(workerUrl);

// OpenFreeMap: OpenStreetMap vector tiles, free, no key. Its attribution shows on the map.
const STYLE = "https://tiles.openfreemap.org/styles/positron";
const DURHAM: [number, number] = [-78.93, 43.93];
// How far the map pans and zooms out: Durham, and Scarborough, where the 900, 920, 921 and
// N1 end. The whole view stays inside this box, so it is wider than the network: any
// tighter and a wide screen could not fit the 618 (to Beaverton) from top to bottom.
const MAX_BOUNDS: [[number, number], [number, number]] = [[-79.75, 43.65], [-78.25, 44.6]];

/** Every route, colored by its on time against the network's (the home view). */
export interface NetworkLayer {
  routes: NetworkRoute[];
  rates: ReadonlyMap<string, number | null>;
  networkRate: number | null;
}

interface Props {
  network: NetworkLayer | null;
  route: RouteDetail | null;
  /** The stop to mark and move to (a stop page, or a search result). */
  stop: Stop | null;
  onStopClick: (stopId: string) => void;
  onRouteClick: (routeId: string) => void;
}

type FC = GeoJSON.FeatureCollection;
const empty: FC = { type: "FeatureCollection", features: [] };

function lines(route: RouteDetail | null): FC {
  if (!route) return empty;
  const color = routeColor(route.route);
  return {
    type: "FeatureCollection",
    features: route.directions
      .filter((d) => d.shape.length > 1)
      .map((d) => ({
        type: "Feature",
        properties: { color },
        geometry: { type: "LineString", coordinates: d.shape },
      })),
  };
}

function networkLines(net: NetworkLayer | null): FC {
  if (!net) return empty;
  const features: GeoJSON.Feature[] = [];
  for (const { route, shapes } of net.routes) {
    const rate = net.rates.get(route.route_id) ?? null;
    const b = band(rate, net.networkRate);
    const label =
      rate == null || net.networkRate == null
        ? "no on-time data"
        : `${pct(rate)} on time (${points(rate, net.networkRate)})`;
    for (const s of shapes) {
      if (s.shape.length < 2) continue;
      features.push({
        type: "Feature",
        properties: {
          route_id: route.route_id,
          label: `${routeName(route)}: ${label}`,
          color: b?.color ?? NO_DATA_COLOR,
          // Worse routes drawn on top, where lines share a road.
          sort: rate == null ? -1 : 1 - rate,
        },
        geometry: { type: "LineString", coordinates: s.shape },
      });
    }
  }
  return { type: "FeatureCollection", features };
}

function bounds(coords: [number, number][]): LngLatBounds | null {
  if (!coords.length) return null;
  return coords.reduce((b, c) => b.extend(c), new LngLatBounds(coords[0], coords[0]));
}

/** The box around most of the points, from the q to the 1-q quantile on each axis: the
 * network's urban core, without the few long rural routes that would otherwise shrink it
 * to a corner. More is trimmed north-south: the network runs along the lake, and the
 * routes to Port Perry and Beaverton reach far north (tried on DRT: at 5% the view
 * still took in Port Perry; at 10% east-west it cut off Courtice). */
function coreBounds(coords: [number, number][], qLon = 0.03, qLat = 0.1): LngLatBounds | null {
  if (coords.length < 2) return bounds(coords);
  const at = (xs: number[], f: number) => xs[Math.min(xs.length - 1, Math.floor(f * xs.length))];
  const lons = coords.map((c) => c[0]).sort((a, b) => a - b);
  const lats = coords.map((c) => c[1]).sort((a, b) => a - b);
  return new LngLatBounds([at(lons, qLon), at(lats, qLat)], [at(lons, 1 - qLon), at(lats, 1 - qLat)]);
}

function stops(route: RouteDetail | null): FC {
  if (!route) return empty;
  const color = routeColor(route.route);
  const seen = new Set<string>();
  const features: GeoJSON.Feature[] = [];
  for (const d of route.directions) {
    for (const s of d.stops) {
      if (seen.has(s.stop_id)) continue;
      seen.add(s.stop_id);
      features.push({
        type: "Feature",
        properties: { stop_id: s.stop_id, name: s.stop_name, timepoint: s.timepoint, color },
        geometry: { type: "Point", coordinates: [s.stop_lon, s.stop_lat] },
      });
    }
  }
  return { type: "FeatureCollection", features };
}

function point(stop: Stop | null, color: string): FC {
  if (!stop) return empty;
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { color },
        geometry: { type: "Point", coordinates: [stop.stop_lon, stop.stop_lat] },
      },
    ],
  };
}

export default function MapView({ network, route, stop, onStopClick, onRouteClick }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<Map | null>(null);
  const [ready, setReady] = useState(false);
  const onClick = useRef(onStopClick);
  onClick.current = onStopClick;
  const onRoute = useRef(onRouteClick);
  onRoute.current = onRouteClick;

  useEffect(() => {
    const m = new Map({
      container: container.current!,
      style: STYLE,
      center: DURHAM,
      zoom: 10,
      maxBounds: MAX_BOUNDS,
      attributionControl: { compact: true },
    });
    map.current = m;
    m.addControl(new NavigationControl({ showCompass: false }), "top-right");
    m.on("load", () => {
      m.addSource("route-lines", { type: "geojson", data: empty });
      m.addSource("route-stops", { type: "geojson", data: empty });
      m.addSource("selected", { type: "geojson", data: empty });
      m.addSource("network", { type: "geojson", data: empty });
      // Lines go under the basemap's labels, so a route never strikes out a town's name.
      const labels = m.getStyle().layers.find((l) => l.type === "symbol")?.id;
      m.addLayer({
        id: "network-casing",
        type: "line",
        source: "network",
        layout: { "line-join": "round", "line-cap": "round", "line-sort-key": ["get", "sort"] },
        paint: { "line-color": "#ffffff", "line-width": ["interpolate", ["linear"], ["zoom"], 9, 3.5, 14, 8] },
      }, labels);
      m.addLayer({
        id: "network-line",
        type: "line",
        source: "network",
        layout: { "line-join": "round", "line-cap": "round", "line-sort-key": ["get", "sort"] },
        paint: {
          "line-color": ["get", "color"],
          "line-width": ["interpolate", ["linear"], ["zoom"], 9, 2, 14, 5],
        },
      }, labels);
      // A white casing under the line keeps it readable over roads of any color.
      m.addLayer({
        id: "route-casing",
        type: "line",
        source: "route-lines",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#ffffff", "line-width": 7 },
      }, labels);
      m.addLayer({
        id: "route-line",
        type: "line",
        source: "route-lines",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": ["get", "color"], "line-width": 4 },
      }, labels);
      // Timepoints (where on time is scored) larger than the other stops.
      m.addLayer({
        id: "route-stops",
        type: "circle",
        source: "route-stops",
        paint: {
          "circle-radius": ["case", ["get", "timepoint"], 6, 3.5],
          "circle-color": "#ffffff",
          "circle-stroke-color": ["get", "color"],
          "circle-stroke-width": ["case", ["get", "timepoint"], 3, 2],
        },
      });
      m.addLayer({
        id: "selected",
        type: "circle",
        source: "selected",
        paint: {
          "circle-radius": 9,
          "circle-color": ["get", "color"],
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 3,
        },
      });

      const popup = new Popup({ closeButton: false, closeOnClick: false, offset: 10 });
      m.on("mouseenter", "route-stops", (e) => {
        const f = e.features?.[0];
        if (!f) return;
        m.getCanvas().style.cursor = "pointer";
        popup
          .setLngLat((f.geometry as GeoJSON.Point).coordinates as [number, number])
          .setText(String(f.properties.name))
          .addTo(m);
      });
      m.on("mouseleave", "route-stops", () => {
        m.getCanvas().style.cursor = "";
        popup.remove();
      });
      // A line's route and its on time on hover; a click opens the route.
      const routePopup = new Popup({ closeButton: false, closeOnClick: false, offset: 8 });
      m.on("mousemove", "network-line", (e) => {
        const f = e.features?.[0];
        if (!f) return;
        m.getCanvas().style.cursor = "pointer";
        routePopup.setLngLat(e.lngLat).setText(String(f.properties.label)).addTo(m);
      });
      m.on("mouseleave", "network-line", () => {
        m.getCanvas().style.cursor = "";
        routePopup.remove();
      });
      m.on("click", "network-line", (e) => {
        const id = e.features?.[0]?.properties.route_id;
        if (id != null) {
          routePopup.remove();
          onRoute.current(String(id));
        }
      });
      m.on("click", "route-stops", (e) => {
        const id = e.features?.[0]?.properties.stop_id;
        if (id != null) onClick.current(String(id));
      });
      setReady(true);
    });
    return () => {
      m.remove();
      map.current = null;
    };
  }, []);

  // The route: draw it, and fit the view to it when it changes.
  const routeId = route?.route.route_id;
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    (m.getSource("route-lines") as GeoJSONSource).setData(lines(route));
    (m.getSource("route-stops") as GeoJSONSource).setData(stops(route));
    const b = bounds(
      route?.directions.flatMap((d) =>
        d.shape.length ? d.shape : d.stops.map((s) => [s.stop_lon, s.stop_lat] as [number, number]),
      ) ?? [],
    );
    if (b) m.fitBounds(b, { padding: 48, maxZoom: 15, duration: 600 });
    // route changes on every refetch; only a new route id should move the view.
  }, [ready, routeId, route !== null]);

  // The network: redraw when the rates change (the day-type filter); fit the view to it
  // when it appears (the home view).
  const shown = network !== null && network.routes.length > 0;
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    (m.getSource("network") as GeoJSONSource).setData(networkLines(network));
  }, [ready, network]);
  useEffect(() => {
    const m = map.current;
    if (!m || !ready || !network) return;
    const b = coreBounds(network.routes.flatMap((r) => r.shapes.flatMap((s) => s.shape)));
    if (b) m.fitBounds(b, { padding: 32, duration: 600 });
  }, [ready, shown]);

  // The stop: mark it, and bring it into view.
  const stopId = stop?.stop_id;
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    (m.getSource("selected") as GeoJSONSource).setData(point(stop, routeColor(route?.route)));
    if (stop) {
      m.easeTo({ center: [stop.stop_lon, stop.stop_lat], zoom: Math.max(m.getZoom(), 14), duration: 600 });
    }
  }, [ready, stopId, routeId]);

  return (
    <div className="map-wrap">
      <div ref={container} className="map" role="region" aria-label="Map" />
      {shown && network.networkRate != null && (
        <div className="legend" aria-label="Map legend">
          <strong>On time vs the network's {pct(network.networkRate)}</strong>
          <ul>
            {BANDS.map((b) => (
              <li key={b.label}>
                <span className="swatch" style={{ background: b.color }} aria-hidden />
                {b.label}
              </li>
            ))}
          </ul>
          {/* On a phone, where the map is small: one row, worse to better. */}
          <p className="legend-row" aria-hidden>
            worse
            {[...BANDS].reverse().map((b) => (
              <span key={b.label} className="swatch" style={{ background: b.color }} />
            ))}
            better
          </p>
        </div>
      )}
    </div>
  );
}
