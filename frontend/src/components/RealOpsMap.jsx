import React, { useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  AlertTriangle,
  Crosshair,
  Layers,
  Maximize2,
  Minimize2,
  Navigation,
  Satellite,
  Warehouse,
  X,
} from "lucide-react";
import { formatGpsAge, gpsStatusStyle } from "../utils/gpsFreshness";

const DEFAULT_SECTOR_CENTER = [77.392, 28.655];

const CARTO_DARK_STYLE =
  "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";

const OSM_DARK_STYLE = {
  version: 8,
  sources: {
    "osm-raster": {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      attribution: "© OpenStreetMap contributors",
    },
  },
  layers: [
    {
      id: "osm-dark-layer",
      type: "raster",
      source: "osm-raster",
      paint: {
        "raster-brightness-min": 0.14,
        "raster-brightness-max": 0.78,
        "raster-saturation": -0.35,
        "raster-contrast": 0.18,
      },
    },
  ],
};

const SATELLITE_STYLE = {
  version: 8,
  sources: {
    "esri-satellite": {
      type: "raster",
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 17,
      attribution:
        "Tiles © Esri — Esri, Maxar, Earthstar Geographics, GIS User Community",
    },
  },
  layers: [
    {
      id: "esri-satellite-layer",
      type: "raster",
      source: "esri-satellite",
      minzoom: 0,
      maxzoom: 19,
    },
  ],
};

function getMapStyle(mode) {
  if (mode === "satellite") return SATELLITE_STYLE;
  if (mode === "osm") return OSM_DARK_STYLE;
  return CARTO_DARK_STYLE;
}

/**
 * Enhance CARTO Dark Matter vector contrast using native MapLibre paint properties
 * (never global CSS filters) so major vs minor roads, buildings, and labels stay crisp.
 */
function enhanceDarkVectorReadability(map) {
  try {
    const layers = map.getStyle()?.layers || [];
    for (const layer of layers) {
      const id = (layer.id || "").toLowerCase();
      if (layer.type === "background") {
        map.setPaintProperty(layer.id, "background-color", "#121923");
      } else if (layer.type === "fill" && id.includes("water")) {
        map.setPaintProperty(layer.id, "fill-color", "#0D2438");
      } else if (layer.type === "fill" && id.includes("building")) {
        map.setPaintProperty(layer.id, "fill-color", "#1C2738");
        map.setPaintProperty(layer.id, "fill-outline-color", "#2C3B52");
      } else if (
        layer.type === "line" &&
        (id.includes("road") || id.includes("highway") || id.includes("bridge") || id.includes("tunnel"))
      ) {
        if (id.includes("casing")) {
          map.setPaintProperty(layer.id, "line-color", "#0D131C");
        } else if (
          id.includes("motorway") ||
          id.includes("trunk") ||
          id.includes("primary")
        ) {
          map.setPaintProperty(layer.id, "line-color", "#607FA3");
        } else if (id.includes("secondary") || id.includes("tertiary")) {
          map.setPaintProperty(layer.id, "line-color", "#455E7B");
        } else {
          map.setPaintProperty(layer.id, "line-color", "#304358");
        }
      } else if (layer.type === "symbol") {
        if (id.includes("road") || id.includes("place") || id.includes("label")) {
          map.setPaintProperty(layer.id, "text-color", "#CBD5E1");
          map.setPaintProperty(layer.id, "text-halo-color", "#0B0F14");
          map.setPaintProperty(layer.id, "text-halo-width", 1.2);
        }
      }
    }
  } catch {
    // Ignore third-party style mutations cleanly if style lacks a property
  }
}

function buildRoutesFeatureCollection(missions, selectedMissionId) {
  const features = [];
  for (const m of missions || []) {
    if (!m.route_geojson || m.status === "Cancelled" || m.status === "Delivered") {
      continue;
    }
    features.push({
      type: "Feature",
      properties: {
        mission_id: m.id,
        selected: m.id === selectedMissionId ? 1 : 0,
        fallback: m.route_fallback ? 1 : 0,
      },
      geometry: m.route_geojson,
    });
  }
  return { type: "FeatureCollection", features };
}

export default function RealOpsMap({
  emergencies = [],
  teams = [],
  supplyCentres = [],
  missions = [],
  selectedEmergencyId = null,
  selectedMissionId = null,
  selectedTeamId = null,
  onSelectEmergency,
  onSelectTeam,
  pickerMode = false,
  pickedLocation = null,
  onPickLocation,
  centerOn = null,
  heightClass = "h-[500px]",
}) {
  const containerRef = useRef(null);
  const mountedRef = useRef(false);
  const mapRef = useRef(null);
  const mapReadyRef = useRef(false);
  const domMarkersRef = useRef({
    centres: new Map(),
    emergencies: new Map(),
    teams: new Map(),
    picked: null,
  });
  const styleFallbackRef = useRef(false);
  const lastCenterRef = useRef(null);
  const prevBaseStyleRef = useRef("dark");

  const [baseStyle, setBaseStyle] = useState("dark");
  const [tileError, setTileError] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [compactLabels, setCompactLabels] = useState(false);
  const [inspectedItem, setInspectedItem] = useState(null); // { kind: 'emergency'|'team'|'centre', id }

  const pickerCallbackRef = useRef(onPickLocation);
  pickerCallbackRef.current = onPickLocation;
  const pickerModeRef = useRef(pickerMode);
  pickerModeRef.current = pickerMode;
  const baseStyleRef = useRef(baseStyle);
  baseStyleRef.current = baseStyle;

  const routesGeoJson = useMemo(
    () => buildRoutesFeatureCollection(missions, selectedMissionId),
    [missions, selectedMissionId]
  );
  const routesRef = useRef(routesGeoJson);
  routesRef.current = routesGeoJson;

  const clearAllDomMarkers = () => {
    const store = domMarkersRef.current;
    for (const key of ["centres", "emergencies", "teams"]) {
      const markerMap = store[key];
      if (markerMap instanceof Map) {
        markerMap.forEach((entry) => {
          if (entry?.el) {
            entry.el.onclick = null;
          }
          entry?.marker?.remove();
        });
        markerMap.clear();
      }
    }
    if (store.picked) {
      store.picked.remove();
      store.picked = null;
    }
  };

  const syncRouteLayer = () => {
    const map = mapRef.current;
    if (!mountedRef.current || !map || !mapReadyRef.current) return;
    try {
      if (!map.getStyle()) return;
      if (!map.getSource("real-routes-src")) {
        map.addSource("real-routes-src", {
          type: "geojson",
          data: routesRef.current,
        });
        map.addLayer({
          id: "real-routes-casing",
          type: "line",
          source: "real-routes-src",
          paint: {
            "line-color": "#090D12",
            "line-width": ["case", ["==", ["get", "selected"], 1], 7, 5],
            "line-opacity": 0.92,
          },
          layout: { "line-cap": "round", "line-join": "round" },
        });
        map.addLayer({
          id: "real-routes-line",
          type: "line",
          source: "real-routes-src",
          paint: {
            "line-color": [
              "case",
              ["==", ["get", "fallback"], 1],
              "#F59E0B",
              ["==", ["get", "selected"], 1],
              "#00C2A8",
              "#38BDF8",
            ],
            "line-width": ["case", ["==", ["get", "selected"], 1], 4, 2.75],
            "line-dasharray": [2, 1.5],
            "line-opacity": 0.96,
          },
          layout: { "line-cap": "round", "line-join": "round" },
        });
      } else {
        map.getSource("real-routes-src").setData(routesRef.current);
      }
    } catch {
      // Ignore transient style-reload errors while style is switching
    }
  };

  // Initialize MapLibre once — never recreate on WebSocket updates
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return undefined;
    mountedRef.current = true;
    styleFallbackRef.current = false;
    prevBaseStyleRef.current = baseStyleRef.current;
    maplibregl.setWorkerUrl(maplibreWorkerUrl);

    const initialCenter = centerOn
      ? [centerOn[1], centerOn[0]]
      : pickedLocation
        ? [pickedLocation.longitude, pickedLocation.latitude]
        : DEFAULT_SECTOR_CENTER;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: getMapStyle(baseStyleRef.current),
      center: initialCenter,
      zoom: pickerMode ? 12.6 : 11.7,
      pitch: 0,
      bearing: 0,
      attributionControl: true,
    });

    map.addControl(
      new maplibregl.NavigationControl({ showCompass: true, visualizePitch: false }),
      "top-right"
    );

    const handleReady = () => {
      if (!mountedRef.current || mapRef.current !== map) return;
      mapReadyRef.current = true;
      setTileError(null);
      if (baseStyleRef.current === "dark") {
        enhanceDarkVectorReadability(map);
      }
      syncRouteLayer();
    };

    map.on("load", handleReady);
    map.on("style.load", handleReady);
    map.on("zoom", () => {
      if (!mountedRef.current || mapRef.current !== map) return;
      setCompactLabels(map.getZoom() < 11.5);
    });
    map.on("error", (ev) => {
      if (!mountedRef.current || mapRef.current !== map) return;
      const msg = ev?.error?.message || "";
      if (!styleFallbackRef.current && baseStyleRef.current === "dark" && msg.includes("Failed")) {
        styleFallbackRef.current = true;
        setTileError("CARTO Dark failed — switched to OpenStreetMap fallback.");
        setBaseStyle("osm");
      }
    });

    map.on("click", (ev) => {
      if (!mountedRef.current || mapRef.current !== map) return;
      if (pickerModeRef.current && pickerCallbackRef.current) {
        pickerCallbackRef.current({
          latitude: Number(ev.lngLat.lat.toFixed(6)),
          longitude: Number(ev.lngLat.lng.toFixed(6)),
        });
      } else {
        setInspectedItem(null);
      }
    });

    const ro = new ResizeObserver(() => {
      if (!mountedRef.current || mapRef.current !== map) return;
      map.resize();
    });
    ro.observe(containerRef.current);

    mapRef.current = map;

    return () => {
      mountedRef.current = false;
      ro.disconnect();
      clearAllDomMarkers();
      mapRef.current = null;
      mapReadyRef.current = false;
      map.remove();
    };
  }, []);

  // Ensure resize happens immediately when fullscreen toggles
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const t = setTimeout(() => {
      if (mountedRef.current && mapRef.current === map) {
        map.resize();
      }
    }, 60);
    return () => clearTimeout(t);
  }, [isFullscreen]);

  // Switch basemap style cleanly (skip redundant setStyle on initial mount)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || prevBaseStyleRef.current === baseStyle) return;
    prevBaseStyleRef.current = baseStyle;
    mapReadyRef.current = false;
    map.setStyle(getMapStyle(baseStyle));
  }, [baseStyle]);

  // Keep GeoJSON route polylines up to date
  useEffect(() => {
    syncRouteLayer();
  }, [routesGeoJson]);

  // Only flyTo when explicit centerOn coordinates meaningfully change
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !centerOn) return;
    const [lat, lon] = centerOn;
    const prev = lastCenterRef.current;
    if (prev && Math.abs(prev[0] - lat) < 0.0001 && Math.abs(prev[1] - lon) < 0.0001) {
      return;
    }
    lastCenterRef.current = [lat, lon];
    map.flyTo({ center: [lon, lat], zoom: 13.2, duration: 650 });
  }, [centerOn]);

  // Sync DOM markers: Supply Centres, Emergencies, Rescue Teams (consistent freshness), Picked Pin
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mountedRef.current) return;

    // 1. Supply Centres
    const centreMarkers = domMarkersRef.current.centres;
    const validCentreIds = new Set();
    for (const sc of supplyCentres || []) {
      validCentreIds.add(sc.id);
      let entry = centreMarkers.get(sc.id);
      if (!entry) {
        const el = document.createElement("button");
        el.type = "button";
        el.style.cursor = "pointer";
        el.style.background = "transparent";
        el.style.border = "none";
        el.style.padding = "0";
        el.onclick = (e) => {
          e.stopPropagation();
          setInspectedItem({ kind: "centre", id: sc.id });
        };
        const marker = new maplibregl.Marker({ element: el, anchor: "center" })
          .setLngLat([sc.longitude, sc.latitude])
          .addTo(map);
        entry = { marker, el };
        centreMarkers.set(sc.id, entry);
      }
      entry.el.title = `Depot: ${sc.name} · ${sc.address}`;
      const shortName = sc.name.split(" ")[0];
      entry.el.innerHTML = `<div style="display:flex;align-items:center;gap:4px;padding:3px 7px;background:#111820;border:1.5px solid #38BDF8;border-radius:3px;color:#E6EDF3;font:600 11px Inter,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.7);white-space:nowrap;">
        <span style="color:#38BDF8;font-size:10px;">■</span>
        <span>${(compactLabels ? shortName : sc.name).replace(/</g, "&lt;")}</span>
      </div>`;
    }
    for (const [id, entry] of centreMarkers.entries()) {
      if (!validCentreIds.has(id)) {
        if (entry?.el) entry.el.onclick = null;
        entry.marker.remove();
        centreMarkers.delete(id);
      }
    }

    // 2. Real Emergency Markers
    const emMarkers = domMarkersRef.current.emergencies;
    const validEmIds = new Set();
    for (const em of emergencies || []) {
      if (em.latitude == null || em.longitude == null || em.status === "Cancelled") continue;
      validEmIds.add(em.id);
      const isSelected = em.id === selectedEmergencyId || (inspectedItem?.kind === "emergency" && inspectedItem.id === em.id);
      const isDelivered = em.status === "Delivered";
      const color = isDelivered
        ? "#10B981"
        : em.priority === "Critical"
          ? "#FF4D4F"
          : em.priority === "High"
            ? "#F59E0B"
            : "#38BDF8";

      let entry = emMarkers.get(em.id);
      if (!entry) {
        const el = document.createElement("button");
        el.type = "button";
        el.style.cursor = "pointer";
        el.style.background = "transparent";
        el.style.border = "none";
        el.style.padding = "0";
        el.onclick = (e) => {
          e.stopPropagation();
          onSelectEmergency?.(em.id);
          setInspectedItem({ kind: "emergency", id: em.id });
        };
        const marker = new maplibregl.Marker({ element: el, anchor: "center" })
          .setLngLat([em.longitude, em.latitude])
          .addTo(map);
        entry = { marker, el };
        emMarkers.set(em.id, entry);
      } else {
        entry.marker.setLngLat([em.longitude, em.latitude]);
      }

      const pulseClass = em.priority === "Critical" && !isDelivered ? "animate-ping" : "";
      entry.el.title = `${em.id} (${em.priority}) · ${em.emergency_type} · Entered: ${em.location_label}`;
      entry.el.innerHTML = `<div style="position:relative;display:flex;align-items:center;justify-content:center;">
        ${
          pulseClass
            ? `<span style="position:absolute;width:24px;height:24px;border-radius:9999px;background:${color};opacity:0.4;" class="${pulseClass}"></span>`
            : ""
        }
        <div style="position:relative;display:flex;align-items:center;gap:4px;padding:3px 7px;background:${isSelected ? color : "#0B0F14"};color:${isSelected ? "#0B0F14" : "#E6EDF3"};border:2px solid ${color};border-radius:9999px;font:700 10px monospace;box-shadow:0 2px 10px rgba(0,0,0,.8);">
          <span style="width:7px;height:7px;border-radius:9999px;background:${isSelected ? "#0B0F14" : color};"></span>
          <span>${compactLabels ? em.id.slice(0, 9) : em.id}</span>
        </div>
      </div>`;
    }
    for (const [id, entry] of emMarkers.entries()) {
      if (!validEmIds.has(id)) {
        if (entry?.el) entry.el.onclick = null;
        entry.marker.remove();
        emMarkers.delete(id);
      }
    }

    // 3. Rescue Teams — Strict Freshness Matching:
    // Live = teal/green | Stale = amber | Outdated = muted gray (dashed) | No GPS Fix = NO marker
    const teamMarkers = domMarkersRef.current.teams;
    const validTeamIds = new Set();
    for (const t of teams || []) {
      if (
        t.latitude == null ||
        t.longitude == null ||
        t.gps_status === "No GPS Fix"
      ) {
        continue;
      }
      validTeamIds.add(t.id);
      const isSelected = t.id === selectedTeamId || (inspectedItem?.kind === "team" && inspectedItem.id === t.id);
      const st = gpsStatusStyle(t.gps_status);
      const isOutdated = t.gps_status === "Outdated";

      let entry = teamMarkers.get(t.id);
      if (!entry) {
        const el = document.createElement("button");
        el.type = "button";
        el.style.cursor = "pointer";
        el.style.background = "transparent";
        el.style.border = "none";
        el.style.padding = "0";
        el.onclick = (e) => {
          e.stopPropagation();
          onSelectTeam?.(t.id);
          setInspectedItem({ kind: "team", id: t.id });
        };
        const marker = new maplibregl.Marker({ element: el, anchor: "center" })
          .setLngLat([t.longitude, t.latitude])
          .addTo(map);
        entry = { marker, el };
        teamMarkers.set(t.id, entry);
      } else {
        entry.marker.setLngLat([t.longitude, t.latitude]);
      }

      const ageText = formatGpsAge(t.gps_age_seconds);
      entry.el.title = `${t.team_name} · GPS: ${t.gps_status} (${ageText})${
        t.gps_accuracy_m != null ? ` · ±${Math.round(t.gps_accuracy_m)}m` : ""
      }`;
      entry.el.innerHTML = `<div style="display:flex;align-items:center;gap:4px;padding:3px 7px;background:${
        isSelected ? st.markerBorder : st.markerBg
      };color:${isSelected ? "#0B0F14" : isOutdated ? "#94A3B8" : "#E6EDF3"};border:2px ${
        isOutdated ? "dashed" : "solid"
      } ${st.markerBorder};opacity:${isOutdated ? "0.78" : "1"};border-radius:4px;font:700 10px Inter,sans-serif;box-shadow:0 3px 10px rgba(0,0,0,.78);white-space:nowrap;">
        <span style="color:${isSelected ? "#0B0F14" : st.markerBorder};">▲</span>
        <span>${t.team_name.split(" ")[0]}</span>
        ${
          t.gps_status !== "Live"
            ? `<span style="font:600 9px monospace;opacity:0.9;">(${t.gps_status})</span>`
            : ""
        }
      </div>`;
    }
    for (const [id, entry] of teamMarkers.entries()) {
      if (!validTeamIds.has(id)) {
        if (entry?.el) entry.el.onclick = null;
        entry.marker.remove();
        teamMarkers.delete(id);
      }
    }

    // 4. Picker coordinate pin (Report Emergency page)
    if (pickerMode && pickedLocation?.latitude != null && pickedLocation?.longitude != null) {
      if (!domMarkersRef.current.picked) {
        const pin = document.createElement("div");
        pin.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;">
          <div style="padding:2px 6px;background:#00C2A8;color:#0B0F14;border-radius:3px;font:700 10px monospace;box-shadow:0 2px 8px rgba(0,0,0,.6);">SELECTED PIN</div>
          <div style="width:12px;height:12px;margin-top:2px;border-radius:9999px;background:#FF4D4F;border:2px solid #fff;"></div>
        </div>`;
        domMarkersRef.current.picked = new maplibregl.Marker({ element: pin, anchor: "bottom" })
          .setLngLat([pickedLocation.longitude, pickedLocation.latitude])
          .addTo(map);
      } else {
        domMarkersRef.current.picked.setLngLat([
          pickedLocation.longitude,
          pickedLocation.latitude,
        ]);
      }
    } else if (domMarkersRef.current.picked) {
      domMarkersRef.current.picked.remove();
      domMarkersRef.current.picked = null;
    }
  }, [
    emergencies,
    teams,
    supplyCentres,
    selectedEmergencyId,
    selectedTeamId,
    inspectedItem,
    compactLabels,
    pickerMode,
    pickedLocation,
  ]);

  const inspectedEntity = useMemo(() => {
    if (!inspectedItem) return null;
    if (inspectedItem.kind === "emergency") {
      const em = emergencies.find((e) => e.id === inspectedItem.id);
      return em ? { kind: "emergency", data: em } : null;
    }
    if (inspectedItem.kind === "team") {
      const tm = teams.find((t) => t.id === inspectedItem.id);
      return tm ? { kind: "team", data: tm } : null;
    }
    if (inspectedItem.kind === "centre") {
      const sc = supplyCentres.find((c) => c.id === inspectedItem.id);
      return sc ? { kind: "centre", data: sc } : null;
    }
    return null;
  }, [inspectedItem, emergencies, teams, supplyCentres]);

  const handleRecenter = () => {
    const map = mapRef.current;
    if (!map) return;
    map.flyTo({
      center: pickedLocation
        ? [pickedLocation.longitude, pickedLocation.latitude]
        : DEFAULT_SECTOR_CENTER,
      zoom: pickerMode ? 12.6 : 11.7,
      pitch: 0,
      bearing: 0,
      duration: 500,
    });
  };

  return (
    <div
      className={`overflow-hidden rounded-sm border border-cmd-border/70 bg-cmd-bg ${
        isFullscreen
          ? "fixed inset-2 z-50 h-auto w-auto"
          : `relative w-full ${heightClass}`
      }`}
    >
      <div
        ref={containerRef}
        className={`h-full w-full ${pickerMode ? "cursor-crosshair" : ""}`}
      />

      {/* Top-Left Prototype Notice / Picker Hint */}
      <div className="pointer-events-none absolute top-2.5 left-2.5 z-10 flex flex-col gap-1 max-w-[calc(100%-60px)]">
        <div className="pointer-events-auto inline-flex flex-wrap items-center gap-2 rounded-sm border border-cmd-accent/40 bg-cmd-surface/90 px-2.5 py-1 text-[11px] text-cmd-text backdrop-blur-sm">
          <span className="h-2 w-2 rounded-full bg-cmd-accent" />
          <span className="font-semibold text-cmd-accent">
            Real Operations Map
          </span>
          <span className="text-cmd-muted">· Academic Prototype (Not Certified)</span>
        </div>

        {pickerMode && (
          <div className="inline-flex items-center gap-1.5 rounded-sm border border-cmd-border bg-cmd-surface/90 px-2.5 py-1 text-xs text-cmd-text">
            <Crosshair className="h-3.5 w-3.5 text-cmd-accent" />
            <span>Tap anywhere on the map to set incident coordinates</span>
          </div>
        )}

        {tileError && (
          <div className="inline-flex items-center gap-1.5 rounded-sm border border-cmd-warning/50 bg-cmd-surface/95 px-2.5 py-1 text-xs text-cmd-warning">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>{tileError}</span>
          </div>
        )}
      </div>

      {/* Click-to-Inspect Popover Card */}
      {inspectedEntity && (
        <div className="absolute top-14 right-2.5 z-20 w-72 rounded-sm border border-cmd-border bg-cmd-surface/95 p-3 text-xs shadow-2xl backdrop-blur-sm space-y-1.5">
          <div className="flex items-start justify-between gap-2 border-b border-cmd-border/60 pb-1.5">
            {inspectedEntity.kind === "emergency" && (
              <div>
                <div className="font-mono font-semibold text-cmd-text">
                  {inspectedEntity.data.id}
                </div>
                <div className="text-cmd-muted">
                  {inspectedEntity.data.emergency_type} · {inspectedEntity.data.priority}
                </div>
              </div>
            )}
            {inspectedEntity.kind === "team" && (
              <div>
                <div className="font-semibold text-cmd-text">
                  {inspectedEntity.data.team_name}
                </div>
                <div className="text-cmd-muted">{inspectedEntity.data.vehicle_type}</div>
              </div>
            )}
            {inspectedEntity.kind === "centre" && (
              <div>
                <div className="font-semibold text-cmd-text">
                  {inspectedEntity.data.name}
                </div>
                <div className="text-cmd-muted">Supply Depot</div>
              </div>
            )}
            <button
              type="button"
              onClick={() => setInspectedItem(null)}
              className="text-cmd-muted hover:text-cmd-text"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {inspectedEntity.kind === "emergency" && (
            <div className="space-y-1">
              <div>
                <span className="text-cmd-muted">Entered Locality: </span>
                <strong className="text-cmd-text">
                  {inspectedEntity.data.location_label}
                </strong>
              </div>
              <div className="font-mono text-[11px] text-cmd-path">
                Routed Coords: {inspectedEntity.data.latitude?.toFixed(5)},{" "}
                {inspectedEntity.data.longitude?.toFixed(5)}
              </div>
              <div className="text-cmd-muted">
                Need: {inspectedEntity.data.delivered_quantity}/
                {inspectedEntity.data.quantity} {inspectedEntity.data.resource}
              </div>
              <div className="text-cmd-muted">Status: {inspectedEntity.data.status}</div>
            </div>
          )}

          {inspectedEntity.kind === "team" && (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-cmd-muted">GPS Freshness:</span>
                <span
                  className={`px-1.5 py-0.5 rounded-sm border font-mono text-[10px] ${
                    gpsStatusStyle(inspectedEntity.data.gps_status).badge
                  }`}
                >
                  {inspectedEntity.data.gps_status} (
                  {formatGpsAge(inspectedEntity.data.gps_age_seconds)})
                </span>
              </div>
              <div className="font-mono text-[11px] text-cmd-text">
                Coords: {inspectedEntity.data.latitude?.toFixed(5)},{" "}
                {inspectedEntity.data.longitude?.toFixed(5)}
              </div>
              <div className="text-cmd-muted">
                Accuracy:{" "}
                <span className="font-mono text-cmd-text">
                  {inspectedEntity.data.gps_accuracy_m != null
                    ? `±${Math.round(inspectedEntity.data.gps_accuracy_m)} m`
                    : "Unavailable"}
                </span>
              </div>
              <div className="font-mono text-[10px] text-cmd-muted">
                Updated:{" "}
                {inspectedEntity.data.last_location_at
                  ? inspectedEntity.data.last_location_at.replace("T", " ").slice(0, 19) + " UTC"
                  : "Never"}
              </div>
            </div>
          )}

          {inspectedEntity.kind === "centre" && (
            <div className="space-y-1 text-cmd-muted">
              <div>{inspectedEntity.data.address}</div>
              <div className="font-mono text-[11px] text-cmd-path">
                {inspectedEntity.data.latitude?.toFixed(5)},{" "}
                {inspectedEntity.data.longitude?.toFixed(5)}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Bottom Controls & Legend Bar */}
      <div className="pointer-events-none absolute bottom-2.5 left-2.5 right-2.5 z-10 flex flex-wrap items-center justify-between gap-2">
        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
          <div className="flex items-center rounded-sm border border-cmd-border bg-cmd-surface/95 p-0.5 text-[11px] shadow-lg">
            {[
              { id: "dark", label: "Dark GIS", icon: Layers },
              { id: "osm", label: "OSM", icon: Navigation },
              { id: "satellite", label: "Satellite", icon: Satellite },
            ].map((opt) => {
              const Icon = opt.icon;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setBaseStyle(opt.id)}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-sm transition-colors ${
                    baseStyle === opt.id
                      ? "bg-cmd-accent text-cmd-bg font-semibold"
                      : "text-cmd-muted hover:text-cmd-text"
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handleRecenter}
            title="Recenter map"
            className="flex items-center gap-1 rounded-sm border border-cmd-border bg-cmd-surface/95 px-2.5 py-1 text-[11px] text-cmd-text hover:border-cmd-accent"
          >
            <Crosshair className="h-3 w-3 text-cmd-accent" />
            <span>Center</span>
          </button>

          {!pickerMode && (
            <button
              type="button"
              onClick={() => setIsFullscreen((v) => !v)}
              className="flex items-center gap-1 rounded-sm border border-cmd-border bg-cmd-surface/95 px-2.5 py-1 text-[11px] text-cmd-text hover:border-cmd-accent"
            >
              {isFullscreen ? (
                <Minimize2 className="h-3 w-3" />
              ) : (
                <Maximize2 className="h-3 w-3" />
              )}
              <span>{isFullscreen ? "Exit" : "Expand"}</span>
            </button>
          )}
        </div>

        {!pickerMode && (
          <div className="pointer-events-auto hidden lg:flex items-center gap-2.5 rounded-sm border border-cmd-border bg-cmd-surface/95 px-2.5 py-1 text-[11px] text-cmd-muted">
            <span className="flex items-center gap-1">
              <span className="text-cmd-critical">●</span> Critical
            </span>
            <span className="flex items-center gap-1">
              <span className="text-cmd-success">▲</span> Live
            </span>
            <span className="flex items-center gap-1">
              <span className="text-cmd-warning">▲</span> Stale
            </span>
            <span className="flex items-center gap-1">
              <span className="text-slate-400">▲</span> Outdated
            </span>
            <span className="flex items-center gap-1">
              <Warehouse className="h-3 w-3 text-cmd-path" /> Depot
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block w-3 border-t-2 border-dashed border-cmd-accent" /> Route
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
