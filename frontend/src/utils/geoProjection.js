/**
 * Consistent bidirectional mapping between ReliefMatch's 24x16 simulated grid
 * and a geographically coherent ~3.6 km x 2.4 km sector in Ghaziabad, India.
 *
 * Each cell represents roughly 150m x 150m (not real road-network routing).
 */

export const GHAZIABAD_CENTER = [77.4526, 28.6704];

const LOCAL_DEPOT_LABELS = {
  meerut: "Raj Nagar Depot",
  ghaziabad: "Kavi Nagar Hub",
  noida: "Vaishali Depot",
  haridwar: "Sahibabad Yard",
};

/**
 * Map backend logical inventory city keys onto locally coherent simulated
 * Ghaziabad sector depot names for map display without altering backend IDs.
 */
export function formatLocalDepotLabel(locationName, fallbackName = "Supply Depot") {
  const key = String(locationName || "").trim().toLowerCase();
  if (LOCAL_DEPOT_LABELS[key]) {
    return `${LOCAL_DEPOT_LABELS[key]} (Sim)`;
  }
  return `${fallbackName || locationName} (Sim)`;
}

export const GEO_BOUNDS = {
  originLng: 77.434, // West edge (x = 0)
  originLat: 28.6812, // North edge (y = 0)
  cellDLng: 0.00155, // ~151 m East per column at 28.67°N
  cellDLat: 0.00135, // ~150 m South per row
  defaultWidth: 24,
  defaultHeight: 16,
};

/**
 * Convert grid coordinate (gx, gy) — including fractional interpolated values —
 * to [lng, lat] at cell center.
 */
export function gridToLngLat(gx, gy) {
  const lng = GEO_BOUNDS.originLng + (Number(gx) + 0.5) * GEO_BOUNDS.cellDLng;
  const lat = GEO_BOUNDS.originLat - (Number(gy) + 0.5) * GEO_BOUNDS.cellDLat;
  return [Number(lng.toFixed(6)), Number(lat.toFixed(6))];
}

/**
 * Convert [lng, lat] back into integer grid cell { x, y }, or null if outside grid.
 */
export function lngLatToGrid(
  lng,
  lat,
  width = GEO_BOUNDS.defaultWidth,
  height = GEO_BOUNDS.defaultHeight
) {
  const gx = Math.floor((lng - GEO_BOUNDS.originLng) / GEO_BOUNDS.cellDLng);
  const gy = Math.floor((GEO_BOUNDS.originLat - lat) / GEO_BOUNDS.cellDLat);
  if (gx < 0 || gy < 0 || gx >= width || gy >= height) {
    return null;
  }
  return { x: gx, y: gy };
}

/**
 * Return closed GeoJSON outer ring [[lng, lat], ...] for grid cell (x, y).
 */
export function cellToPolygon(x, y, insetRatio = 0.04) {
  const dx = GEO_BOUNDS.cellDLng * insetRatio;
  const dy = GEO_BOUNDS.cellDLat * insetRatio;
  const w = GEO_BOUNDS.originLng + x * GEO_BOUNDS.cellDLng + dx;
  const e = GEO_BOUNDS.originLng + (x + 1) * GEO_BOUNDS.cellDLng - dx;
  const n = GEO_BOUNDS.originLat - y * GEO_BOUNDS.cellDLat - dy;
  const s = GEO_BOUNDS.originLat - (y + 1) * GEO_BOUNDS.cellDLat + dy;
  return [
    [w, n],
    [e, n],
    [e, s],
    [w, s],
    [w, n],
  ];
}

export function buildSectorBounds(
  width = GEO_BOUNDS.defaultWidth,
  height = GEO_BOUNDS.defaultHeight
) {
  const sw = [
    GEO_BOUNDS.originLng,
    GEO_BOUNDS.originLat - height * GEO_BOUNDS.cellDLat,
  ];
  const ne = [
    GEO_BOUNDS.originLng + width * GEO_BOUNDS.cellDLng,
    GEO_BOUNDS.originLat,
  ];
  return [sw, ne];
}

export function buildSectorBoundaryGeoJson(
  width = GEO_BOUNDS.defaultWidth,
  height = GEO_BOUNDS.defaultHeight
) {
  const [[swLng, swLat], [neLng, neLat]] = buildSectorBounds(width, height);
  const features = [
    {
      type: "Feature",
      properties: { kind: "boundary" },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [swLng, neLat],
            [neLng, neLat],
            [neLng, swLat],
            [swLng, swLat],
            [swLng, neLat],
          ],
        ],
      },
    },
  ];

  // Subtle internal sector lines
  for (let x = 0; x <= width; x++) {
    const lng = GEO_BOUNDS.originLng + x * GEO_BOUNDS.cellDLng;
    features.push({
      type: "Feature",
      properties: { kind: "gridline" },
      geometry: {
        type: "LineString",
        coordinates: [
          [lng, neLat],
          [lng, swLat],
        ],
      },
    });
  }
  for (let y = 0; y <= height; y++) {
    const lat = GEO_BOUNDS.originLat - y * GEO_BOUNDS.cellDLat;
    features.push({
      type: "Feature",
      properties: { kind: "gridline" },
      geometry: {
        type: "LineString",
        coordinates: [
          [swLng, lat],
          [neLng, lat],
        ],
      },
    });
  }

  return { type: "FeatureCollection", features };
}

export function buildHazardsGeoJson(simState) {
  const hazards = simState?.grid?.hazards || [];
  const scenario = simState?.scenario_name || "Urban Earthquake";
  return {
    type: "FeatureCollection",
    features: hazards.map(([x, y]) => ({
      type: "Feature",
      properties: { x, y, scenario },
      geometry: {
        type: "Polygon",
        coordinates: [cellToPolygon(x, y, 0.0)],
      },
    })),
  };
}

export function buildObstaclesGeoJson(simState, newlyAddedSet = new Set()) {
  const obstacles = simState?.grid?.obstacles || [];
  const scenario = simState?.scenario_name || "Urban Earthquake";
  return {
    type: "FeatureCollection",
    features: obstacles.map(([x, y]) => ({
      type: "Feature",
      properties: {
        x,
        y,
        scenario,
        isNew: newlyAddedSet.has(`${x},${y}`),
      },
      geometry: {
        type: "Polygon",
        coordinates: [cellToPolygon(x, y, 0.08)],
      },
    })),
  };
}

export function buildRoutesGeoJson(simState, replanOverlays = {}) {
  const fleet = simState?.fleet || [];
  const now = performance.now();
  const features = [];

  for (const bot of fleet) {
    if (bot.trail && bot.trail.length > 1) {
      features.push({
        type: "Feature",
        properties: {
          kind: "trail",
          robotId: bot.id,
        },
        geometry: {
          type: "LineString",
          coordinates: bot.trail.map(([x, y]) => gridToLngLat(x, y)),
        },
      });
    }

    const rep = replanOverlays[bot.id];
    if (rep && rep.expiresAt > now && rep.oldRoute?.length > 1) {
      features.push({
        type: "Feature",
        properties: {
          kind: "old_route",
          robotId: bot.id,
        },
        geometry: {
          type: "LineString",
          coordinates: rep.oldRoute.map(([x, y]) => gridToLngLat(x, y)),
        },
      });
    }

    if (bot.planned_route && bot.planned_route.length > 1) {
      const isReplanned = Boolean(rep && rep.expiresAt > now);
      const isDelivering = bot.status === "EN_ROUTE_DELIVERY";
      features.push({
        type: "Feature",
        properties: {
          kind: isReplanned || isDelivering ? "delivery_route" : "active_route",
          robotId: bot.id,
        },
        geometry: {
          type: "LineString",
          coordinates: bot.planned_route.map(([x, y]) => gridToLngLat(x, y)),
        },
      });
    }
  }

  return { type: "FeatureCollection", features };
}
