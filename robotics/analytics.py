"""Performance analytics computed strictly from actual simulation execution."""

from __future__ import annotations

from typing import TYPE_CHECKING

from .models import MissionStatus, RobotStatus, TickMetrics

if TYPE_CHECKING:
    from .simulation import SimulationEngine


def compute_analytics_summary(engine: "SimulationEngine") -> dict:
    """Compute real operational KPIs directly from current simulation state."""
    missions = list(engine.missions.values())
    emergencies = list(engine.grid.emergencies.values())
    robots = list(engine.fleet.values())

    completed = [m for m in missions if m.status == MissionStatus.DELIVERED]
    failed = [m for m in missions if m.status == MissionStatus.FAILED]
    active_missions = [
        m for m in missions if m.status in {MissionStatus.ASSIGNED, MissionStatus.IN_TRANSIT}
    ]
    pending_requests = [
        em for em in emergencies if em.status in {"Pending", "In Progress", "Partially Delivered"}
    ]

    response_times = [
        (m.completed_tick - m.created_tick)
        for m in completed
        if m.completed_tick is not None
    ]
    avg_response = (
        round(sum(response_times) / len(response_times), 2) if response_times else 0.0
    )

    total_distance = sum(r.distance_traveled for r in robots)
    total_replans = sum(r.replans_count for r in robots)
    total_battery_consumed = round(sum(r.battery_consumed for r in robots), 2)
    avg_battery = (
        round(sum(r.battery for r in robots) / len(robots), 2) if robots else 0.0
    )

    total_requested = sum(em.original_quantity for em in emergencies)
    total_delivered = sum(em.delivered_quantity for em in emergencies)
    fulfillment_pct = (
        round((total_delivered / total_requested) * 100.0, 2)
        if total_requested > 0
        else 0.0
    )

    if robots and engine.tick > 0:
        total_active_ticks = sum(r.active_ticks for r in robots)
        fleet_utilization_pct = round(
            (total_active_ticks / (len(robots) * engine.tick)) * 100.0, 2
        )
    else:
        fleet_utilization_pct = 0.0

    return {
        "tick": engine.tick,
        "completed_missions": len(completed),
        "active_missions": len(active_missions),
        "pending_missions": len(pending_requests),
        "failed_missions": len(failed),
        "average_response_time_ticks": avg_response,
        "total_distance_travelled": total_distance,
        "replanning_events": total_replans,
        "resource_fulfillment_pct": fulfillment_pct,
        "fleet_utilization_pct": fleet_utilization_pct,
        "total_battery_consumed": total_battery_consumed,
        "average_battery_remaining": avg_battery,
        "total_requested_units": total_requested,
        "total_delivered_units": total_delivered,
    }


def build_tick_metrics(engine: "SimulationEngine") -> TickMetrics:
    """Create a per-tick telemetry snapshot from actual simulation state."""
    summary = compute_analytics_summary(engine)
    robots = list(engine.fleet.values())
    active_robots = sum(1 for r in robots if r.status != RobotStatus.IDLE)
    blocked_robots = sum(1 for r in robots if r.status == RobotStatus.BLOCKED)

    return TickMetrics(
        tick=engine.tick,
        completed_missions=summary["completed_missions"],
        pending_missions=summary["pending_missions"],
        failed_missions=summary["failed_missions"],
        active_robots=active_robots,
        blocked_robots=blocked_robots,
        total_distance=summary["total_distance_travelled"],
        total_replans=summary["replanning_events"],
        fulfillment_pct=summary["resource_fulfillment_pct"],
        avg_battery=summary["average_battery_remaining"],
        total_battery_consumed=summary["total_battery_consumed"],
    )


def tick_history_records(engine: "SimulationEngine") -> list[dict]:
    """Return serializable list of tick telemetry dicts for tables/charts."""
    return [
        {
            "Tick": m.tick,
            "Completed Missions": m.completed_missions,
            "Pending Requests": m.pending_missions,
            "Failed Missions": m.failed_missions,
            "Active Robots": m.active_robots,
            "Blocked Robots": m.blocked_robots,
            "Total Distance": m.total_distance,
            "Replanning Events": m.total_replans,
            "Fulfillment %": m.fulfillment_pct,
            "Avg Battery %": m.avg_battery,
            "Battery Consumed": m.total_battery_consumed,
        }
        for m in engine.metrics_history
    ]
