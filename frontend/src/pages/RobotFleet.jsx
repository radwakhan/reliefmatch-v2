import React, { useState } from "react";
import { motion } from "framer-motion";
import { Battery, Bot, Compass, Package, RefreshCw, Route } from "lucide-react";
import { MissionProgressBar, RobotStatusBadge } from "../components/StatusBadge";
import { useSimulation } from "../context/SimulationContext";
import {
  ROBOT_COLORS,
  describeRobotActivity,
  formatCoord,
} from "../utils/formatters";

function RobotSilhouette({ type, hasCargo = false }) {
  const color = ROBOT_COLORS[type] || "#00C2A8";
  if (type === "Swift Scout") {
    // Top-down 4-wheeled reconnaissance rover
    return (
      <svg viewBox="0 0 40 40" className="h-9 w-9 shrink-0">
        <rect x="6" y="7" width="6" height="9" rx="1" fill="#1E293B" />
        <rect x="28" y="7" width="6" height="9" rx="1" fill="#1E293B" />
        <rect x="6" y="24" width="6" height="9" rx="1" fill="#1E293B" />
        <rect x="28" y="24" width="6" height="9" rx="1" fill="#1E293B" />
        <polygon
          points="20,4 30,15 27,34 13,34 10,15"
          fill={color}
          fillOpacity="0.28"
          stroke={color}
          strokeWidth="1.8"
        />
        <circle cx="20" cy="17" r="3.5" fill="#E6EDF3" />
      </svg>
    );
  }
  if (type === "Heavy Carrier") {
    // Top-down tracked cargo transport robot
    return (
      <svg viewBox="0 0 40 40" className="h-9 w-9 shrink-0">
        <rect x="5" y="6" width="5" height="28" rx="1" fill="#1E293B" stroke="#475569" strokeWidth="1" />
        <rect x="30" y="6" width="5" height="28" rx="1" fill="#1E293B" stroke="#475569" strokeWidth="1" />
        <rect
          x="10"
          y="8"
          width="20"
          height="24"
          rx="2"
          fill={color}
          fillOpacity="0.25"
          stroke={color}
          strokeWidth="1.8"
        />
        <rect x="13" y="10" width="14" height="5" fill="#0B0F14" />
        {hasCargo ? (
          <rect x="13" y="18" width="14" height="11" fill="#10B981" fillOpacity="0.65" stroke="#10B981" strokeWidth="1" />
        ) : (
          <rect x="13" y="18" width="14" height="11" fill="#0B0F14" fillOpacity="0.45" />
        )}
      </svg>
    );
  }
  // Top-down twin-pontoon amphibious rescue vehicle
  return (
    <svg viewBox="0 0 40 40" className="h-9 w-9 shrink-0">
      <rect x="5" y="7" width="6" height="26" rx="2" fill="#0F766E" />
      <rect x="29" y="7" width="6" height="26" rx="2" fill="#0F766E" />
      <polygon
        points="20,5 29,13 29,32 11,32 11,13"
        fill={color}
        fillOpacity="0.26"
        stroke={color}
        strokeWidth="1.8"
      />
      <circle cx="20" cy="20" r="4" fill={hasCargo ? "#10B981" : "#E6EDF3"} />
    </svg>
  );
}

export default function RobotFleet() {
  const { simState } = useSimulation();
  const fleet = simState?.fleet || [];
  const missions = simState?.missions || [];
  const emergencies = simState?.grid?.emergencies || [];
  const [selectedId, setSelectedId] = useState(null);

  const selected = fleet.find((r) => r.id === selectedId) || fleet[0] || null;
  const activeMission = selected?.mission_id
    ? missions.find((m) => m.id === selected.mission_id)
    : null;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15 }}
      className="space-y-3"
    >
      <div className="flex items-center justify-between border border-cmd-border/60 bg-cmd-surface px-4 py-2 rounded-sm">
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-cmd-accent" />
          <h1 className="text-sm font-semibold">Autonomous Rescue Fleet</h1>
        </div>
        <span className="text-xs font-mono text-cmd-muted">
          {fleet.length} VEHICLES · TICK {simState?.tick ?? 0}
        </span>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        {/* Fleet Cards */}
        <div className="xl:col-span-8 grid grid-cols-1 md:grid-cols-2 gap-3">
          {fleet.map((bot) => {
            const isSel = selected?.id === bot.id;
            const botMission = bot.mission_id
              ? missions.find((m) => m.id === bot.mission_id)
              : null;
            const cargoPct = Math.min(
              100,
              Math.round((bot.cargo_quantity / Math.max(1, bot.max_capacity)) * 100)
            );
            return (
              <button
                key={bot.id}
                type="button"
                onClick={() => setSelectedId(bot.id)}
                className={`text-left border rounded-sm p-3.5 transition-colors space-y-2.5 ${
                  isSel
                    ? "border-cmd-accent/70 bg-cmd-elevated"
                    : "border-cmd-border/60 bg-cmd-surface hover:border-cmd-accent/40"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <RobotSilhouette type={bot.robot_type} hasCargo={bot.cargo_quantity > 0} />
                    <div>
                      <div className="font-mono text-sm font-semibold text-cmd-text">
                        {bot.id}
                      </div>
                      <div className="text-xs text-cmd-muted">{bot.robot_type}</div>
                    </div>
                  </div>
                  <RobotStatusBadge status={bot.status} />
                </div>

                <div className="text-xs text-cmd-text/85 leading-snug bg-cmd-bg/60 px-2.5 py-1.5 rounded-sm">
                  {describeRobotActivity(bot, missions, emergencies)}
                </div>

                {botMission && <MissionProgressBar mission={botMission} robot={bot} />}

                {/* Battery Bar */}
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] font-mono">
                    <span className="text-cmd-muted inline-flex items-center gap-1">
                      <Battery className="h-3 w-3" /> BATTERY
                    </span>
                    <span
                      className={
                        bot.battery > 50
                          ? "text-cmd-success"
                          : bot.battery > 25
                            ? "text-cmd-warning"
                            : "text-cmd-critical"
                      }
                    >
                      {bot.battery.toFixed(1)}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-cmd-bg rounded-sm overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        bot.battery > 50
                          ? "bg-cmd-success"
                          : bot.battery > 25
                            ? "bg-cmd-warning"
                            : "bg-cmd-critical"
                      }`}
                      style={{ width: `${Math.max(0, Math.min(100, bot.battery))}%` }}
                    />
                  </div>
                </div>

                {/* Cargo Bar */}
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] font-mono">
                    <span className="text-cmd-muted inline-flex items-center gap-1">
                      <Package className="h-3 w-3" /> PAYLOAD
                    </span>
                    <span className="text-cmd-text">
                      {bot.cargo_quantity}/{bot.max_capacity}{" "}
                      {bot.cargo_resource ? `(${bot.cargo_resource})` : ""}
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-cmd-bg rounded-sm overflow-hidden">
                    <div
                      className="h-full bg-cmd-accent transition-all"
                      style={{ width: `${cargoPct}%` }}
                    />
                  </div>
                </div>

                {/* Telemetry Grid */}
                <div className="pt-2 border-t border-cmd-border/50 grid grid-cols-4 gap-2 text-[11px] font-mono">
                  <div>
                    <div className="text-cmd-muted text-[10px]">POS</div>
                    <div>{formatCoord(bot.pos)}</div>
                  </div>
                  <div>
                    <div className="text-cmd-muted text-[10px]">DIST</div>
                    <div>{bot.distance_traveled}</div>
                  </div>
                  <div>
                    <div className="text-cmd-muted text-[10px]">REPLANS</div>
                    <div className="text-cmd-warning">{bot.replans_count}</div>
                  </div>
                  <div>
                    <div className="text-cmd-muted text-[10px]">DONE</div>
                    <div className="text-cmd-success">{bot.missions_completed}</div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Robot Detailed Inspector */}
        <div className="xl:col-span-4 border border-cmd-border/60 bg-cmd-surface rounded-sm p-4 space-y-3 h-fit">
          <div className="flex items-center justify-between border-b border-cmd-border/60 pb-2">
            <div className="flex items-center gap-2 text-xs font-semibold">
              <Compass className="h-4 w-4 text-cmd-accent" />
              Vehicle Telemetry Inspector
            </div>
            {selected && (
              <span className="font-mono text-xs text-cmd-accent">{selected.id}</span>
            )}
          </div>

          {selected ? (
            <div className="space-y-3 text-xs">
              <div className="flex items-center gap-3">
                <RobotSilhouette
                  type={selected.robot_type}
                  hasCargo={selected.cargo_quantity > 0}
                />
                <div>
                  <div className="font-semibold text-sm">{selected.robot_type}</div>
                  <div className="font-mono text-[11px] text-cmd-muted">
                    Home: {selected.home_base_id} · Active Ticks: {selected.active_ticks}
                  </div>
                </div>
              </div>

              <div className="bg-cmd-bg p-2.5 rounded-sm text-xs text-cmd-text/90">
                {describeRobotActivity(selected, missions, emergencies)}
              </div>

              <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                <div className="bg-cmd-bg p-2 rounded-sm">
                  <div className="text-cmd-muted">POSITION</div>
                  <div className="text-sm text-cmd-text mt-0.5">
                    {formatCoord(selected.pos)}
                  </div>
                </div>
                <div className="bg-cmd-bg p-2 rounded-sm">
                  <div className="text-cmd-muted">ENERGY USED</div>
                  <div className="text-sm text-cmd-warning mt-0.5">
                    {selected.battery_consumed.toFixed(2)}%
                  </div>
                </div>
              </div>

              <div className="bg-cmd-bg p-2.5 rounded-sm space-y-2">
                <div className="text-[11px] font-mono text-cmd-muted uppercase">
                  Active Mission
                </div>
                {activeMission ? (
                  <>
                    <div className="font-mono text-[11px] space-y-0.5">
                      <div className="text-cmd-text font-semibold">
                        {activeMission.id} → {activeMission.request_id} ({activeMission.priority})
                      </div>
                      <div className="text-cmd-muted">
                        {activeMission.quantity}× {activeMission.resource}
                      </div>
                      <div className="text-cmd-accent">
                        Depot {formatCoord(activeMission.pickup_pos)} → Shelter{" "}
                        {formatCoord(activeMission.delivery_pos)}
                      </div>
                    </div>
                    <MissionProgressBar mission={activeMission} robot={selected} />
                  </>
                ) : (
                  <div className="text-cmd-muted font-mono text-[11px]">
                    No active mission assigned.
                  </div>
                )}
              </div>

              <div className="bg-cmd-bg p-2.5 rounded-sm space-y-1">
                <div className="flex items-center justify-between text-[11px] font-mono text-cmd-muted">
                  <span className="inline-flex items-center gap-1">
                    <Route className="h-3.5 w-3.5 text-cmd-path" /> PLANNED A* ROUTE
                  </span>
                  <span>{selected.planned_route?.length || 0} NODES</span>
                </div>
                <div className="font-mono text-[11px] text-cmd-path max-h-36 overflow-y-auto break-words">
                  {selected.planned_route?.length
                    ? selected.planned_route.map((p) => formatCoord(p)).join(" → ")
                    : "Standby / waiting for dispatch"}
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px] font-mono text-cmd-muted pt-1">
                <span className="inline-flex items-center gap-1">
                  <RefreshCw className="h-3 w-3 text-cmd-warning" /> Replanning Events
                </span>
                <span className="text-cmd-text">{selected.replans_count}</span>
              </div>
            </div>
          ) : (
            <div className="text-xs text-cmd-muted">No robot data available.</div>
          )}
        </div>
      </div>
    </motion.div>
  );
}
