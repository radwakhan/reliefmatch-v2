import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Crosshair,
  Eraser,
  Expand,
  Grid3X3,
  Maximize2,
  Minimize2,
  MousePointer,
  ShieldBan,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { PRIORITY_META, ROBOT_COLORS, formatCoord, humanRobotStatus } from "../utils/formatters";
import { formatLocalDepotLabel } from "../utils/geoProjection";

const TOOLS = [
  { id: "inspect", label: "Inspect", icon: MousePointer },
  { id: "add_obstacle", label: "Place Block", icon: ShieldBan },
  { id: "remove_obstacle", label: "Clear Block", icon: Eraser },
  { id: "inject_emergency", label: "Add Emergency", icon: AlertTriangle },
];

const SCENARIO_THEMES = {
  "Flash Flood": {
    ground: "#0D1418",
    groundAlt: "#10191F",
    road: "#1A242D",
    roadStripe: "rgba(148, 163, 184, 0.18)",
    hazardFill: "#0D3A54",
    hazardWave: "rgba(56, 189, 248, 0.45)",
    obstacleWall: "#15232E",
    obstacleTop: "#243949",
    obstacleEdge: "#3B596F",
    obstacleType: "flood",
  },
  "Urban Earthquake": {
    ground: "#0E1217",
    groundAlt: "#12171E",
    road: "#1B222C",
    roadStripe: "rgba(245, 158, 11, 0.22)",
    hazardFill: "rgba(245, 158, 11, 0.14)",
    hazardWave: "rgba(245, 158, 11, 0.45)",
    obstacleWall: "#1A2029",
    obstacleTop: "#2B3442",
    obstacleEdge: "#4B596E",
    obstacleType: "earthquake",
  },
  Cyclone: {
    ground: "#0B1216",
    groundAlt: "#0F181D",
    road: "#192229",
    roadStripe: "rgba(148, 163, 184, 0.16)",
    hazardFill: "#0E3446",
    hazardWave: "rgba(0, 194, 168, 0.38)",
    obstacleWall: "#1A2226",
    obstacleTop: "#28353B",
    obstacleEdge: "#4A5F68",
    obstacleType: "cyclone",
  },
};

export default function TacticalMap({
  simState,
  activeTool = "inspect",
  onToolChange,
  selectedEntity,
  onSelectEntity,
  onCellAction,
  onInvalidAction,
  className = "",
  heightClass = "h-[460px]",
}) {
  const wrapperRef = useRef(null);
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const inFlightCellsRef = useRef(new Set());

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [showGrid, setShowGrid] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hoverInfo, setHoverInfo] = useState(null);
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0, moved: false });

  // Live refs so RAF loop never tears down on state/hover changes
  const interpRef = useRef({});
  const stateRef = useRef(simState);
  stateRef.current = simState;
  const selectedRef = useRef(selectedEntity);
  selectedRef.current = selectedEntity;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const panRef = useRef(pan);
  panRef.current = pan;
  const showGridRef = useRef(showGrid);
  showGridRef.current = showGrid;
  const activeToolRef = useRef(activeTool);
  activeToolRef.current = activeTool;
  const hoverRef = useRef(hoverInfo);
  hoverRef.current = hoverInfo;

  // Dynamic replanning & event visual overlays driven strictly by real backend updates
  const prevScenarioRef = useRef(null);
  const prevObstaclesRef = useRef(new Set());
  const prevRoutesRef = useRef({});
  const seenEventsRef = useRef(new Set());
  const newObstaclesOverlayRef = useRef({}); // key -> expiresAt
  const replanOverlayRef = useRef({}); // robotId -> { oldRoute, newRoute, expiresAt }
  const deliveryEffectsRef = useRef([]); // { pos, qty, expiresAt }

  const grid = simState?.grid;
  const fleet = simState?.fleet || [];
  const logs = simState?.logs || [];

  // Track smooth robot position + heading interpolation from backend positions
  useEffect(() => {
    const now = performance.now();
    const map = interpRef.current;
    for (const bot of fleet) {
      const prev = map[bot.id];
      const [tx, ty] = bot.pos;
      const nextStep = bot.planned_route && bot.planned_route.length > 1 ? bot.planned_route[1] : null;
      const targetAngle = nextStep
        ? Math.atan2(nextStep[1] - ty, nextStep[0] - tx)
        : prev
          ? prev.toAngle
          : 0;

      if (!prev) {
        map[bot.id] = {
          fromX: tx,
          fromY: ty,
          toX: tx,
          toY: ty,
          fromAngle: targetAngle,
          toAngle: targetAngle,
          startTime: now,
        };
      } else if (prev.toX !== tx || prev.toY !== ty || Math.abs(prev.toAngle - targetAngle) > 0.05) {
        const t = Math.min(1, (now - prev.startTime) / 180);
        const curX = prev.fromX + (prev.toX - prev.fromX) * t;
        const curY = prev.fromY + (prev.toY - prev.fromY) * t;
        const moveAngle =
          prev.toX !== tx || prev.toY !== ty
            ? Math.atan2(ty - prev.toY, tx - prev.toX)
            : targetAngle;

        map[bot.id] = {
          fromX: curX,
          fromY: curY,
          toX: tx,
          toY: ty,
          fromAngle: prev.toAngle,
          toAngle: moveAngle,
          startTime: now,
        };
      }
    }
  }, [fleet]);

  // Track actual backend obstacle additions, route replans, and deliveries
  useEffect(() => {
    if (!simState?.grid) return;
    const now = performance.now();
    const scenarioKey = `${simState.scenario_name}:${simState.seed}`;

    // Reset overlays cleanly when scenario resets/changes
    if (prevScenarioRef.current !== scenarioKey || simState.tick === 0) {
      prevScenarioRef.current = scenarioKey;
      prevObstaclesRef.current = new Set(
        simState.grid.obstacles.map(([x, y]) => `${x},${y}`)
      );
      prevRoutesRef.current = {};
      for (const b of fleet) {
        prevRoutesRef.current[b.id] = b.planned_route || [];
      }
      newObstaclesOverlayRef.current = {};
      replanOverlayRef.current = {};
      deliveryEffectsRef.current = [];
      seenEventsRef.current = new Set(
        logs.map((l) => `${l.tick}:${l.agent}:${l.action}:${l.message}`)
      );
      return;
    }

    // 1. Detect newly placed obstacles
    const currentObsSet = new Set(simState.grid.obstacles.map(([x, y]) => `${x},${y}`));
    for (const key of currentObsSet) {
      if (!prevObstaclesRef.current.has(key)) {
        newObstaclesOverlayRef.current[key] = now + 4500;
      }
    }
    prevObstaclesRef.current = currentObsSet;

    // 2. Detect real NavigationAgent ROUTE_REPLANNED & MissionMonitorAgent MISSION_DELIVERED events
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
      } else if (log.action === "MISSION_DELIVERED" && log.details?.request_id) {
        const em = simState.grid.emergencies.find(
          (e) => e.request_id === log.details.request_id
        );
        if (em) {
          deliveryEffectsRef.current.push({
            pos: em.pos,
            qty: log.details.delivered,
            expiresAt: now + 2600,
          });
        }
      }
    }

    for (const b of fleet) {
      if (b.planned_route?.length) {
        prevRoutesRef.current[b.id] = b.planned_route;
      }
    }
  }, [simState, fleet, logs]);

  // Listen for native fullscreen exit (Esc key)
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && wrapperRef.current?.requestFullscreen) {
        await wrapperRef.current.requestFullscreen();
      } else if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      } else {
        setIsFullscreen((v) => !v);
      }
    } catch {
      setIsFullscreen((v) => !v);
    }
  };

  // Precompute quick cell lookup maps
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

  const computeTransform = (cssW, cssH, cols, rows, zVal, panVal) => {
    const padLeft = 24;
    const padTop = 20;
    const padRight = 10;
    const padBottom = 10;
    const usableW = Math.max(100, cssW - padLeft - padRight);
    const usableH = Math.max(100, cssH - padTop - padBottom);
    const baseCell = Math.min(usableW / cols, usableH / rows);
    const cell = baseCell * zVal;
    const totalW = cell * cols;
    const totalH = cell * rows;
    const originX = padLeft + (usableW - totalW) / 2 + panVal.x;
    const originY = padTop + (usableH - totalH) / 2 + panVal.y;
    return { cell, originX, originY };
  };

  // Continuous 60fps 2.5D Canvas render loop
  useEffect(() => {
    let rafId;

    const render = (now) => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      const current = stateRef.current;
      if (!canvas || !container || !current?.grid) {
        rafId = requestAnimationFrame(render);
        return;
      }

      const dpr = window.devicePixelRatio || 1;
      const rect = container.getBoundingClientRect();
      const cssW = Math.max(320, Math.round(rect.width));
      const cssH = Math.max(240, Math.round(rect.height));

      if (canvas.width !== cssW * dpr || canvas.height !== cssH * dpr) {
        canvas.width = cssW * dpr;
        canvas.height = cssH * dpr;
      }

      const ctx = canvas.getContext("2d");
      ctx.save();
      ctx.scale(dpr, dpr);

      const g = current.grid;
      const cols = g.width;
      const rows = g.height;
      const theme = SCENARIO_THEMES[current.scenario_name] || SCENARIO_THEMES["Urban Earthquake"];
      const { cell, originX, originY } = computeTransform(
        cssW,
        cssH,
        cols,
        rows,
        zoomRef.current,
        panRef.current
      );

      // Outer backdrop
      ctx.fillStyle = "#080B0F";
      ctx.fillRect(0, 0, cssW, cssH);

      // Coordinate rulers (subtle)
      ctx.fillStyle = "#64748B";
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (let x = 0; x < cols; x++) {
        if (cell >= 18 || x % 2 === 0) {
          ctx.fillText(String(x), originX + (x + 0.5) * cell, Math.max(10, originY - 10));
        }
      }
      ctx.textAlign = "right";
      for (let y = 0; y < rows; y++) {
        if (cell >= 16 || y % 2 === 0) {
          ctx.fillText(String(y), Math.max(18, originX - 5), originY + (y + 0.5) * cell);
        }
      }

      // 2.5D Sector Base Ground
      ctx.fillStyle = theme.ground;
      ctx.fillRect(originX, originY, cols * cell, rows * cell);

      // Subtle sector ground variation & passable road network cues
      const obsSet = new Set(g.obstacles.map(([x, y]) => `${x},${y}`));
      const hazSet = new Set(g.hazards.map(([x, y]) => `${x},${y}`));

      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const key = `${x},${y}`;
          if (obsSet.has(key) || hazSet.has(key)) continue;
          const px = originX + x * cell;
          const py = originY + y * cell;

          // Subtle asphalt road corridors along arterial rows/cols (purely on passable cells)
          const isRoad =
            y === 2 || y === 8 || y === 13 || x === 2 || x === 12 || x === 21;
          if (isRoad) {
            ctx.fillStyle = theme.road;
            ctx.fillRect(px, py, cell, cell);
            ctx.strokeStyle = theme.roadStripe;
            ctx.lineWidth = 1;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            if (y === 2 || y === 8 || y === 13) {
              ctx.moveTo(px + 2, py + cell * 0.5);
              ctx.lineTo(px + cell - 2, py + cell * 0.5);
            } else {
              ctx.moveTo(px + cell * 0.5, py + 2);
              ctx.lineTo(px + cell * 0.5, py + cell - 2);
            }
            ctx.stroke();
            ctx.setLineDash([]);
          } else if ((x + y) % 2 === 0) {
            ctx.fillStyle = theme.groundAlt;
            ctx.fillRect(px, py, cell, cell);
          }
        }
      }

      // Flooded / Hazardous Terrain Cells
      const wavePhase = now / 700;
      for (const [hx, hy] of g.hazards) {
        const px = originX + hx * cell;
        const py = originY + hy * cell;

        ctx.fillStyle = theme.hazardFill;
        ctx.fillRect(px, py, cell, cell);

        ctx.strokeStyle = theme.hazardWave;
        ctx.lineWidth = 1.2;
        if (theme.obstacleType === "earthquake") {
          // Cracked utility/road hazard lines
          ctx.beginPath();
          ctx.moveTo(px + cell * 0.15, py + cell * 0.25);
          ctx.lineTo(px + cell * 0.45, py + cell * 0.55);
          ctx.lineTo(px + cell * 0.35, py + cell * 0.78);
          ctx.moveTo(px + cell * 0.65, py + cell * 0.2);
          ctx.lineTo(px + cell * 0.8, py + cell * 0.6);
          ctx.stroke();
        } else {
          // Animated water/storm ripple arcs
          const offset = Math.sin(wavePhase + hx * 0.7 + hy * 0.4) * 1.8;
          ctx.beginPath();
          ctx.moveTo(px + cell * 0.15, py + cell * 0.4 + offset);
          ctx.quadraticCurveTo(
            px + cell * 0.5,
            py + cell * 0.22 + offset,
            px + cell * 0.85,
            py + cell * 0.4 + offset
          );
          ctx.moveTo(px + cell * 0.2, py + cell * 0.72 - offset);
          ctx.quadraticCurveTo(
            px + cell * 0.5,
            py + cell * 0.56 - offset,
            px + cell * 0.8,
            py + cell * 0.72 - offset
          );
          ctx.stroke();
        }
      }

      // Optional Grid Overlay
      if (showGridRef.current) {
        ctx.strokeStyle = "rgba(148, 163, 184, 0.1)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let x = 0; x <= cols; x++) {
          const gx = Math.round(originX + x * cell) + 0.5;
          ctx.moveTo(gx, originY);
          ctx.lineTo(gx, originY + rows * cell);
        }
        for (let y = 0; y <= rows; y++) {
          const gy = Math.round(originY + y * cell) + 0.5;
          ctx.moveTo(originX, gy);
          ctx.lineTo(originX + cols * cell, gy);
        }
        ctx.stroke();
      } else {
        ctx.strokeStyle = "#263341";
        ctx.lineWidth = 1;
        ctx.strokeRect(originX, originY, cols * cell, rows * cell);
      }

      // 2.5D Extruded Obstacles (Buildings / Rubble / Submerged Barriers / Downed Trees)
      const extrude = Math.max(3, cell * 0.18);
      for (const [ox, oy] of g.obstacles) {
        const key = `${ox},${oy}`;
        const px = originX + ox * cell;
        const py = originY + oy * cell;
        const pad = Math.max(1.5, cell * 0.08);
        const w = cell - pad * 2;
        const h = cell - pad * 2;

        // Ground drop shadow
        ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
        ctx.fillRect(px + pad + 2, py + pad + 3, w, h);

        // Front 2.5D south elevation wall
        ctx.fillStyle = theme.obstacleWall;
        ctx.fillRect(px + pad, py + pad + extrude, w, h - extrude);

        // Raised roof / top surface
        ctx.fillStyle = theme.obstacleTop;
        ctx.fillRect(px + pad, py + pad - extrude * 0.35, w, h - extrude * 0.65);
        ctx.strokeStyle = theme.obstacleEdge;
        ctx.lineWidth = 1;
        ctx.strokeRect(px + pad, py + pad - extrude * 0.35, w, h - extrude * 0.65);

        // Scenario-specific structural detail
        if (theme.obstacleType === "earthquake") {
          // Damaged rooftop & fracture crack
          ctx.strokeStyle = "rgba(245, 158, 11, 0.45)";
          ctx.beginPath();
          ctx.moveTo(px + pad + 3, py + pad + 2);
          ctx.lineTo(px + cell * 0.52, py + cell * 0.48);
          ctx.lineTo(px + cell - pad - 3, py + pad + 4);
          ctx.stroke();
        } else if (theme.obstacleType === "flood") {
          // Submerged washout barricade stripes
          ctx.strokeStyle = "rgba(245, 158, 11, 0.5)";
          ctx.beginPath();
          ctx.moveTo(px + pad + 3, py + cell * 0.42);
          ctx.lineTo(px + cell - pad - 3, py + cell * 0.42);
          ctx.stroke();
        } else {
          // Cyclone fallen debris / downed pole X
          ctx.strokeStyle = "rgba(148, 163, 184, 0.45)";
          ctx.beginPath();
          ctx.moveTo(px + pad + 3, py + pad + 2);
          ctx.lineTo(px + cell - pad - 3, py + cell - pad - extrude);
          ctx.stroke();
        }

        // Highlight newly placed obstacle from actual backend diff
        const exp = newObstaclesOverlayRef.current[key];
        if (exp && exp > now) {
          const alpha = Math.min(1, (exp - now) / 1000) * (0.55 + 0.45 * Math.sin(now / 120));
          ctx.strokeStyle = `rgba(255, 77, 79, ${alpha.toFixed(2)})`;
          ctx.lineWidth = 2.2;
          ctx.strokeRect(px + 1, py + 1, cell - 2, cell - 2);
        }
      }

      // 2.5D Supply Depots (Base Stations)
      for (const base of g.bases) {
        const [bx, by] = base.pos;
        const px = originX + bx * cell;
        const py = originY + by * cell;
        const cx = px + cell * 0.5;
        const cy = py + cell * 0.5;
        const pad = cell * 0.08;

        // Depot concrete pad & shadow
        ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
        ctx.fillRect(px + pad + 2, py + pad + 3, cell - pad * 2, cell - pad * 2);
        ctx.fillStyle = "#10282B";
        ctx.fillRect(px + pad, py + pad, cell - pad * 2, cell - pad * 2);
        ctx.strokeStyle = "#00C2A8";
        ctx.lineWidth = 1.6;
        ctx.strokeRect(px + pad, py + pad, cell - pad * 2, cell - pad * 2);

        // Raised warehouse roof bay
        const rw = cell * 0.54;
        const rh = cell * 0.38;
        ctx.fillStyle = "#163B3F";
        ctx.fillRect(cx - rw / 2, cy - rh / 2 - 2, rw, rh);
        ctx.strokeStyle = "#2DD4BF";
        ctx.lineWidth = 1;
        ctx.strokeRect(cx - rw / 2, cy - rh / 2 - 2, rw, rh);

        ctx.fillStyle = "#00C2A8";
        ctx.font = `700 ${Math.max(8, Math.floor(cell * 0.24))}px "JetBrains Mono", monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("DEPOT", cx, cy - 1);

        // City label below depot (localized Ghaziabad simulated label)
        ctx.fillStyle = "#94A3B8";
        ctx.font = `600 ${Math.max(8, Math.floor(cell * 0.22))}px "Inter", sans-serif`;
        ctx.fillText(formatLocalDepotLabel(base.location_name, base.name).replace(" (Sim)", ""), cx, py + cell + 8);
      }

      // Robot Trails & Active / Replanned A* Routes
      const bots = current.fleet || [];
      for (const bot of bots) {
        const botColor = ROBOT_COLORS[bot.robot_type] || "#38BDF8";

        // Traversed trail
        if (bot.trail && bot.trail.length > 1) {
          ctx.save();
          ctx.strokeStyle = `${botColor}30`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          bot.trail.forEach(([tx, ty], i) => {
            const px = originX + (tx + 0.5) * cell;
            const py = originY + (ty + 0.5) * cell;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.stroke();
          ctx.restore();
        }

        // Previous invalidated route in RED (only during genuine ROUTE_REPLANNED window)
        const rep = replanOverlayRef.current[bot.id];
        if (rep && rep.expiresAt > now && rep.oldRoute?.length > 1) {
          ctx.save();
          const fade = Math.min(1, (rep.expiresAt - now) / 1200);
          ctx.strokeStyle = `rgba(255, 77, 79, ${(0.85 * fade).toFixed(2)})`;
          ctx.lineWidth = 2.2;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          rep.oldRoute.forEach(([rx, ry], i) => {
            const px = originX + (rx + 0.5) * cell;
            const py = originY + (ry + 0.5) * cell;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.stroke();
          ctx.restore();
        }

        // Active / Recalculated A* route
        if (bot.planned_route && bot.planned_route.length > 1) {
          ctx.save();
          const isReplanned = Boolean(rep && rep.expiresAt > now);
          const isDelivering = bot.status === "EN_ROUTE_DELIVERY";
          ctx.strokeStyle = isReplanned || isDelivering ? "#00C2A8" : "#38BDF8";
          ctx.lineWidth = isReplanned ? 2.6 : 2;
          ctx.setLineDash([6, 4]);
          ctx.lineDashOffset = -(now / 45);
          ctx.beginPath();
          bot.planned_route.forEach(([rx, ry], i) => {
            const px = originX + (rx + 0.5) * cell;
            const py = originY + (ry + 0.5) * cell;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.stroke();
          ctx.restore();
        }
      }

      // 2.5D Emergency Shelters / Incident Markers
      const pulse = (Math.sin(now / 260) + 1) / 2;
      for (const em of g.emergencies) {
        const [ex, ey] = em.pos;
        const cx = originX + (ex + 0.5) * cell;
        const cy = originY + (ey + 0.5) * cell;
        const isDone = em.status === "Fulfilled";
        const color = isDone
          ? "#10B981"
          : PRIORITY_META[em.priority]?.color || "#94A3B8";

        // Priority pulse beacon for active incidents
        if (!isDone && (em.priority === "Critical" || em.priority === "High")) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(cx, cy, cell * (0.34 + pulse * 0.22), 0, Math.PI * 2);
          ctx.strokeStyle = `${color}${em.priority === "Critical" ? "88" : "44"}`;
          ctx.lineWidth = 1.6;
          ctx.stroke();
          ctx.restore();
        }

        if (
          selectedRef.current?.type === "emergency" &&
          selectedRef.current?.id === em.request_id
        ) {
          ctx.strokeStyle = "#E6EDF3";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(cx, cy, cell * 0.48, 0, Math.PI * 2);
          ctx.stroke();
        }

        // 2.5D Relief Shelter Tent / Medical Beacon
        const s = cell * 0.34;
        ctx.fillStyle = "rgba(0,0,0,0.4)";
        ctx.fillRect(cx - s + 2, cy - s * 0.7 + 3, s * 2, s * 1.4);

        ctx.fillStyle = "#161F2A";
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(cx, cy - s * 0.95);
        ctx.lineTo(cx + s, cy + s * 0.7);
        ctx.lineTo(cx - s, cy + s * 0.7);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Fulfillment progress arc
        const ratio = em.original_quantity > 0 ? em.delivered_quantity / em.original_quantity : 0;
        if (ratio > 0) {
          ctx.strokeStyle = "#10B981";
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.arc(cx, cy, cell * 0.4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, ratio));
          ctx.stroke();
        }

        ctx.fillStyle = "#E6EDF3";
        ctx.font = `600 ${Math.max(8, Math.floor(cell * 0.24))}px "JetBrains Mono", monospace`;
        ctx.textAlign = "center";
        ctx.fillText(em.request_id, cx, cy - cell * 0.44);
      }

      // Event-driven Supply Delivery Animations (real MISSION_DELIVERED events)
      deliveryEffectsRef.current = deliveryEffectsRef.current.filter((eff) => eff.expiresAt > now);
      for (const eff of deliveryEffectsRef.current) {
        const progress = 1 - (eff.expiresAt - now) / 2600;
        const cx = originX + (eff.pos[0] + 0.5) * cell;
        const cy = originY + (eff.pos[1] + 0.5) * cell;
        const alpha = Math.max(0, 1 - progress);

        ctx.save();
        ctx.strokeStyle = `rgba(16, 185, 129, ${alpha.toFixed(2)})`;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(cx, cy, cell * (0.3 + progress * 0.7), 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = `rgba(16, 185, 129, ${alpha.toFixed(2)})`;
        ctx.font = `700 ${Math.max(10, Math.floor(cell * 0.3))}px "JetBrains Mono", monospace`;
        ctx.textAlign = "center";
        ctx.fillText(`+${eff.qty} DELIVERED`, cx, cy - cell * (0.55 + progress * 0.45));
        ctx.restore();
      }

      // 2.5D Top-Down Illustrated Robots (Rotated + Shadowed)
      for (const bot of bots) {
        const rec = interpRef.current[bot.id];
        let gx = bot.pos[0];
        let gy = bot.pos[1];
        let angle = 0;
        if (rec) {
          const t = Math.min(1, (now - rec.startTime) / 180);
          gx = rec.fromX + (rec.toX - rec.fromX) * t;
          gy = rec.fromY + (rec.toY - rec.fromY) * t;
          angle = rec.toAngle;
        }

        const cx = originX + (gx + 0.5) * cell;
        const cy = originY + (gy + 0.5) * cell;
        const r = cell * 0.34;
        const color =
          bot.status === "BLOCKED"
            ? "#FF4D4F"
            : ROBOT_COLORS[bot.robot_type] || "#00C2A8";

        if (
          selectedRef.current?.type === "robot" &&
          selectedRef.current?.id === bot.id
        ) {
          ctx.strokeStyle = "#FFFFFF";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(cx, cy, cell * 0.48, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Cargo collection pulse when loading/starting delivery
        if (bot.status === "DELIVERING") {
          ctx.strokeStyle = "rgba(16, 185, 129, 0.7)";
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.arc(cx, cy, r * (1.2 + 0.25 * Math.sin(now / 140)), 0, Math.PI * 2);
          ctx.stroke();
        }

        // Drop shadow
        ctx.save();
        ctx.translate(cx + 2, cy + 3);
        ctx.rotate(angle);
        ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
        ctx.beginPath();
        ctx.ellipse(0, 0, r * 1.05, r * 0.78, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Draw vehicle oriented along heading (`angle`, facing +X in local frame)
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(angle);

        if (bot.robot_type === "Swift Scout") {
          // Compact 4-wheeled reconnaissance rover
          ctx.fillStyle = "#0F172A";
          const wx = r * 0.55;
          const wy = r * 0.72;
          ctx.fillRect(-wx - r * 0.22, -wy, r * 0.44, r * 0.28);
          ctx.fillRect(wx - r * 0.22, -wy, r * 0.44, r * 0.28);
          ctx.fillRect(-wx - r * 0.22, wy - r * 0.28, r * 0.44, r * 0.28);
          ctx.fillRect(wx - r * 0.22, wy - r * 0.28, r * 0.44, r * 0.28);

          // Rover hull
          ctx.fillStyle = color;
          ctx.strokeStyle = "#0B0F14";
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(r * 0.95, 0);
          ctx.lineTo(r * 0.2, -r * 0.55);
          ctx.lineTo(-r * 0.85, -r * 0.45);
          ctx.lineTo(-r * 0.85, r * 0.45);
          ctx.lineTo(r * 0.2, r * 0.55);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // Sensor mast dome + headlight cone
          ctx.fillStyle = "#E6EDF3";
          ctx.beginPath();
          ctx.arc(r * 0.15, 0, r * 0.22, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "rgba(56, 189, 248, 0.22)";
          ctx.beginPath();
          ctx.moveTo(r * 0.9, 0);
          ctx.lineTo(r * 1.55, -r * 0.45);
          ctx.lineTo(r * 1.55, r * 0.45);
          ctx.closePath();
          ctx.fill();
        } else if (bot.robot_type === "Heavy Carrier") {
          // Tracked heavy cargo transport
          ctx.fillStyle = "#1E293B";
          ctx.strokeStyle = "#0B0F14";
          ctx.lineWidth = 1;
          ctx.fillRect(-r * 0.95, -r * 0.82, r * 1.9, r * 0.34);
          ctx.fillRect(-r * 0.95, r * 0.48, r * 1.9, r * 0.34);

          // Armored cargo chassis
          ctx.fillStyle = color;
          ctx.fillRect(-r * 0.82, -r * 0.54, r * 1.64, r * 1.08);
          ctx.strokeRect(-r * 0.82, -r * 0.54, r * 1.64, r * 1.08);

          // Front cab visor
          ctx.fillStyle = "#0B0F14";
          ctx.fillRect(r * 0.45, -r * 0.38, r * 0.26, r * 0.76);

          // Cargo crates inside bay when carrying supplies
          if (bot.cargo_quantity > 0) {
            ctx.fillStyle = "#10B981";
            ctx.fillRect(-r * 0.65, -r * 0.36, r * 0.9, r * 0.72);
            ctx.strokeStyle = "#064E3B";
            ctx.strokeRect(-r * 0.65, -r * 0.36, r * 0.9, r * 0.72);
          }
        } else {
          // Amphibious Rescue Vehicle (dual pontoons + central deck + beacon)
          ctx.fillStyle = "#0F766E";
          ctx.strokeStyle = "#0B0F14";
          ctx.lineWidth = 1.1;
          ctx.fillRect(-r * 0.9, -r * 0.78, r * 1.8, r * 0.32);
          ctx.fillRect(-r * 0.9, r * 0.46, r * 1.8, r * 0.32);

          // Main deck
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.moveTo(r * 0.98, 0);
          ctx.lineTo(r * 0.55, -r * 0.52);
          ctx.lineTo(-r * 0.8, -r * 0.52);
          ctx.lineTo(-r * 0.8, r * 0.52);
          ctx.lineTo(r * 0.55, r * 0.52);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // Rescue beacon
          ctx.fillStyle = bot.cargo_quantity > 0 ? "#10B981" : "#E6EDF3";
          ctx.beginPath();
          ctx.arc(-r * 0.05, 0, r * 0.24, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        // Battery bar under robot
        const barW = cell * 0.68;
        const barH = Math.max(3, cell * 0.1);
        const bx = cx - barW / 2;
        const by = cy + r + 3;
        ctx.fillStyle = "#161F2A";
        ctx.fillRect(bx, by, barW, barH);
        const pct = Math.max(0, Math.min(1, bot.battery / 100));
        ctx.fillStyle = pct > 0.5 ? "#10B981" : pct > 0.25 ? "#F59E0B" : "#FF4D4F";
        ctx.fillRect(bx, by, barW * pct, barH);

        // Robot ID tag
        ctx.fillStyle = "#E6EDF3";
        ctx.font = `700 ${Math.max(8, Math.floor(cell * 0.25))}px "JetBrains Mono", monospace`;
        ctx.textAlign = "center";
        ctx.fillText(bot.id, cx, cy - r - 5);
      }

      // Hover cell outline
      const hInfo = hoverRef.current;
      if (hInfo && hInfo.x >= 0 && hInfo.x < cols && hInfo.y >= 0 && hInfo.y < rows) {
        const px = originX + hInfo.x * cell;
        const py = originY + hInfo.y * cell;
        ctx.strokeStyle = activeToolRef.current === "add_obstacle" ? "#FF4D4F" : "#00C2A8";
        ctx.lineWidth = 1.6;
        ctx.strokeRect(px + 0.5, py + 0.5, cell - 1, cell - 1);
      }

      ctx.restore();
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const screenToGrid = (clientX, clientY) => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container || !grid) return null;
    const canvasRect = canvas.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    const cssW = Math.max(320, Math.round(containerRect.width));
    const cssH = Math.max(240, Math.round(containerRect.height));
    const lx = clientX - canvasRect.left;
    const ly = clientY - canvasRect.top;
    const { cell, originX, originY } = computeTransform(
      cssW,
      cssH,
      grid.width,
      grid.height,
      zoom,
      pan
    );
    const gx = Math.floor((lx - originX) / cell);
    const gy = Math.floor((ly - originY) / cell);
    if (gx < 0 || gy < 0 || gx >= grid.width || gy >= grid.height) return null;
    return { x: gx, y: gy, lx, ly };
  };

  const inspectCell = (x, y) => {
    const bot = fleet.find((b) => b.pos[0] === x && b.pos[1] === y);
    if (bot) return { type: "robot", id: bot.id, data: bot };
    const em = cellLookups.emergencies[`${x},${y}`];
    if (em) return { type: "emergency", id: em.request_id, data: em };
    const base = cellLookups.bases[`${x},${y}`];
    if (base) return { type: "base", id: base.id, data: base };
    const key = `${x},${y}`;
    return {
      type: "cell",
      id: key,
      data: {
        pos: [x, y],
        terrain: cellLookups.obstacles.has(key)
          ? "OBSTACLE"
          : cellLookups.hazards.has(key)
            ? "HAZARD"
            : "FREE",
      },
    };
  };

  const handleMouseMove = (e) => {
    if (isPanning) {
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) panStartRef.current.moved = true;
      setPan({ x: panStartRef.current.panX + dx, y: panStartRef.current.panY + dy });
      return;
    }
    const coords = screenToGrid(e.clientX, e.clientY);
    if (!coords) {
      setHoverInfo(null);
      return;
    }
    setHoverInfo({ ...coords, entity: inspectCell(coords.x, coords.y) });
  };

  const handleMouseDown = (e) => {
    panStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
      moved: false,
    };
    if (activeTool === "inspect") {
      setIsPanning(true);
    }
  };

  const handleMouseUp = async (e) => {
    const wasMoved = panStartRef.current.moved;
    panStartRef.current.moved = false;
    setIsPanning(false);
    if (wasMoved) return;

    const coords = screenToGrid(e.clientX, e.clientY);
    if (!coords) return;

    if (activeTool === "inspect") {
      const ent = inspectCell(coords.x, coords.y);
      onSelectEntity?.(ent);
      return;
    }

    const { x, y } = coords;
    const key = `${x},${y}`;
    const actionKey = `${activeTool}:${key}`;

    if (inFlightCellsRef.current.has(actionKey)) {
      return;
    }

    const ent = inspectCell(x, y);
    if (activeTool === "remove_obstacle") {
      if (!cellLookups.obstacles.has(key)) {
        const label =
          ent.type === "cell"
            ? ent.data.terrain
            : ent.type.toUpperCase();
        onInvalidAction?.(
          `No obstacle at (${x}, ${y}) to clear (cell is ${label}).`
        );
        return;
      }
    } else if (activeTool === "add_obstacle") {
      if (cellLookups.obstacles.has(key)) {
        onInvalidAction?.(`Cell (${x}, ${y}) already has an obstacle.`);
        return;
      }
      if (cellLookups.bases[key]) {
        onInvalidAction?.(
          `Cannot block protected base station (${x}, ${y}).`
        );
        return;
      }
      if (cellLookups.emergencies[key]) {
        onInvalidAction?.(
          `Cannot block emergency location (${x}, ${y}).`
        );
        return;
      }
      if (fleet.some((b) => b.pos[0] === x && b.pos[1] === y)) {
        onInvalidAction?.(
          `Cannot place obstacle on occupied robot position (${x}, ${y}).`
        );
        return;
      }
    } else if (activeTool === "inject_emergency") {
      if (cellLookups.obstacles.has(key) || cellLookups.bases[key]) {
        onInvalidAction?.(
          `Cannot place emergency on blocked or depot cell (${x}, ${y}).`
        );
        return;
      }
    }

    inFlightCellsRef.current.add(actionKey);
    try {
      await onCellAction?.(activeTool, x, y);
    } finally {
      inFlightCellsRef.current.delete(actionKey);
    }
  };

  const handleWheel = (e) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.12 : -0.12;
    setZoom((z) => Math.max(0.8, Math.min(2.4, Number((z + delta).toFixed(2)))));
  };

  return (
    <div
      ref={wrapperRef}
      className={`flex flex-col border border-cmd-border/70 bg-cmd-surface rounded-sm overflow-hidden ${
        isFullscreen ? "fixed inset-0 z-50 h-screen w-screen" : className
      }`}
    >
      {/* Compact Map Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cmd-border/70 bg-cmd-elevated/80 px-2.5 py-1.5 shrink-0">
        <div className="flex flex-wrap items-center gap-1">
          {TOOLS.map((tool) => {
            const Icon = tool.icon;
            const active = activeTool === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => onToolChange?.(tool.id)}
                className={`inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium rounded-sm border transition-colors ${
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

        <div className="flex items-center gap-1">
          <span className="hidden md:inline-flex items-center gap-1 text-[11px] font-mono text-cmd-muted mr-1">
            <Crosshair className="h-3 w-3 text-cmd-accent" />
            {hoverInfo ? formatCoord([hoverInfo.x, hoverInfo.y]) : "24×16"}
          </span>

          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            title="Toggle coordinate grid overlay"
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
            onClick={() => setZoom((z) => Math.max(0.8, Number((z - 0.15).toFixed(2))))}
            title="Zoom out"
            className="p-1 border border-cmd-border/60 bg-cmd-surface rounded-sm text-cmd-muted hover:text-cmd-text"
          >
            <ZoomOut className="h-3 w-3" />
          </button>
          <span className="text-[11px] font-mono text-cmd-muted w-9 text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.15).toFixed(2))))}
            title="Zoom in"
            className="p-1 border border-cmd-border/60 bg-cmd-surface rounded-sm text-cmd-muted hover:text-cmd-text"
          >
            <ZoomIn className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            title="Reset zoom and pan"
            className="p-1 border border-cmd-border/60 bg-cmd-surface rounded-sm text-cmd-muted hover:text-cmd-text"
          >
            <Expand className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            title={isFullscreen ? "Exit fullscreen" : "Fullscreen tactical map"}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border border-cmd-border/60 bg-cmd-surface rounded-sm text-cmd-muted hover:text-cmd-text"
          >
            {isFullscreen ? (
              <Minimize2 className="h-3 w-3" />
            ) : (
              <Maximize2 className="h-3 w-3" />
            )}
          </button>
        </div>
      </div>

      {/* Responsive 2.5D Canvas Container */}
      <div
        ref={containerRef}
        className={`relative w-full ${
          isFullscreen ? "flex-1 min-h-0" : className ? "flex-1 min-h-0" : heightClass
        } bg-[#080B0F] select-none ${
          activeTool === "inspect" ? "cursor-grab active:cursor-grabbing" : "cursor-crosshair"
        }`}
      >
        <canvas
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => {
            setHoverInfo(null);
            setIsPanning(false);
          }}
          onMouseDown={handleMouseDown}
          onMouseUp={handleMouseUp}
          onWheel={handleWheel}
          className="block w-full h-full"
        />

        {/* Hover Tooltip */}
        {hoverInfo && (
          <div
            className="pointer-events-none absolute z-10 max-w-xs border border-cmd-border bg-cmd-elevated/95 px-2.5 py-1.5 text-[11px] shadow-lg rounded-sm"
            style={{
              left: Math.min(hoverInfo.lx + 14, (containerRef.current?.clientWidth || 600) - 220),
              top: Math.max(8, hoverInfo.ly - 12),
            }}
          >
            <div className="font-mono font-semibold text-cmd-accent">
              Cell {formatCoord([hoverInfo.x, hoverInfo.y])}
            </div>
            {hoverInfo.entity.type === "robot" && (
              <div className="text-cmd-text mt-0.5 space-y-0.5">
                <div>
                  {hoverInfo.entity.data.id} · {hoverInfo.entity.data.robot_type}
                </div>
                <div className="text-cmd-muted">
                  {humanRobotStatus(hoverInfo.entity.data.status)} · Battery{" "}
                  {hoverInfo.entity.data.battery}%
                </div>
                <div className="font-mono text-cmd-muted">
                  Cargo {hoverInfo.entity.data.cargo_quantity}/{hoverInfo.entity.data.max_capacity}
                </div>
              </div>
            )}
            {hoverInfo.entity.type === "emergency" && (
              <div className="text-cmd-text mt-0.5 space-y-0.5">
                <div>
                  {hoverInfo.entity.data.request_id} · {hoverInfo.entity.data.location_name} (
                  {hoverInfo.entity.data.priority})
                </div>
                <div className="font-mono text-cmd-muted">
                  {hoverInfo.entity.data.delivered_quantity}/
                  {hoverInfo.entity.data.original_quantity} × {hoverInfo.entity.data.resource}
                </div>
              </div>
            )}
            {hoverInfo.entity.type === "base" && (
              <div className="text-cmd-text mt-0.5">
                Supply Depot: {hoverInfo.entity.data.name}
              </div>
            )}
            {hoverInfo.entity.type === "cell" && (
              <div className="font-mono text-cmd-muted mt-0.5">
                {hoverInfo.entity.data.terrain === "OBSTACLE"
                  ? "Blocked Structure / Rubble"
                  : hoverInfo.entity.data.terrain === "HAZARD"
                    ? "Flood / Hazard Zone (passable, slower)"
                    : "Clear Corridor"}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Compact Legend Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-cmd-border/70 bg-cmd-surface px-2.5 py-1 text-[10px] text-cmd-muted shrink-0">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 border border-cmd-accent bg-[#163B3F]" />
            Depot
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 bg-[#2B3442] border border-[#4B596E]" />
            Blocked
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 bg-[#0D3A54] border border-cmd-path/50" />
            Flood/Hazard
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-cmd-critical" />
            Critical Shelter
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-cmd-success" />
            Fulfilled
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-3.5 border-t-2 border-dashed border-cmd-accent" />
            Active Route
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-3.5 border-t-2 border-dashed border-cmd-critical" />
            Old Route (Replanned)
          </span>
        </div>
        <span className="font-mono text-cmd-muted/75">
          2.5D Tactical Grid (Simulated)
        </span>
      </div>
    </div>
  );
}
