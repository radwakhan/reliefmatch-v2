import React, { useEffect, useState } from "react";
import { BarChart3, RefreshCw } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useRealOps } from "../context/RealOpsContext";
import { realOpsApi } from "../services/api";

export default function RealOpsAnalytics() {
  const { token, realState, showRealNotice } = useRealOps();
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadAnalytics = async () => {
    if (!token) return;
    setLoading(true);
    try {
      const data = await realOpsApi.getAnalytics(token);
      setAnalytics(data);
    } catch (err) {
      showRealNotice(err.message || "Failed to load real operations analytics", "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAnalytics();
  }, [token, realState?.generated_at]);

  const summary = analytics?.summary || {};
  const priorityDist = analytics?.priority_distribution || [];
  const statusDist = analytics?.status_distribution || [];
  const teamActivity = analytics?.team_activity || [];
  const resourceUtil = analytics?.resource_utilization || [];
  const recentDeliveries = analytics?.recent_deliveries || [];

  const cards = [
    { label: "Submitted Requests", value: summary.total_emergencies ?? 0 },
    { label: "Active Missions", value: summary.active_missions ?? 0 },
    { label: "Completed Missions", value: summary.completed_missions ?? 0 },
    {
      label: "Completion Rate",
      value:
        summary.completion_rate_pct != null
          ? `${summary.completion_rate_pct}%`
          : "Unavailable",
    },
    { label: "Units Delivered", value: summary.total_units_delivered ?? 0 },
    {
      label: "Avg Delivery Duration",
      value:
        summary.avg_delivery_minutes != null
          ? `${summary.avg_delivery_minutes} min`
          : "Unavailable",
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-cmd-border/60 bg-cmd-surface px-4 py-2.5">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-cmd-accent" />
          <h1 className="text-base font-semibold">Real Operations Analytics</h1>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-cmd-muted">
            Computed from persisted SQLite records (excludes simulation)
          </span>
          <button
            type="button"
            onClick={loadAnalytics}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-sm border border-cmd-border bg-cmd-bg px-2.5 py-1 text-xs hover:border-cmd-accent"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Measured KPI Row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {cards.map((c) => (
          <div
            key={c.label}
            className="rounded-sm border border-cmd-border/60 bg-cmd-surface px-3.5 py-3"
          >
            <div className="text-xs font-medium text-cmd-muted">{c.label}</div>
            <div className="text-2xl font-semibold tabular-nums text-cmd-text mt-1">
              {c.value}
            </div>
          </div>
        ))}
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="rounded-sm border border-cmd-border/60 bg-cmd-surface p-4">
          <h2 className="text-xs font-mono uppercase tracking-wider text-cmd-muted mb-3">
            Emergencies by Advisory Priority
          </h2>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={priorityDist}>
                <CartesianGrid strokeDasharray="3 3" stroke="#263341" />
                <XAxis dataKey="priority" stroke="#94A3B8" fontSize={11} />
                <YAxis allowDecimals={false} stroke="#94A3B8" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#111820",
                    borderColor: "#263341",
                    fontSize: "12px",
                  }}
                />
                <Bar dataKey="count" name="Requests" fill="#00C2A8" radius={[2, 2, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-sm border border-cmd-border/60 bg-cmd-surface p-4">
          <h2 className="text-xs font-mono uppercase tracking-wider text-cmd-muted mb-3">
            Emergency Status Distribution
          </h2>
          {statusDist.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-cmd-muted">
              No submitted real emergencies recorded yet.
            </div>
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={statusDist}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#263341" />
                  <XAxis dataKey="status" stroke="#94A3B8" fontSize={11} />
                  <YAxis allowDecimals={false} stroke="#94A3B8" fontSize={11} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#111820",
                      borderColor: "#263341",
                      fontSize: "12px",
                    }}
                  />
                  <Bar dataKey="count" name="Requests" fill="#38BDF8" radius={[2, 2, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-sm border border-cmd-border/60 bg-cmd-surface p-4">
          <h2 className="text-xs font-mono uppercase tracking-wider text-cmd-muted mb-3">
            Resource Inventory Utilization
          </h2>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={resourceUtil}>
                <CartesianGrid strokeDasharray="3 3" stroke="#263341" />
                <XAxis dataKey="resource" stroke="#94A3B8" fontSize={10} />
                <YAxis allowDecimals={false} stroke="#94A3B8" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#111820",
                    borderColor: "#263341",
                    fontSize: "12px",
                  }}
                />
                <Legend wrapperStyle={{ fontSize: "11px" }} />
                <Bar dataKey="available" name="Available" stackId="a" fill="#10B981" />
                <Bar dataKey="reserved" name="Reserved" stackId="a" fill="#F59E0B" />
                <Bar dataKey="delivered" name="Delivered" stackId="a" fill="#38BDF8" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-sm border border-cmd-border/60 bg-cmd-surface p-4">
          <h2 className="text-xs font-mono uppercase tracking-wider text-cmd-muted mb-3">
            Rescue Team Mission Activity
          </h2>
          {teamActivity.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-xs text-cmd-muted">
              No rescue teams registered yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-cmd-border text-[10px] font-mono uppercase text-cmd-muted">
                  <tr>
                    <th className="py-2 pr-2">Team</th>
                    <th className="py-2 pr-2">GPS</th>
                    <th className="py-2 pr-2 text-right">Active</th>
                    <th className="py-2 pr-2 text-right">Done</th>
                    <th className="py-2 text-right">Units</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-cmd-border/40">
                  {teamActivity.map((t) => (
                    <tr key={t.team_id}>
                      <td className="py-2 pr-2 font-medium text-cmd-text">{t.team_name}</td>
                      <td className="py-2 pr-2 font-mono text-[11px] text-cmd-muted">
                        {t.gps_status}
                      </td>
                      <td className="py-2 pr-2 text-right font-mono">{t.active_missions}</td>
                      <td className="py-2 pr-2 text-right font-mono text-cmd-success">
                        {t.completed_missions}
                      </td>
                      <td className="py-2 text-right font-mono text-cmd-accent">
                        {t.delivered_units}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Verified Delivery Durations */}
      <div className="rounded-sm border border-cmd-border/60 bg-cmd-surface p-4 space-y-2">
        <h2 className="text-xs font-mono uppercase tracking-wider text-cmd-muted">
          Completed Delivery Durations (Assignment → Delivery Confirmation)
        </h2>
        {recentDeliveries.length === 0 ? (
          <div className="text-xs text-cmd-muted py-2">
            Unavailable — no missions have completed the Delivered confirmation step yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-cmd-border text-[10px] font-mono uppercase text-cmd-muted">
                <tr>
                  <th className="py-1.5 pr-3">Mission</th>
                  <th className="py-1.5 pr-3">Team</th>
                  <th className="py-1.5 pr-3">Payload</th>
                  <th className="py-1.5 pr-3">Delivered (UTC)</th>
                  <th className="py-1.5 text-right">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cmd-border/40">
                {recentDeliveries.map((d) => (
                  <tr key={d.mission_id}>
                    <td className="py-1.5 pr-3 font-mono text-cmd-text">{d.mission_id}</td>
                    <td className="py-1.5 pr-3 text-cmd-text">{d.team_name}</td>
                    <td className="py-1.5 pr-3 text-cmd-muted">
                      {d.assigned_quantity} {d.resource}
                    </td>
                    <td className="py-1.5 pr-3 font-mono text-[11px] text-cmd-muted">
                      {d.delivered_at}
                    </td>
                    <td className="py-1.5 text-right font-mono text-cmd-accent">
                      {d.duration_minutes != null ? `${d.duration_minutes} min` : "Unavailable"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
