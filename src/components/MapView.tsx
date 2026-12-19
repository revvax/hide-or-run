"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import type { GeoJSONSource, Map as MlMap } from "maplibre-gl";
import { offsetM, type Area, type LngLat, type PoiKind, type Team } from "@/engine";

export interface MapPoi { kind: PoiKind; pos: LngLat }
export interface MapPlayer { pos: LngLat; team: Team; status: "free" | "caught"; mine?: boolean }
export interface MapPing { pos: LngLat; radiusM: number }

interface Props {
  area: Area;
  pois: MapPoi[];
  players: MapPlayer[];
  route: LngLat[] | null;
  waypoints: LngLat[];
  pings: MapPing[];
  onMapClick?: (p: LngLat) => void;
}

function circle(center: LngLat, radiusM: number): LngLat[] {
  const pts: LngLat[] = [];
  for (let i = 0; i <= 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    pts.push(offsetM(center, radiusM * Math.cos(a), radiusM * Math.sin(a)));
  }
  return pts;
}

const EMPTY = { type: "FeatureCollection", features: [] } as never;
const SOURCES = ["area", "pings", "route", "pois", "players", "waypoints"];

export default function MapView({ area, pois, players, route, waypoints, pings, onMapClick }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const clickRef = useRef(onMapClick);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    clickRef.current = onMapClick;
  }, [onMapClick]);

  useEffect(() => {
    let map: MlMap | undefined;
    let disposed = false;
    (async () => {
      const maplibre = await import("maplibre-gl");
      if (disposed || !el.current) return;
      maplibre.setWorkerUrl(new URL("/maplibre/maplibre-gl-worker.mjs", window.location.origin).href);
      map = new maplibre.Map({
        container: el.current,
        center: area.center,
        zoom: area.radiusM > 6000 ? 10.5 : 12.3,
        style: {
          version: 8,
          sources: {
            osm: { type: "raster", tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"], tileSize: 256, attribution: "© OpenStreetMap-Mitwirkende" },
          },
          layers: [{ id: "osm", type: "raster", source: "osm" }],
        },
      });
      map.on("load", () => {
        if (!map) return;
        for (const id of SOURCES) map.addSource(id, { type: "geojson", data: EMPTY });
        map.addLayer({ id: "area", type: "line", source: "area", paint: { "line-color": "#0ea5e9", "line-width": 2, "line-dasharray": [2, 2] } });
        map.addLayer({ id: "pings", type: "fill", source: "pings", paint: { "fill-color": "#ef4444", "fill-opacity": 0.15 } });
        map.addLayer({ id: "route", type: "line", source: "route", paint: { "line-color": "#22c55e", "line-width": 5 } });
        map.addLayer({
          id: "pois", type: "circle", source: "pois",
          paint: {
            "circle-radius": 7, "circle-stroke-width": 2, "circle-stroke-color": "#fff",
            "circle-color": ["match", ["get", "kind"], "bar", "#f59e0b", "bag", "#a855f7", "shelter", "#3b82f6", "camera", "#111827", "#999"],
          },
        });
        map.addLayer({ id: "waypoints", type: "circle", source: "waypoints", paint: { "circle-radius": 5, "circle-color": "#fff", "circle-stroke-color": "#16a34a", "circle-stroke-width": 3 } });
        map.addLayer({
          id: "players", type: "circle", source: "players",
          paint: {
            "circle-radius": ["case", ["==", ["get", "mine"], true], 11, 9],
            "circle-stroke-width": 3, "circle-stroke-color": "#0f172a",
            "circle-color": ["case", ["==", ["get", "status"], "caught"], "#64748b", ["==", ["get", "team"], "hider"], "#22c55e", "#ef4444"],
          },
        });
        map.on("click", (e) => clickRef.current?.([e.lngLat.lng, e.lngLat.lat]));
        setReady(true);
      });
      mapRef.current = map;
    })();
    return () => {
      disposed = true;
      map?.remove();
      mapRef.current = null;
      setReady(false);
    };
    // Karte wird einmal pro Partie aufgebaut
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const set = (id: string, features: unknown[]) =>
      (map.getSource(id) as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features } as never);
    const pt = (pos: LngLat, properties: object) => ({ type: "Feature", properties, geometry: { type: "Point", coordinates: pos } });
    set("area", [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: circle(area.center, area.radiusM) } }]);
    set("pois", pois.map((p) => pt(p.pos, { kind: p.kind })));
    set("players", players.map((p) => pt(p.pos, { team: p.team, status: p.status, mine: !!p.mine })));
    set("route", route && route.length > 1 ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: route } }] : []);
    set("waypoints", waypoints.map((w) => pt(w, {})));
    set("pings", pings.map((k) => ({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [circle(k.pos, k.radiusM)] } })));
  }, [area, pois, players, route, waypoints, pings, ready]);

  return <div ref={el} className="min-h-[45%] flex-1" />;
}
