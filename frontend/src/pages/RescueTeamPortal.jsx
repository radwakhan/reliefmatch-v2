import React, { useEffect, useMemo, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  Play,
  Route,
  Square,
  Truck,
} from "lucide-react";
import RealOpsMap from "../components/RealOpsMap";
import { useRealOps } from "../context/RealOpsContext";
import { realOpsApi } from "../services/api";
import { formatGpsAge, gpsStatusStyle } from "../utils/gpsFreshness";

const NEXT_STATUS_ACTION = {
  Assigned: { next: "Accepted", label: "Accept Mission" },
  Accepted: { next: "Collecting Supplies", label: "Collecting Supplies" },
  "Collecting Supplies": { next: "En Route", label: "En Route to Emergency" },
  "En Route": { next: "Delivered", label: "Confirm Delivery & Deduct Stock" },
};

export default function RescueTeamPortal() {
  const { token, user, realState, refreshState, showRealNotice } = useRealOps();

  const [trackingEnabled, setTrackingEnabled] = useState(false);
  const [gpsPermissionError, setGpsPermissionError] = useState(null);
  const [lastFix, setLastFix] = useState(null);
  const [updatingStatusId, setUpdatingStatusId] = useState(null);
  const watchIdRef = useRef(null);
  const lastPostTimeRef = useRef(0);

  const teams = realState?.teams || [];
  const missions = realState?.missions || [];
  const emergencies = realState?.emergencies || [];
  const supplyCentres = realState?.supply_centres || [];

  const activeTeam = useMemo(() => {
    if (user?.team_id) {
      return teams.find((t) => t.id === user.team_id) || teams[0] || null;
    }
    return teams[0] || null;
  }, [teams, user?.team_id]);

  // Stop GPS watcher cleanly on unmount or sign out
  useEffect(() => {
    return () => {
      if (watchIdRef.current != null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, []);

  const stopTracking = async () => {
    if (watchIdRef.current != null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setTrackingEnabled(false);
    if (token && activeTeam) {
      try {
        await realOpsApi.toggleTeamTracking(token, activeTeam.id, false);
        await refreshState();
      } catch {
        // Ignore network errors on stop
      }
    }
  };

  const startTracking = () => {
    if (!activeTeam || !token) return;
    setGpsPermissionError(null);

    if (!navigator.geolocation) {
      setGpsPermissionError(
        "Geolocation is not supported in this browser. Live tracking requires GPS hardware or browser location."
      );
      return;
    }

    setTrackingEnabled(true);
    watchIdRef.current = navigator.geolocation.watchPosition(
      async (position) => {
        const now = Date.now();
        // Throttle server posts cleanly to at most once every 3 seconds
        if (now - lastPostTimeRef.current < 3000) return;
        lastPostTimeRef.current = now;

        const payload = {
          latitude: Number(position.coords.latitude.toFixed(6)),
          longitude: Number(position.coords.longitude.toFixed(6)),
          accuracy_m: Number(position.coords.accuracy.toFixed(1)),
          speed_mps:
            position.coords.speed != null
              ? Number(Math.max(0, position.coords.speed).toFixed(2))
              : null,
          heading_deg:
            position.coords.heading != null && !Number.isNaN(position.coords.heading)
              ? Number(position.coords.heading.toFixed(1))
              : null,
          tracking_active: true,
        };
        setLastFix({ ...payload, timestamp: new Date().toLocaleTimeString() });
        try {
          await realOpsApi.updateTeamLocation(token, activeTeam.id, payload);
          await refreshState();
        } catch (err) {
          setGpsPermissionError(err.message || "Failed to send GPS fix to backend");
        }
      },
      (err) => {
        const reason =
          err.code === 1
            ? "Explicit GPS permission denied. Allow location permission in browser settings."
            : `${err.message}. Mobile Wi-Fi browsers require HTTPS for navigator.geolocation.`;
        setGpsPermissionError(reason);
        setTrackingEnabled(false);
        if (watchIdRef.current != null) {
          navigator.geolocation.clearWatch(watchIdRef.current);
          watchIdRef.current = null;
        }
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  };

  const handleTransition = async (missionId, nextStatus) => {
    setUpdatingStatusId(missionId);
    try {
      await realOpsApi.updateMissionStatus(token, missionId, nextStatus);
      await refreshState();
      showRealNotice(`Mission ${missionId} moved to ${nextStatus}`, "success");
    } catch (err) {
      showRealNotice(err.message || "Status update failed", "error");
    } finally {
      setUpdatingStatusId(null);
    }
  };

  if (!user || !["rescue_team", "operator"].includes(user.role)) {
    return <Navigate to="/team/login" replace />;
  }

  return (
    <div className="mx-auto max-w-5xl space-y-3 pb-6">
      {/* Live GPS Broadcast Control Card (Mobile-friendly) */}
      <div className="rounded-sm border border-cmd-border bg-cmd-surface p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-cmd-text">
              <Truck className="h-4 w-4 text-cmd-accent" />
              <span>{activeTeam ? activeTeam.team_name : "No Team Linked"}</span>
            </div>
            {activeTeam && (
              <div className="text-xs text-cmd-muted mt-0.5">
                {activeTeam.vehicle_type} · Capacity {activeTeam.carrying_capacity} · Status:{" "}
                <span className="text-cmd-text font-medium">{activeTeam.availability_status}</span>
              </div>
            )}
          </div>

          {activeTeam && (
            <div className="flex items-center gap-2">
              {!trackingEnabled ? (
                <button
                  type="button"
                  onClick={startTracking}
                  className="flex items-center gap-1.5 rounded-sm bg-cmd-accent px-3.5 py-2 text-xs font-semibold text-cmd-bg hover:opacity-90"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>Start Live GPS Tracking</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopTracking}
                  className="flex items-center gap-1.5 rounded-sm bg-cmd-critical px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90"
                >
                  <Square className="h-3.5 w-3.5" />
                  <span>Stop Tracking</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Genuine GPS Telemetry Status */}
        {activeTeam && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 rounded-sm bg-cmd-bg p-3 text-xs">
            <div>
              <div className="text-[11px] text-cmd-muted">GPS Status</div>
              <div className="mt-0.5">
                <span
                  className={`inline-block px-2 py-0.5 rounded-sm border text-[11px] font-medium ${
                    gpsStatusStyle(activeTeam.gps_status).badge
                  }`}
                >
                  {trackingEnabled
                    ? `Streaming · ${activeTeam.gps_status}`
                    : activeTeam.gps_status}
                </span>
              </div>
            </div>
            <div>
              <div className="text-[11px] text-cmd-muted">Coordinates</div>
              <div className="font-mono text-xs text-cmd-text mt-1">
                {activeTeam.latitude != null
                  ? `${activeTeam.latitude.toFixed(5)}, ${activeTeam.longitude.toFixed(5)}`
                  : "No GPS fix"}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-cmd-muted">Accuracy</div>
              <div className="font-mono text-xs text-cmd-text mt-1">
                {activeTeam.gps_accuracy_m != null
                  ? `±${Math.round(activeTeam.gps_accuracy_m)} m`
                  : "--"}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-cmd-muted">Last Update</div>
              <div className="font-mono text-xs text-cmd-text mt-1">
                {lastFix?.timestamp ||
                  (activeTeam.last_location_at
                    ? `${activeTeam.last_location_at.slice(11, 19)} UTC (${formatGpsAge(activeTeam.gps_age_seconds)})`
                    : "Never")}
              </div>
            </div>
          </div>
        )}

        {gpsPermissionError && (
          <div className="rounded-sm border border-cmd-warning/50 bg-cmd-warning/10 px-3 py-2 text-xs text-cmd-warning flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{gpsPermissionError}</span>
          </div>
        )}
      </div>

      {/* Assigned Missions + Route Map */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className="lg:col-span-5 space-y-2.5">
          <h2 className="text-sm font-semibold text-cmd-text px-1">
            Assigned Relief Missions ({missions.length})
          </h2>

          {missions.length === 0 ? (
            <div className="rounded-sm border border-dashed border-cmd-border bg-cmd-surface p-5 text-center text-xs text-cmd-muted">
              No active missions assigned yet. Keep live GPS enabled so operators can evaluate proximity.
            </div>
          ) : (
            missions.map((m) => {
              const action = NEXT_STATUS_ACTION[m.status];
              return (
                <div
                  key={m.id}
                  className="rounded-sm border border-cmd-border bg-cmd-surface p-3.5 space-y-2.5 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold text-cmd-text">
                      {m.id} · {m.emergency_type}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-sm font-mono text-[10px] ${
                        m.status === "Delivered"
                          ? "bg-cmd-success/15 text-cmd-success"
                          : m.status === "Cancelled"
                            ? "bg-cmd-critical/15 text-cmd-critical"
                            : "bg-cmd-accent/15 text-cmd-accent"
                      }`}
                    >
                      {m.status}
                    </span>
                  </div>

                  <div className="space-y-1 text-cmd-muted">
                    <div>
                      <strong className="text-cmd-text">Pickup:</strong> {m.supply_centre_name}
                    </div>
                    <div>
                      <strong className="text-cmd-text">Destination:</strong>{" "}
                      {m.emergency_location} ({m.emergency_priority})
                    </div>
                    <div>
                      <strong className="text-cmd-text">Payload:</strong> {m.assigned_quantity}{" "}
                      {m.resource}
                    </div>
                  </div>

                  {m.route_distance_m != null && (
                    <div className="rounded-sm bg-cmd-bg px-2.5 py-1.5 font-mono text-[11px] text-cmd-path flex items-center justify-between">
                      <span>
                        <Route className="inline h-3.5 w-3.5 mr-1" />
                        {(m.route_distance_m / 1000).toFixed(2)} km ·{" "}
                        {Math.max(1, Math.round((m.route_duration_s || 0) / 60))} min
                      </span>
                      <span className="text-[10px] text-cmd-muted">
                        {m.route_fallback ? "Geodesic Fallback" : "OSRM Road"}
                      </span>
                    </div>
                  )}

                  <div className="text-[10px] text-cmd-warning">{m.route_disclaimer}</div>

                  {action && (
                    <button
                      type="button"
                      disabled={updatingStatusId === m.id}
                      onClick={() => handleTransition(m.id, action.next)}
                      className="w-full rounded-sm bg-cmd-accent px-3 py-2 text-xs font-semibold text-cmd-bg hover:opacity-90 disabled:opacity-50"
                    >
                      {updatingStatusId === m.id ? "Updating..." : action.label}
                    </button>
                  )}

                  {m.status === "Delivered" && (
                    <div className="flex items-center gap-1.5 text-cmd-success font-medium">
                      <CheckCircle2 className="h-4 w-4" />
                      Delivered · Inventory updated
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="lg:col-span-7">
          <RealOpsMap
            emergencies={emergencies}
            teams={teams}
            supplyCentres={supplyCentres}
            missions={missions}
            centerOn={
              activeTeam?.latitude != null
                ? [activeTeam.latitude, activeTeam.longitude]
                : null
            }
            heightClass="h-[380px] sm:h-[460px]"
          />
        </div>
      </div>
    </div>
  );
}
