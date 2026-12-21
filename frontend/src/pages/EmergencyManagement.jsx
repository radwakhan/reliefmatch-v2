import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Filter,
  MapPin,
  ShieldAlert,
  Truck,
} from "lucide-react";
import { useRealOps } from "../context/RealOpsContext";
import { realOpsApi } from "../services/api";
import { PRIORITY_META } from "../utils/formatters";

export default function EmergencyManagement() {
  const { token, realState, refreshState, showRealNotice } = useRealOps();
  const [priorityFilter, setPriorityFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");
  const [selectedId, setSelectedId] = useState(null);
  const [recommendations, setRecommendations] = useState([]);
  const [loadingRecs, setLoadingRecs] = useState(false);
  const [busyTeamId, setBusyTeamId] = useState(null);
  const [busyCancelId, setBusyCancelId] = useState(null);

  const emergencies = realState?.emergencies || [];
  const missions = realState?.missions || [];

  const filtered = useMemo(() => {
    return emergencies.filter((em) => {
      if (priorityFilter !== "All" && em.priority !== priorityFilter) return false;
      if (statusFilter === "Active") {
        return !["Pending", "Delivered", "Cancelled"].includes(em.status);
      }
      if (statusFilter !== "All" && em.status !== statusFilter) return false;
      return true;
    });
  }, [emergencies, priorityFilter, statusFilter]);

  const selected = useMemo(
    () => filtered.find((e) => e.id === selectedId) || filtered[0] || null,
    [filtered, selectedId]
  );

  const relatedMissions = useMemo(
    () =>
      selected
        ? missions.filter((m) => m.emergency_id === selected.id)
        : [],
    [missions, selected]
  );

  const activeMission = relatedMissions.find(
    (m) => !["Delivered", "Cancelled"].includes(m.status)
  );

  useEffect(() => {
    if (!token || !selected || selected.status !== "Pending") {
      setRecommendations([]);
      return;
    }
    let cancelled = false;
    setLoadingRecs(true);
    realOpsApi
      .getRecommendations(token, selected.id)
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
  }, [token, selected?.id, selected?.status, missions.length]);

  const handleDispatch = async (rec) => {
    if (!selected) return;
    setBusyTeamId(rec.team_id);
    try {
      await realOpsApi.assignMission(token, {
        emergency_id: selected.id,
        team_id: rec.team_id,
        supply_centre_id: rec.supply_centre_id,
        assigned_quantity: rec.recommended_quantity,
        operator_approved: true,
      });
      await refreshState();
      showRealNotice(
        `Approved & dispatched ${rec.team_name} to ${selected.id}`,
        "success"
      );
    } catch (err) {
      showRealNotice(err.message || "Mission assignment failed", "error");
    } finally {
      setBusyTeamId(null);
    }
  };

  const handleCancelMission = async (missionId) => {
    setBusyCancelId(missionId);
    try {
      await realOpsApi.updateMissionStatus(
        token,
        missionId,
        "Cancelled",
        "Cancelled by operator from Emergency Management"
      );
      await refreshState();
      showRealNotice(`Mission ${missionId} cancelled and reserved stock restored`, "info");
    } catch (err) {
      showRealNotice(err.message || "Failed to cancel mission", "error");
    } finally {
      setBusyCancelId(null);
    }
  };

  return (
    <div className="space-y-3">
      {/* Header + Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-cmd-border/60 bg-cmd-surface px-4 py-2.5">
        <div className="flex items-center gap-2">
          <ClipboardCheck className="h-4 w-4 text-cmd-accent" />
          <h1 className="text-base font-semibold">Emergency Management &amp; Dispatch</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Filter className="h-3.5 w-3.5 text-cmd-muted" />
          <select
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="rounded-sm border border-cmd-border bg-cmd-bg px-2.5 py-1 text-xs text-cmd-text"
          >
            {["All", "Critical", "High", "Medium", "Low"].map((p) => (
              <option key={p} value={p}>
                Priority: {p}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-sm border border-cmd-border bg-cmd-bg px-2.5 py-1 text-xs text-cmd-text"
          >
            {["All", "Pending", "Active", "Delivered", "Cancelled"].map((s) => (
              <option key={s} value={s}>
                Status: {s}
              </option>
            ))}
          </select>

          <span className="font-mono text-[11px] text-cmd-muted">
            {filtered.length} REQUESTS
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* Request Queue */}
        <div className="lg:col-span-5 rounded-sm border border-cmd-border/60 bg-cmd-surface p-3 space-y-2 max-h-[calc(100vh-11rem)] overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="rounded-sm border border-dashed border-cmd-border p-6 text-center text-xs text-cmd-muted">
              No emergencies match the selected filters.
            </div>
          ) : (
            filtered.map((em) => {
              const meta = PRIORITY_META[em.priority] || PRIORITY_META.Medium;
              const isSelected = selected?.id === em.id;
              return (
                <button
                  key={em.id}
                  type="button"
                  onClick={() => setSelectedId(em.id)}
                  className={`w-full text-left rounded-sm border p-3 text-xs transition-colors ${
                    isSelected
                      ? "border-cmd-accent bg-cmd-elevated"
                      : "border-cmd-border/50 bg-cmd-bg hover:border-cmd-border"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-semibold text-cmd-text">{em.id}</span>
                      <span className={`px-1.5 py-0.5 rounded-sm text-[10px] font-semibold ${meta.bg} ${meta.text}`}>
                        {em.priority}
                      </span>
                    </div>
                    <span className="font-mono text-[10px] text-cmd-muted">{em.status}</span>
                  </div>
                  <div className="font-medium text-cmd-text mt-1">
                    {em.emergency_type} · {em.location_label}
                  </div>
                  <div className="text-[11px] text-cmd-muted mt-0.5 flex items-center justify-between">
                    <span>
                      {em.delivered_quantity}/{em.quantity} {em.resource}
                    </span>
                    <span>Reporter: {em.reporter_name}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Selected Request Inspector + Operator Dispatch Approval */}
        <div className="lg:col-span-7 space-y-3">
          {!selected ? (
            <div className="rounded-sm border border-cmd-border/60 bg-cmd-surface p-8 text-center text-xs text-cmd-muted">
              Select an emergency request on the left to review details and assign a rescue team.
            </div>
          ) : (
            <>
              <div className="rounded-sm border border-cmd-border/60 bg-cmd-surface p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cmd-border/60 pb-2.5">
                  <div>
                    <div className="font-mono text-sm font-semibold text-cmd-text">
                      {selected.id} · {selected.emergency_type}
                    </div>
                    <div className="text-cmd-muted mt-0.5 flex flex-wrap items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 text-cmd-accent shrink-0" />
                      <span>
                        Entered locality:{" "}
                        <strong className="text-cmd-text">{selected.location_label}</strong>
                      </span>
                      <span className="text-cmd-border">·</span>
                      <span className="font-mono text-[11px] text-cmd-path">
                        Routed coords: {selected.latitude?.toFixed(5)},{" "}
                        {selected.longitude?.toFixed(5)} ({selected.location_source})
                      </span>
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-sm bg-cmd-accent/15 text-cmd-accent font-mono">
                    {selected.status}
                  </span>
                </div>

                <div className="rounded-sm bg-cmd-bg p-3 text-[13px] text-cmd-text leading-relaxed">
                  {selected.description}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="rounded-sm bg-cmd-bg p-2.5">
                    <div className="text-xs text-cmd-muted">Reporter</div>
                    <div className="text-[13px] font-medium mt-0.5">{selected.reporter_name}</div>
                  </div>
                  <div className="rounded-sm bg-cmd-bg p-2.5">
                    <div className="text-xs text-cmd-muted">Resource Demand</div>
                    <div className="text-[13px] font-medium mt-0.5">
                      {selected.delivered_quantity} / {selected.quantity} {selected.resource}
                    </div>
                  </div>
                  <div className="rounded-sm bg-cmd-bg p-2.5">
                    <div className="text-xs text-cmd-muted">Advisory Priority</div>
                    <div className="text-[13px] font-medium mt-0.5">
                      {selected.priority}
                      {selected.ml_category ? ` · ${selected.ml_category}` : ""}
                    </div>
                  </div>
                </div>

                {selected.ai_reasons?.length > 0 && (
                  <div className="rounded-sm border border-cmd-border/50 bg-cmd-bg px-3 py-2 text-[11px] text-cmd-muted">
                    <strong className="text-cmd-text">Advisory Triage Rationale:</strong>{" "}
                    {selected.ai_reasons.join(" · ")}. Operators verify all assignments before dispatch.
                  </div>
                )}
              </div>

              {/* Advisory Matching Recommendations (Operator Approval Required) */}
              {selected.status === "Pending" && (
                <div className="rounded-sm border border-cmd-accent/40 bg-cmd-surface p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-xs font-mono uppercase tracking-wider text-cmd-accent flex items-center gap-1.5">
                      <Truck className="h-3.5 w-3.5" />
                      Recommended Rescue Teams (Advisory)
                    </h2>
                    <span className="text-[11px] text-cmd-muted">
                      Explicit Operator Approval Required
                    </span>
                  </div>

                  {loadingRecs ? (
                    <div className="text-xs text-cmd-muted py-3">
                      Calculating depot inventory, carrying capacity, and distance...
                    </div>
                  ) : recommendations.length === 0 ? (
                    <div className="text-xs text-cmd-muted py-2">
                      No rescue teams available for evaluation.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {recommendations.map((rec) => (
                        <div
                          key={rec.team_id}
                          className="rounded-sm border border-cmd-border/60 bg-cmd-bg p-3 text-xs space-y-1.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="font-semibold text-cmd-text">
                                {rec.team_name}
                              </span>{" "}
                              <span className="text-cmd-muted">
                                · {rec.vehicle_type} · Cap {rec.carrying_capacity} · GPS {rec.gps_status}
                              </span>
                            </div>
                            <span className="font-mono text-cmd-accent">Score {rec.score}</span>
                          </div>

                          {rec.supply_centre_name && (
                            <div className="text-[11px] text-cmd-muted">
                              Supply Depot: <strong className="text-cmd-text">{rec.supply_centre_name}</strong> ({rec.available_stock} in stock) ·{" "}
                              {rec.estimated_distance_km != null
                                ? `${rec.estimated_distance_km} km straight-line estimate`
                                : "Distance unavailable"}
                            </div>
                          )}

                          {rec.reasons?.length > 0 && (
                            <div className="text-[11px] text-cmd-muted">
                              {rec.reasons.join(" · ")}
                            </div>
                          )}
                          {rec.blockers?.length > 0 && (
                            <div className="text-[11px] text-cmd-critical">
                              Blocked: {rec.blockers.join("; ")}
                            </div>
                          )}

                          <div className="pt-1 flex justify-end">
                            <button
                              type="button"
                              disabled={!rec.eligible || busyTeamId === rec.team_id}
                              onClick={() => handleDispatch(rec)}
                              className="rounded-sm bg-cmd-accent px-3 py-1.5 text-[11px] font-semibold text-cmd-bg hover:opacity-90 disabled:opacity-40"
                            >
                              {busyTeamId === rec.team_id
                                ? "Reserving & Calculating Route..."
                                : rec.eligible
                                  ? `Approve & Dispatch (${rec.recommended_quantity} units)`
                                  : "Ineligible"}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Active or Historical Missions for this Emergency */}
              {relatedMissions.length > 0 && (
                <div className="rounded-sm border border-cmd-border/60 bg-cmd-surface p-4 space-y-2">
                  <h3 className="text-xs font-mono uppercase tracking-wider text-cmd-muted">
                    Mission History for {selected.id}
                  </h3>
                  <div className="space-y-2">
                    {relatedMissions.map((m) => (
                      <div
                        key={m.id}
                        className="rounded-sm border border-cmd-border/50 bg-cmd-bg p-3 text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-semibold text-cmd-text">
                            {m.id} · {m.team_name}
                          </span>
                          <span className="px-2 py-0.5 rounded-sm bg-cmd-elevated font-mono text-[10px] text-cmd-accent">
                            {m.status}
                          </span>
                        </div>
                        <div className="text-[11px] text-cmd-muted">
                          Depot: {m.supply_centre_name} · Payload: {m.assigned_quantity} {m.resource}
                        </div>
                        {m.notes && (
                          <div className="text-[11px] text-cmd-muted">Note: {m.notes}</div>
                        )}
                        {activeMission?.id === m.id && (
                          <div className="pt-1 flex justify-end">
                            <button
                              type="button"
                              disabled={busyCancelId === m.id}
                              onClick={() => handleCancelMission(m.id)}
                              className="rounded-sm border border-cmd-critical/50 px-2.5 py-1 text-[11px] text-cmd-critical hover:bg-cmd-critical/10 disabled:opacity-50"
                            >
                              {busyCancelId === m.id
                                ? "Cancelling..."
                                : "Cancel Mission & Release Stock"}
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
