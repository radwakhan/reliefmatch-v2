import React, { useMemo, useState } from "react";
import { Clock, Navigation, Route, Truck } from "lucide-react";
import RealOpsMap from "../components/RealOpsMap";
import { useRealOps } from "../context/RealOpsContext";
import { formatGpsAge, gpsStatusStyle } from "../utils/gpsFreshness";

export default function RescueTracking() {
  const { realState } = useRealOps();
  const [selectedTeamId, setSelectedTeamId] = useState(null);

  const teams = realState?.teams || [];
  const missions = realState?.missions || [];
  const emergencies = realState?.emergencies || [];
  const supplyCentres = realState?.supply_centres || [];

  const activeMissions = missions.filter(
    (m) => !["Delivered", "Cancelled"].includes(m.status)
  );

  const selectedTeam = useMemo(
    () => teams.find((t) => t.id === selectedTeamId) || teams[0] || null,
    [teams, selectedTeamId]
  );

  const selectedMission = useMemo(
    () =>
      selectedTeam
        ? activeMissions.find((m) => m.team_id === selectedTeam.id) || null
        : null,
    [activeMissions, selectedTeam]
  );

  return (
    <div className="space-y-3 lg:h-[calc(100vh-4.5rem)] lg:flex lg:flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-cmd-border/60 bg-cmd-surface px-4 py-2.5 shrink-0">
        <div className="flex items-center gap-2">
          <Navigation className="h-4 w-4 text-cmd-accent" />
          <h1 className="text-base font-semibold text-cmd-text">
            Live Rescue Team Tracking
          </h1>
        </div>
        <div className="text-xs text-cmd-muted">
          Thresholds: Live (&le;60s) · Stale (&le;3m) · Outdated (&gt;3m) · No GPS Fix (hidden from map)
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-10 gap-3 flex-1 min-h-0">
        <div className="lg:col-span-7 flex flex-col gap-2 min-h-0">
          <div className="flex-1 min-h-[420px]">
            <RealOpsMap
              emergencies={emergencies}
              teams={teams}
              supplyCentres={supplyCentres}
              missions={activeMissions}
              selectedTeamId={selectedTeam?.id}
              selectedMissionId={selectedMission?.id}
              onSelectTeam={setSelectedTeamId}
              centerOn={
                selectedTeam?.latitude != null && selectedTeam?.longitude != null
                  ? [selectedTeam.latitude, selectedTeam.longitude]
                  : null
              }
              heightClass="h-[460px] lg:h-full"
            />
          </div>

          {selectedMission && (
            <div className="rounded-sm border border-cmd-border/60 bg-cmd-surface px-3.5 py-2 text-xs flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <Route className="h-4 w-4 text-cmd-accent" />
                <span className="font-mono font-semibold">{selectedMission.id}</span>
                <span className="text-cmd-muted">
                  {selectedMission.supply_centre_name} → {selectedMission.emergency_location}
                </span>
                {selectedMission.route_distance_m != null && (
                  <span className="font-medium text-cmd-accent">
                    {(selectedMission.route_distance_m / 1000).toFixed(2)} km ·{" "}
                    {Math.max(1, Math.round((selectedMission.route_duration_s || 0) / 60))} min{" "}
                    {selectedMission.route_fallback ? "(Fallback Estimate)" : "(OSRM)"}
                  </span>
                )}
              </div>
              <span className="text-[11px] text-cmd-warning">
                {selectedMission.route_disclaimer}
              </span>
            </div>
          )}
        </div>

        {/* Team Telemetry Cards */}
        <div className="lg:col-span-3 space-y-2.5 overflow-y-auto pr-0.5">
          {teams.length === 0 ? (
            <div className="rounded-sm border border-dashed border-cmd-border bg-cmd-surface p-6 text-center text-xs text-cmd-muted">
              No rescue teams registered yet.
            </div>
          ) : (
            teams.map((t) => {
              const teamMission = activeMissions.find((m) => m.team_id === t.id);
              const style = gpsStatusStyle(t.gps_status);
              const hasFix = t.latitude != null && t.longitude != null;

              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedTeamId(t.id)}
                  className={`w-full text-left rounded-sm border p-3.5 text-xs space-y-2 transition-colors ${
                    selectedTeam?.id === t.id
                      ? "border-cmd-accent bg-cmd-elevated"
                      : "border-cmd-border/60 bg-cmd-surface hover:border-cmd-border"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold text-sm text-cmd-text">
                      <Truck className="h-4 w-4 text-cmd-accent shrink-0" />
                      <span className="truncate">{t.team_name}</span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-sm border text-[11px] font-medium shrink-0 ${style.badge}`}
                    >
                      {t.gps_status}
                    </span>
                  </div>

                  <div className="text-xs text-cmd-muted">
                    {t.vehicle_type} · Status:{" "}
                    <span className="text-cmd-text font-medium">{t.availability_status}</span> · Cap{" "}
                    {t.carrying_capacity}
                  </div>

                  <div className="grid grid-cols-2 gap-2 rounded-sm bg-cmd-bg p-2.5 text-xs">
                    <div>
                      <div className="text-[11px] text-cmd-muted">Coordinates</div>
                      <div className="font-mono text-[11px] text-cmd-text mt-0.5">
                        {hasFix
                          ? `${t.latitude.toFixed(5)}, ${t.longitude.toFixed(5)}`
                          : "No fix"}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-cmd-muted">Accuracy / Age</div>
                      <div className="font-mono text-[11px] text-cmd-text mt-0.5">
                        {t.gps_accuracy_m != null ? `±${Math.round(t.gps_accuracy_m)}m` : "--"}{" "}
                        {t.gps_age_seconds != null ? `· ${formatGpsAge(t.gps_age_seconds)}` : ""}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs text-cmd-muted">
                    <span className="flex items-center gap-1 font-mono text-[11px]">
                      <Clock className="h-3 w-3" />
                      {t.last_location_at
                        ? `${t.last_location_at.replace("T", " ").slice(0, 19)} UTC`
                        : "Never transmitted"}
                    </span>
                    <span className="text-[11px] font-medium">
                      {t.tracking_active ? "Watch active" : "Tracking off"}
                    </span>
                  </div>

                  {teamMission && (
                    <div className="rounded-sm border border-cmd-accent/30 bg-cmd-accent/5 px-2.5 py-1.5 text-xs text-cmd-accent">
                      Mission <span className="font-mono">{teamMission.id}</span> (
                      {teamMission.status}) → {teamMission.emergency_location}
                    </div>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
