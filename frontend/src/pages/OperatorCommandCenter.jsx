import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Boxes, Clock, RefreshCw, Route, Truck } from "lucide-react";
import RealOpsMap from "../components/RealOpsMap";
import { useRealOps } from "../context/RealOpsContext";

export default function OperatorCommandCenter() {
  const { realState, refreshState } = useRealOps();
  const [selectedEmergencyId, setSelectedEmergencyId] = useState(null);
  const [selectedMissionId, setSelectedMissionId] = useState(null);
  const [selectedTeamId, setSelectedTeamId] = useState(null);
  const [syncing, setSyncing] = useState(false);

  const emergencies = realState?.emergencies || [];
  const teams = realState?.teams || [];
  const supplyCentres = realState?.supply_centres || [];
  const missions = realState?.missions || [];
  const inventory = realState?.inventory || [];
  const activityLogs = realState?.activity_logs || [];

  const pendingEmergencies = emergencies.filter((e) => e.status === "Pending");
  const criticalEmergencies = emergencies.filter(
    (e) =>
      e.priority === "Critical" &&
      !["Delivered", "Cancelled"].includes(e.status)
  );
  const activeMissions = missions.filter(
    (m) => !["Delivered", "Cancelled"].includes(m.status)
  );
  const completedDeliveries = missions.filter((m) => m.status === "Delivered");
  const liveTeams = teams.filter((t) => t.gps_status === "Live");

  const selectedMission = useMemo(
    () =>
      missions.find((m) => m.id === selectedMissionId) ||
      activeMissions[0] ||
      null,
    [missions, activeMissions, selectedMissionId]
  );

  const resourceTotals = useMemo(() => {
    const map = {};
    for (const row of inventory) {
      if (!map[row.resource]) {
        map[row.resource] = { resource: row.resource, available: 0, reserved: 0 };
      }
      map[row.resource].available += Number(row.available || 0);
      map[row.resource].reserved += Number(row.reserved || 0);
    }
    return Object.values(map).sort((a, b) => a.resource.localeCompare(b.resource));
  }, [inventory]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      await refreshState();
    } finally {
      setSyncing(false);
    }
  };

  const kpis = [
    { label: "Total Requests", value: emergencies.length, tone: "text-cmd-text" },
    { label: "Pending Requests", value: pendingEmergencies.length, tone: "text-cmd-warning" },
    { label: "Critical Active", value: criticalEmergencies.length, tone: "text-cmd-critical" },
    { label: "Active Missions", value: activeMissions.length, tone: "text-cmd-path" },
    {
      label: "Live Rescue Teams",
      value: `${liveTeams.length}/${teams.length}`,
      tone: "text-cmd-accent",
    },
    { label: "Completed Deliveries", value: completedDeliveries.length, tone: "text-cmd-success" },
  ];

  return (
    <div className="flex flex-col gap-3 lg:h-[calc(100vh-4.5rem)] lg:overflow-hidden">
      {/* Readable KPI Strip + Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-cmd-border/60 bg-cmd-surface px-4 py-2.5 shrink-0">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-6 gap-y-2 flex-1">
          {kpis.map((k) => (
            <div key={k.label} className="min-w-0">
              <div className="text-xs font-medium text-cmd-muted truncate">
                {k.label}
              </div>
              <div className={`text-2xl font-semibold tabular-nums leading-tight mt-0.5 ${k.tone}`}>
                {k.value}
              </div>
            </div>
          ))}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Link
            to="/operator/emergencies"
            className="rounded-sm bg-cmd-accent px-3 py-1.5 text-xs font-semibold text-cmd-bg hover:opacity-90"
          >
            Triage &amp; Dispatch ({pendingEmergencies.length})
          </Link>
          <button
            type="button"
            onClick={handleSync}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 rounded-sm border border-cmd-border bg-cmd-bg px-3 py-1.5 text-xs font-medium text-cmd-text hover:border-cmd-accent"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* 70:30 Viewport-Adaptive Map & Operations Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-10 gap-3 flex-1 min-h-0">
        {/* Map Column (~70%) */}
        <div className="lg:col-span-7 flex flex-col gap-2 min-h-0">
          <div className="flex-1 min-h-[420px]">
            <RealOpsMap
              emergencies={emergencies}
              teams={teams}
              supplyCentres={supplyCentres}
              missions={missions}
              selectedEmergencyId={selectedEmergencyId}
              selectedMissionId={selectedMission?.id}
              selectedTeamId={selectedTeamId}
              onSelectEmergency={setSelectedEmergencyId}
              onSelectTeam={setSelectedTeamId}
              heightClass="h-[460px] lg:h-full"
            />
          </div>

          {selectedMission ? (
            <div className="rounded-sm border border-cmd-border/60 bg-cmd-surface px-3.5 py-2 text-xs flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex flex-wrap items-center gap-2">
                <Route className="h-4 w-4 text-cmd-accent shrink-0" />
                <span className="font-mono font-semibold text-cmd-text">
                  {selectedMission.id}
                </span>
                <span className="text-cmd-muted">
                  {selectedMission.team_name} → {selectedMission.supply_centre_name} →{" "}
                  {selectedMission.emergency_location}
                </span>
                {selectedMission.route_distance_m != null && (
                  <span
                    className={`px-2 py-0.5 rounded-sm font-medium ${
                      selectedMission.route_fallback
                        ? "bg-cmd-warning/15 text-cmd-warning"
                        : "bg-cmd-accent/15 text-cmd-accent"
                    }`}
                  >
                    {(selectedMission.route_distance_m / 1000).toFixed(2)} km ·{" "}
                    {Math.max(1, Math.round((selectedMission.route_duration_s || 0) / 60))} min{" "}
                    {selectedMission.route_fallback
                      ? "(Straight-Line Fallback)"
                      : "(OSRM Road Route)"}
                  </span>
                )}
              </div>
              <span className="text-[11px] text-cmd-warning">
                {selectedMission.route_disclaimer}
              </span>
            </div>
          ) : (
            <div className="rounded-sm border border-cmd-border/40 bg-cmd-surface px-3.5 py-2 text-xs text-cmd-muted shrink-0">
              No active road route selected. Assign a mission from Emergency Management to display OSRM road navigation.
            </div>
          )}
        </div>

        {/* Operations Information Column (~30%, aligned height with internal scroll) */}
        <div className="lg:col-span-3 flex flex-col gap-3 min-h-0 lg:h-full">
          {/* Active Missions */}
          <section className="rounded-sm border border-cmd-border/60 bg-cmd-surface p-3 flex flex-col min-h-0 max-h-[34%]">
            <div className="flex items-center justify-between mb-2 shrink-0">
              <h2 className="text-sm font-semibold text-cmd-text flex items-center gap-2">
                <Truck className="h-4 w-4 text-cmd-accent" />
                Active Missions ({activeMissions.length})
              </h2>
              <Link to="/operator/tracking" className="text-xs text-cmd-accent hover:underline">
                Track
              </Link>
            </div>
            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
              {activeMissions.length === 0 ? (
                <div className="text-xs text-cmd-muted py-2">
                  No active missions currently en route.
                </div>
              ) : (
                activeMissions.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMissionId(m.id)}
                    className={`w-full text-left rounded-sm border px-2.5 py-2 text-xs transition-colors ${
                      selectedMission?.id === m.id
                        ? "border-cmd-accent bg-cmd-elevated"
                        : "border-cmd-border/50 bg-cmd-bg hover:border-cmd-border"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-cmd-text truncate">
                        {m.team_name}
                      </span>
                      <span className="px-1.5 py-0.5 rounded-sm bg-cmd-accent/15 text-cmd-accent text-[11px] font-medium shrink-0">
                        {m.status}
                      </span>
                    </div>
                    <div className="text-xs text-cmd-muted mt-0.5 truncate">
                      {m.assigned_quantity} {m.resource} → {m.emergency_location}
                    </div>
                  </button>
                ))
              )}
            </div>
          </section>

          {/* Depot Stock Availability */}
          <section className="rounded-sm border border-cmd-border/60 bg-cmd-surface p-3 flex flex-col min-h-0 max-h-[33%]">
            <div className="flex items-center justify-between mb-2 shrink-0">
              <h2 className="text-sm font-semibold text-cmd-text flex items-center gap-2">
                <Boxes className="h-4 w-4 text-cmd-accent" />
                Depot Stock
              </h2>
              <Link to="/operator/resources" className="text-xs text-cmd-accent hover:underline">
                Manage
              </Link>
            </div>
            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
              {resourceTotals.map((r) => (
                <div
                  key={r.resource}
                  className="flex items-center justify-between rounded-sm bg-cmd-bg px-2.5 py-1.5 text-[13px]"
                >
                  <span className="text-cmd-text truncate pr-2">{r.resource}</span>
                  <div className="flex items-center gap-2.5 text-xs shrink-0">
                    <span className="text-cmd-success font-medium">{r.available} avail</span>
                    <span className="text-cmd-warning font-medium">{r.reserved} res</span>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Recent Operational Activity */}
          <section className="rounded-sm border border-cmd-border/60 bg-cmd-surface p-3 flex flex-col flex-1 min-h-0">
            <div className="flex items-center justify-between mb-2 shrink-0">
              <h2 className="text-sm font-semibold text-cmd-text flex items-center gap-2">
                <Clock className="h-4 w-4 text-cmd-accent" />
                Recent Activity
              </h2>
              <span className="text-xs text-cmd-muted">{activityLogs.length} events</span>
            </div>
            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
              {activityLogs.slice(0, 15).map((log) => (
                <div
                  key={log.id}
                  className="rounded-sm border border-cmd-border/40 bg-cmd-bg px-2.5 py-2 text-xs"
                >
                  <div className="flex items-center justify-between text-[11px] text-cmd-muted">
                    <span className="font-medium text-cmd-accent">{log.event_type}</span>
                    <span className="font-mono">{log.created_at?.slice(11, 19)} UTC</span>
                  </div>
                  <div className="text-[13px] text-cmd-text mt-0.5 leading-snug">
                    {log.message}
                  </div>
                </div>
              ))}
              {activityLogs.length === 0 && (
                <div className="text-xs text-cmd-muted py-2">
                  No recorded operational events yet.
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
