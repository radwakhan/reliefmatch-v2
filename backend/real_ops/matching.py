from __future__ import annotations

from typing import Any

from backend.real_ops.db import RealOpsDatabase, haversine_km
from resource_matcher import PRIORITY_ORDER


def recommend_teams_for_emergency(
    db: RealOpsDatabase, emergency: dict[str, Any]
) -> list[dict[str, Any]]:
    """
    Score and rank rescue-team + supply-centre dispatch options based on:
    - Emergency priority urgency
    - Team availability status
    - Resource stock availability at the supply centre
    - Distance (Team -> Supply Centre -> Emergency) when team GPS is available
    - Team carrying capacity vs remaining emergency demand
    - Explicit team capability match
    Returns ranked candidates requiring operator approval before dispatch.
    """
    teams = db.list_teams()
    inventory = db.list_inventory()
    centres = {c["id"]: c for c in db.list_supply_centres()}

    req_resource = emergency["resource"].strip().lower()
    remaining_qty = max(1, int(emergency["quantity"]) - int(emergency.get("delivered_quantity", 0)))
    priority = emergency.get("priority", "Medium")
    priority_rank = PRIORITY_ORDER.get(priority, 2)

    # Matching stock entries
    stock_by_centre: dict[str, dict[str, Any]] = {}
    for item in inventory:
        if item["resource"].strip().lower() == req_resource and item["available"] > 0:
            stock_by_centre[item["supply_centre_id"]] = item

    candidates: list[dict[str, Any]] = []
    for team in teams:
        reasons: list[str] = []
        blockers: list[str] = []

        if team["availability_status"] != "Available":
            blockers.append(f"Team is {team['availability_status']}")

        has_gps = team["latitude"] is not None and team["longitude"] is not None
        if not has_gps:
            reasons.append("No live GPS fix yet — distance uses depot-to-emergency leg only")

        # Choose the best supply centre with available stock
        best_centre = None
        best_stock_qty = 0
        best_total_km = 9999.0

        for cid, stock_item in stock_by_centre.items():
            centre = centres.get(cid)
            if not centre:
                continue
            leg_depot_to_em = haversine_km(
                centre["latitude"],
                centre["longitude"],
                emergency["latitude"],
                emergency["longitude"],
            )
            leg_team_to_depot = (
                haversine_km(
                    team["latitude"],
                    team["longitude"],
                    centre["latitude"],
                    centre["longitude"],
                )
                if has_gps
                else 0.0
            )
            total_km = leg_team_to_depot + leg_depot_to_em
            if total_km < best_total_km:
                best_total_km = total_km
                best_centre = centre
                best_stock_qty = int(stock_item["available"])

        if best_centre is None:
            # No depot has available stock of the requested item
            fallback_centre = next(iter(centres.values()), None)
            blockers.append(f"No available stock of '{emergency['resource']}' at any supply centre")
            candidates.append(
                {
                    "team_id": team["id"],
                    "team_name": team["team_name"],
                    "vehicle_type": team["vehicle_type"],
                    "availability_status": team["availability_status"],
                    "carrying_capacity": team["carrying_capacity"],
                    "has_gps": has_gps,
                    "gps_status": team["gps_status"],
                    "supply_centre_id": fallback_centre["id"] if fallback_centre else None,
                    "supply_centre_name": fallback_centre["name"] if fallback_centre else None,
                    "available_stock": 0,
                    "recommended_quantity": 0,
                    "estimated_distance_km": None,
                    "score": -100.0,
                    "eligible": False,
                    "blockers": blockers,
                    "reasons": reasons,
                }
            )
            continue

        recommended_qty = min(remaining_qty, int(team["carrying_capacity"]), best_stock_qty)
        if recommended_qty < remaining_qty:
            reasons.append(
                f"Partial load ({recommended_qty}/{remaining_qty}) due to capacity ({team['carrying_capacity']}) or stock ({best_stock_qty})"
            )
        else:
            reasons.append(f"Full demand covered ({recommended_qty} units available)")

        supports_resource = any(
            r.strip().lower() == req_resource for r in team.get("available_resources", [])
        )
        if supports_resource:
            reasons.append(f"Equipped for {emergency['resource']}")

        # Composite score (0..100+ scale)
        score = 50.0
        score += (3 - priority_rank) * 8.0
        score -= min(40.0, best_total_km * 2.2)
        score += min(20.0, (recommended_qty / remaining_qty) * 20.0)
        if supports_resource:
            score += 10.0
        if has_gps and team["gps_status"] == "Live":
            score += 8.0
            reasons.append("Live GPS fix verified")
        if blockers:
            score -= 60.0

        candidates.append(
            {
                "team_id": team["id"],
                "team_name": team["team_name"],
                "vehicle_type": team["vehicle_type"],
                "availability_status": team["availability_status"],
                "carrying_capacity": team["carrying_capacity"],
                "has_gps": has_gps,
                "gps_status": team["gps_status"],
                "supply_centre_id": best_centre["id"],
                "supply_centre_name": best_centre["name"],
                "available_stock": best_stock_qty,
                "recommended_quantity": recommended_qty,
                "estimated_distance_km": round(best_total_km, 2),
                "score": round(score, 1),
                "eligible": len(blockers) == 0 and recommended_qty > 0,
                "blockers": blockers,
                "reasons": reasons,
            }
        )

    candidates.sort(key=lambda c: (not c["eligible"], -c["score"]))
    return candidates
