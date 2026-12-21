from __future__ import annotations

from typing import Any

import httpx

from backend.real_ops.db import haversine_km

OSRM_BASE_URL = "https://router.project-osrm.org/route/v1/driving"
ROAD_DISCLAIMER = (
    "Estimated OpenStreetMap OSRM driving route for academic coordination only. "
    "Does NOT guarantee road safety or account for disaster-related closures."
)


async def compute_road_route(waypoints: list[tuple[float, float]]) -> dict[str, Any]:
    """
    Calculate a driving route along waypoints [(lat, lon), ...] via OSRM.
    Falls back cleanly to geodesic polyline when OSRM is unreachable or refuses a leg.
    """
    if len(waypoints) < 2:
        raise ValueError("At least two waypoints are required for road routing.")

    coords_param = ";".join(f"{lon:.6f},{lat:.6f}" for lat, lon in waypoints)
    url = f"{OSRM_BASE_URL}/{coords_param}?overview=full&geometries=geojson"

    try:
        async with httpx.AsyncClient(timeout=6.0) as client:
            resp = await client.get(url)
            if resp.status_code == 200:
                payload = resp.json()
                routes = payload.get("routes") or []
                if payload.get("code") == "Ok" and routes:
                    best = routes[0]
                    geometry = best.get("geometry") or {}
                    if geometry.get("type") == "LineString" and geometry.get("coordinates"):
                        return {
                            "geometry": geometry,
                            "distance_m": round(float(best.get("distance", 0.0)), 1),
                            "duration_s": round(float(best.get("duration", 0.0)), 1),
                            "fallback_used": False,
                            "provider": "OpenStreetMap OSRM",
                            "disclaimer": ROAD_DISCLAIMER,
                        }
    except Exception:
        pass

    # Graceful fallback: straight-line segments (clearly flagged so UI never misleads)
    total_km = 0.0
    for i in range(len(waypoints) - 1):
        total_km += haversine_km(
            waypoints[i][0], waypoints[i][1], waypoints[i + 1][0], waypoints[i + 1][1]
        )
    # Conservative 30 km/h urban relief estimate in fallback mode
    distance_m = round(total_km * 1000.0, 1)
    duration_s = round((total_km / 30.0) * 3600.0, 1)
    return {
        "geometry": {
            "type": "LineString",
            "coordinates": [[lon, lat] for lat, lon in waypoints],
        },
        "distance_m": distance_m,
        "duration_s": duration_s,
        "fallback_used": True,
        "provider": "Direct Geodesic Fallback (OSRM unavailable)",
        "disclaimer": ROAD_DISCLAIMER + " Straight-line estimate shown because OSRM did not respond.",
    }
