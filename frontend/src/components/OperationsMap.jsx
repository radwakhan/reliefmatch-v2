import React, { useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  AlertTriangle,
  Compass,
  Crosshair,
  Eraser,
  Expand,
  Eye,
  Grid3X3,
  Layers,
  Maximize2,
  Minimize2,
  MousePointer,
  Satellite,
  ShieldBan,
  WifiOff,
} from "lucide-react";
import {
  GHAZIABAD_CENTER,
  buildHazardsGeoJson,
  buildObstaclesGeoJson,
  buildRoutesGeoJson,
  buildSectorBoundaryGeoJson,
  buildSectorBounds,
  formatLocalDepotLabel,
  gridToLngLat,
  lngLatToGrid,
} from "../utils/geoProjection";
import {
  PRIORITY_META,
  ROBOT_COLORS,
  formatCoord,
  humanRobotStatus,
} from "../utils/formatters";

const TOOLS = [
  { id: "inspect", label: "Inspect", icon: MousePointer },
  { id: "add_obstacle", label: "Place Block", icon: ShieldBan },
  { id: "remove_obstacle", label: "Clear Block", icon: Eraser },
  { id: "inject_emergency", label: "Add Emergency", icon: AlertTriangle },
];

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
        "raster-brightness-min": 0.04,
        "raster-brightness-max": 0.55,
        "raster-saturation": -0.45,
        "raster-contrast": 0.25,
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

/**
 * Boost contrast of CARTO Dark Matter layers so roads, buildings, water,
 * parks, and Ghaziabad street/locality labels are clearly legible.
 */
function enhanceDarkBasemapContrast(map) {
  try {
    const layers = map.getStyle()?.layers || [];
    for (const layer of layers) {
      const id = layer.id;
      if (layer.type === "background") {
        map.setPaintProperty(id, "background-color", "#0B1117");
      } else if (id === "water") {
        map.setPaintProperty(id, "fill-color", "#0E3959");
      } else if (id === "waterway") {
        map.setPaintProperty(id, "line-color", "#1D689C");
      } else if (id.startsWith("park")) {
        map.setPaintProperty(id, "fill-color", "#122B21");
      } else if (id === "building") {
        try {
          map.setLayerZoomRange(id, 12, 22);
        } catch {
          // ignore if zoom range unsupported
        }
        map.setPaintProperty(id, "fill-color", "#1E2B3A");
        map.setPaintProperty(id, "fill-opacity", 0.9);
      } else if (id === "building-top") {
        try {
          map.setLayerZoomRange(id, 12, 22);
        } catch {
          // ignore
        }
        map.setPaintProperty(id, "fill-color", "#263547");
        map.setPaintProperty(id, "fill-outline-color", "#3E526B");
      } else if (id.includes("road_service") || id.includes("road_path")) {
        if (id.includes("fill") || id === "road_path" || id === "road_path_areas") {
          map.setPaintProperty(id, "line-color", "#2D3D52");
        }
      } else if (id.includes("road_minor")) {
        map.setPaintProperty(
          id,
          "line-color",
          id.includes("case") ? "#17202B" : "#3E526B"
        );
      } else if (id.includes("road_sec")) {
        map.setPaintProperty(
          id,
          "line-color",
          id.includes("case") ? "#1B2633" : "#536E8F"
        );
      } else if (
        id.includes("road_pri") ||
        id.includes("road_trunk") ||
        id.includes("road_mot")
      ) {
        map.setPaintProperty(
          id,
          "line-color",
          id.includes("case") ? "#1E2B3A" : "#6D8FB5"
        );
      } else if (id.startsWith("roadname") || id.startsWith("place_")) {
        map.setPaintProperty(id, "text-color", "#E2E8F0");
        map.setPaintProperty(id, "text-halo-color", "#080B0F");
        map.setPaintProperty(id, "text-halo-width", 1.5);
      }
    }
  } catch {
    // Non-CARTO styles (e.g. Satellite / OSM Raster) simply skip vector paint tuning
  }
}

function robotVehicleSvg(type, color, hasCargo, isSelected = false) {
  const stroke = isSelected ? "#FFFFFF" : "#0B0F14";
  const sw = isSelected ? "2.1" : "1.5";
  if (type === "Swift Scout") {
    return `<svg viewBox="0 0 36 36" width="22" height="22" style="filter:drop-shadow(0 1px 3px rgba(0,0,0,0.9))">
      <rect x="6" y="6" width="5" height="8" rx="1" fill="#0F172A"/>
      <rect x="25" y="6" width="5" height="8" rx="1" fill="#0F172A"/>
      <rect x="6" y="22" width="5" height="8" rx="1" fill="#0F172A"/>
      <rect x="25" y="22" width="5" height="8" rx="1" fill="#0F172A"/>
      <polygon points="18,3 27,13 24,31 12,31 9,13" fill="${color}" stroke="${stroke}" stroke-width="${sw}"/>
      <circle cx="18" cy="16" r="3.2" fill="#E6EDF3"/>
    </svg>`;
  }
  if (type === "Heavy Carrier") {
    return `<svg viewBox="0 0 36 36" width="24" height="24" style="filter:drop-shadow(0 1px 3px rgba(0,0,0,0.9))">
      <rect x="4" y="5" width="5" height="26" rx="1" fill="#1E293B" stroke="#0B0F14" stroke-width="1"/>
      <rect x="27" y="5" width="5" height="26" rx="1" fill="#1E293B" stroke="#0B0F14" stroke-width="1"/>
      <rect x="9" y="7" width="18" height="22" rx="2" fill="${color}" stroke="${stroke}" stroke-width="${sw}"/>
      <rect x="12" y="9" width="12" height="4" fill="#0B0F14"/>
      ${
        hasCargo
          ? `<rect x="12" y="16" width="12" height="10" fill="#10B981" stroke="#064E3B" stroke-width="1"/>`
          : `<rect x="12" y="16" width="12" height="10" fill="#0B0F14" fill-opacity="0.35"/>`
      }
    </svg>`;
  }
  return `<svg viewBox="0 0 36 36" width="24" height="24" style="filter:drop-shadow(0 1px 3px rgba(0,0,0,0.9))">
    <rect x="4" y="6" width="5" height="24" rx="2" fill="#0F766E" stroke="#0B0F14" stroke-width="1"/>
    <rect x="27" y="6" width="5" height="24" rx="2" fill="#0F766E" stroke="#0B0F14" stroke-width="1"/>
    <polygon points="18,4 26,12 26,29 10,29 10,12" fill="${color}" stroke="${stroke}" stroke-width="${sw}"/>
    <circle cx="18" cy="18" r="3.6" fill="${hasCargo ? "#10B981" : "#E6EDF3"}"/>
  </svg>`;
}

export default function OperationsMap({
  simState,
  activeTool = "inspect",
  onToolChange,
  selectedEntity,
  onSelectEntity,
  onCellAction,
  onInvalidAction,
  onSwitchToTechnical,
  onFullscreenChange,
  className = "",
  heightClass = "h-[480px]",
}) {
  const wrapperRef = useRef(null);
  const mapContainerRef = useRef(null);
  const mountedRef = useRef(false);
  const mapRef = useRef(null);
  const styleReadyRef = useRef(false);
  const inFlightCellsRef = useRef(new Set());

  const [basemap, setBasemap] = useState("dark"); // "dark" | "osm" | "satellite"
  const [showGrid, setShowGrid] = useState(false);
  const [isPitched, setIsPitched] = useState(false); // Top-down by default, optional 3D
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [followRobotId, setFollowRobotId] = useState("");
  const [mapErrorMsg, setMapErrorMsg] = useState("");
  const [hoverGrid, setHoverGrid] = useState(null);
  const [hoveredRobotId, setHoveredRobotId] = useState(null);

  const basemapRef = useRef(basemap);
  basemapRef.current = basemap;
  const fallbackUsedRef = useRef(false);

  // Refs synced to latest React props/state for map event callbacks & RAF
  const stateRef = useRef(simState);
  stateRef.current = simState;
  const activeToolRef = useRef(activeTool);
  activeToolRef.current = activeTool;
  const showGridRef = useRef(showGrid);
  showGridRef.current = showGrid;
  const followRobotRef = useRef(followRobotId);
  followRobotRef.current = followRobotId;
  const onSelectEntityRef = useRef(onSelectEntity);
  onSelectEntityRef.current = onSelectEntity;
  const onCellActionRef = useRef(onCellAction);
  onCellActionRef.current = onCellAction;
  const onInvalidActionRef = useRef(onInvalidAction);
  onInvalidActionRef.current = onInvalidAction;

  // Dynamic replanning & smooth marker state
  const prevScenarioRef = useRef(null);
  const prevObstaclesRef = useRef(new Set());
  const prevRoutesRef = useRef({});
  const seenEventsRef = useRef(new Set());
  const newObstaclesRef = useRef({});
  const replanOverlayRef = useRef({});
  const interpRef = useRef({});

  // Persistent DOM Marker maps (never recreated unnecessarily on WS ticks)
  const robotMarkersRef = useRef({});
  const baseMarkersRef = useRef({});
  const emergencyMarkersRef = useRef({});

  const grid = simState?.grid;
  const fleet = simState?.fleet || [];
  const logs = simState?.logs || [];

  const cellLookups = useMemo(() => {
    if (!grid) return { obstacles: new Set(), hazards: new Set(), bases: {}, emergencies: {} };
    const obstacles = new Set(grid.obstacles.map(([x, y]) => `${x},${y}`));
    const hazards = new Set(grid.hazards.map(([x, y]) => `${x},${y}`));
    const bases = {};
    for (const b of grid.bases) bases[`${b.pos[0]},${b.pos[1]}`] = b;
    const emergencies = {};
    for (const e of grid.emergencies) emergencies[`${e.pos[0]},${e.pos[1]}`] = e;
    return { obstacles, hazards, bases, emergencies };
  }, [grid]);

  const cellLookupsRef = useRef(cellLookups);
  cellLookupsRef.current = cellLookups;

  // Update robot interpolation targets and bearing from backend coordinates
  useEffect(() => {
    const now = performance.now();
    const map = interpRef.current;
    for (const bot of fleet) {
      const prev = map[bot.id];
      const [tx, ty] = bot.pos;
      const nextStep =
        bot.planned_route && bot.planned_route.length > 1 ? bot.planned_route[1] : null;
      // Bearing in degrees clockwise from North (0 = North, 90 = East, 180 = South, -90 = West)
      const calcDeg = (dx, dy) => (Math.atan2(dx, -dy) * 180) / Math.PI;
      const targetDeg = nextStep
        ? calcDeg(nextStep[0] - tx, nextStep[1] - ty)
        : prev
          ? prev.deg
          : 0;

      if (!prev) {
        map[bot.id] = {
          fromX: tx,
          fromY: ty,
          toX: tx,
          toY: ty,
          deg: targetDeg,
          startTime: now,
        };
      } else if (prev.toX !== tx || prev.toY !== ty || Math.abs(prev.deg - targetDeg) > 1) {
        const t = Math.min(1, (now - prev.startTime) / 200);
        const curX = prev.fromX + (prev.toX - prev.fromX) * t;
        const curY = prev.fromY + (prev.toY - prev.fromY) * t;
        const moveDeg =
          prev.toX !== tx || prev.toY !== ty
            ? calcDeg(tx - prev.toX, ty - prev.toY)
            : targetDeg;
        map[bot.id] = {
          fromX: curX,
          fromY: curY,
          toX: tx,
          toY: ty,
          deg: moveDeg,
          startTime: now,
        };
      }
    }
  }, [fleet]);

  // Track real backend obstacle additions & ROUTE_REPLANNED overlays
  useEffect(() => {
    if (!simState?.grid) return;
    const now = performance.now();
    const scenarioKey = `${simState.scenario_name}:${simState.seed}`;

    if (prevScenarioRef.current !== scenarioKey || simState.tick === 0) {
      prevScenarioRef.current = scenarioKey;
      prevObstaclesRef.current = new Set(
        simState.grid.obstacles.map(([x, y]) => `${x},${y}`)
      );
      prevRoutesRef.current = {};
      for (const b of fleet) prevRoutesRef.current[b.id] = b.planned_route || [];
      newObstaclesRef.current = {};
      replanOverlayRef.current = {};
      seenEventsRef.current = new Set(
        logs.map((l) => `${l.tick}:${l.agent}:${l.action}:${l.message}`)
      );
      return;
    }

    const currentObsSet = new Set(simState.grid.obstacles.map(([x, y]) => `${x},${y}`));
    for (const key of currentObsSet) {
      if (!prevObstaclesRef.current.has(key)) {
        newObstaclesRef.current[key] = now + 4500;
      }
    }
    prevObstaclesRef.current = currentObsSet;

    for (const log of logs.slice(0, 15)) {
      const lkey = `${log.tick}:${log.agent}:${log.action}:${log.message}`;
      if (seenEventsRef.current.has(lkey)) continue;
      seenEventsRef.current.add(lkey);

      if (log.action === "ROUTE_REPLANNED" && log.details?.robot_id) {
        const rid = log.details.robot_id;
        const bot = fleet.find((b) => b.id === rid);
        const oldRoute = prevRoutesRef.current[rid] || [];
        if (bot && oldRoute.length > 1) {
          replanOverlayRef.current[rid] = {
            oldRoute,
            newRoute: bot.planned_route || [],
            expiresAt: now + 5000,
          };
        }
      }
    }

    for (const b of fleet) {
      if (b.planned_route?.length) {
        prevRoutesRef.current[b.id] = b.planned_route;
      }
    }
  }, [simState, fleet, logs]);

  // Install / sync GeoJSON sources & layers cleanly whenever style loads or state updates
  const ensureSourcesAndLayers = (map) => {
    if (!map || !map.getStyle()) return;

    enhanceDarkBasemapContrast(map);

    const current = stateRef.current;
    const w = current?.grid?.width || 24;
    const h = current?.grid?.height || 16;

    if (!map.getSource("sector-grid")) {
      map.addSource("sector-grid", {
        type: "geojson",
        data: buildSectorBoundaryGeoJson(w, h),
      });
      map.addLayer({
        id: "sector-boundary-line",
        type: "line",
        source: "sector-grid",
        filter: ["==", ["get", "kind"], "boundary"],
        paint: {
          "line-color": "#00C2A8",
          "line-width": 1.6,
          "line-opacity": 0.55,
        },
      });
      map.addLayer({
        id: "sector-internal-grid",
        type: "line",
        source: "sector-grid",
        filter: ["==", ["get", "kind"], "gridline"],
        layout: {
          visibility: showGridRef.current ? "visible" : "none",
        },
        paint: {
          "line-color": "#94A3B8",
          "line-width": 0.7,
          "line-opacity": 0.16,
        },
      });
    }

    if (!map.getSource("hazards")) {
      map.addSource("hazards", {
        type: "geojson",
        data: buildHazardsGeoJson(current),
      });
      map.addLayer({
        id: "hazards-fill",
        type: "fill",
        source: "hazards",
        paint: {
          "fill-color": [
            "match",
            ["get", "scenario"],
            "Flash Flood",
            "#0EA5E9",
            "Cyclone",
            "#06B6D4",
            "#F59E0B",
          ],
          "fill-opacity": [
            "match",
            ["get", "scenario"],
            "Flash Flood",
            0.34,
            "Cyclone",
            0.3,
            0.22,
          ],
        },
      });
      map.addLayer({
        id: "hazards-outline",
        type: "line",
        source: "hazards",
        paint: {
          "line-color": [
            "match",
            ["get", "scenario"],
            "Flash Flood",
            "#38BDF8",
            "Cyclone",
            "#22D3EE",
            "#F59E0B",
          ],
          "line-width": 1,
          "line-opacity": 0.5,
        },
      });
    }

    if (!map.getSource("obstacles")) {
      map.addSource("obstacles", {
        type: "geojson",
        data: buildObstaclesGeoJson(current),
      });
      map.addLayer({
        id: "obstacles-extrusion",
        type: "fill-extrusion",
        source: "obstacles",
        paint: {
          "fill-extrusion-color": [
            "case",
            ["==", ["get", "isNew"], true],
            "#FF4D4F",
            ["match", ["get", "scenario"], "Flash Flood", "#1E3A5F", "Cyclone", "#334155", "#475569"],
          ],
          "fill-extrusion-height": 22,
          "fill-extrusion-base": 0,
          "fill-extrusion-opacity": 0.88,
        },
      });
      map.addLayer({
        id: "obstacles-outline",
        type: "line",
        source: "obstacles",
        paint: {
          "line-color": [
            "case",
            ["==", ["get", "isNew"], true],
            "#FF4D4F",
            "#94A3B8",
          ],
          "line-width": ["case", ["==", ["get", "isNew"], true], 2.2, 1],
          "line-opacity": 0.8,
        },
      });
    }

    if (!map.getSource("routes")) {
      map.addSource("routes", {
        type: "geojson",
        data: buildRoutesGeoJson(current, replanOverlayRef.current),
      });
      map.addLayer({
        id: "routes-trail",
        type: "line",
        source: "routes",
        filter: ["==", ["get", "kind"], "trail"],
        paint: {
          "line-color": "#94A3B8",
          "line-width": 2,
          "line-opacity": 0.35,
        },
      });
      map.addLayer({
        id: "routes-casing",
        type: "line",
        source: "routes",
        filter: ["in", ["get", "kind"], ["literal", ["active_route", "delivery_route", "old_route"]]],
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": "#080B0F",
          "line-width": 6.5,
          "line-opacity": 0.85,
        },
      });
      map.addLayer({
        id: "routes-old",
        type: "line",
        source: "routes",
        filter: ["==", ["get", "kind"], "old_route"],
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": "#FF4D4F",
          "line-width": 3.5,
          "line-dasharray": [2, 1.5],
          "line-opacity": 0.95,
        },
      });
      map.addLayer({
        id: "routes-active",
        type: "line",
        source: "routes",
        filter: ["==", ["get", "kind"], "active_route"],
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": "#38BDF8",
          "line-width": 3.5,
          "line-dasharray": [2, 1.2],
          "line-opacity": 0.95,
        },
      });
      map.addLayer({
        id: "routes-delivery",
        type: "line",
        source: "routes",
        filter: ["==", ["get", "kind"], "delivery_route"],
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": "#00C2A8",
          "line-width": 4.2,
          "line-opacity": 1.0,
        },
      });
    }

    styleReadyRef.current = true;
    syncGeoJsonData(map);
  };

  const syncGeoJsonData = (map) => {
    if (!map || !mountedRef.current || mapRef.current !== map) return;
    try {
      if (!map.getSource("routes")) {
        if (map.getStyle()) ensureSourcesAndLayers(map);
        if (!map.getSource("routes")) return;
      }
      const current = stateRef.current;
      if (!current?.grid) return;

      const now = performance.now();
      const newSet = new Set();
      for (const [k, exp] of Object.entries(newObstaclesRef.current)) {
        if (exp > now) newSet.add(k);
      }

      map.getSource("hazards")?.setData(buildHazardsGeoJson(current));
      map.getSource("obstacles")?.setData(buildObstaclesGeoJson(current, newSet));
      map.getSource("routes")?.setData(buildRoutesGeoJson(current, replanOverlayRef.current));

      if (map.getLayer("sector-internal-grid")) {
        map.setLayoutProperty(
          "sector-internal-grid",
          "visibility",
          showGridRef.current ? "visible" : "none"
        );
      }
    } catch {
      // Ignore transient style-reload transitions
    }
  };

  // Initialize MapLibre GL JS ONCE (never re-created on WebSocket state updates!)
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    mountedRef.current = true;
    fallbackUsedRef.current = false;

    // Ensure MapLibre Web Worker loads cleanly in both Vite dev and production builds
    maplibregl.setWorkerUrl(maplibreWorkerUrl);

    let map;
    try {
      map = new maplibregl.Map({
        container: mapContainerRef.current,
        style: CARTO_DARK_STYLE,
        bounds: buildSectorBounds(
          stateRef.current?.grid?.width || 24,
          stateRef.current?.grid?.height || 16
        ),
        fitBoundsOptions: {
          padding: { top: 18, bottom: 26, left: 20, right: 20 },
        },
        pitch: 0,
        bearing: 0,
        attributionControl: { compact: false },
      });
    } catch (err) {
      setMapErrorMsg(err?.message || "WebGL map initialization failed.");
      return;
    }

    map.addControl(
      new maplibregl.NavigationControl({ visualizePitch: true }),
      "bottom-right"
    );

    map.on("style.load", () => {
      if (!mountedRef.current || mapRef.current !== map) return;
      styleReadyRef.current = false;
      setMapErrorMsg("");
      ensureSourcesAndLayers(map);
    });

    map.on("error", (e) => {
      if (!mountedRef.current || mapRef.current !== map) return;
      const msg = String(e?.error?.message || e?.message || "");
      const status = e?.error?.status;
      if (
        msg.toLowerCase().includes("worker") ||
        msg.toLowerCase().includes("webgl") ||
        msg.toLowerCase().includes("style") ||
        msg.toLowerCase().includes("fetch") ||
        status === 0 ||
        (typeof status === "number" && status >= 400)
      ) {
        // Automatic fallback from CARTO vector to OSM Dark raster if CARTO fails
        if (basemapRef.current === "dark" && !fallbackUsedRef.current) {
          fallbackUsedRef.current = true;
          styleReadyRef.current = false;
          setBasemap("osm");
          map.setStyle(OSM_DARK_STYLE);
          return;
        }
        setMapErrorMsg(
          msg || `Geographical map tile/style request failed (HTTP ${status ?? "network"}).`
        );
      }
    });

    map.on("dragstart", () => {
      if (!mountedRef.current || mapRef.current !== map) return;
      // Allow operator to break out of follow-robot camera cleanly by dragging
      if (followRobotRef.current) setFollowRobotId("");
    });

    map.on("mousemove", (e) => {
      if (!mountedRef.current || mapRef.current !== map) return;
      const g = stateRef.current?.grid;
      const cell = lngLatToGrid(
        e.lngLat.lng,
        e.lngLat.lat,
        g?.width || 24,
        g?.height || 16
      );
      setHoverGrid(cell);
    });

    map.on("mouseleave", () => {
      if (!mountedRef.current || mapRef.current !== map) return;
      setHoverGrid(null);
    });

    map.on("click", async (e) => {
      if (!mountedRef.current || mapRef.current !== map) return;
      const tool = activeToolRef.current;
      const g = stateRef.current?.grid;
      const lookups = cellLookupsRef.current;
      const currentFleet = stateRef.current?.fleet || [];
      const coords = lngLatToGrid(
        e.lngLat.lng,
        e.lngLat.lat,
        g?.width || 24,
        g?.height || 16
      );

      if (!coords) {
        if (tool !== "inspect") {
          onInvalidActionRef.current?.(
            "Clicked outside the 24×16 Ghaziabad simulated operations sector."
          );
        }
        return;
      }

      const { x, y } = coords;
      const key = `${x},${y}`;

      if (tool === "inspect") {
        const bot = currentFleet.find((b) => b.pos[0] === x && b.pos[1] === y);
        if (bot) {
          onSelectEntityRef.current?.({ type: "robot", id: bot.id, data: bot });
          return;
        }
        if (lookups.emergencies[key]) {
          const em = lookups.emergencies[key];
          onSelectEntityRef.current?.({ type: "emergency", id: em.request_id, data: em });
          return;
        }
        if (lookups.bases[key]) {
          const b = lookups.bases[key];
          onSelectEntityRef.current?.({ type: "base", id: b.id, data: b });
          return;
        }
        onSelectEntityRef.current?.({
          type: "cell",
          id: key,
          data: {
            pos: [x, y],
            terrain: lookups.obstacles.has(key)
              ? "OBSTACLE"
              : lookups.hazards.has(key)
                ? "HAZARD"
                : "FREE",
          },
        });
        return;
      }

      const actionKey = `${tool}:${key}`;
      if (inFlightCellsRef.current.has(actionKey)) return;

      if (tool === "remove_obstacle") {
        if (!lookups.obstacles.has(key)) {
          onInvalidActionRef.current?.(`No obstacle at sector (${x}, ${y}) to remove.`);
          return;
        }
      } else if (tool === "add_obstacle") {
        if (lookups.obstacles.has(key)) {
          onInvalidActionRef.current?.(`Sector (${x}, ${y}) is already blocked.`);
          return;
        }
        if (lookups.bases[key]) {
          onInvalidActionRef.current?.(`Cannot block protected supply depot at (${x}, ${y}).`);
          return;
        }
        if (lookups.emergencies[key]) {
          onInvalidActionRef.current?.(`Cannot block emergency shelter at (${x}, ${y}).`);
          return;
        }
        if (currentFleet.some((b) => b.pos[0] === x && b.pos[1] === y)) {
          onInvalidActionRef.current?.(`Cannot place obstacle on occupied robot position (${x}, ${y}).`);
          return;
        }
      } else if (tool === "inject_emergency") {
        if (lookups.obstacles.has(key) || lookups.bases[key]) {
          onInvalidActionRef.current?.(`Cannot inject emergency on blocked/depot cell (${x}, ${y}).`);
          return;
        }
      }

      inFlightCellsRef.current.add(actionKey);
      try {
        await onCellActionRef.current?.(tool, x, y);
      } finally {
        inFlightCellsRef.current.delete(actionKey);
      }
    });

    mapRef.current = map;

    const resizeObserver = new ResizeObserver(() => {
      if (!mountedRef.current || mapRef.current !== map) return;
      map.resize();
    });
    resizeObserver.observe(mapContainerRef.current);

    return () => {
      mountedRef.current = false;
      resizeObserver.disconnect();
      Object.values(robotMarkersRef.current).forEach((entry) => {
        if (entry?.el) {
          entry.el.onclick = null;
          entry.el.onmouseenter = null;
          entry.el.onmouseleave = null;
        }
        entry?.marker?.remove();
      });
      Object.values(baseMarkersRef.current).forEach((marker) => {
        const el = marker?.getElement?.();
        if (el) el.onclick = null;
        marker?.remove();
      });
      Object.values(emergencyMarkersRef.current).forEach((marker) => {
        const el = marker?.getElement?.();
        if (el) el.onclick = null;
        marker?.remove();
      });
      robotMarkersRef.current = {};
      baseMarkersRef.current = {};
      emergencyMarkersRef.current = {};
      interpRef.current = {};
      inFlightCellsRef.current.clear();
      mapRef.current = null;
      styleReadyRef.current = false;
      map.remove();
    };
  }, []);

  // Switch basemap style cleanly without recreating map instance
  const handleToggleBasemap = (nextStyle) => {
    setBasemap(nextStyle);
    setMapErrorMsg("");
    const map = mapRef.current;
    if (!map) return;
    styleReadyRef.current = false;
    if (nextStyle === "satellite") map.setStyle(SATELLITE_STYLE);
    else if (nextStyle === "osm") map.setStyle(OSM_DARK_STYLE);
    else map.setStyle(CARTO_DARK_STYLE);
  };

    // Sync GeoJSON data & static depot/emergency markers whenever backend simState changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !simState?.grid) return;

    syncGeoJsonData(map);

    // Sync Supply Depot Markers
    const nextBaseIds = new Set(simState.grid.bases.map((b) => b.id));
    for (const [id, marker] of Object.entries(baseMarkersRef.current)) {
      if (!nextBaseIds.has(id)) {
        marker.remove();
        delete baseMarkersRef.current[id];
      }
    }
    for (const base of simState.grid.bases) {
      const lngLat = gridToLngLat(base.pos[0], base.pos[1]);
      const displayLabel = formatLocalDepotLabel(base.location_name, base.name).replace(" (Sim)", "");
      if (!baseMarkersRef.current[base.id]) {
        const el = document.createElement("div");
        el.className = "cursor-pointer select-none";
        el.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;">
          <div style="background:#0B1E21;border:1.5px solid #00C2A8;color:#00C2A8;padding:1px 5px;border-radius:2px;font-family:'JetBrains Mono',monospace;font-size:9px;font-weight:700;box-shadow:0 1px 4px rgba(0,0,0,0.8);">
            DEPOT
          </div>
          <div style="margin-top:1px;background:rgba(11,15,20,0.85);color:#CBD5E1;padding:0 3px;border-radius:2px;font-size:8px;font-family:Inter,sans-serif;white-space:nowrap;">
            ${displayLabel}
          </div>
        </div>`;
        el.onclick = (ev) => {
          ev.stopPropagation();
          onSelectEntityRef.current?.({ type: "base", id: base.id, data: base });
        };
        baseMarkersRef.current[base.id] = new maplibregl.Marker({ element: el, anchor: "center" })
          .setLngLat(lngLat)
          .addTo(map);
      } else {
        baseMarkersRef.current[base.id].setLngLat(lngLat);
      }
    }

    // Sync Emergency Markers
    const nextEmIds = new Set(simState.grid.emergencies.map((e) => e.request_id));
    for (const [id, marker] of Object.entries(emergencyMarkersRef.current)) {
      if (!nextEmIds.has(id)) {
        marker.remove();
        delete emergencyMarkersRef.current[id];
      }
    }
    for (const em of simState.grid.emergencies) {
      const lngLat = gridToLngLat(em.pos[0], em.pos[1]);
      const isDone = em.status === "Fulfilled";
      const color = isDone ? "#10B981" : PRIORITY_META[em.priority]?.color || "#94A3B8";
      const isCrit = !isDone && em.priority === "Critical";

      let marker = emergencyMarkersRef.current[em.request_id];
      if (!marker) {
        const el = document.createElement("div");
        el.className = "cursor-pointer select-none";
        marker = new maplibregl.Marker({ element: el, anchor: "center" })
          .setLngLat(lngLat)
          .addTo(map);
        emergencyMarkersRef.current[em.request_id] = marker;
      } else {
        marker.setLngLat(lngLat);
      }

      const el = marker.getElement();
      el.onclick = (ev) => {
        ev.stopPropagation();
        onSelectEntityRef.current?.({ type: "emergency", id: em.request_id, data: em });
      };
      el.innerHTML = `<div style="position:relative;display:flex;flex-direction:column;align-items:center;">
        ${
          isCrit
            ? `<span style="position:absolute;top:-4px;width:20px;height:20px;border-radius:9999px;background:rgba(255,77,79,0.4);animation:ping 1.4s cubic-bezier(0,0,0.2,1) infinite;"></span>`
            : ""
        }
        <div style="position:relative;width:12px;height:12px;border-radius:9999px;background:${color};border:1.5px solid #0B0F14;box-shadow:0 1px 4px rgba(0,0,0,0.85);"></div>
        <div style="margin-top:1px;background:rgba(11,15,20,0.88);border:1px solid ${color};color:#E6EDF3;padding:0 3px;border-radius:2px;font-family:'JetBrains Mono',monospace;font-size:8px;font-weight:600;white-space:nowrap;">
          ${em.request_id.replace("REQ-", "#")}
        </div>
      </div>`;
    }

    // Sync compact Robot Markers (details shown on hover or selection to prevent overlapping labels)
    const nextBotIds = new Set(fleet.map((b) => b.id));
    for (const [id, entry] of Object.entries(robotMarkersRef.current)) {
      if (!nextBotIds.has(id)) {
        entry.marker.remove();
        delete robotMarkersRef.current[id];
      }
    }
    const selectedBotId =
      selectedEntity?.type === "robot" ? selectedEntity.id : null;

    for (const bot of fleet) {
      const color = bot.status === "BLOCKED" ? "#FF4D4F" : ROBOT_COLORS[bot.robot_type] || "#00C2A8";
      const isSelected = selectedBotId === bot.id;
      const isHovered = hoveredRobotId === bot.id;
      const showDetail = isSelected || isHovered;

      let entry = robotMarkersRef.current[bot.id];
      if (!entry) {
        const el = document.createElement("div");
        el.className = "cursor-pointer select-none";
        el.innerHTML = `<div style="position:relative;display:flex;flex-direction:column;align-items:center;">
          <div class="bot-popover" style="display:none;position:absolute;bottom:100%;margin-bottom:4px;background:rgba(11,15,20,0.96);border:1px solid #263341;padding:4px 7px;border-radius:3px;font-family:'JetBrains Mono',monospace;font-size:9px;color:#E6EDF3;white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,0.85);z-index:30;"></div>
          <div class="bot-icon" style="transition:transform 140ms linear;"></div>
          <div class="bot-chip" style="margin-top:1px;background:rgba(11,15,20,0.88);border:1px solid #263341;padding:0 3px;border-radius:2px;font-family:'JetBrains Mono',monospace;font-size:8px;font-weight:700;color:#E6EDF3;white-space:nowrap;"></div>
        </div>`;
        el.onmouseenter = () => setHoveredRobotId(bot.id);
        el.onmouseleave = () => setHoveredRobotId((cur) => (cur === bot.id ? null : cur));
        const marker = new maplibregl.Marker({ element: el, anchor: "center" })
          .setLngLat(gridToLngLat(bot.pos[0], bot.pos[1]))
          .addTo(map);
        entry = { marker, el };
        robotMarkersRef.current[bot.id] = entry;
      }

      entry.el.style.zIndex = showDetail ? "40" : "10";
      entry.el.onclick = (ev) => {
        ev.stopPropagation();
        onSelectEntityRef.current?.({ type: "robot", id: bot.id, data: bot });
      };

      const iconHost = entry.el.querySelector(".bot-icon");
      const chipHost = entry.el.querySelector(".bot-chip");
      const popHost = entry.el.querySelector(".bot-popover");

      if (iconHost) {
        iconHost.innerHTML = robotVehicleSvg(
          bot.robot_type,
          color,
          bot.cargo_quantity > 0,
          isSelected
        );
      }
      if (chipHost) {
        chipHost.style.borderColor = isSelected ? "#FFFFFF" : "#263341";
        chipHost.innerHTML = `<span style="color:${color}">${bot.id}</span>`;
      }
      if (popHost) {
        if (showDetail) {
          const batColor =
            bot.battery > 50 ? "#10B981" : bot.battery > 25 ? "#F59E0B" : "#FF4D4F";
          popHost.style.display = "block";
          popHost.style.borderColor = isSelected ? "#00C2A8" : "#263341";
          popHost.innerHTML = `<div style="font-weight:700;color:${color}">${bot.id} · ${bot.robot_type}</div>
            <div style="color:#94A3B8">${humanRobotStatus(bot.status)}</div>
            <div>Bat <span style="color:${batColor}">${Math.round(bot.battery)}%</span> · Cargo ${bot.cargo_quantity}/${bot.max_capacity}u</div>`;
        } else {
          popHost.style.display = "none";
        }
      }
    }
  }, [simState, fleet, showGrid, selectedEntity, hoveredRobotId]);

  // Immediately center onto followed robot when followRobotId changes
  useEffect(() => {
    if (!followRobotId || !mapRef.current) return;
    const bot = fleet.find((b) => b.id === followRobotId);
    if (bot) {
      mapRef.current.easeTo({
        center: gridToLngLat(bot.pos[0], bot.pos[1]),
        zoom: Math.max(mapRef.current.getZoom(), 15.0),
        duration: 350,
      });
    }
  }, [followRobotId]);

  // Smooth RAF animation loop for vehicle markers, heading rotation, follow camera, & expiring route overlays
  useEffect(() => {
    let rafId;
    let lastOverlaySync = 0;

    const animate = (now) => {
      const map = mapRef.current;
      const currentFleet = stateRef.current?.fleet || [];

      if (map && mountedRef.current) {
        for (const bot of currentFleet) {
          const entry = robotMarkersRef.current[bot.id];
          const rec = interpRef.current[bot.id];
          if (!entry) continue;

          let gx = bot.pos[0];
          let gy = bot.pos[1];
          let deg = 0;
          if (rec) {
            const t = Math.min(1, (now - rec.startTime) / 200);
            gx = rec.fromX + (rec.toX - rec.fromX) * t;
            gy = rec.fromY + (rec.toY - rec.fromY) * t;
            deg = rec.deg;
          }

          const lngLat = gridToLngLat(gx, gy);
          entry.marker.setLngLat(lngLat);
          const iconHost = entry.el.querySelector(".bot-icon");
          if (iconHost) {
            iconHost.style.transform = `rotate(${deg}deg)`;
          }

          if (followRobotRef.current === bot.id) {
            map.setCenter(lngLat);
          }
        }

        // Periodically expire red/highlight replan overlays smoothly
        if (now - lastOverlaySync > 500) {
          lastOverlaySync = now;
          syncGeoJsonData(map);
        }
      }

      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // Fullscreen handler (notifies parent to auto-collapse telemetry drawer)
  useEffect(() => {
    const onFsChange = () => {
      const fs = Boolean(document.fullscreenElement);
      setIsFullscreen(fs);
      onFullscreenChange?.(fs);
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, [onFullscreenChange]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && wrapperRef.current?.requestFullscreen) {
        await wrapperRef.current.requestFullscreen();
      } else if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      } else {
        setIsFullscreen((v) => {
          const next = !v;
          onFullscreenChange?.(next);
          return next;
        });
      }
    } catch {
      setIsFullscreen((v) => {
        const next = !v;
        onFullscreenChange?.(next);
        return next;
      });
    }
  };

  const handleTogglePitch = () => {
    const map = mapRef.current;
    const next = !isPitched;
    setIsPitched(next);
    map?.easeTo({ pitch: next ? 42 : 0, bearing: next ? -8 : 0, duration: 350 });
  };

  const handleRecenter = () => {
    setFollowRobotId("");
    const map = mapRef.current;
    if (!map) return;
    map.fitBounds(buildSectorBounds(grid?.width || 24, grid?.height || 16), {
      padding: { top: 18, bottom: 26, left: 20, right: 20 },
      pitch: isPitched ? 42 : 0,
      bearing: isPitched ? -8 : 0,
      duration: 400,
    });
  };

  return (
    <div
      ref={wrapperRef}
      className={`relative flex flex-col border border-cmd-border/70 bg-cmd-surface rounded-sm overflow-hidden ${
        isFullscreen ? "fixed inset-0 z-50 h-screen w-screen" : className
      }`}
    >
      {/* Compact Floating Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-cmd-border/70 bg-cmd-elevated/90 px-2.5 py-1.5 shrink-0">
        <div className="flex flex-wrap items-center gap-1">
          {TOOLS.map((tool) => {
            const Icon = tool.icon;
            const active = activeTool === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => onToolChange?.(tool.id)}
                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-sm border transition-colors ${
                  active
                    ? "bg-cmd-accent/15 text-cmd-accent border-cmd-accent/50"
                    : "bg-cmd-surface/80 text-cmd-muted border-cmd-border/60 hover:text-cmd-text"
                }`}
              >
                <Icon className="h-3 w-3" />
                {tool.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <span className="hidden xl:inline-flex items-center gap-1 text-[11px] font-mono text-cmd-muted mr-1">
            <Crosshair className="h-3 w-3 text-cmd-accent" />
            {hoverGrid ? formatCoord([hoverGrid.x, hoverGrid.y]) : "GHAZIABAD"}
          </span>

          {/* Follow Robot Selector */}
          <div className="inline-flex items-center gap-1 bg-cmd-surface border border-cmd-border/60 rounded-sm px-1.5 py-0.5 text-[11px]">
            <Eye className="h-3 w-3 text-cmd-accent" />
            <select
              value={followRobotId}
              onChange={(e) => setFollowRobotId(e.target.value)}
              className="bg-transparent text-cmd-text text-[11px] font-mono focus:outline-none"
              title="Follow a robot camera"
            >
              <option value="" className="bg-cmd-surface">
                Free Cam
              </option>
              {fleet.map((b) => (
                <option key={b.id} value={b.id} className="bg-cmd-surface">
                  Follow {b.id}
                </option>
              ))}
            </select>
          </div>

          <div className="inline-flex bg-cmd-surface border border-cmd-border/70 rounded-sm p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => handleToggleBasemap("dark")}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm ${
                basemap === "dark"
                  ? "bg-cmd-accent/20 text-cmd-accent font-semibold"
                  : "text-cmd-muted hover:text-cmd-text"
              }`}
              title="Dark Vector GIS (CARTO / OSM)"
            >
              <Layers className="h-3 w-3" />
              Dark GIS
            </button>
            <button
              type="button"
              onClick={() => handleToggleBasemap("osm")}
              className={`px-1.5 py-0.5 rounded-sm ${
                basemap === "osm"
                  ? "bg-cmd-accent/20 text-cmd-accent font-semibold"
                  : "text-cmd-muted hover:text-cmd-text"
              }`}
              title="OpenStreetMap Streets (Dark)"
            >
              OSM
            </button>
            <button
              type="button"
              onClick={() => handleToggleBasemap("satellite")}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm ${
                basemap === "satellite"
                  ? "bg-cmd-path/20 text-cmd-path font-semibold"
                  : "text-cmd-muted hover:text-cmd-text"
              }`}
              title="Esri World Imagery Satellite"
            >
              <Satellite className="h-3 w-3" />
              Sat
            </button>
          </div>

          <button
            type="button"
            onClick={handleTogglePitch}
            title="Toggle 3D tilt pitch"
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-sm border ${
              isPitched
                ? "bg-cmd-accent/15 text-cmd-accent border-cmd-accent/40"
                : "bg-cmd-surface text-cmd-muted border-cmd-border/60 hover:text-cmd-text"
            }`}
          >
            <Compass className="h-3 w-3" />
            3D
          </button>

          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            title="Toggle sector coordinate grid overlay"
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-sm border ${
              showGrid
                ? "bg-cmd-accent/15 text-cmd-accent border-cmd-accent/40"
                : "bg-cmd-surface text-cmd-muted border-cmd-border/60 hover:text-cmd-text"
            }`}
          >
            <Grid3X3 className="h-3 w-3" />
            Grid
          </button>

          <button
            type="button"
            onClick={handleRecenter}
            title="Fit Ghaziabad operations sector"
            className="p-1 border border-cmd-border/60 bg-cmd-surface rounded-sm text-cmd-muted hover:text-cmd-text"
          >
            <Expand className="h-3 w-3" />
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            title={isFullscreen ? "Exit fullscreen" : "Fullscreen map"}
            className="p-1 border border-cmd-border/60 bg-cmd-surface rounded-sm text-cmd-muted hover:text-cmd-text"
          >
            {isFullscreen ? (
              <Minimize2 className="h-3 w-3" />
            ) : (
              <Maximize2 className="h-3 w-3" />
            )}
          </button>
        </div>
      </div>

      {/* MapLibre GL JS Canvas */}
      <div
        className={`relative w-full ${
          isFullscreen ? "flex-1 min-h-0" : className ? "flex-1 min-h-0" : heightClass
        } bg-[#080B0F]`}
      >
        <div
          ref={mapContainerRef}
          className={`w-full h-full ${
            activeTool === "inspect" ? "cursor-grab" : "cursor-crosshair"
          }`}
        />

        {/* Map Loading / Tile / Worker Error Overlay */}
        {mapErrorMsg && (
          <div className="absolute top-2.5 left-2.5 z-20 max-w-md flex items-center gap-2 bg-cmd-surface/95 border border-cmd-critical/60 px-3 py-1.5 rounded-sm text-xs text-cmd-critical shadow-lg">
            <WifiOff className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate" title={mapErrorMsg}>
              Map error: {mapErrorMsg}
            </span>
            {onSwitchToTechnical && (
              <button
                type="button"
                onClick={onSwitchToTechnical}
                className="px-2 py-0.5 bg-cmd-accent text-cmd-bg rounded-sm font-semibold shrink-0"
              >
                Use Technical Grid
              </button>
            )}
          </div>
        )}

        {/* Academic Simulation Disclaimer Overlay */}
        <div className="pointer-events-none absolute bottom-2 left-2 z-10 max-w-[56%] truncate bg-cmd-bg/85 border border-cmd-border/60 px-2 py-0.5 rounded-sm text-[10px] font-mono text-cmd-muted">
          Simulated Ghaziabad sector (~150m/cell) · Grid A* paths
        </div>
      </div>
    </div>
  );
}
