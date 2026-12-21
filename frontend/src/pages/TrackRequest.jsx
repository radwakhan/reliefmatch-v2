import React, { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CheckCircle2, Clock, Lock, Search, Truck } from "lucide-react";
import { realOpsApi } from "../services/api";

const STAGES = [
  "Pending",
  "Assigned",
  "Accepted",
  "Collecting Supplies",
  "En Route",
  "Delivered",
];

export default function TrackRequest() {
  const [searchParams] = useSearchParams();
  const initialId = searchParams.get("id") || "";
  const [requestId, setRequestId] = useState(initialId);
  const [record, setRecord] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  const lookup = async (idToFind) => {
    const clean = idToFind.trim().toUpperCase();
    if (!clean) return;
    setLoading(true);
    setError(null);
    try {
      const res = await realOpsApi.trackEmergency(clean);
      setRecord(res);
    } catch (err) {
      setRecord(null);
      setError(err.message || "Request ID not found.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialId) {
      lookup(initialId);
    }
  }, [initialId]);

  const handleSubmit = (e) => {
    e.preventDefault();
    lookup(requestId);
  };

  const activeStageIndex = record ? STAGES.indexOf(record.status) : -1;

  return (
    <div className="mx-auto max-w-2xl space-y-5 py-2">
      <div className="rounded-sm border border-cmd-border/70 bg-cmd-surface p-5 space-y-4">
        <div>
          <h1 className="text-lg font-semibold text-cmd-text flex items-center gap-2">
            <Search className="h-4 w-4 text-cmd-accent" />
            Track Your Emergency Request
          </h1>
          <p className="text-xs text-cmd-muted mt-1">
            Enter the tracking ID provided when you submitted your request (for example, <code className="font-mono text-cmd-text">REAL-XXXXXXXXXX</code>).
          </p>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            required
            placeholder="Enter Request ID"
            value={requestId}
            onChange={(e) => setRequestId(e.target.value)}
            className="flex-1 rounded-sm border border-cmd-border bg-cmd-bg px-3 py-2 text-sm font-mono uppercase text-cmd-text focus:border-cmd-accent focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading}
            className="rounded-sm bg-cmd-accent px-4 py-2 text-xs font-semibold text-cmd-bg hover:opacity-90 disabled:opacity-50"
          >
            {loading ? "Checking..." : "Check Status"}
          </button>
        </form>

        {error && (
          <div className="rounded-sm border border-cmd-critical/50 bg-cmd-critical/10 px-3 py-2 text-xs text-cmd-critical">
            {error}
          </div>
        )}

        {record && (
          <div className="rounded-sm border border-cmd-border bg-cmd-bg p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-mono text-sm font-semibold text-cmd-text">
                  {record.id}
                </div>
                <div className="text-xs text-cmd-muted">
                  {record.emergency_type} · {record.location_label}
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-sm bg-cmd-accent/15 text-cmd-accent font-mono text-xs font-semibold">
                {record.status}
              </span>
            </div>

            {record.status !== "Cancelled" ? (
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-1.5">
                {STAGES.map((st, idx) => {
                  const done = activeStageIndex >= idx;
                  return (
                    <div
                      key={st}
                      className={`rounded-sm border px-2 py-1.5 text-center text-[10px] font-medium ${
                        done
                          ? "border-cmd-accent/60 bg-cmd-accent/15 text-cmd-accent"
                          : "border-cmd-border/40 bg-cmd-surface text-cmd-muted"
                      }`}
                    >
                      {st}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-sm border border-cmd-critical/40 bg-cmd-critical/10 px-3 py-2 text-xs text-cmd-critical">
                This request was marked Cancelled by an operator.
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <div className="rounded-sm border border-cmd-border/40 bg-cmd-surface p-2.5">
                <div className="text-[10px] font-mono text-cmd-muted">RELIEF SUPPLIES</div>
                <div className="text-cmd-text font-medium mt-0.5">
                  {record.delivered_quantity} / {record.quantity} {record.resource} delivered
                </div>
              </div>
              <div className="rounded-sm border border-cmd-border/40 bg-cmd-surface p-2.5">
                <div className="text-[10px] font-mono text-cmd-muted">ADVISORY TRIAGE</div>
                <div className="text-cmd-text font-medium mt-0.5">{record.priority}</div>
                <div className="text-[10px] text-cmd-muted mt-0.5">
                  Automated urgency indicator only
                </div>
              </div>
            </div>

            {record.assigned_mission ? (
              <div className="rounded-sm border border-cmd-accent/30 bg-cmd-accent/5 p-3 text-xs space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-cmd-accent">
                  <Truck className="h-3.5 w-3.5" />
                  Assigned Unit: {record.assigned_mission.team_name} (
                  {record.assigned_mission.vehicle_type})
                </div>
                <div className="text-cmd-muted">
                  Supply Depot: {record.assigned_mission.supply_centre_name} · Dispatched Qty:{" "}
                  {record.assigned_mission.assigned_quantity}
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-xs text-cmd-muted">
                <Clock className="h-3.5 w-3.5 text-cmd-warning" />
                <span>Waiting for coordinator review and team assignment.</span>
              </div>
            )}

            <div className="flex items-center gap-1.5 text-[11px] text-cmd-muted pt-2 border-t border-cmd-border/40">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>
                For privacy and operational security, reporter contact details and rescue team live GPS coordinates are not shown publicly.
              </span>
            </div>
          </div>
        )}
      </div>

      <div className="text-center text-xs text-cmd-muted">
        Need to submit a new request?{" "}
        <Link to="/report" className="text-cmd-accent hover:underline">
          Report an Emergency
        </Link>
      </div>
    </div>
  );
}
