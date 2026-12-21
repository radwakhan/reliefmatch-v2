import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { BarChart3, Download } from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useSimulation } from "../context/SimulationContext";
import { api } from "../services/api";

export default function PerformanceAnalytics() {
  const { simState, showNotice } = useSimulation();
  const [payload, setPayload] = useState(null);

  useEffect(() => {
    let active = true;
    api
      .getAnalyticsSummary()
      .then((res) => {
        if (active) setPayload(res);
      })
      .catch((err) => showNotice("error", err.message));
    return () => {
      active = false;
    };
  }, [simState?.tick, showNotice]);

  const summary = payload?.summary || simState?.analytics || {};
  const history = payload?.history || [];
  const missions = payload?.missions || simState?.missions || [];
  const emergencies = payload?.emergencies || simState?.grid?.emergencies || [];

  const totalMissions = missions.length;
  const completionRate =
    totalMissions > 0
      ? ((summary.completed_missions / totalMissions) * 100).toFixed(1)
      : "0.0";

  const missionBreakdown = [
    { status: "Completed", count: summary.completed_missions ?? 0 },
    { status: "Active", count: summary.active_missions ?? 0 },
    { status: "Pending Req", count: summary.pending_missions ?? 0 },
    { status: "Failed", count: summary.failed_missions ?? 0 },
  ];

  const reqVsDelivered = emergencies.map((em) => ({
    id: em.request_id,
    Requested: em.original_quantity,
    Delivered: em.delivered_quantity,
  }));

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15 }}
      className="space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border border-cmd-border/60 bg-cmd-surface px-4 py-2 rounded-sm">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-cmd-accent" />
          <h1 className="text-sm font-semibold">
            Simulation Performance Analytics
          </h1>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-[11px] font-mono text-cmd-muted">
            Measured in discrete simulation ticks (not wall-clock seconds)
          </span>
          <button
            type="button"
            onClick={() =>
              api.downloadAnalyticsCsv().catch((err) => showNotice("error", err.message))
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-cmd-accent/40 bg-cmd-accent/15 text-cmd-accent text-xs font-medium rounded-sm hover:bg-cmd-accent/25"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Measured KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-2">
        {[
          { label: "Fulfillment", value: `${summary.resource_fulfillment_pct ?? 0}%`, cls: "text-cmd-accent" },
          { label: "Mission Completion", value: `${completionRate}%`, cls: "text-cmd-success" },
          { label: "Avg Response (Ticks)", value: summary.average_response_time_ticks ?? 0, cls: "text-cmd-path" },
          { label: "Fleet Utilization", value: `${summary.fleet_utilization_pct ?? 0}%`, cls: "text-cmd-text" },
          { label: "Distance (Cells)", value: summary.total_distance_travelled ?? 0, cls: "text-cmd-text" },
          { label: "Battery Used (%)", value: summary.total_battery_consumed ?? 0, cls: "text-cmd-warning" },
          { label: "Replanning Events", value: summary.replanning_events ?? 0, cls: "text-cmd-warning" },
        ].map((card) => (
          <div
            key={card.label}
            className="border border-cmd-border bg-cmd-surface p-3 rounded-sm"
          >
            <div className="text-[10px] font-mono uppercase text-cmd-muted">
              {card.label}
            </div>
            <div className={`text-lg font-mono font-semibold mt-0.5 tabular-nums ${card.cls}`}>
              {card.value}
            </div>
          </div>
        ))}
      </div>

      {history.length === 0 ? (
        <div className="border border-cmd-border bg-cmd-surface p-6 rounded-sm text-center text-xs text-cmd-muted">
          No simulation ticks recorded yet (Tick 0). Start or step the simulation to collect real
          telemetry charts.
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          {/* Mission Completion & Fulfillment Over Time */}
          <div className="border border-cmd-border bg-cmd-surface p-3.5 rounded-sm">
            <div className="text-xs font-semibold mb-2">
              Mission Completion & Fulfillment % Over Simulation Ticks
            </div>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={history}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#263341" />
                  <XAxis dataKey="Tick" tick={{ fill: "#94A3B8", fontSize: 10 }} />
                  <YAxis tick={{ fill: "#94A3B8", fontSize: 10 }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#161F2A",
                      borderColor: "#263341",
                      fontSize: "12px",
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: "11px" }} />
                  <Area
                    type="monotone"
                    dataKey="Fulfillment %"
                    stroke="#00C2A8"
                    fill="#00C2A8"
                    fillOpacity={0.18}
                  />
                  <Line
                    type="monotone"
                    dataKey="Completed Missions"
                    stroke="#10B981"
                    dot={false}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Battery & Active Fleet Trends */}
          <div className="border border-cmd-border bg-cmd-surface p-3.5 rounded-sm">
            <div className="text-xs font-semibold mb-2">
              Average Fleet Battery % & Active Robots Per Tick
            </div>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={history}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#263341" />
                  <XAxis dataKey="Tick" tick={{ fill: "#94A3B8", fontSize: 10 }} />
                  <YAxis tick={{ fill: "#94A3B8", fontSize: 10 }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#161F2A",
                      borderColor: "#263341",
                      fontSize: "12px",
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: "11px" }} />
                  <Line
                    type="monotone"
                    dataKey="Avg Battery %"
                    stroke="#F59E0B"
                    dot={false}
                    strokeWidth={2}
                  />
                  <Line
                    type="monotone"
                    dataKey="Active Robots"
                    stroke="#38BDF8"
                    dot={false}
                    strokeWidth={2}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Requested vs Delivered + Mission Status Breakdown */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        <div className="border border-cmd-border bg-cmd-surface p-3.5 rounded-sm">
          <div className="text-xs font-semibold mb-2">
            Requested vs Delivered Resource Units
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={reqVsDelivered}>
                <CartesianGrid strokeDasharray="3 3" stroke="#263341" />
                <XAxis dataKey="id" tick={{ fill: "#94A3B8", fontSize: 10 }} />
                <YAxis tick={{ fill: "#94A3B8", fontSize: 10 }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#161F2A",
                    borderColor: "#263341",
                    fontSize: "12px",
                  }}
                />
                <Legend wrapperStyle={{ fontSize: "11px" }} />
                <Bar dataKey="Requested" fill="#38BDF8" />
                <Bar dataKey="Delivered" fill="#10B981" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="border border-cmd-border bg-cmd-surface p-3.5 rounded-sm">
          <div className="text-xs font-semibold mb-2">
            Mission & Request Status Breakdown
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={missionBreakdown}>
                <CartesianGrid strokeDasharray="3 3" stroke="#263341" />
                <XAxis dataKey="status" tick={{ fill: "#94A3B8", fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fill: "#94A3B8", fontSize: 10 }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#161F2A",
                    borderColor: "#263341",
                    fontSize: "12px",
                  }}
                />
                <Bar dataKey="count" name="Count" fill="#00C2A8" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </motion.div>
  );
}
