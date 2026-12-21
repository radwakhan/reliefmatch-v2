/**
 * Shared GPS freshness helpers matching backend RealOpsDatabase thresholds:
 * - Live: <= 60s since last_location_at
 * - Stale: <= 180s since last_location_at
 * - Outdated: > 180s since last_location_at
 * - No GPS Fix: missing coordinates or missing last_location_at
 */

export const GPS_LIVE_MAX_SECONDS = 60;
export const GPS_STALE_MAX_SECONDS = 180;

export function computeTeamGpsState(team, nowMs = Date.now()) {
  if (
    !team ||
    team.latitude == null ||
    team.longitude == null ||
    !team.last_location_at
  ) {
    return {
      status: "No GPS Fix",
      ageSeconds: null,
      hasCoords: false,
    };
  }

  const ts = Date.parse(team.last_location_at);
  if (Number.isNaN(ts)) {
    return {
      status: "Outdated",
      ageSeconds: null,
      hasCoords: true,
    };
  }

  const ageSeconds = Math.max(0, (nowMs - ts) / 1000);
  let status = "Outdated";
  if (ageSeconds <= GPS_LIVE_MAX_SECONDS) {
    status = "Live";
  } else if (ageSeconds <= GPS_STALE_MAX_SECONDS) {
    status = "Stale";
  }

  return {
    status,
    ageSeconds: Math.round(ageSeconds),
    hasCoords: true,
  };
}

export function withLiveGpsState(teams = [], nowMs = Date.now()) {
  return teams.map((team) => {
    const gps = computeTeamGpsState(team, nowMs);
    return {
      ...team,
      gps_status: gps.status,
      gps_age_seconds: gps.ageSeconds,
    };
  });
}

export function formatGpsAge(ageSeconds) {
  if (ageSeconds == null) return "Never";
  if (ageSeconds < 60) return `${ageSeconds}s ago`;
  const mins = Math.floor(ageSeconds / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function gpsStatusStyle(status) {
  if (status === "Live") {
    return {
      badge: "bg-cmd-success/15 text-cmd-success border-cmd-success/40",
      markerBorder: "#10B981",
      markerBg: "#0F2924",
      label: "Live",
    };
  }
  if (status === "Stale") {
    return {
      badge: "bg-cmd-warning/15 text-cmd-warning border-cmd-warning/40",
      markerBorder: "#F59E0B",
      markerBg: "#2B2110",
      label: "Stale",
    };
  }
  if (status === "Outdated") {
    return {
      badge: "bg-cmd-elevated text-cmd-muted border-cmd-border",
      markerBorder: "#64748B",
      markerBg: "#161F2A",
      label: "Outdated",
    };
  }
  return {
    badge: "bg-cmd-elevated text-cmd-muted border-cmd-border/60",
    markerBorder: "#475569",
    markerBg: "#111820",
    label: "No GPS Fix",
  };
}
