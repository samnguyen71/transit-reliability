import { GeoJSONSource, LngLatBounds, Map, NavigationControl, Popup, setWorkerUrl } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// MapLibre finds its worker next to its own file, which a bundle moves; point it at the
// copy Vite emits instead.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { useEffect, useRef, useState } from "react";
import type { RouteDetail, Stop } from "./api";
import { routeColor } from "./format";

setWorkerUrl(workerUrl);

// OpenFreeMap: OpenStreetMap vector tiles, free, no key. Its attribution shows on the map.
const STYLE = "https://tiles.openfreemap.org/styles/positron";
const DURHAM: [number, number] = [-78.93, 43.93];

interface Props {
  route: RouteDetail | null;
  /** The stop to mark and move to (a stop page, or a search result). */
  stop: Stop | null;
  onStopClick: (stopId: string) => void;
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

export default function MapView({ route, stop, onStopClick }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<Map | null>(null);
  const [ready, setReady] = useState(false);
  const onClick = useRef(onStopClick);
  onClick.current = onStopClick;

  useEffect(() => {
    const m = new Map({
      container: container.current!,
      style: STYLE,
      center: DURHAM,
      zoom: 10,
      attributionControl: { compact: true },
    });
    map.current = m;
    m.addControl(new NavigationControl({ showCompass: false }), "top-right");
    m.on("load", () => {
      m.addSource("route-lines", { type: "geojson", data: empty });
      m.addSource("route-stops", { type: "geojson", data: empty });
      m.addSource("selected", { type: "geojson", data: empty });
      // A white casing under the line keeps it readable over roads of any color.
      m.addLayer({
        id: "route-casing",
        type: "line",
        source: "route-lines",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#ffffff", "line-width": 7 },
      });
      m.addLayer({
        id: "route-line",
        type: "line",
        source: "route-lines",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": ["get", "color"], "line-width": 4 },
      });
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
    const coords = route?.directions.flatMap((d) =>
      d.shape.length ? d.shape : d.stops.map((s) => [s.stop_lon, s.stop_lat] as [number, number]),
    );
    if (coords?.length) {
      const b = coords.reduce((b, c) => b.extend(c), new LngLatBounds(coords[0], coords[0]));
      m.fitBounds(b, { padding: 48, maxZoom: 15, duration: 600 });
    }
    // route changes on every refetch; only a new route id should move the view.
  }, [ready, routeId, route !== null]);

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

  return <div ref={container} className="map" role="region" aria-label="Map" />;
}
