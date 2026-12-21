import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  LogOut,
  MapPin,
  Navigation,
  RefreshCw,
  Route,
  ShieldAlert,
  Smartphone,
  Truck,
  Users,
  X,
} from "lucide-react";
import RealOpsMap from "../components/RealOpsMap";
import { useRealOps } from "../context/RealOpsContext";
import { realOpsApi } from "../services/api";
import { PRIORITY_META } from "../utils/formatters";

export default function RealOpsDashboard() {
  const {
    token,
    user,
    realState,
    login,
    logout,
    refreshState,
    showRealNotice,
    authLoading,
    isOperator,
  } = useRealOps();

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState(null);

  const [selectedEmergencyId, setSelectedEmergencyId] = useState(null);
  const [selectedMissionId, setSelectedMissionId] = useState(null);
  const [selectedTeamId, setSelectedTeamId] = useState(null);
  const [recommendations, setRecommendations] = useState([]);
  const [loadingRecs, setLoadingRecs] = useState(false);
  const [dispatchingTeamId, setDispatchingTeamId] = useState(null);
  const [showWifiGuide, setShowWifiGuide] = useState(false);
  const [showLogs, setShowLogs] = useState(false);

  const emergencies = realState?.emergencies || [];
  const teams = realState?.teams || [];
  const supplyCentres = realState?.supply_centres || [];
  const missions = realState?.missions || [];
  const inventory = realState?.inventory || [];
  const activityLogs = realState?.activity_logs || [];

  const selectedEmergency = useMemo(
    () => emergencies.find((e) => e.id === selectedEmergencyId) || emergencies[0] || null,
    [emergencies, selectedEmergencyId]
  );

  const selectedMission = useMemo(
    () =>
      missions.find((m) => m.id === selectedMissionId) ||
      missions.find((m) => m.status !== "Cancelled" && m.status !== "Delivered") ||
      missions[0] ||
      null,
    [missions, selectedMissionId]
  );

  useEffect(() => {
    if (!token || !isOperator || !selectedEmergency || selectedEmergency.status === "Delivered") {
      setRecommendations([]);
      return;
    }
    let cancelled = false;
    setLoadingRecs(true);
    realOpsApi
      .getRecommendations(token, selectedEmergency.id)
      .then((res) => {
        if (!cancelled) setRecommendations(res.recommendations || []);
      })
      .catch(() => {
        if (!cancelled) setRecommendations([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingRecs(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, isOperator, selectedEmergency?.id, selectedEmergency?.status, missions.length]);

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setLoginError(null);
    try {
      await login(username, password);
    } catch (err) {
      setLoginError(err.message || "Login failed");
    }
  };

  const handleApproveAndDispatch = async (rec) => {
    if (!selectedEmergency) return;
    setDispatchingTeamId(rec.team_id);
    try {
      const res = await realOpsApi.assignMission(token, {
        emergency_id: selectedEmergency.id,
        team_id: rec.team_id,
        supply_centre_id: rec.supply_centre_id,
        assigned_quantity: rec.recommended_quantity,
        operator_approved: true,
      });
      setSelectedMissionId(res.mission.id);
      await refreshState();
      showRealNotice(
        `Dispatched ${rec.team_name} to ${selectedEmergency.id} (${rec.recommended_quantity} ${selectedEmergency.resource})`,
        "success"
      );
    } catch (err) {
      showRealNotice(err.message || "Dispatch failed", "error");
    } finally {
      setDispatchingTeamId(null);
    }
  };

  const handleCancelMission = async (missionId) => {
    try {
      await realOpsApi.updateMissionStatus(
        token,
        missionId,
        "Cancelled",
        "Cancelled by operator from Real Operations Command Center"
      );
      await refreshState();
      showRealNotice(`Mission ${missionId} cancelled and reserved stock released`, "info");
    } catch (err) {
      showRealNotice(err.message || "Could not cancel mission", "error");
    }
  };

  // Protected login view when user is unauthenticated or reporter role
  if (!user || !["operator", "rescue_team"].includes(user.role)) {
    return (
      <div className="mx-auto max-w-4xl py-6 space-y-4">
        <div className="rounded-sm border border-cmd-warning/40 bg-cmd-warning/5 px-3.5 py-2.5 flex items-start gap-2.5 text-xs">
          <ShieldAlert className="h-4 w-4 text-cmd-warning shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold text-cmd-text">
              Academic Prototype Notice — Protected Real Operations Portal
            </div>
            <p className="text-cmd-muted mt-0.5">
              This system stores user-submitted relief requests and rescue team GPS updates in a local SQLite database strictly separated from Robotics Simulation. Authenticate as an operator or rescue team to view protected location telemetry. Reporters can still{" "}
              <Link to="/real/report" className="text-cmd-accent underline">
                report or track an emergency
              </Link>{" "}
              without seeing private team locations.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <form
            onSubmit={handleLoginSubmit}
            className="rounded-sm border border-cmd-border bg-cmd-surface p-5 space-y-3"
          >
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Lock className="h-4 w-4 text-cmd-accent" />
              <span>Real Operations Sign In</span>
            </div>

            {loginError && (
              <div className="rounded-sm border border-cmd-critical/50 bg-cmd-critical/10 px-3 py-2 text-xs text-cmd-critical">
                {loginError}
              </div>
            )}

            <div>
              <label className="block text-[11px] font-mono text-cmd-muted mb-1">
                USERNAME
              </label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                className="w-full rounded-sm border border-cmd-border bg-cmd-bg px-3 py-2 text-xs text-cmd-text focus:border-cmd-accent focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-mono text-cmd-muted mb-1">
                PASSWORD
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="w-full rounded-sm border border-cmd-border bg-cmd-bg px-3 py-2 text-xs text-cmd-text focus:border-cmd-accent focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={authLoading}
              className="w-full rounded-sm bg-cmd-accent px-3 py-2 text-xs font-semibold text-cmd-bg hover:opacity-90 disabled:opacity-50"
            >
              {authLoading ? "Signing in..." : "Sign In to Real Operations"}
            </button>
          </form>

          <div className="rounded-sm border border-cmd-border bg-cmd-surface p-5 space-y-3 text-xs">
            <div className="font-semibold text-sm">Mobile Field Interfaces</div>
            <p className="text-cmd-muted">
              Demonstrate real relief coordination with two phones and one laptop on the same Wi-Fi:
            </p>
            <div className="space-y-2">
              <Link
                to="/real/report"
                className="flex items-center justify-between rounded-sm border border-cmd-border bg-cmd-elevated p-3 hover:border-cmd-accent"
              >
                <div>
                  <div className="font-medium text-cmd-text">Citizen Emergency Reporting</div>
                  <div className="text-[11px] text-cmd-muted">
                    Browser GPS / map tap + AI priority + request ID tracking
                  </div>
                </div>
                <MapPin className="h-4 w-4 text-cmd-accent" />
              </Link>
              <Link
                to="/real/team"
                className="flex items-center justify-between rounded-sm border border-cmd-border bg-cmd-elevated p-3 hover:border-cmd-accent"
              >
                <div>
                  <div className="font-medium text-cmd-text">Rescue Team GPS Tracker</div>
                  <div className="text-[11px] text-cmd-muted">
                    Live watchPosition() updates & mission status workflow
                  </div>
                </div>
                <Navigation className="h-4 w-4 text-cmd-accent" />
              </Link>
            </div>
            <button
              type="button"
              onClick={() => setShowWifiGuide(true)}
              className="inline-flex items-center gap-1.5 text-cmd-accent hover:underline text-xs"
            >
              <Smartphone className="h-3.5 w-3.5" />
              View Wi-Fi + HTTPS Mobile Setup Guide
            </button>
          </div>
        </div>

        {showWifiGuide && <WifiGuideModal onClose={() => setShowWifiGuide(false)} />}
      </div>
    );
  }

  const pendingCount = emergencies.filter((e) => e.status === "Pending").length;
  const activeMissions = missions.filter(
    (m) => !["Delivered", "Cancelled"].includes(m.status)
  );
  const deliveredCount = missions.filter((m) => m.status === "Delivered").length;
  const liveGpsTeams = teams.filter((t) => t.gps_status === "Live").length;

  return (
    <div className="space-y-2.5">
      {/* Compact Command Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-cmd-border/60 bg-cmd-surface px-3 py-2">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="font-semibold text-cmd-text">Real Operations Command Center</div>
          <div className="flex items-center gap-2 font-mono text-[11px]">
            <span className="px-2 py-0.5 bg-cmd-bg rounded-sm text-cmd-warning">
              PENDING {pendingCount}
            </span>
            <span className="px-2 py-0.5 bg-cmd-bg rounded-sm text-cmd-path">
              MISSIONS {activeMissions.length}
            </span>
            <span className="px-2 py-0.5 bg-cmd-bg rounded-sm text-cmd-success">
              DELIVERED {deliveredCount}
            </span>
            <span className="px-2 py-0.5 bg-cmd-bg rounded-sm text-cmd-accent">
              GPS LIVE {liveGpsTeams}/{teams.length}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/real/report"
            className="rounded-sm border border-cmd-border bg-cmd-elevated px-2.5 py-1 text-[11px] font-medium hover:border-cmd-accent"
          >
            + Report Real Emergency
          </Link>
          <button
            type="button"
            onClick={() => setShowWifiGuide(true)}
            className="flex items-center gap-1 rounded-sm border border-cmd-border bg-cmd-elevated px-2.5 py-1 text-[11px] text-cmd-text hover:border-cmd-accent"
          >
            <Smartphone className="h-3 w-3 text-cmd-accent" />
            <span>Wi-Fi Demo Guide</span>
          </button>
          <button
            type="button"
            onClick={() => refreshState()}
            className="flex items-center gap-1 rounded-sm border border-cmd-border bg-cmd-elevated px-2 py-1 text-[11px] hover:border-cmd-accent"
          >
            <RefreshCw className="h-3 w-3" />
            <span>Sync</span>
          </button>
          <button
            type="button"
            onClick={logout}
            title="Sign out"
            className="flex items-center gap-1 rounded-sm border border-cmd-border bg-cmd-bg px-2 py-1 text-[11px] text-cmd-muted hover:text-cmd-critical"
          >
            <LogOut className="h-3 w-3" />
            <span>{user.username}</span>
          </button>
        </div>
      </div>

      {/* Map + Operator Dispatch Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-2.5">
        <div className="xl:col-span-8 space-y-2">
          <RealOpsMap
            emergencies={emergencies}
            teams={teams}
            supplyCentres={supplyCentres}
            missions={missions}
            selectedEmergencyId={selectedEmergency?.id}
            selectedMissionId={selectedMission?.id}
            selectedTeamId={selectedTeamId}
            onSelectEmergency={setSelectedEmergencyId}
            onSelectTeam={setSelectedTeamId}
            heightClass="h-[510px]"
          />

          {/* Selected Route Info + Required Safety Disclaimer */}
          {selectedMission && (
            <div className="rounded-sm border border-cmd-border/60 bg-cmd-surface px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Route className="h-4 w-4 text-cmd-accent shrink-0" />
                <span className="font-mono font-semibold text-cmd-text">
                  {selectedMission.id}
                </span>
                <span className="text-cmd-muted">
                  {selectedMission.team_name} → {selectedMission.supply_centre_name} →{" "}
                  {selectedMission.emergency_location}
                </span>
                {selectedMission.route_distance_m != null && (
                  <span className="px-1.5 py-0.5 bg-cmd-bg rounded-sm font-mono text-[11px] text-cmd-accent">
                    {(selectedMission.route_distance_m / 1000).toFixed(2)} km ·{" "}
                    {Math.max(1, Math.round((selectedMission.route_duration_s || 0) / 60))} min
                    {selectedMission.route_fallback ? " (Fallback)" : " (OSRM)"}
                  </span>
                )}
              </div>
              <span className="text-[11px] text-cmd-warning">
                {selectedMission.route_disclaimer}
              </span>
            </div>
          )}
        </div>

        {/* Right Operations Queue & Dispatch Panel */}
        <div className="xl:col-span-4 flex flex-col gap-2.5 max-h-[580px] overflow-y-auto pr-0.5">
          {/* Emergencies Queue */}
          <section className="rounded-sm border border-cmd-border/60 bg-cmd-surface p-3 space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-mono uppercase tracking-wider text-cmd-muted">
                Real Emergency Requests ({emergencies.length})
              </h2>
              <Link to="/real/report" className="text-[11px] text-cmd-accent hover:underline">
                New Report
              </Link>
            </div>

            {emergencies.length === 0 ? (
              <div className="rounded-sm border border-dashed border-cmd-border p-4 text-center text-xs text-cmd-muted">
                No real emergencies submitted yet. Open{" "}
                <Link to="/real/report" className="text-cmd-accent underline">
                  Report Emergency
                </Link>{" "}
                on mobile or laptop to submit a live incident.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {emergencies.map((em) => {
                  const meta = PRIORITY_META[em.priority] || PRIORITY_META.Medium;
                  const active = selectedEmergency?.id === em.id;
                  return (
                    <button
                      key={em.id}
                      type="button"
                      onClick={() => setSelectedEmergencyId(em.id)}
                      className={`w-full text-left rounded-sm border px-2.5 py-2 text-xs transition-colors ${
                        active
                          ? "border-cmd-accent bg-cmd-elevated"
                          : "border-cmd-border/50 bg-cmd-bg hover:border-cmd-border"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-mono font-semibold text-cmd-text">
                            {em.id}
                          </span>
                          <span className={`px-1.5 py-0.5 rounded-sm text-[10px] font-semibold ${meta.bg} ${meta.text}`}>
                            {em.priority}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono text-cmd-muted">
                          {em.status}
                        </span>
                      </div>
                      <div className="mt-1 text-cmd-text font-medium truncate">
                        {em.emergency_type} · {em.location_label}
                      </div>
                      <div className="text-[11px] text-cmd-muted flex items-center justify-between mt-0.5">
                        <span>
                          Need: {em.delivered_quantity}/{em.quantity} {em.resource}
                        </span>
                        <span className="font-mono text-[10px]">{em.location_source}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Operator-Approved Matching & Dispatch */}
          {isOperator && selectedEmergency && selectedEmergency.status === "Pending" && (
            <section className="rounded-sm border border-cmd-accent/40 bg-cmd-surface p-3 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-mono uppercase tracking-wider text-cmd-accent">
                  Team Matching · {selectedEmergency.id}
                </h3>
                <span className="text-[10px] text-cmd-muted">Operator Approval Required</span>
              </div>

              {selectedEmergency.ai_reasons?.length > 0 && (
                <div className="rounded-sm bg-cmd-bg px-2 py-1.5 text-[11px] text-cmd-muted">
                  AI Rationale: {selectedEmergency.ai_reasons.join(" · ")}
                </div>
              )}

              {loadingRecs ? (
                <div className="text-xs text-cmd-muted py-2">Evaluating rescue teams & depot stock...</div>
              ) : recommendations.length === 0 ? (
                <div className="text-xs text-cmd-muted">No matching candidates available.</div>
              ) : (
                <div className="space-y-1.5">
                  {recommendations.map((rec) => (
                    <div
                      key={rec.team_id}
                      className="rounded-sm border border-cmd-border/60 bg-cmd-bg p-2.5 text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-cmd-text">{rec.team_name}</div>
                          <div className="text-[11px] text-cmd-muted">
                            {rec.vehicle_type} · Cap {rec.carrying_capacity} · GPS {rec.gps_status}
                          </div>
                        </div>
                        <span className="font-mono text-[11px] text-cmd-accent">
                          Score {rec.score}
                        </span>
                      </div>

                      {rec.supply_centre_name && (
                        <div className="text-[11px] text-cmd-muted">
                          Depot: <span className="text-cmd-text">{rec.supply_centre_name}</span> (
                          {rec.available_stock} avail) ·{" "}
                          {rec.estimated_distance_km != null
                            ? `${rec.estimated_distance_km} km`
                            : "No stock"}
                        </div>
                      )}

                      {rec.reasons?.length > 0 && (
                        <div className="text-[10px] text-cmd-muted">
                          {rec.reasons.join(" · ")}
                        </div>
                      )}
                      {rec.blockers?.length > 0 && (
                        <div className="text-[10px] text-cmd-critical">
                          Blocked: {rec.blockers.join("; ")}
                        </div>
                      )}

                      <button
                        type="button"
                        disabled={!rec.eligible || dispatchingTeamId === rec.team_id}
                        onClick={() => handleApproveAndDispatch(rec)}
                        className="w-full rounded-sm bg-cmd-accent px-2.5 py-1.5 text-[11px] font-semibold text-cmd-bg hover:opacity-90 disabled:opacity-40"
                      >
                        {dispatchingTeamId === rec.team_id
                          ? "Computing OSRM Route & Reserving..."
                          : rec.eligible
                            ? `Approve & Dispatch (${rec.recommended_quantity} units)`
                            : "Unavailable"}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Active & Recent Missions */}
          <section className="rounded-sm border border-cmd-border/60 bg-cmd-surface p-3 space-y-2">
            <h3 className="text-xs font-mono uppercase tracking-wider text-cmd-muted">
              Missions ({missions.length})
            </h3>
            {missions.length === 0 ? (
              <div className="text-xs text-cmd-muted">No missions assigned yet.</div>
            ) : (
              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {missions.map((m) => (
                  <div
                    key={m.id}
                    onClick={() => setSelectedMissionId(m.id)}
                    className={`cursor-pointer rounded-sm border p-2 text-xs ${
                      selectedMission?.id === m.id
                        ? "border-cmd-path bg-cmd-elevated"
                        : "border-cmd-border/50 bg-cmd-bg"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-cmd-text">
                        {m.id} · {m.team_name}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded-sm text-[10px] font-mono ${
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
                    <div className="text-[11px] text-cmd-muted mt-0.5">
                      {m.assigned_quantity} {m.resource} · {m.supply_centre_name} →{" "}
                      {m.emergency_location}
                    </div>
                    {isOperator &&
                      !["Delivered", "Cancelled"].includes(m.status) && (
                        <div className="mt-1.5 flex items-center justify-end">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleCancelMission(m.id);
                            }}
                            className="rounded-sm border border-cmd-critical/50 px-2 py-0.5 text-[10px] text-cmd-critical hover:bg-cmd-critical/10"
                          >
                            Cancel & Release Stock
                          </button>
                        </div>
                      )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Bottom Fleet Telemetry + Toggleable Audit Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5">
        <div className="lg:col-span-7 rounded-sm border border-cmd-border/60 bg-cmd-surface p-3">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-xs font-mono uppercase tracking-wider text-cmd-muted flex items-center gap-1.5">
              <Truck className="h-3.5 w-3.5 text-cmd-accent" />
              Rescue Team GPS Status
            </h3>
            <Link to="/real/logistics" className="text-[11px] text-cmd-accent hover:underline">
              Manage Teams & Stock
            </Link>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {teams.map((t) => (
              <div
                key={t.id}
                onClick={() => setSelectedTeamId(t.id)}
                className="cursor-pointer rounded-sm border border-cmd-border/50 bg-cmd-bg p-2.5 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-cmd-text">{t.team_name}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-sm text-[10px] font-mono ${
                      t.gps_status === "Live"
                        ? "bg-cmd-success/15 text-cmd-success"
                        : t.gps_status === "Stale"
                          ? "bg-cmd-warning/15 text-cmd-warning"
                          : "bg-cmd-elevated text-cmd-muted"
                    }`}
                  >
                    {t.gps_status}
                  </span>
                </div>
                <div className="text-[11px] text-cmd-muted mt-0.5">
                  {t.vehicle_type} · Cap {t.carrying_capacity} · {t.availability_status}
                </div>
                <div className="mt-1 font-mono text-[10px] text-cmd-muted flex items-center justify-between">
                  <span>
                    {t.latitude != null
                      ? `${t.latitude.toFixed(5)}, ${t.longitude.toFixed(5)}`
                      : "Awaiting genuine device GPS"}
                  </span>
                  {t.gps_accuracy_m != null && <span>±{Math.round(t.gps_accuracy_m)}m</span>}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-sm border border-cmd-border/60 bg-cmd-surface p-3">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-xs font-mono uppercase tracking-wider text-cmd-muted flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-cmd-accent" />
              Real Operations Audit Log
            </h3>
            <button
              type="button"
              onClick={() => setShowLogs((v) => !v)}
              className="text-[11px] text-cmd-accent hover:underline"
            >
              {showLogs ? "Show Latest 4" : `Show All (${activityLogs.length})`}
            </button>
          </div>
          <div className="space-y-1.5 max-h-44 overflow-y-auto text-xs">
            {(showLogs ? activityLogs : activityLogs.slice(0, 4)).map((log) => (
              <div
                key={log.id}
                className="rounded-sm border border-cmd-border/40 bg-cmd-bg px-2.5 py-1.5"
              >
                <div className="flex items-center justify-between font-mono text-[10px] text-cmd-muted">
                  <span className="text-cmd-accent">{log.event_type}</span>
                  <span>{log.created_at?.slice(11, 19)} UTC</span>
                </div>
                <div className="text-[11px] text-cmd-text mt-0.5">{log.message}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {showWifiGuide && <WifiGuideModal onClose={() => setShowWifiGuide(false)} />}
    </div>
  );
}

function WifiGuideModal({ onClose }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="max-w-xl w-full rounded-sm border border-cmd-border bg-cmd-surface p-5 space-y-3 text-xs">
        <div className="flex items-center justify-between border-b border-cmd-border pb-2">
          <div className="flex items-center gap-2 font-semibold text-sm text-cmd-text">
            <Smartphone className="h-4 w-4 text-cmd-accent" />
            <span>2 Phones + 1 Laptop Local Wi-Fi HTTPS Demo Setup</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-cmd-muted hover:text-cmd-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-cmd-muted">
          Mobile browsers require a secure context (<code className="text-cmd-accent">https://</code>) before allowing{" "}
          <code className="text-cmd-text">navigator.geolocation.watchPosition()</code> on a non-localhost Wi-Fi IP address.
        </p>

        <div className="rounded-sm bg-cmd-bg p-3 font-mono text-[11px] space-y-1.5 text-cmd-text">
          <div>1. Find laptop LAN IP (PowerShell): <span className="text-cmd-accent">ipconfig</span> (e.g. 192.168.1.42)</div>
          <div>2. Start FastAPI on localhost/LAN: <span className="text-cmd-accent">uvicorn backend.main:app --host 127.0.0.1 --port 8000</span></div>
          <div>3. Run an HTTPS reverse proxy in front of Vite (e.g. Caddy, ngrok, or mkcert + Vite HTTPS):</div>
          <div className="text-cmd-muted pl-3">choco install mkcert &amp;&amp; mkcert -install &amp;&amp; mkcert 192.168.1.42 localhost</div>
          <div>4. Keep backend unexposed publicly; Vite proxies /api &amp; /ws locally and auth tokens stay required.</div>
        </div>

        <div className="space-y-1 text-cmd-muted">
          <div><strong className="text-cmd-text">Laptop:</strong> Open <code className="text-cmd-accent">/real/command</code> as <code className="text-cmd-text">operator1</code></div>
          <div><strong className="text-cmd-text">Phone 1 (Citizen Reporter):</strong> Open <code className="text-cmd-accent">https://&lt;LAN-IP&gt;:5173/real/report</code></div>
          <div><strong className="text-cmd-text">Phone 2 (Rescue Team):</strong> Open <code className="text-cmd-accent">https://&lt;LAN-IP&gt;:5173/real/team</code> as <code className="text-cmd-text">team_alpha</code></div>
        </div>
      </div>
    </div>
  );
}
