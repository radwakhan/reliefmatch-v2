import React, { useState } from "react";
import { BarChart3, Bot, Cpu, Sliders } from "lucide-react";
import MissionSimulator from "./MissionSimulator";
import RobotFleet from "./RobotFleet";
import AgentActivity from "./AgentActivity";
import PerformanceAnalytics from "./PerformanceAnalytics";
import { useSimulation } from "../context/SimulationContext";

const LAB_TABS = [
  { id: "simulation", label: "Mission Simulation", icon: Sliders },
  { id: "fleet", label: "Robot Fleet", icon: Bot },
  { id: "agents", label: "Agent Decisions", icon: Cpu },
  { id: "analytics", label: "Simulation Analytics", icon: BarChart3 },
];

export default function RoboticsLab() {
  const [activeTab, setActiveTab] = useState("simulation");
  const { simState, loading } = useSimulation();

  return (
    <div className="space-y-3">
      {/* Consolidated Research Lab Header + Sub-tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-cmd-border/60 bg-cmd-surface px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {LAB_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm text-xs font-medium transition-colors ${
                  active
                    ? "bg-cmd-accent text-cmd-bg font-semibold"
                    : "bg-cmd-bg text-cmd-muted hover:text-cmd-text border border-cmd-border/60"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="text-[11px] font-mono text-cmd-muted">
          SIMULATION LAB · TICK {String(simState?.tick ?? 0).padStart(4, "0")} · ISOLATED FROM REAL OPS
        </div>
      </div>

      {loading && !simState ? (
        <div className="rounded-sm border border-cmd-border bg-cmd-surface p-10 text-center text-xs font-mono text-cmd-muted">
          INITIALIZING ROBOTICS SIMULATION ENGINE...
        </div>
      ) : (
        <>
          {activeTab === "simulation" && <MissionSimulator />}
          {activeTab === "fleet" && <RobotFleet />}
          {activeTab === "agents" && <AgentActivity />}
          {activeTab === "analytics" && <PerformanceAnalytics />}
        </>
      )}
    </div>
  );
}
