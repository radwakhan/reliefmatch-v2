import React, { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Cpu, Filter } from "lucide-react";
import { useSimulation } from "../context/SimulationContext";

const AGENTS = [
  "All",
  "TriageAgent",
  "ResourceAllocationAgent",
  "NavigationAgent",
  "MissionMonitorAgent",
  "Environment",
  "SimulationEngine",
];

function actionTone(action) {
  if (action.includes("FAILED") || action.includes("BLOCKED") || action.includes("DEPLETED")) {
    return "border-cmd-critical/40 bg-cmd-critical/10 text-cmd-critical";
  }
  if (action.includes("REPLANNED") || action.includes("BATTERY") || action.includes("OBSTACLE")) {
    return "border-cmd-warning/40 bg-cmd-warning/10 text-cmd-warning";
  }
  if (action.includes("DELIVERED") || action.includes("COMPLETE")) {
    return "border-cmd-success/40 bg-cmd-success/10 text-cmd-success";
  }
  if (action.includes("ASSIGNED") || action.includes("TRIAGE")) {
    return "border-cmd-accent/40 bg-cmd-accent/10 text-cmd-accent";
  }
  return "border-cmd-border bg-cmd-elevated text-cmd-muted";
}

export default function AgentActivity() {
  const { simState } = useSimulation();
  const [agentFilter, setAgentFilter] = useState("All");
  const [actionFilter, setActionFilter] = useState("All");

  const logs = simState?.logs || [];

  const actionOptions = useMemo(() => {
    const set = new Set(logs.map((l) => l.action));
    return ["All", ...Array.from(set).sort()];
  }, [logs]);

  const filtered = useMemo(() => {
    return logs.filter((l) => {
      if (agentFilter !== "All" && l.agent !== agentFilter) return false;
      if (actionFilter !== "All" && l.action !== actionFilter) return false;
      return true;
    });
  }, [logs, agentFilter, actionFilter]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15 }}
      className="space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border border-cmd-border/60 bg-cmd-surface px-4 py-2 rounded-sm">
        <div className="flex items-center gap-2">
          <Cpu className="h-4 w-4 text-cmd-accent" />
          <h1 className="text-sm font-semibold">Multi-Agent Decision Timeline</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Filter className="h-3.5 w-3.5 text-cmd-muted" />
          <select
            value={agentFilter}
            onChange={(e) => setAgentFilter(e.target.value)}
            className="border border-cmd-border bg-cmd-bg px-2.5 py-1 rounded-sm"
          >
            {AGENTS.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="border border-cmd-border bg-cmd-bg px-2.5 py-1 rounded-sm font-mono"
          >
            {actionOptions.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
          <span className="font-mono text-cmd-muted">
            {filtered.length} EVENTS
          </span>
        </div>
      </div>

      <div className="border border-cmd-border/60 bg-cmd-surface rounded-sm divide-y divide-cmd-border/50">
        {filtered.length === 0 ? (
          <div className="p-6 text-center text-xs text-cmd-muted">
            No agent decisions match the selected filters. Start or step the simulation to generate agent logs.
          </div>
        ) : (
          filtered.map((log, i) => (
            <div
              key={`${log.tick}-${log.agent}-${log.action}-${i}`}
              className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-cmd-elevated/40"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] px-1.5 py-0.5 border border-cmd-border bg-cmd-bg rounded-sm text-cmd-text">
                    TICK {String(log.tick).padStart(4, "0")}
                  </span>
                  <span className="font-mono text-xs font-semibold text-cmd-accent">
                    {log.agent}
                  </span>
                  <span
                    className={`font-mono text-[10px] px-2 py-0.5 border rounded-sm ${actionTone(
                      log.action
                    )}`}
                  >
                    {log.action}
                  </span>
                </div>
                <div className="text-xs text-cmd-text">{log.message}</div>
                {log.details && Object.keys(log.details).length > 0 && (
                  <div className="font-mono text-[11px] text-cmd-muted">
                    {Object.entries(log.details)
                      .filter(([, v]) => typeof v !== "object" || v === null)
                      .map(([k, v]) => `${k}=${v}`)
                      .join(" · ")}
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </motion.div>
  );
}
